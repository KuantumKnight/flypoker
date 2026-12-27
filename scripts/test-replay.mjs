// node --experimental-strip-types --test scripts/test-replay.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { chipStacks, replayFrames, madeHand } from "../lib/hand.ts";
import { recordings } from "../lib/recordings.ts";

test("every chip amount up to the total in play is exact", () => {
  for (const change of [true, false]) {
    for (let n = 0; n <= 12000; n++) {
      const stacks = chipStacks(n, change);
      assert.ok(stacks.every(s => s.count > 0 && s.count <= 16));
      assert.ok(stacks.length <= 6);
      assert.equal(stacks.reduce((v, s) => v + s.denomination*s.count, 0), n);
    }
  }
});

for (const slug of recordings) {
  test(slug + " preserves every chip, street, and final stack", async () => {
    const raw = await readFile(new URL("../public/replays/" + slug + ".json", import.meta.url), "utf8");
    const replay = JSON.parse(raw);
    const frames = replayFrames(replay.snapshot, replay.events);
    assert.equal(replay.provenance.brain_fallbacks, 0);
    assert.equal(replay.provenance.flybrain_telemetry_events, frames.filter(f => f.event.type === "action.committed").length);
    const checkpoints = frames.map(frame => frame.snapshot);
    assert.equal(checkpoints[0].pot, 30);
    assert.deepEqual(checkpoints[0].players.map(p => p.chips), [2000, 1990, 1980, 2000, 2000, 2000]);
    for (const s of checkpoints) {
      assert.equal(s.players.reduce((n, p) => n + p.chips, s.pot), 12000);
      assert.ok(s.players.reduce((n, p) => n + p.bet, 0) <= s.pot);
      assert.equal(new Set([...s.board, ...s.players.flatMap(p => p.hole_cards)]).size, 12 + s.board.length);
      if (s.street === "preflop") assert.deepEqual(s.board, []);
      if (s.street !== "showdown") assert.deepEqual(s.payouts, {});
    }
    const final = checkpoints.at(-1);
    assert.deepEqual([...new Set(checkpoints.map(s => s.board.length))], [0,3,4,5]);
    assert.deepEqual(final.players.map(p => p.chips), replay.snapshot.players.map(p => p.chips));
    assert.equal(final.pot, 0);
    assert.equal(Object.values(final.payouts).reduce((a,b) => a+b), checkpoints.at(-2).pot);
    assert.deepEqual(final.payouts, replay.snapshot.payouts ?? { vesper: 12000 });
    if (slug === "hand-1729") assert.deepEqual(final.payouts, { vesper: 4000, sugar: 4000, hex: 4000 });
    if (slug === "featured") {
      assert.equal(checkpoints[2].last_event, "Velvet calls 20");
      assert.equal(madeHand([...final.players[0].hole_cards, ...final.board]), "Two pair");
    }
    assert.equal(JSON.stringify(replay), JSON.stringify(JSON.parse(raw)));
  });
}

test("showdown captions distinguish wheels, double trips and three pair", () => {
  assert.equal(madeHand(["A♠","2♣","3♠","4♥","5♣","2♥","K♦"]), "Straight");
  assert.equal(madeHand(["Q♦","Q♣","Q♥","5♦","5♣","5♥","6♥"]), "Full house");
  assert.equal(madeHand(["Q♦","Q♣","T♥","T♦","5♣","5♥","6♥"]), "Two pair");
});
