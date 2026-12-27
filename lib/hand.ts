import type { EventEnvelope, FlyPlayer, TableSnapshot } from "./types";

export const chips = (n: number) => n.toLocaleString("en-US");
export const folded = (p: FlyPlayer) => p.status === "fold" || p.status === "folded";
export const cardRank = (card: string) => card.slice(0, -1).replace("T", "10");
export const redSuit = (card: string) => /[♥♦]$/.test(card);

// Describe a hand already settled by PokerKit. Never use this to distribute chips.
export function madeHand(cards: string[]): string {
  if (cards.length !== 7) return "";
  const ranks = (list: string[]) => list.map(c => "23456789TJQKA".indexOf(c[0]) + 2);
  const straight = (values: number[]) => {
    const distinct = new Set(values);
    if (distinct.has(14)) distinct.add(1);
    return values.some(high => high >= 5 && [1, 2, 3, 4].every(d => distinct.has(high - d)));
  };
  for (const suit of "♣♦♥♠") {
    const suited = ranks(cards.filter(card => card.endsWith(suit)));
    if (suited.length >= 5) return straight(suited) ? "Straight flush" : "Flush";
  }
  const values = ranks(cards);
  const groups = Array.from(new Set(values), rank => values.filter(r => r === rank).length).sort((a,b) => b-a);
  if (groups[0] === 4) return "Four of a kind";
  if (groups[0] === 3 && groups[1] >= 2) return "Full house";
  if (straight(values)) return "Straight";
  if (groups[0] === 3) return "Three of a kind";
  if (groups[1] === 2) return "Two pair";
  if (groups[0] === 2) return "One pair";
  return "High card";
}

export const denominations = [500, 100, 25, 5, 1] as const;

// Keep change handy in a player's stack. A wager uses the fewest chips.
// The largest pile on the table is 12,000, or 24 purple chips.
export function chipStacks(value: number, change = false) {
  const piles: { denomination: number; count: number }[] = [];
  for (const denomination of denominations) {
    let count = Math.floor(value / denomination);
    if (change && denomination >= 25 && count > 1) count--;
    value -= count * denomination;
    while (count > 0) {
      piles.push({ denomination, count: Math.min(16, count) });
      count -= 16;
    }
  }
  return piles;
}

function mergePlayers(players: FlyPlayer[], data: unknown[] = []) {
  return players.map(player => {
    const row = data.find(entry => entry && typeof entry === "object" && "id" in entry && entry.id === player.id) as
      (Partial<FlyPlayer> & { cards?: string[] }) | undefined;
    if (!row) return player;
    return {
      ...player,
      chips: row.chips ?? player.chips,
      bet: row.bet ?? player.bet,
      alive: row.alive ?? player.alive,
      status: row.status ?? player.status,
      equity: row.equity ?? player.equity,
      hole_cards: row.cards ?? player.hole_cards,
    };
  });
}

export function actionText(player: FlyPlayer, action: string, amount: number, paid: number, facingBet: boolean) {
  const allIn = player.chips === 0 && paid > 0;
  switch (action) {
    case "call": return player.name + " calls" + (paid ? " " + chips(paid) : "") + (allIn ? " all in" : "");
    case "raise":
    case "all-in": return player.name + (allIn ? " goes all in for " : facingBet ? " raises to " : " bets ") + chips(amount);
    case "fold": return player.name + " folds";
    case "check": return player.name + " checks";
    default: return player.name + " · " + action;
  }
}

// Both the socket and the journal go through this reducer. A legacy journal
// stored pre-blind stacks on the deal and combined runout + payout in its
// final action. Reconstruct those transitions without changing the recording.
export function applyHandEvent(prev: TableSnapshot, event: EventEnvelope): TableSnapshot {
  const p = event.payload;
  const state = { ...prev, sequence: event.sequence, updated_at: event.serverTime };
  if (event.type === "hand.started" || event.type === "intermission") {
    const started = event.type === "hand.started";
    state.tournament_id = event.tournamentId;
    state.hand_id = event.handId;
    state.hand_number = started ? p.handNumber ?? prev.hand_number + 1 : 0;
    state.street = started ? "preflop" : "intermission";
    state.blinds = p.blinds ?? prev.blinds;
    state.dealer_seat = p.dealerSeat ?? null;
    state.board = [];
    state.pot = 0;
    state.payouts = {};
    state.pots = [];
    state.payoffs = [];
    state.current_actor = null;
    state.players = prev.players.map(player => ({ ...player, hole_cards: [], bet: 0, status: player.alive ? "watching" : "eliminated" }));
    state.last_event = started ? "New hand" : "Intermission";
  } else if (event.type === "cards.dealt") {
    state.players = mergePlayers(prev.players, p.players);
    state.pot = p.pot ?? 0;
    const active = state.players.filter(player => player.alive);
    if (active.length >= 2 && p.pot === undefined) {
      const button = (state.hand_number - 1) % active.length;
      state.dealer_seat = active[button].seat;
      state.blinds.split("/").forEach((value, i) => {
        const seat = active[(button + (active.length === 2 ? 0 : 1) + i) % active.length];
        const amount = Math.min(seat.chips, Number(value) || 0);
        state.pot += amount;
        state.players = state.players.map(player => player.id === seat.id
          ? { ...player, chips: player.chips - amount, bet: amount } : player);
      });
    }
    state.last_event = "Blinds posted";
  } else if (event.type === "actor.thinking") {
    state.current_actor = p.playerId ?? null;
    const actor = prev.players.find(player => player.id === p.playerId);
    state.last_event = (actor?.name ?? "Seat") + " to act";
    state.players = prev.players.map(player => player === actor ? { ...player, status: "thinking" } : player);
  } else if (event.type === "action.committed") {
    const actor = prev.players.find(player => player.id === p.playerId);
    if (!actor) return state;
    const action = p.action ?? "";
    const target = Math.max(...prev.players.map(player => player.bet ?? 0));
    const paid = p.paid ?? Math.max(0, Math.min(actor.chips, (action === "call" ? target
      : action === "raise" || action === "all-in" ? p.amount ?? 0 : 0) - (actor.bet ?? 0)));
    const after = { ...actor, status: action, chips: actor.chips - paid, bet: (actor.bet ?? 0) + paid };
    state.current_actor = actor.id;
    state.players = prev.players.map(player => player === actor ? after : player);
    state.pot = prev.pot + paid;
    if (p.pot !== 0 || p.paid !== undefined) {
      state.players = mergePlayers(state.players, p.players);
      state.pot = p.pot ?? state.pot;
    }
    state.last_event = actionText(after, action, p.amount ?? 0, paid, target > 0);
  } else if (event.type === "street.revealed" || event.type === "showdown.resolved") {
    const done = event.type === "showdown.resolved";
    state.board = p.board ?? prev.board;
    state.current_actor = null;
    state.pot = p.pot ?? prev.pot;
    state.street = done ? "showdown" : p.street as TableSnapshot["street"];
    state.players = mergePlayers(prev.players, p.players).map((player, i) => ({
      ...player, bet: 0, status: folded(prev.players[i]) ? "fold" : player.status,
    }));
    if (done) {
      // The early format reported profit as payout. The stack delta at
      // settlement is the chips pushed, including the winner's own stake.
      const awards: Record<string, number> = {};
      state.players.forEach((player, i) => {
        const received = player.chips - prev.players[i].chips;
        if (received > 0) awards[player.id] = received;
      });
      const payouts = p.pots && p.payouts ? p.payouts : awards;
      state.payouts = payouts;
      state.pots = p.pots ?? [payouts];
      state.payoffs = p.payoffs;
      const winners = state.players.filter(player => payouts[player.id]);
      state.last_event = winners.length > 1
        ? (state.pots.length > 1 ? "Multiple pots awarded" : winners.length + "-way split")
        : winners.length ? winners[0].name + " wins " + chips(payouts[winners[0].id]) : "Pot settled";
    } else {
      state.last_event = "The " + state.street;
    }
  }
  return state;
}

export type HandFrame = { snapshot: TableSnapshot; event: EventEnvelope; delay: number };

export function replayFrames(base: TableSnapshot, events: EventEnvelope[]): HandFrame[] {
  const frames: HandFrame[] = [];
  let state: TableSnapshot = {
    ...base, board: [], street: "intermission", pot: 0, current_actor: null, payouts: {}, dealer_seat: null,
    players: base.players.map(p => ({ ...p, chips: 0, bet: 0, alive: true, hole_cards: [], activity: 0, equity: 0, status: "watching" })),
  };
  for (const [index, event] of events.entries()) {
    if (!["hand.started", "cards.dealt", "actor.thinking", "action.committed", "street.revealed", "showdown.resolved"].includes(event.type)) continue;
    state = applyHandEvent(state, event);
    if (event.type === "hand.started") continue;
    const thinking = event.type === "actor.thinking";
    const delta = thinking ? Date.parse(events[index + 1]?.serverTime) - Date.parse(event.serverTime) : 0;
    const delay = thinking ? Math.min(4000, Math.max(650, delta || 1000)) : event.type === "action.committed" ? 990 : 1700;
    frames.push({ snapshot: state, event, delay });
    if (event.type !== "action.committed" || events[index + 1]?.type === "street.revealed") continue;
    const board = event.payload.board ?? [];
    // Some recordings jump from preflop straight to a completed board.
    // Use a journal street event when present, otherwise fan out its prefix.
    if (board.length <= state.board.length) continue;
    const next = events.slice(index + 1).find(e => ["street.revealed", "actor.thinking", "showdown.resolved"].includes(e.type));
    if (next?.type === "street.revealed") continue;
    for (const [count, street] of [[3, "flop"], [4, "turn"], [5, "river"]] as const) {
      if (count > state.board.length && count <= board.length) {
        const reveal = { ...event, type: "street.revealed", payload: { board: board.slice(0, count), street } };
        state = applyHandEvent(state, reveal);
        frames.push({ snapshot: state, event: reveal, delay: 1750 });
      }
    }
  }
  return frames;
}
