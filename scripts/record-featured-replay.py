"""Record and export one replay only after a verified FlyBrain-only hand."""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "api"))
sys.path.insert(0, str(ROOT))

from flypoker.brain_worker import BrainWorkerConfig, BrainWorkerProcess  # noqa: E402
from flypoker.engine import EngineConfig, LiveEngine  # noqa: E402
from flypoker.models import TableSnapshot  # noqa: E402
from flypoker.poster import render_poster  # noqa: E402
from flypoker.storage import EventStore  # noqa: E402
from flypoker.uploader import ReplayUploader  # noqa: E402
from training.train_readouts import connectome_hash  # noqa: E402


class DisabledReplayUploader(ReplayUploader):
    """Avoid reading local credentials or making network calls during export."""

    def __init__(self) -> None:
        self.endpoint = ""
        self.token = ""


def verify_events(events: list[dict], fallbacks: int, telemetry_events: int) -> int:
    if not any(event.get("type") == "hand.completed" for event in events):
        raise RuntimeError("recorded hand did not complete")
    if fallbacks != 0:
        raise RuntimeError(f"FlyBrain fallbacks occurred during the hand: {fallbacks}")

    legal_actions: list[str] | None = None
    actor: str | None = None
    decisions = 0
    for event in events:
        payload = event.get("payload", {})
        if event.get("type") == "actor.thinking":
            actor = str(payload.get("playerId", ""))
            legal_actions = [str(action) for action in payload.get("legalActions", [])]
        elif event.get("type") == "action.committed":
            if actor != str(payload.get("playerId", "")) or legal_actions is None:
                raise RuntimeError("action event is missing its matching legal-action snapshot")
            action = str(payload.get("action", ""))
            if action == "all-in":
                action = "raise"
            if action not in legal_actions:
                raise RuntimeError(f"recorded illegal action: {action}")
            decisions += 1
            actor = None
            legal_actions = None
    if decisions == 0:
        raise RuntimeError("recorded hand has no decisions")
    if telemetry_events != decisions:
        raise RuntimeError("a verified recording requires FlyBrain telemetry for every decision")
    return decisions


async def record(args: argparse.Namespace) -> dict[str, object]:
    slug = args.output.stem
    manifest_path = args.readout / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    actual_connectome_hash = connectome_hash(args.data)
    if manifest.get("reservoir") != "flybrain":
        raise RuntimeError("featured replay requires FlyBrain-trained readouts")
    if manifest.get("connectome_sha256") != actual_connectome_hash:
        raise RuntimeError("readout manifest does not match the supplied MaleCNS files")

    worker = BrainWorkerProcess(BrainWorkerConfig(
        artifact_dir=str(args.readout),
        data_dir=str(args.data),
        device=args.device,
        variant="profiles",
        seed=args.seed,
    ))
    worker.start()
    if not worker.wait_ready(60.0):
        worker.stop()
        raise RuntimeError("FlyBrain worker did not pass its readiness gate")

    try:
        with tempfile.TemporaryDirectory(prefix="flypoker-featured-") as temp_dir:
            store = EventStore(Path(temp_dir) / "replay.db")
            engine = LiveEngine(
                config=EngineConfig(decision_seconds=0, intermission_seconds=0, replay_limit=200),
                store=store,
                brain_worker=worker,
                brain_seed=args.seed,
                replay_uploader=DisabledReplayUploader(),
            )
            engine.snapshot.mode = "flybrain"
            engine._rng.seed(args.deal_seed)
            try:
                await engine._play_hand()
                slug_events = store.hand_events(engine.tournament_id, engine.hand_id)
                telemetry_events = sum(
                    event.get("type") == "brain.telemetry" and event.get("payload", {}).get("mode") == "flybrain"
                    for event in slug_events
                )
                decisions = verify_events(slug_events, engine.brain_fallbacks, telemetry_events)
                if engine.hands_completed != 1:
                    raise RuntimeError(f"expected one completed hand, got {engine.hands_completed}")

                snapshot = engine.snapshot.model_copy(update={"mode": "flybrain"}, deep=True)
                winner_id = next((event.get("payload", {}).get("winnerId") for event in slug_events if event.get("type") == "showdown.resolved"), None)
                winner = next((player.name for player in snapshot.players if player.id == winner_id), "The table")
                replay = {
                    "slug": slug,
                    "mode": "flybrain",
                    "events": slug_events,
                    "snapshot": snapshot.model_dump(mode="json"),
                    "provenance": {
                        "verified": True,
                        "runtime": "flybrain six-lane batch",
                        "flybrain_version": "0.1.0",
                        "connectome_sha256": actual_connectome_hash,
                        "readout_manifest_sha256": hashlib.sha256(manifest_path.read_bytes()).hexdigest(),
                        "readout_manifest_version": manifest.get("artifact_version"),
                        "encoder_schema": manifest.get("encoder_schema"),
                        "readout_training_seed": manifest.get("training_seed"),
                        "replay_seed": args.seed,
                        "deal_seed": args.deal_seed,
                        "decision_count": decisions,
                        "flybrain_telemetry_events": telemetry_events,
                        "brain_fallbacks": engine.brain_fallbacks,
                    },
                }
                poster = render_poster(slug, snapshot, winner)
            finally:
                store.connection.close()

        args.output.parent.mkdir(parents=True, exist_ok=True)
        poster_path = args.output.with_suffix(".svg")
        temp_json = args.output.with_suffix(".json.tmp")
        temp_svg = poster_path.with_suffix(".svg.tmp")
        temp_json.write_text(json.dumps(replay, separators=(",", ":")) + "\n", encoding="utf-8")
        temp_svg.write_text(poster, encoding="utf-8")
        temp_json.replace(args.output)
        temp_svg.replace(poster_path)
        return {
            "slug": slug,
            "output": str(args.output),
            "poster": str(poster_path),
            "decisions": decisions,
            "telemetry_events": telemetry_events,
            "brain_fallbacks": engine.brain_fallbacks,
            "connectome_sha256": actual_connectome_hash,
        }
    finally:
        worker.stop()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path("public/replays/featured.json"))
    parser.add_argument("--data", type=Path, default=Path("fly-data"))
    parser.add_argument("--readout", type=Path, default=Path("artifacts/readout-male-cns-gpu"))
    parser.add_argument("--device", choices=("cuda", "cpu"), default="cuda")
    parser.add_argument("--seed", type=int, default=20260923)
    parser.add_argument("--deal-seed", type=int, default=1017, help="Seed for the independent deal RNG")
    args = parser.parse_args()
    if not (args.data / "brain.npz").is_file() or not (args.data / "weights.npz").is_file():
        parser.error(f"MaleCNS data is missing under {args.data}")
    print(json.dumps(asyncio.run(record(args)), indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
