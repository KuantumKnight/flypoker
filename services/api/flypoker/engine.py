from __future__ import annotations

import asyncio
import math
import random
import secrets
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from .models import EventEnvelope, FlyProfile, TableSnapshot, now_iso
from .announcer import announce_action, announce_thinking
from .pokerkit_adapter import PokerKitTable
from .equity import estimate_equity
from .poster import render_poster
from .storage import EventStore
from .uploader import ReplayUploader


EventSink = Callable[[EventEnvelope], Awaitable[None]]


PROFILE_DATA = [
    ("vesper", "Vesper", "tight-aggressive", "#e9c46a", "A single antenna sweep before a sharp raise."),
    ("sugar", "Sugar", "loose-aggressive", "#f4a261", "Her wings buzz when the pot smells sweet."),
    ("knuckles", "Knuckles", "short-stack pressure", "#e76f51", "A restless foreleg taps the felt."),
    ("velvet", "Velvet", "trap-heavy", "#b56576", "She grooms slowly when the table thinks she is weak."),
    ("static", "Static", "high-variance", "#72efdd", "A bright tremor travels through both wings."),
    ("hex", "Hex", "balanced / pot-odds", "#9b8afb", "Both antennae settle into a precise, quiet line."),
]
PROFILE_STATS = {
    "vesper": (0.566, 0.293, 0.519),
    "sugar": (0.852, 0.636, 0.746),
    "knuckles": (0.869, 0.632, 0.728),
    "velvet": (0.601, 0.069, 0.115),
    "static": (0.897, 0.752, 0.838),
    "hex": (0.647, 0.227, 0.351),
}
DECISION_DELAY_SECONDS = {
    "vesper": 1.65,
    "sugar": 3.4,
    "knuckles": 2.1,
    "velvet": 4.0,
    "static": 2.75,
    "hex": 2.3,
}


@dataclass
class EngineConfig:
    tick_seconds: float = 1.15
    decision_seconds: float = 2.2
    intermission_seconds: float = 45.0
    replay_limit: int = 200


class LiveEngine:
    """Drive the spectator journal from PokerKit and the selected decision policy."""

    def __init__(self, config: EngineConfig | None = None, store: EventStore | None = None, brain_worker: Any | None = None, restore_checkpoint: bool = False, brain_seed: int = 20260921, replay_uploader: ReplayUploader | None = None) -> None:
        self.config = config or EngineConfig()
        self.store = store or EventStore()
        self.replay_uploader = replay_uploader if replay_uploader is not None else ReplayUploader()
        self.brain_worker = brain_worker
        self.brain_seeds = [brain_seed + index for index in range(6)]
        self.tournament_id = f"tourney-{secrets.token_hex(4)}"
        self.hand_number = 0
        self.hand_id = "boot"
        self.deck_seed = 0
        self.sequence = 0
        self.listeners: set[EventSink] = set()
        self.recent_events: list[EventEnvelope] = []
        self.snapshot = self._initial_snapshot()
        self._restored_checkpoint = False
        if restore_checkpoint:
            checkpoint = self.store.latest_checkpoint()
            if checkpoint is not None:
                self.snapshot = checkpoint
                self.tournament_id = checkpoint.tournament_id
                self.hand_id = checkpoint.hand_id
                self.deck_seed = checkpoint.deck_seed
                self.hand_number = checkpoint.hand_number
                self.sequence = checkpoint.sequence
                self._restored_checkpoint = True
        self._task: asyncio.Task[None] | None = None
        self._running = False
        self._last_completed_snapshot = self.snapshot.model_copy(deep=True)
        self._brain_reset_requested = False
        self._brain_reset_reason = "GPU worker restarted"
        self._rng = random.Random(1017)
        self.connected_spectators = 0
        self.readout_logits: dict[str, dict[str, float]] = {}
        self.readout_sizing: dict[str, str] = {}
        self.neural_telemetry: dict[str, dict[str, Any]] = {}
        self.step_latency_ms = 0.0
        self.hands_completed = 0
        self.decision_count = 0
        self.brain_fallbacks = 0
        self.replay_upload_failures = 0
        self.brain_worker_restarts = 0
        self.dropped_telemetry = 0
        self._last_telemetry_at = 0.0

    def _initial_snapshot(self) -> TableSnapshot:
        players = [
            FlyProfile(
                id=pid,
                name=name,
                style=style,
                accent=accent,
                chips=2000,
                seat=index,
                hole_cards=[],
                equity=0.0,
                activity=0.0,
                vpip=PROFILE_STATS[pid][0],
                pfr=PROFILE_STATS[pid][1],
                aggression=PROFILE_STATS[pid][2],
                tell=tell,
            )
            for index, (pid, name, style, accent, tell) in enumerate(PROFILE_DATA)
        ]
        return TableSnapshot(
            tournament_id=self.tournament_id,
            hand_id=self.hand_id,
            hand_number=0,
            street="intermission",
            players=players,
            last_event="The table is warming up.",
        )

    def add_listener(self, listener: EventSink) -> None:
        self.listeners.add(listener)

    def remove_listener(self, listener: EventSink) -> None:
        self.listeners.discard(listener)

    async def start(self) -> None:
        if self.is_running:
            return
        self._running = True
        self._task = asyncio.create_task(self._run(), name="fly-poker-engine")

    async def stop(self) -> None:
        task = self._task
        was_running = task is not None and not task.done()
        self._running = False
        if task:
            if not task.done():
                task.cancel()
            await asyncio.gather(task, return_exceptions=True)
            self._task = None
        if not was_running:
            return

        # A stop can land halfway through a hand. Restore the last committed
        # checkpoint so chips and the visible board do not resume from a
        # partially applied PokerKit state. Keep the sequence monotonic, and
        # skip the aborted hand number on the next start.
        aborted_tournament = self.tournament_id
        aborted_hand_number = self.hand_number
        last_sequence = self.sequence
        checkpoint = self._last_completed_snapshot.model_copy(deep=True)
        self.snapshot = checkpoint
        self.tournament_id = checkpoint.tournament_id
        self.hand_id = checkpoint.hand_id
        self.hand_number = checkpoint.hand_number
        if self.tournament_id == aborted_tournament:
            self.hand_number = max(self.hand_number, aborted_hand_number)
        self.deck_seed = checkpoint.deck_seed
        self.sequence = max(last_sequence, checkpoint.sequence)
        self.snapshot.sequence = self.sequence
        self.snapshot.last_event = "Simulation stopped at the last completed hand."
        await self._emit("simulation.stopped", {"message": "Simulation stopped at the last completed hand."})

    @property
    def is_running(self) -> bool:
        return bool(self._running and self._task and not self._task.done())

    async def _run(self) -> None:
        if self._restored_checkpoint:
            self._restored_checkpoint = False
            await self._emit("brain.reset", {"reason": "restored last completed hand", "handId": self.hand_id, "seeds": self.brain_seeds})
        await self._emit("system.status", {"status": "live", "mode": "flybrain" if self.brain_worker else "simulated"})
        await self._emit("tournament.started", {"tournamentId": self.tournament_id, "players": [player.id for player in self.snapshot.players], "commentaryKey": "tournament.started"})
        while self._running:
            if self._brain_reset_requested:
                self._restore_completed_checkpoint()
                reason = self._brain_reset_reason
                self._brain_reset_requested = False
                await self._emit("brain.reset", {"reason": reason, "handId": self.hand_id, "seeds": self.brain_seeds})
                continue
            await self._play_hand()
            if self._brain_reset_requested:
                continue
            await asyncio.sleep(2.4)

    def request_brain_reset(self, reason: str = "GPU worker restarted") -> None:
        """Abort the in-flight hand at its next safe boundary."""
        self._brain_reset_reason = reason
        self._brain_reset_requested = True

    def _restore_completed_checkpoint(self) -> None:
        checkpoint = self.store.latest_checkpoint()
        if checkpoint is None:
            return
        sequence = self.sequence
        mode = self.snapshot.mode
        self.snapshot = checkpoint.model_copy(deep=True)
        self.snapshot.mode = mode
        self.tournament_id = checkpoint.tournament_id
        self.hand_id = checkpoint.hand_id
        self.hand_number = checkpoint.hand_number
        self.deck_seed = checkpoint.deck_seed
        # Sequence numbers never move backwards across a crash/reset.
        self.sequence = max(sequence, checkpoint.sequence)

    async def _play_hand(self) -> None:
        if sum(1 for player in self.snapshot.players if player.chips > 0) < 2:
            champion = next((player for player in self.snapshot.players if player.chips > 0), None)
            if champion:
                self.snapshot.last_event = f"{champion.name} claims the table."
                await self._emit("champion", {"winnerId": champion.id, "message": f"{champion.name} claims the table.", "commentaryKey": "champion.ceremony"})
            await self._emit("tournament.completed", {"reason": "champion reached"})
            await asyncio.sleep(self.config.intermission_seconds)
            self.tournament_id = f"tourney-{secrets.token_hex(4)}"
            self.hand_number = 0
            self.snapshot.dealer_seat = None
            for player in self.snapshot.players:
                player.chips = 2000
                player.alive = True
                player.status = "watching"
            await self._emit("intermission", {"message": "A new table is being dealt.", "commentaryKey": "intermission.new-tournament"})
            await self._emit("tournament.started", {"tournamentId": self.tournament_id, "players": [player.id for player in self.snapshot.players], "commentaryKey": "tournament.started"})

        self.hand_number += 1
        self.hand_id = f"hand-{self.hand_number:04d}"
        # Keep the persisted seed within JavaScript's exact integer range so
        # replay consumers can round-trip it without changing the deal.
        self.deck_seed = self._rng.getrandbits(32)
        players = self.snapshot.players
        small_blind, big_blind = self._blind_values()
        active_mask = [player.chips > 0 for player in players]
        blind_layout = self._blind_layout(active_mask, small_blind, big_blind)
        first = blind_layout.index(big_blind if sum(active_mask) == 2 else small_blind)
        seats = tuple(i for i in (*range(first, 6), *range(first)) if active_mask[i])
        table = PokerKitTable(starting_stack=[p.chips for p in players], seats=seats,
                              small_blind=small_blind, big_blind=big_blind, deck_seed=self.deck_seed)
        hands = table.hole_cards
        for index, player in enumerate(players):
            player.alive = active_mask[index]
            player.bet = min(player.chips, blind_layout[index])
            player.chips -= player.bet
            player.hole_cards = hands[index]
            player.equity = estimate_equity(tuple(player.hole_cards), (), len(seats) - 1)
            player.status = ("watching" if player.chips else "all-in") if player.alive else "eliminated"
            player.activity = 0.08

        self.snapshot = self.snapshot.model_copy(
            update={
                "tournament_id": self.tournament_id,
                "hand_id": self.hand_id,
                "deck_seed": self.deck_seed,
                "hand_number": self.hand_number,
                "street": "preflop",
                "board": [],
                "pot": sum(p.bet for p in players),
                "dealer_seat": seats[-1],
                "payouts": {},
                "pots": [],
                "payoffs": [],
                "blind_level": min((self.hand_number - 1) // 6, 7),
                "blinds": self._blinds(),
                "current_actor": None,
                "last_event": "Fresh cards. Old grudges.",
            }
        )
        await self._emit("hand.started", {"handNumber": self.hand_number, "mode": self.snapshot.mode, "blinds": self.snapshot.blinds, "dealerSeat": seats[-1], "deckSeed": self.deck_seed, "commentaryKey": "hand.started"})
        await self._emit("cards.dealt", {"pot": self.snapshot.pot, "players": self._public_players(deal=True)})
        public_action_history: list[str] = []
        action_count = 0
        while table.state.status:
            if self._brain_reset_requested:
                return
            actor_index = table.actor_index
            if actor_index is None or action_count >= 120:
                raise RuntimeError("Unfinished PokerKit hand cannot be settled")
            player = players[actor_index]
            street = self.snapshot.street
            self.snapshot.current_actor = player.id
            player.status = "thinking"
            player.activity = round(0.38 + self._rng.random() * 0.55, 2)
            self.snapshot.last_event = self._thinking_line(player, street)
            await self._emit("actor.thinking", {"playerId": player.id, "street": street, "commentaryKey": f"thinking.{player.id}.{street}", "features": self._features(player), "legalActions": table.legal_actions()})
            await asyncio.sleep(self._decision_delay(player))
            if self._brain_reset_requested:
                return
            preferred = await self._brain_action(players, table, street, action_count, public_action_history) if self.brain_worker else self._action_for(player, street)
            action = self._legal_action(preferred, table.legal_actions())
            amount = 0
            sizing_bucket = self.readout_sizing.pop(player.id, None)
            if action == "raise":
                amount = self._sizing_target(table, "all-in" if preferred == "all-in" else sizing_bucket)
                paid = amount - player.bet
            else:
                paid = int(table.state.checking_or_calling_amount) if action == "call" else 0
                amount = paid
            table.apply(action, amount)
            # Automatic board dealing and payouts can complete inside apply().
            # First broadcast the decision on its own street, before any reveal.
            player.chips -= paid
            player.bet += paid
            self.snapshot.pot += paid
            action_count += 1
            self.decision_count += 1
            public_action_history.append(f"{player.id}:{action}:{amount}")
            display_action = "all-in" if action == "raise" and player.chips == 0 else action
            player.status = display_action
            if action == "fold":
                self._update_equity()
            telemetry_activity = self.neural_telemetry.get(player.id, {}).get("activity")
            player.activity = float(telemetry_activity) if telemetry_activity is not None else round(0.35 + self._rng.random() * 0.6, 2)
            self.snapshot.last_event = self._action_line(player, display_action)
            await self._emit("action.committed", {
                "playerId": player.id,
                "action": display_action,
                "commentaryKey": f"action.{player.id}.{display_action}",
                "amount": amount,
                "paid": paid,
                "sizing": sizing_bucket if action == "raise" and sizing_bucket else "",
                "street": street,
                "board": self.snapshot.board,
                "pot": self.snapshot.pot,
                "stacks": [int(players[index].chips) for index in range(len(players))],
                "players": self._public_players(),
                "logits": self.readout_logits.pop(player.id, self._logits(display_action)),
            })
            telemetry = self.neural_telemetry.pop(player.id, None)
            if telemetry is None:
                telemetry = {
                    "mode": "simulated",
                    "activity": player.activity,
                    "regions": self._regions(player.activity),
                    "sampledSpikes": self._sample_spikes(player.activity),
                    "sampledNeuronCount": 12000,
                }
            now = time.monotonic()
            if now - self._last_telemetry_at >= 0.1:
                self._last_telemetry_at = now
                await self._emit("brain.telemetry", {"playerId": player.id, **telemetry, "features": telemetry.get("features", self._features(player)), "stimulatedPopulations": telemetry.get("stimulatedPopulations", ["LC10a", "LPLC1", "LPLC2", "LC4"])})
            else:
                self.dropped_telemetry += 1

            if table.state.status and table.board != self.snapshot.board:
                await self._reveal_board(table, table.stacks)

        # A player can win a side pot while breaking even or losing overall.
        # Only PokerKit's pushes identify those winners and exclude refunds.
        pots = [{players[i].id: amount for i, amount in enumerate(awards) if amount}
                for awards in table.awards]
        payouts = {p.id: sum(pot.get(p.id, 0) for pot in pots) for p in players if any(p.id in pot for pot in pots)}
        stacks = table.stacks
        await self._reveal_board(table, [stacks[p.seat] - payouts.get(p.id, 0) for p in players])
        if self.config.decision_seconds > 0:
            await asyncio.sleep(self.config.tick_seconds)
        winner_ids = list(payouts)
        winner = next(player for player in players if player.id == winner_ids[0])
        for index, player in enumerate(players):
            player.chips = stacks[index]
            player.bet = 0
            player.alive = player.chips > 0
            if player.id in payouts:
                player.status = "winner"
            elif player.status != "fold":
                player.status = "eliminated" if not player.alive else "watching"
        self.snapshot.current_actor = None
        self.snapshot.street = "showdown"
        self.snapshot.pot = 0
        self.snapshot.payouts = payouts
        self.snapshot.pots = pots
        self.snapshot.payoffs = table.by_seat(table.state.payoffs)
        self.snapshot.last_event = f"{winner.name} wins {payouts[winner.id]:,}"
        if len(payouts) > 1:
            self.snapshot.last_event = "Multiple pots awarded" if len(pots) > 1 else f"{len(payouts)}-way split"
        await self._emit("showdown.resolved", {
            "winnerId": winner.id, "winnerIds": winner_ids, "payouts": payouts,
            "pots": pots, "payoffs": self.snapshot.payoffs,
            "commentaryKey": "showdown.split" if len(winner_ids) > 1 else "showdown.winner",
            "pot": 0, "board": self.snapshot.board, "players": self._public_players(),
        })
        for player in players:
            if active_mask[player.seat] and not player.alive:
                await self._emit("elimination", {"playerId": player.id, "stack": 0, "commentaryKey": "elimination.player"})
        for winner_id, amount in payouts.items():
            await self._emit("payout", {"winnerId": winner_id, "amount": amount, "split": len(winner_ids) > 1})
        replay_slug = self._replay_slug()
        await self._emit("hand.completed", {"replaySlug": replay_slug})
        self.hands_completed += 1
        if self.replay_uploader.enabled:
            uploaded = await self.replay_uploader.upload(replay_slug, {"slug": replay_slug, "events": self.store.hand_events(self.tournament_id, self.hand_id), "snapshot": self.snapshot.model_dump(mode="json")}, render_poster(replay_slug, self.snapshot, winner.name))
            if not uploaded:
                self.replay_upload_failures += 1
                await self._emit("system.status", {"status": "replay-upload-failed", "slug": replay_slug})

    def _public_players(self, *, deal: bool = False) -> list[dict]:
        return [
            {"id": p.id, "chips": p.chips, "bet": p.bet, "alive": p.alive,
             "equity": p.equity, "status": p.status, **({"cards": p.hole_cards} if deal else {})}
            for p in self.snapshot.players
        ]

    async def _reveal_board(self, table: PokerKitTable, stacks: list[int]) -> None:
        # A single all-in can produce all five cards in one PokerKit step.
        for count in (3, 4, 5):
            if not len(self.snapshot.board) < count <= len(table.board):
                continue
            if self.config.decision_seconds > 0:
                await asyncio.sleep(self.config.tick_seconds)
            board = table.board[:count]
            street = self._street_for_board(board)
            self.snapshot.current_actor = None
            self.snapshot.street = street
            self.snapshot.board = board
            for player in self.snapshot.players:
                player.bet = 0
                player.chips = stacks[player.seat]
                if player.alive and player.status != "fold":
                    player.status = "watching" if player.chips else "all-in"
            self._update_equity()
            self.snapshot.pot = sum(table.state.starting_stacks) - sum(stacks)
            self.snapshot.last_event = f"The {street} arrives."
            await self._emit("street.revealed", {
                "street": street, "board": board, "pot": self.snapshot.pot,
                "players": self._public_players(), "commentaryKey": f"street.{street}",
            })

    async def _brain_action(self, players: list[FlyProfile], table: PokerKitTable, street: str, action_count: int, public_action_history: list[str] | None = None) -> str:
        """Ask the six-lane worker for one actor's readout decision.

        Every lane receives a state built from that fly's own cards/equity and
        public table facts. Opponent private cards are never part of the pulse
        payload. A bounded timeout falls back to the deterministic development
        policy so a slow GPU cannot block spectators.
        """
        try:
            started = time.perf_counter()
            from training.encoder import PublicPokerState, encode_state

            to_call = float(getattr(table.state, "checking_or_calling_amount", 0))
            pot = float(max(1, table.state.total_pot_amount))
            pot_odds = min(1.0, max(0.0, to_call / (pot + to_call)))
            max_stack = max(1, max(table.stacks))
            state_street = street if street in {"preflop", "flop", "turn", "river"} else "river"
            sequences = [
                encode_state(
                    PublicPokerState(
                        own_equity=player.equity,
                        pot_odds=pot_odds,
                        position=table.seats.index(player.seat) / (len(table.seats) - 1) if player.seat in table.seats else 0.0,
                        effective_stack_ratio=table.stacks[player.seat] / max_stack,
                        pot_pressure=min(1.0, pot / max(1.0, sum(table.stacks) + pot)),
                        aggression=min(1.0, player.equity),
                        legal_actions=tuple(table.legal_actions()),
                        street=state_street,
                        own_hole_cards=tuple(player.hole_cards),
                        public_board=tuple(table.board),
                        public_action_history=tuple(public_action_history or ()),
                    ),
                    steps=50,
                )
                for player in players
            ]
            request_id = f"{self.hand_id}-{action_count}"
            if not self.brain_worker.submit_features(request_id, sequences):
                self.brain_fallbacks += 1
                return self._action_for(players[table.actor_index or 0], street)
            for _ in range(400):
                response = self.brain_worker.poll()
                if response and response.get("requestId") == request_id:
                    if "result" not in response:
                        break
                    actor = table.actor_index or 0
                    result = response["result"]
                    activity = result.get("activity") or []
                    sampled_spikes = result.get("sampledSpikes") or []
                    regions = result.get("regions") or []
                    if actor < len(activity):
                        actor_activity = float(max(0.0, min(1.0, activity[actor])))
                        players[actor].activity = actor_activity
                        self.neural_telemetry[players[actor].id] = {
                            "mode": "flybrain",
                            "activity": round(actor_activity, 4),
                            "regions": regions[actor] if actor < len(regions) and isinstance(regions[actor], dict) else self._regions(actor_activity),
                            "sampledSpikes": sampled_spikes[actor] if actor < len(sampled_spikes) else [],
                            "sampledNeuronCount": int(result.get("sampledNeuronCount", 12000)),
                            # Keep the final 20 ms frame visible to inspectors;
                            # this is the exact engineered pulse presented to
                            # the actor's batched lane, not a synthetic HUD cue.
                            "features": sequences[actor][-1] if actor < len(sequences) else self._features(players[actor]),
                            "stimulatedPopulations": ["LC10a", "LPLC1", "LPLC2", "LC4"],
                        }
                    logits = result.get("actionLogits")
                    if logits is not None and actor < len(logits):
                        classes = ["check-call", "fold", "raise"]
                        try:
                            values = [float(value) for value in logits[actor]]
                        except (TypeError, ValueError):
                            values = []
                        if values and all(math.isfinite(value) for value in values):
                            self.readout_logits[players[actor].id] = {name: value for name, value in zip(classes, values, strict=False)}
                    sizes = result.get("sizing")
                    if sizes is not None and actor < len(sizes):
                        candidate = str(sizes[actor])
                        if candidate in {"half-pot", "three-quarter-pot", "pot", "all-in"}:
                            self.readout_sizing[players[actor].id] = candidate
                    self.step_latency_ms = (time.perf_counter() - started) * 1000
                    return str(result["action"][actor]).replace("check-call", "call")
                await asyncio.sleep(0.005)
        except Exception:
            pass
        # Count timeouts and explicit worker errors as well as exceptions.
        # No hand using the development policy can pass replay verification.
        self.brain_fallbacks += 1
        self.step_latency_ms = (time.perf_counter() - started) * 1000 if "started" in locals() else 0.0
        return self._action_for(players[table.actor_index or 0], street)

    @staticmethod
    def _sizing_target(table: PokerKitTable, bucket: str | None) -> int:
        minimum = int(table.state.min_completion_betting_or_raising_to_amount)
        maximum = int(table.state.max_completion_betting_or_raising_to_amount)
        if bucket == "all-in":
            return maximum
        multiplier = {"half-pot": 0.5, "three-quarter-pot": 0.75, "pot": 1.0}.get(bucket or "", 0.5)
        call = int(table.state.checking_or_calling_amount)
        desired = int(max(table.state.bets) + (table.state.total_pot_amount + call) * multiplier)
        return max(minimum, min(maximum, desired))

    def _blinds(self) -> str:
        small, big = self._blind_values()
        return f"{small} / {big}"

    def _blind_layout(self, active_mask: list[bool], small_blind: int, big_blind: int) -> tuple[int, ...]:
        """Rotate blinds over surviving seats, with heads-up button rules."""
        active = [index for index, is_active in enumerate(active_mask) if is_active]
        if len(active) < 2:
            return tuple([small_blind, big_blind, 0, 0, 0, 0])
        button_position = (self.hand_number - 1) % len(active)
        if self.snapshot.dealer_seat is not None:
            old_button = self.snapshot.dealer_seat
            button_position = next((i for i, seat in enumerate(active) if seat > old_button), 0)
            # On the transition to heads-up the big blind advances first.
            # If the button busted, just moving the button one place could
            # force the previous big blind to post it twice in succession.
            previous = [p.seat for p in self.snapshot.players if p.hole_cards]
            if len(active) == 2 and len(previous) > 2 and old_button in previous:
                old_big = previous[(previous.index(old_button) + 2) % len(previous)]
                next_big = next((i for i, seat in enumerate(active) if seat > old_big), 0)
                button_position = 1 - next_big
        small_index = active[(button_position + 1) % len(active)] if len(active) > 2 else active[button_position]
        big_index = active[(button_position + 2) % len(active)] if len(active) > 2 else active[(button_position + 1) % len(active)]
        layout = [0] * len(active_mask)
        layout[small_index] = small_blind
        layout[big_index] = big_blind
        return tuple(layout)

    def _decision_delay(self, player: FlyProfile) -> float:
        if self.config.decision_seconds <= 0:
            return 0.0
        target = DECISION_DELAY_SECONDS.get(player.id, self.config.decision_seconds)
        # Keep the test/slow-mode knob useful while preserving the cinematic
        # 1.5–4 second personality envelope at the production default.
        return max(0.0, target * (self.config.decision_seconds / 2.2))

    def _blind_values(self) -> tuple[int, int]:
        levels = [(10, 20), (15, 30), (25, 50), (40, 80), (60, 120), (100, 200), (150, 300), (250, 500)]
        return levels[min((self.hand_number - 1) // 6, len(levels) - 1)]

    @staticmethod
    def _street_for_board(board: list[str]) -> str:
        return {0: "preflop", 3: "flop", 4: "turn", 5: "river"}.get(len(board), "showdown")

    def _update_equity(self) -> None:
        in_hand = [p for p in self.snapshot.players if p.alive and p.status != "fold"]
        for player in in_hand:
            player.equity = estimate_equity(tuple(player.hole_cards), tuple(self.snapshot.board), len(in_hand) - 1)

    @staticmethod
    def _legal_action(preferred: str, legal: list[str]) -> str:
        if not isinstance(preferred, str):
            preferred = ""
        if preferred == "all-in":
            preferred = "raise"
        if preferred in legal:
            return preferred
        if preferred == "call" and "check" in legal:
            return "check"
        for fallback in ("check", "call", "fold"):
            if fallback in legal:
                return fallback
        return legal[0]

    def _features(self, player: FlyProfile) -> dict[str, float]:
        return {
            "LC10a": round(max(0.0, min(1.0, player.equity)), 2),
            "LPLC1": round(max(0.0, min(1.0, 1 - player.equity * 0.7)), 2),
            "LPLC2": round(max(0.0, min(1.0, player.activity)), 2),
            "LC4": round(max(0.0, min(1.0, player.activity * 0.8)), 2),
        }

    def _regions(self, activity: float) -> dict[str, float]:
        return {"sensory": round(activity * 0.75, 2), "central": round(activity * 0.94, 2), "drives": round(activity * 0.62, 2), "motor": round(activity, 2)}

    def _sample_spikes(self, activity: float) -> list[int]:
        return [self._rng.randrange(0, 166700) for _ in range(max(2, int(activity * 13)))]

    def _action_for(self, player: FlyProfile, street: str) -> str:
        # Development fallback is deterministic and threshold-based; it never
        # overrides a trained readout with a random personality coin flip.
        equity = player.equity
        if player.style == "tight-aggressive":
            return "raise" if equity > 0.52 else ("call" if equity > 0.31 else "fold")
        if player.style == "loose-aggressive":
            return "raise" if equity > 0.30 else ("call" if equity > 0.13 else "fold")
        if player.style == "short-stack pressure":
            return "all-in" if player.chips < 420 else ("raise" if equity > 0.34 else "call")
        if player.style == "trap-heavy":
            return "raise" if equity > 0.62 else ("call" if equity > 0.42 else "fold")
        if player.style == "high-variance":
            return "raise" if equity > 0.28 else ("call" if equity > 0.12 else "fold")
        return "raise" if equity > 0.58 else ("call" if equity > 0.27 else "fold")

    def _logits(self, action: str) -> dict[str, float]:
        base = {"fold": -0.1, "call": 0.18, "raise": 0.0, "all-in": 0.0}
        base[action] = 0.91
        return base

    def _thinking_line(self, player: FlyProfile, street: str) -> str:
        return announce_thinking(player.name, player.style, street, player.equity)

    def _action_line(self, player: FlyProfile, action: str) -> str:
        return announce_action(player.name, player.style, action, self.snapshot.street, player.equity, self.snapshot.pot)

    def _replay_slug(self) -> str:
        return f"{self.tournament_id}-{self.hand_id}"

    async def _emit(self, event_type: str, payload: dict) -> None:
        self.sequence += 1
        self.snapshot.sequence = self.sequence
        self.snapshot.updated_at = now_iso()
        if event_type == "simulation.stopped" or (event_type == "system.status" and payload.get("status") == "live"):
            payload = {**payload, "snapshot": self.snapshot.model_dump(mode="json")}
        event = EventEnvelope(tournament_id=self.tournament_id, hand_id=self.hand_id, sequence=self.sequence, type=event_type, payload=payload)
        self.recent_events.append(event)
        self.recent_events = self.recent_events[-self.config.replay_limit :]
        self.store.append(event)
        if event.type in {"hand.completed", "tournament.completed", "brain.reset"}:
            self.store.checkpoint(self.snapshot)
            if event.type in {"hand.completed", "tournament.completed"}:
                self._last_completed_snapshot = self.snapshot.model_copy(deep=True)
        for listener in tuple(self.listeners):
            try:
                await listener(event)
            except Exception:
                self.listeners.discard(listener)

    def metrics_snapshot(self) -> dict[str, object]:
        return {
            "tournamentId": self.tournament_id,
            "currentHand": self.hand_number,
            "handsCompleted": self.hands_completed,
            "decisions": self.decision_count,
            "brainFallbacks": self.brain_fallbacks,
            "replayUploadFailures": self.replay_upload_failures,
            "brainWorkerRestarts": self.brain_worker_restarts,
            "droppedTelemetry": self.dropped_telemetry,
            "websocketClients": self.connected_spectators,
            "eventSequence": self.sequence,
            "stepLatencyMs": round(self.step_latency_ms, 2),
            "brainSeeds": self.brain_seeds,
        }
