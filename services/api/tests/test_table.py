import random

import pytest
from pokerkit import StandardHighHand

from flypoker.engine import LiveEngine, EngineConfig
from flypoker.equity import DECK, _strength, estimate_equity
from flypoker.pokerkit_adapter import PokerKitTable
from flypoker.storage import EventStore


def make_engine(tmp_path):
    return LiveEngine(EngineConfig(decision_seconds=0, intermission_seconds=0), store=EventStore(tmp_path / "table.db"))


@pytest.mark.asyncio
async def test_replay_stays_with_the_original_tournament(tmp_path, monkeypatch):
    from flypoker import main

    engine = make_engine(tmp_path)
    monkeypatch.setattr(main, "engine", engine)
    engine._action_for = lambda player, street: "all-in"
    await engine._play_hand()
    original = engine.snapshot.model_dump(mode="json")
    slug = f"{engine.tournament_id}-{engine.snapshot.hand_id}"
    engine.tournament_id = "next-tournament"
    engine.snapshot = engine._initial_snapshot()
    replay = await main.replay(slug)
    assert replay["events"][-1]["type"] == "hand.completed"
    for key in ("tournament_id", "hand_id", "board", "pot", "payouts", "pots", "payoffs", "dealer_seat"):
        assert replay["snapshot"][key] == original[key]
    for player, expected in zip(replay["snapshot"]["players"], original["players"]):
        assert (player["chips"], player["hole_cards"]) == (expected["chips"], expected["hole_cards"])


def test_equity_order_matches_pokerkit():
    rng = random.Random(429)
    results = []
    for _ in range(800):
        cards = rng.sample(range(52), 7)
        labels = "".join(DECK[i] for i in cards).translate(str.maketrans("♠♥♦♣", "shdc"))
        results.append((_strength(cards), StandardHighHand.from_game(labels).entry.index))
    ordered = sorted(results)
    for left, right in zip(ordered, ordered[1:]):
        assert left[1] <= right[1]
        assert (left[0] == right[0]) == (left[1] == right[1])


def test_equity_uses_public_information_and_counts_ties():
    assert estimate_equity(("2♥", "3♦"), ("T♣", "J♣", "Q♣", "K♣", "A♣"), 3) == .25
    assert estimate_equity(("K♠", "A♠"), ("T♠", "J♠", "Q♠"), 5) == 1
    assert estimate_equity(("A♠", "A♣"), (), 5) < estimate_equity(("A♠", "A♣"), (), 1)


@pytest.mark.asyncio
async def test_six_way_runout_and_conservation(tmp_path):
    engine = make_engine(tmp_path)
    engine._action_for = lambda player, street: "all-in"
    await engine._play_hand()
    events = engine.recent_events
    deal = next(e.payload for e in events if e.type == "cards.dealt")
    assert [p["bet"] for p in deal["players"]] == [0, 10, 20, 0, 0, 0]
    assert [p["chips"] for p in deal["players"]] == [2000, 1990, 1980, 2000, 2000, 2000]
    actions = [e.payload for e in events if e.type == "action.committed"]
    assert actions[-1]["action"] == "call" and actions[-1]["paid"] == 1980
    assert actions[-1]["pot"] == 12000 and not actions[-1]["board"]
    reveals = [e.payload for e in events if e.type == "street.revealed"]
    assert [len(e["board"]) for e in reveals] == [3, 4, 5]
    for event in events:
        if "players" in event.payload:
            assert sum(p["chips"] for p in event.payload["players"]) + event.payload["pot"] == 12000
    assert sum(engine.snapshot.payouts.values()) == 12000
    assert engine.snapshot.pot == 0


@pytest.mark.asyncio
async def test_sparse_heads_up_button_and_folds(tmp_path):
    engine = make_engine(tmp_path)
    for p in engine.snapshot.players:
        p.chips = 600 if p.seat in (1, 4) else 0
    engine._action_for = lambda player, street: "call"
    await engine._play_hand()
    assert engine.snapshot.dealer_seat == 1
    actions = [e.payload for e in engine.recent_events if e.type == "action.committed"]
    assert [(e["playerId"], e["action"]) for e in actions[:4]] == [
        ("sugar", "call"), ("static", "check"), ("static", "check"), ("sugar", "check")]
    assert [len(p.hole_cards) for p in engine.snapshot.players] == [0, 2, 0, 0, 2, 0]
    engine._action_for = lambda player, street: "fold"
    await engine._play_hand()
    assert engine.snapshot.dealer_seat == 4
    assert engine.snapshot.board == []
    assert sum(p.chips for p in engine.snapshot.players) == 1200


def test_busted_button_does_not_force_the_same_big_blind_twice(tmp_path):
    engine = make_engine(tmp_path)
    engine.snapshot.dealer_seat = 0
    for player in engine.snapshot.players[:3]:
        player.hole_cards = ["A♣", "K♦"]
    assert engine._blind_layout([False, True, True, False, False, False], 10, 20) == (0, 20, 10, 0, 0, 0)


def test_pot_size_includes_the_call_and_chips_already_posted():
    table = PokerKitTable(deck_seed=1)
    assert LiveEngine._sizing_target(table, "pot") == 70
    for _ in range(4):
        table.apply("call")
    assert table.actor_index == 0
    assert LiveEngine._sizing_target(table, "pot") == 140


@pytest.mark.asyncio
async def test_side_pot_excludes_uncalled_chips(tmp_path):
    engine = make_engine(tmp_path)
    for p, value in zip(engine.snapshot.players, [200, 100, 50, 0, 0, 0]):
        p.chips = value
    engine._action_for = lambda player, street: "all-in"
    await engine._play_hand()
    result = next(e.payload for e in engine.recent_events if e.type == "showdown.resolved")
    assert sorted(sum(pot.values()) for pot in result["pots"]) == [100, 150]
    assert sum(result["payouts"].values()) == 250
    assert sum(result["payoffs"]) == 0
    assert sum(p.chips for p in engine.snapshot.players) == 350


@pytest.mark.asyncio
async def test_blind_only_runout_keeps_both_hole_cards(tmp_path):
    engine = make_engine(tmp_path)
    for p, value in zip(engine.snapshot.players, [5, 10, 0, 0, 0, 0]):
        p.chips = value
    await engine._play_hand()
    assert len(engine.snapshot.board) == 5
    assert all(len(p.hole_cards) == 2 for p in engine.snapshot.players[:2])
    assert sum(engine.snapshot.payouts.values()) == 10
