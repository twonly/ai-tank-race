import assert from "node:assert/strict";
import { test } from "node:test";
import { movementStory, observedStyle, sampleAt } from "../lib/tanks/story.ts";
import { simulateSeries } from "../lib/tanks/engine.ts";
import { demoTanks } from "../lib/tanks/showcase.ts";
import { movementPresets } from "../lib/tanks/movement.ts";

function duel(a, b, walls = []) {
  return {
    frames: Array.from({ length: 301 }, (_, k) => [
      [
        [a(k), 100, 0, 1],
        [b(k), 100, 0, 1],
      ],
      [],
    ]),
    walls,
    winner: null,
    reason: "timeout",
    shots: [0, 0],
  };
}
test("paths credit motion to the mover and ignore a stationary neighbour", () => {
  const story = movementStory(
    duel(
      () => 150,
      (t) => 570 - t,
    ),
  );
  const [still, closer] = story.samples.at(-1).cars;
  assert.equal(still.travel, 0);
  assert.equal(still.closing, 0);
  assert.equal(observedStyle(still), "still");
  assert(closer.closing > 4);
  assert(!story.beats.some((b) => b.kind === "hold" || b.kind === "chase"));
  assert.equal(story.beats.at(-1).kind, "draw");
});
test("two cars moving together can give chase without a change in the gap", () => {
  const game = duel(
    (t) => 100 + t * 1.6,
    (t) => 300 + t * 1.6,
  );
  const result = movementStory(game);
  assert.equal(observedStyle(result.samples.at(-1).cars[0]), "chase");
  assert.deepEqual(result.beats.find((e) => e.kind === "chase").seats, [0, 1]);
  assert.equal(result.samples.at(-1).cars[1].following, 0);
  const behind = movementStory(
    duel(
      (t) => 100 + t * 0.9,
      (t) => 460 + t * 0.9,
      [[380, 0, 10, 400]],
    ),
  );
  assert(!behind.beats.some((e) => e.kind === "chase" || e.kind === "meet"));
  assert.equal(behind.samples.at(-1).cars[0].closing, 0);
});
test("the exhibition rotates all three starts and never changes the archived Sol", () => {
  const original = JSON.stringify(demoTanks[1]);
  const games = simulateSeries(
    movementPresets.map((p) => ({ ...demoTanks[1].strategy, ...p })),
    30,
  );
  assert.deepEqual(
    games.map((g) => g.winner),
    [1, 0, 2],
  );
  assert.equal(JSON.stringify(demoTanks[1]), original);
  for (const game of games) {
    const story = movementStory(game);
    const end = game.frames.length - 1;
    for (let frame = 0; frame <= end; frame += 7) {
      const index = sampleAt(story, frame);
      assert(story.samples[index].frame <= frame);
      assert(index === story.samples.length - 1 || frame < story.samples[index + 1].frame);
    }
    for (const b of story.beats) assert(b.start >= 0 && b.start <= b.frame && b.frame <= end);
    assert.equal(story.beats.at(-1).frame, end);
    assert.deepEqual(story.beats.at(-1).seats, [game.winner]);
    assert.equal(story.samples.at(-1).cars[game.winner].seconds, end / 60);
    for (let i = 0; i < 3; i++) {
      const last = story.tracks[i].at(-1);
      assert.deepEqual(last, game.frames.at(-1)[0][i].slice(0, 2).map(Math.round));
    }
  }
});
test("no outcome is needed to compute movement, even for a brief double exit", () => {
  const game = duel(
    () => 50,
    () => 110,
  );
  game.frames = game.frames.slice(0, 8);
  game.frames.at(-1)[0].forEach((v) => (v[3] = 0));
  game.reason = "double";
  const story = movementStory(game);
  assert.equal(story.samples.at(-1).frame, 7);
  assert.equal(observedStyle(story.samples.at(-1).cars[1]), "short");
  assert.equal(story.beats.at(-1).kind, "draw");
});
