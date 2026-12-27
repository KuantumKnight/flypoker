"""Seat-local Monte Carlo estimates. PokerKit remains the settlement authority."""

from collections import Counter
from functools import lru_cache
import random

DECK = tuple(rank + suit for suit in "♠♥♦♣" for rank in "23456789TJQKA")
# Suit blocks of 13, ranks from deuce (0) to ace (12).
INDEX = {card: index for index, card in enumerate(DECK)}


def _straight(ranks: list[int]) -> int:
    if ranks[0] == 12:
        ranks = [*ranks, -1]  # An ace can also play below a deuce.
    return next((a for a, b in zip(ranks, ranks[4:]) if a - b == 4), -1)


def _strength(cards: list[int]) -> tuple[int, ...]:
    """Order a seven-card sample without enumerating 21 five-card subsets."""
    counts = Counter(card % 13 for card in cards)
    ranks = sorted(counts, reverse=True)
    flush = next((s for s in range(4) if sum(c // 13 == s for c in cards) >= 5), None)
    if flush is not None:
        suited = sorted((c % 13 for c in cards if c // 13 == flush), reverse=True)
        straight = _straight(suited)
        # Five suited cards leave at most two off-suit cards.
        return (8, straight) if straight >= 0 else (5, *suited[:5])
    groups = sorted(ranks, key=counts.get, reverse=True)
    first, second = groups[:2]
    if counts[first] == 4:
        return (7, first, max(groups[1:]))
    if counts[first] == 3 and counts[second] >= 2:
        return (6, first, second)
    straight = _straight(ranks)
    if straight >= 0:
        return (4, straight)
    if counts[first] == 3:
        return (3, *groups[:3])
    if counts[second] == 2:
        return (2, first, second, max(groups[2:]))
    if counts[first] == 2:
        return (1, *groups[:4])
    return (0, *ranks[:5])


@lru_cache(maxsize=2048)
def estimate_equity(hole: tuple[str, ...], board: tuple[str, ...], opponents: int, samples: int = 256) -> float:
    """Expected share against uniform unknown hands, including fractional ties.

    The sampling stream depends solely on the observing seat's information.
    It never sees the shuffle seed, opponent cards, or the future board.
    """
    if not hole:
        return 0.0
    if opponents == 0:
        return 1.0
    rng = random.Random("".join(hole + board) + str(opponents))
    known = [INDEX[c] for c in hole + board]
    remaining = [i for i in range(52) if i not in known]
    missing = 5 - len(board)
    equity = 0.0
    for _ in range(samples):
        draw = rng.sample(remaining, missing + opponents * 2)
        shared = known[2:] + draw[:missing]
        hero = _strength(known[:2] + shared)
        ties = 1
        for i in range(missing, len(draw), 2):
            other = _strength(shared + draw[i:i+2])
            if other > hero:
                break
            if other == hero:
                ties += 1
        else:
            equity += 1 / ties
    return round(equity / samples, 4)
