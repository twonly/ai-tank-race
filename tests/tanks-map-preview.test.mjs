import { test } from "node:test";
import assert from "node:assert/strict";
import { createHumanGame, previewMap, simulateSeries } from "../lib/tanks/engine.ts";
import { maxPlayers } from "../lib/tanks/types.ts";
import { presets } from "../lib/tanks/strategy.ts";

test("the preview matches the opening frame of a human match at every table size", () => {
  for (const seed of [0, 30, 2147483647]) {
    for (let count = 2; count <= maxPlayers; count++) {
      const rivals = Array(count - 1).fill(presets[0]);
      const { walls, frames } = createHumanGame(rivals, seed, 0, "frenzy").game;
      assert.deepEqual(previewMap(seed, count), { walls, frames });
    }
  }
});

test("a strategy series opens on the previewed map with the same seat order", () => {
  for (const [seed, count] of [[0, 2], [30, 4], [2147483647, 5]]) {
    const preview = previewMap(seed, count);
    const [first] = simulateSeries(Array(count).fill(presets[0]), seed);
    assert.deepEqual(preview, { walls: first.walls, frames: [first.frames[0]] });
  }
});

test("invalid seeds or player counts cannot silently select a different map", () => {
  for (const seed of [-1, 2147483648, 0.5, NaN, Infinity, "30"]) {
    assert.throws(() => previewMap(seed, 2), RangeError);
  }
  for (const count of [1, maxPlayers + 1, 2.5, NaN, Infinity, "4"]) {
    assert.throws(() => previewMap(30, count), RangeError);
  }
});
