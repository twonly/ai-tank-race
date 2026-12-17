import assert from "node:assert/strict";
import { test } from "node:test";
import { simulateSeries } from "../lib/tanks/engine.ts";
import { reviewGame } from "../lib/tanks/review.ts";
import { demoTanks } from "../lib/tanks/showcase.ts";

const frame = (alive, owners = [], x = 0, turn = 0) => [
  alive.map((a, i) => [i ? 100 * i : x, 12345, turn, a]),
  owners.map((seat, i) => [12345, 54321, seat, i]),
];

test("only count full slots and movement while alive; earlier exits don't inherit the final event", () => {
  const game = {
    frames: Array.from({ length: 241 }, (_, f) => {
      const alive = [Number(f < 120), Number(f < 240), 1];
      const full = (f >= 36 && f < 48) || f >= 90;
      const owners = full ? [0, 0, 0] : f >= 35 ? [0] : [];
      return frame(alive, [...owners, 1, 1, 1], Math.min(30, f), f / 60);
    }),
    shots: [4, 3, 0], winner: 2, reason: "self",
  };
  const report = reviewGame(game, 0);
  assert.deepEqual(report, {
    players: 3, result: "loss", durationSec: 4, survivalSec: 2,
    shots: 4, movingPct: 25, fullSlotsSec: 0.7, longestFullSec: 0.5, rivalsLeft: 2,
    events: [
      { kind: "firstShot", frame: 35, sec: 0.58 },
      { kind: "fullSlots", frame: 90, sec: 1.5 },
      { kind: "eliminated", frame: 120, sec: 2 },
      { kind: "end", frame: 240, sec: 4 },
    ],
  });
  const winner = reviewGame(game, 2);
  assert.equal(winner.result, "win");
  assert.equal(winner.movingPct, 0, "Rotation alone is not movement");
  assert.equal(winner.rivalsLeft, 0);
  assert.deepEqual(winner.events, [
    { kind: "duel", frame: 120, sec: 2 },
    { kind: "end", frame: 240, sec: 4 },
  ]);
});

test("a draw can include an eliminated seat, and terminal frames add no seconds", () => {
  const bothOut = { frames: [frame([1, 1]), frame([0, 0])], shots: [0, 0], winner: null, reason: "double" };
  const draw = reviewGame(bothOut, 1);
  assert.equal(draw.result, "draw");
  assert.equal(draw.rivalsLeft, 0);
  assert.deepEqual(draw.events, [{ kind: "eliminated", frame: 1, sec: 0.02 }]);
  const timeout = {
    frames: [...Array(3600).fill(frame([1, 1, 1])), frame([1, 1, 0], [0, 0, 0])],
    winner: null, reason: "timeout", shots: [3, 0, 0],
  };
  const survivor = reviewGame(timeout, 0);
  assert.equal(survivor.survivalSec, 60);
  assert.equal(survivor.fullSlotsSec, 0);
  assert.equal(survivor.rivalsLeft, 1);
  assert.deepEqual(survivor.events.map((e) => e.kind), ["firstShot", "end"]);
});

test("selected game and seat reproduce the showcase replay without exposing identities, coordinates or settings", () => {
  const games = simulateSeries(demoTanks.map((tank) => tank.strategy), 763041874);
  const game = games[4];
  const before = JSON.stringify(game);
  const report = reviewGame(game, 3);
  assert.equal(report.longestFullSec, 2.18);
  assert.deepEqual(report.events.map((e) => [e.kind, e.frame]), [
    ["firstShot", 35], ["fullSlots", 143], ["duel", 612], ["eliminated", 739],
  ]);
  assert.notDeepEqual(report, reviewGame(games[0], 3));
  assert.notDeepEqual(report, reviewGame(game, 2));
  assert.equal(JSON.stringify(game), before);
  const extra = { id: "secret", name: "secret", strategy: demoTanks[3].strategy, token: "secret" };
  assert.deepEqual(reviewGame({ ...game, ...extra }, 3), report);
  for (const g of games) {
    for (const [seat, shots] of g.shots.entries()) {
      const review = reviewGame(g, seat);
      assert.equal(review.shots, shots);
      assert(review.events.length <= 5);
      assert(review.longestFullSec <= review.fullSlotsSec && review.fullSlotsSec <= review.survivalSec);
      assert(review.survivalSec <= review.durationSec);
      assert(review.events.every((e) => g.frames[e.frame] && e.sec === Math.round((100 * e.frame) / 60) / 100));
      assert.doesNotMatch(JSON.stringify(review), /"id"|"name"|"seat"|"strategy"|"walls"|"frames"|"reason"|"token"/);
      assert(Buffer.byteLength(JSON.stringify(review)) < 600);
    }
  }
});

test("invalid seats or missing frames cannot fall back to another tank", () => {
  const game = { frames: [frame([1, 1])], shots: [0, 0], winner: null };
  for (const seat of [-1, 0.5, 2, NaN]) assert.throws(() => reviewGame(game, seat), RangeError);
  assert.throws(() => reviewGame({ ...game, frames: [] }, 0), RangeError);
});

test("one-game model request and feedback are allowlisted, omit identities and never invent recommendations",async () => {
  const { reviewPrompt, parseGameAdvice } = await import("../lib/tanks/coach.ts");
  const { presets } = await import("../lib/tanks/strategy.ts");
  const { simulateSeries } = await import("../lib/tanks/engine.ts");
  const report = reviewGame(simulateSeries(presets.slice(0, 2), 77)[1], 0);
  const focus = { game: 2, report: { ...report, id:"private", frames:["private"], events:report.events.map(e=>({...e,secret:"private"})) } };
  for (const en of [true, false]) {
    for (const plan of [presets[0], undefined]) {
      const text = reviewPrompt(focus, en, plan);
      const input = JSON.parse(text.split("\n").at(-1));
      assert.equal(input.selectedGame.game, 2);
      assert.equal(input.selectedGame.shots, report.shots);
      assert.deepEqual(input.strategy, plan);
      assert.doesNotMatch(text, /private|"frames"|"id"|secret/);
      assert(Buffer.byteLength(text) < 8192);
    }
  }
  for (const raw of ['{}','{"observation":"x","suggestion":"missing check"}','null','bad']) {
    assert.throws(() => parseGameAdvice(raw));
  }
  const response = {observation:"3 shots", suggestion:"Compare route preferences", check:"Test on new maps"};
  assert.deepEqual(parseGameAdvice("```json\n"+JSON.stringify({...response,other:"ignore"})+"\n```"),response);
});
