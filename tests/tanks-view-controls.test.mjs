import assert from "node:assert/strict";
import { test } from "node:test";
import { viewControls } from "../lib/tanks/view-controls.ts";
import { createHumanGame } from "../lib/tanks/engine.ts";
import { presets } from "../lib/tanks/strategy.ts";

test("motion lights rotate with the screen, distinguish left and right, and do not predict future events", () => {
  const frames = Array.from({ length: 10 }, (_, i) => [
    [[200 + i, 200 - i, i === 0 ? 3.13 : -3.13, i < 9 ? 1 : 0]],
    i < 2 ? [] : [[200, 200, 0, 5]],
  ]);
  const game = { frames };
  const diagonal = viewControls(game, 1, 0, false);
  assert(diagonal.right && diagonal.up && diagonal.cw);
  assert(!diagonal.ccw && !diagonal.fire);
  const rotated = viewControls(game, 2, 0, true);
  assert(rotated.right && rotated.down && rotated.fire);
  assert(viewControls(game, 7, 0, false).fire);
  assert(!viewControls(game, 8, 0, false).fire);
  assert(!viewControls(game, 9, 0, false).right);
  assert.deepEqual(viewControls(game, 1, 0, false), diagonal);
});

test("a local player input lights even before the opening delay, without creating a fake shot in the replay", () => {
  const round = createHumanGame([presets[0]], 30);
  round.step({ x: 0, y: -1, turn: -1, autoAim: false, fire: true });
  const sample = viewControls(round.game, 1, 0, true);
  assert(sample.right && sample.ccw && sample.fire);
  assert(!viewControls(structuredClone(round.game), 1, 0, true).fire);
  assert(!viewControls(round.game, 0, 0, true).fire);
});
