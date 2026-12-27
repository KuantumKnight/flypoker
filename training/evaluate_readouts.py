"""Grouped, multi-seed evaluation on legal PokerKit hand trajectories.

Targets remain the project's explicit equity/pot-odds heuristic, not human
expert decisions. This benchmark asks whether a readout learns that teacher
on unseen legal hands and whether the connectome trace adds value over
engineered or random features.
"""

from __future__ import annotations

import argparse
import importlib.metadata
import json
import random
import sys
from pathlib import Path
from typing import Any

import numpy as np
from sklearn.dummy import DummyClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import f1_score
from sklearn.model_selection import GroupShuffleSplit
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "services" / "api"))

from flypoker.pokerkit_adapter import PokerKitTable
from training.encoder import PublicPokerState, vectorize_state
from training.train_readouts import (
    action_is_legal,
    clamp_readout_action,
    connectome_hash,
    estimate_card_equity,
    make_flybrain_reservoir,
    make_reservoir,
    teacher_action,
)


ACTION_CLASSES = ("check-call", "fold", "raise")
SIZING_CLASSES = ("all-in", "half-pot", "pot", "three-quarter-pot")
FIT_SEED_SALT = 701


def build_pokerkit_corpus(hands: int, seed: int) -> tuple[list[PublicPokerState], np.ndarray, np.ndarray, np.ndarray]:
    """Sample reachable decisions from deterministic, legal PokerKit hands."""
    states: list[PublicPokerState] = []
    actions: list[str] = []
    sizes: list[str] = []
    groups: list[int] = []

    for hand_index in range(hands):
        hand_seed = seed * 100_003 + hand_index
        table = PokerKitTable(starting_stack=[2000] * 6, deck_seed=hand_seed)
        policy_rng = random.Random(hand_seed ^ 0x5F3759DF)
        equity_rng = np.random.default_rng(hand_seed ^ 0x1A2B3C4D)
        public_history: list[str] = []
        decisions = 0

        while table.state.status and decisions < 120:
            actor = table.actor_index
            if actor is None:
                break

            legal = tuple(table.legal_actions())
            if not legal:
                raise RuntimeError(f"PokerKit hand {hand_index} exposed no legal action")

            hole_cards = tuple(table.hole_cards[actor])
            board = tuple(table.board)
            equity = estimate_card_equity(hole_cards, board, equity_rng)
            to_call = float(getattr(table.state, "checking_or_calling_amount", 0))
            pot = float(max(1, table.state.total_pot_amount))
            max_stack = max(1, max(table.stacks))
            street = {0: "preflop", 3: "flop", 4: "turn", 5: "river"}.get(len(board), "river")
            state = PublicPokerState(
                own_equity=equity,
                pot_odds=min(1.0, max(0.0, to_call / (pot + to_call))),
                position=actor / 5.0,
                effective_stack_ratio=table.stacks[actor] / max_stack,
                pot_pressure=min(1.0, pot / max(1.0, sum(table.stacks) + pot)),
                aggression=equity,
                legal_actions=legal,
                street=street,
                own_hole_cards=hole_cards,
                public_board=board,
                public_action_history=tuple(public_history),
            )
            label, sizing = teacher_action(state)
            if not action_is_legal(label, legal):
                raise RuntimeError("teacher emitted an illegal label")
            states.append(state)
            actions.append(label)
            sizes.append(sizing)
            groups.append(hand_index)

            policy_action = _random_legal_action(legal, policy_rng)
            table.apply(policy_action)
            public_history.append(policy_action)
            decisions += 1

        if decisions >= 120 and table.state.status:
            raise RuntimeError(f"PokerKit hand {hand_index} exceeded the 120-decision safety bound")

    if not states:
        raise RuntimeError("PokerKit corpus contains no decision states")
    return states, np.asarray(actions), np.asarray(sizes), np.asarray(groups)


def _random_legal_action(legal_actions: tuple[str, ...], rng: random.Random) -> str:
    weighted: list[tuple[str, float]] = []
    for action in legal_actions:
        weight = {"fold": 0.17, "check": 0.52, "call": 0.52, "raise": 0.31}.get(action, 0.1)
        weighted.append((action, weight))
    actions, weights = zip(*weighted, strict=True)
    return rng.choices(actions, weights=weights, k=1)[0]


def grouped_split(labels: np.ndarray, groups: np.ndarray, seed: int) -> tuple[np.ndarray, np.ndarray]:
    """Split complete hands, preferring a training set containing every class."""
    splitter = GroupShuffleSplit(n_splits=32, test_size=0.25, random_state=seed)
    first: tuple[np.ndarray, np.ndarray] | None = None
    for train_indices, test_indices in splitter.split(np.zeros(len(labels)), labels, groups):
        if first is None:
            first = train_indices, test_indices
        if set(labels[train_indices]) == set(ACTION_CLASSES):
            if set(groups[train_indices]).isdisjoint(set(groups[test_indices])):
                return train_indices, test_indices
    if first is None:
        raise RuntimeError("could not split PokerKit hands into train and holdout groups")
    train_indices, test_indices = first
    if len(set(labels[train_indices])) < 2:
        raise RuntimeError("training split has fewer than two action classes; increase --hands")
    return train_indices, test_indices


def _classifier(labels: np.ndarray, seed: int):
    if len(np.unique(labels)) < 2:
        return DummyClassifier(strategy="most_frequent")
    return make_pipeline(StandardScaler(), LogisticRegression(max_iter=500, random_state=seed))


def evaluate_features(
    name: str,
    features: np.ndarray,
    states: list[PublicPokerState],
    y_action: np.ndarray,
    y_size: np.ndarray,
    train_indices: np.ndarray,
    test_indices: np.ndarray,
    seed: int,
    shuffle_labels: bool = False,
) -> dict[str, float]:
    action_train = y_action[train_indices].copy()
    size_train = y_size[train_indices].copy()
    if shuffle_labels:
        rng = np.random.default_rng(seed + FIT_SEED_SALT)
        action_train = rng.permutation(action_train)
        size_train = rng.permutation(size_train)

    action_model = _classifier(action_train, seed).fit(features[train_indices], action_train)
    size_model = _classifier(size_train, seed).fit(features[train_indices], size_train)
    action_predictions = action_model.predict(features[test_indices])
    size_predictions = size_model.predict(features[test_indices])
    test_states = [states[index] for index in test_indices]
    raw_legality = [
        action_is_legal(str(prediction), state.legal_actions)
        for prediction, state in zip(action_predictions, test_states, strict=True)
    ]
    clamped_legality = [
        clamp_readout_action(str(prediction), state.legal_actions) in state.legal_actions
        for prediction, state in zip(action_predictions, test_states, strict=True)
    ]
    return {
        "action_macro_f1": float(f1_score(y_action[test_indices], action_predictions, labels=ACTION_CLASSES, average="macro", zero_division=0)),
        "sizing_macro_f1": float(f1_score(y_size[test_indices], size_predictions, labels=SIZING_CLASSES, average="macro", zero_division=0)),
        "raw_action_legal_rate": float(np.mean(raw_legality)),
        "legal_action_rate": float(np.mean(clamped_legality)),
    }


def evaluate_seed(hands: int, seed: int, data_dir: Path, device: str, use_flybrain: bool) -> dict[str, Any]:
    states, y_action, y_size, groups = build_pokerkit_corpus(hands, seed)
    train_indices, test_indices = grouped_split(y_action, groups, seed)
    feature_matrix = np.vstack([vectorize_state(state) for state in states])
    random_reservoir = make_reservoir(feature_matrix, seed)
    representations: dict[str, np.ndarray] = {"feature_only": feature_matrix, "random_reservoir": random_reservoir}
    primary = random_reservoir
    primary_name = "random_reservoir"
    if use_flybrain:
        primary = make_flybrain_reservoir(states, data_dir, device, seed)
        primary_name = "flybrain_reservoir"
        representations[primary_name] = primary

    results = {
        name: evaluate_features(name, matrix, states, y_action, y_size, train_indices, test_indices, seed)
        for name, matrix in representations.items()
    }
    results["shuffled_label_control"] = evaluate_features(
        "shuffled_label_control", primary, states, y_action, y_size, train_indices, test_indices, seed, shuffle_labels=True
    )
    return {
        "seed": seed,
        "hands": hands,
        "decision_states": len(states),
        "train_hands": len(set(groups[train_indices].tolist())),
        "holdout_hands": len(set(groups[test_indices].tolist())),
        "train_decisions": int(len(train_indices)),
        "holdout_decisions": int(len(test_indices)),
        "action_classes_train": sorted(set(y_action[train_indices].tolist())),
        "action_classes_holdout": sorted(set(y_action[test_indices].tolist())),
        "representations": results,
        "shuffled_control_representation": primary_name,
    }


def summarize(runs: list[dict[str, Any]]) -> dict[str, dict[str, dict[str, float]]]:
    names = sorted(runs[0]["representations"])
    metrics = ("action_macro_f1", "sizing_macro_f1", "raw_action_legal_rate", "legal_action_rate")
    result: dict[str, dict[str, dict[str, float]]] = {}
    for name in names:
        result[name] = {}
        for metric in metrics:
            values = np.asarray([run["representations"][name][metric] for run in runs], dtype=float)
            result[name][metric] = {"mean": float(values.mean()), "std": float(values.std(ddof=0))}
    return result


def evaluate(
    hands: int,
    seeds: list[int],
    data_dir: Path,
    readout_dir: Path,
    device: str,
    use_flybrain: bool,
) -> dict[str, Any]:
    readout_manifest = json.loads((readout_dir / "manifest.json").read_text(encoding="utf-8"))
    actual_hash = connectome_hash(data_dir)
    if use_flybrain and readout_manifest.get("connectome_sha256") != actual_hash:
        raise RuntimeError("readout manifest connectome hash does not match the supplied MaleCNS files")

    runs: list[dict[str, Any]] = []
    for seed in seeds:
        print(f"Evaluating grouped PokerKit holdout for seed {seed} ({hands} hands)...", flush=True)
        runs.append(evaluate_seed(hands, seed, data_dir, device, use_flybrain))
        print(f"Completed seed {seed}: {runs[-1]['decision_states']} decisions across {runs[-1]['holdout_hands']} holdout hands.", flush=True)
    return {
        "schema_version": 1,
        "benchmark": "pokerkit-grouped-holdout-v1",
        "created_by": "training/evaluate_readouts.py",
        "pokerkit_version": importlib.metadata.version("pokerkit"),
        "reference_readout_manifest": {
            "artifact_version": readout_manifest.get("artifact_version"),
            "training_seed": readout_manifest.get("training_seed"),
            "connectome_sha256": readout_manifest.get("connectome_sha256"),
            "reservoir": readout_manifest.get("reservoir"),
        },
        "dataset": "seeded random legal PokerKit hand trajectories; each observation includes only the acting seat's cards and public table state",
        "teacher": "transparent equity/pot-odds heuristic with approximate card equity; not expert poker labels",
        "split": "75/25 GroupShuffleSplit by whole hand; no hand appears in both train and holdout",
        "training": "new linear action and sizing readouts fitted independently for each seed and feature representation",
        "connectome_sha256": actual_hash,
        "device": device if use_flybrain else "not used",
        "hands_per_seed": hands,
        "seeds": seeds,
        "models": summarize(runs),
        "runs": runs,
        "limitations": [
            "This benchmark measures reproduction of the project's engineered teacher, not poker skill or biological understanding.",
            "The approximate equity signal and random legal action policy do not represent human play.",
            "The released production readout is identified above but is not the model evaluated here; each representation is retrained on grouped training hands.",
            "PokerKit validates reachable legal states and hand grouping; it does not supply the teacher labels.",
        ],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path("public/research/evaluation.json"))
    parser.add_argument("--hands", type=int, default=80, help="PokerKit hands generated per seed")
    parser.add_argument("--seeds", default="20260921,20260922,20260923", help="comma-separated reproducibility seeds")
    parser.add_argument("--data", type=Path, default=Path("fly-data"))
    parser.add_argument("--readout", type=Path, default=Path("artifacts/readout-male-cns-gpu"))
    parser.add_argument("--device", choices=("cpu", "cuda"), default="cuda")
    parser.add_argument("--random-only", action="store_true", help="skip the FlyBrain trace and report feature/random controls only")
    args = parser.parse_args()
    if args.hands < 20:
        parser.error("--hands must be at least 20 for a grouped holdout")
    seeds = [int(value.strip()) for value in args.seeds.split(",") if value.strip()]
    if not seeds or len(set(seeds)) != len(seeds):
        parser.error("--seeds must contain one or more distinct integers")
    use_flybrain = not args.random_only
    if use_flybrain and (not (args.data / "brain.npz").exists() or not (args.data / "weights.npz").exists()):
        parser.error(f"FlyBrain data is missing under {args.data}")
    result = evaluate(args.hands, seeds, args.data, args.readout, args.device, use_flybrain)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"output": str(args.output), "seeds": seeds, "models": result["models"]}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
