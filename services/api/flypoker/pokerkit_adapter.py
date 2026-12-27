from __future__ import annotations

"""Map physical seats to PokerKit positions for both live and development hands."""

import random
from dataclasses import dataclass

from pokerkit import Automation, ChipsPushing, HoleDealing, NoLimitTexasHoldem


AUTOMATIONS = (
    Automation.ANTE_POSTING,
    Automation.BET_COLLECTION,
    Automation.BLIND_OR_STRADDLE_POSTING,
    Automation.CARD_BURNING,
    Automation.HOLE_DEALING,
    Automation.BOARD_DEALING,
    Automation.HOLE_CARDS_SHOWING_OR_MUCKING,
    Automation.HAND_KILLING,
    Automation.CHIPS_PUSHING,
    Automation.CHIPS_PULLING,
)


@dataclass
class PokerKitTable:
    starting_stack: int | list[int] = 2000
    small_blind: int = 10
    big_blind: int = 20
    deck_seed: int | None = None
    blind_layout: tuple[int, ...] | None = None
    # PokerKit positions run clockwise from the seat left of the button.
    # The broadcast and the six neural lanes use permanent physical seats.
    seats: tuple[int, ...] = tuple(range(6))

    def __post_init__(self) -> None:
        # PokerKit shuffles from Python's module-level RNG.  Isolate and seed
        # that shuffle so the persisted hand seed is sufficient to recreate
        # the exact deal without perturbing the engine's other RNG streams.
        rng_state = random.getstate()
        try:
            if self.deck_seed is not None:
                random.seed(self.deck_seed)
            raw_blinds = self.blind_layout or (self.small_blind, self.big_blind)
            stacks = self.starting_stack
            if isinstance(stacks, list):
                stacks = [stacks[seat] for seat in self.seats]
            self.state = NoLimitTexasHoldem.create_state(
                AUTOMATIONS,
                False,
                0,
                raw_blinds,
                self.big_blind,
                stacks,
                len(self.seats),
            )
        finally:
            random.setstate(rng_state)

    @property
    def actor_index(self) -> int | None:
        actor = self.state.actor_index
        return self.seats[actor] if actor is not None else None

    def by_seat(self, values) -> list[int]:
        result = [0] * 6
        for seat, value in zip(self.seats, values, strict=True):
            result[seat] = int(value)
        return result

    @property
    def awards(self) -> list[list[int]]:
        """Actual chips pushed per pot, excluding uncalled chips returned."""
        return [self.by_seat(op.amounts) for op in self.state.operations if isinstance(op, ChipsPushing)]

    @property
    def board(self) -> list[str]:
        cards = []
        for board in self.state.board_cards:
            cards.extend(board if isinstance(board, (list, tuple)) else [board])
        return [card_label(card) for card in cards]

    @property
    def hole_cards(self) -> list[list[str]]:
        # A blind can put the final caller all in. PokerKit may have already
        # mucked the losing hand by the time create_state returns.
        hands: list[list[str]] = [[] for _ in range(6)]
        for op in self.state.operations:
            if isinstance(op, HoleDealing):
                hands[self.seats[op.player_index]].extend(map(card_label, op.cards))
        return hands

    @property
    def stacks(self) -> list[int]:
        return self.by_seat(self.state.stacks)

    def legal_actions(self) -> list[str]:
        actions: list[str] = []
        if self.state.can_fold():
            actions.append("fold")
        if self.state.can_check_or_call():
            actions.append("check" if self.state.checking_or_calling_amount == 0 else "call")
        if self.state.can_complete_bet_or_raise_to():
            actions.append("raise")
        return actions

    def apply(self, action: str, amount: int | None = None) -> None:
        if action == "fold":
            self.state.fold()
        elif action in {"check", "call"}:
            self.state.check_or_call()
        elif action in {"raise", "all-in"}:
            target = amount or self.state.pot_completion_betting_or_raising_to_amount
            self.state.complete_bet_or_raise_to(target)
        else:
            raise ValueError(f"unsupported action: {action}")


def card_label(card) -> str:
    """Convert PokerKit cards into the compact labels used by the web client."""
    suits = {"s": "♠", "h": "♥", "d": "♦", "c": "♣"}
    return f"{card.rank.value}{suits.get(str(card.suit.value).lower(), str(card.suit.value))}"
