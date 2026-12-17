import assert from "node:assert/strict";
import { test } from "node:test";
import { ammoPath, renderer } from "../app/[lang]/tanks/draw.ts";
import { simulateSeries } from "../lib/tanks/engine.ts";
import { demoTanks } from "../lib/tanks/showcase.ts";

const plans = demoTanks.map(({ strategy }) => strategy);
const games = simulateSeries(plans, 763041874);
const cooldowns = [84, 69, 54, 54, 60];

test("v2 replays distinguish three occupied slots from zero remaining cooldown", () => {
  const hud = ammoPath(games[4], cooldowns);
  for (const { free, remaining } of [hud[2], hud[3]]) {
    for (const [tick, slots, wait] of [
      [0, 3, 35], [34, 3, 1], [35, 2, 54], [88, 2, 1], [89, 1, 54], [143, 0, 54],
      [196, 0, 1], [197, 0, 0], [273, 0, 0], [274, 1, 0], [275, 0, 54],
    ]) {
      assert.deepEqual([free[tick], remaining[tick]], [slots, wait], "tick " + tick);
    }
  }
});

test("shots are counted once by id, including after rebounds and start rotation", () => {
  for (const game of games) {
    const before = JSON.stringify(game);
    const hud = ammoPath(game, cooldowns);
    const hidden = ammoPath(game, []);
    for (const [i, { free, remaining }] of hud.entries()) {
      assert.equal(hidden[i].remaining, null);
      assert.deepEqual(hidden[i].free, free);
      let shots = 0;
      for (const [f, [, dots]] of game.frames.entries()) {
        assert.equal(free[f], 3 - dots.filter((b) => b[2] === i).length);
        if (f && remaining[f] > remaining[f - 1]) {
          shots++;
          assert.equal(remaining[f], cooldowns[i]);
        }
      }
      assert.equal(shots, game.shots[i]);
    }
    assert(JSON.stringify(game) === before);
  }
});

test("fractional seeks never reveal a future shot or show a timer for unknown private plans", (t) => {
  globalThis.window = { devicePixelRatio: 2 };
  t.after(() => { delete globalThis.window; });
  const clocks = [];
  const ctx = new Proxy({
    measureText: () => ({ width: 130 }),
    fillText(text) { if (/^\d\.\ds$/.test(text)) clocks.push(text); },
  }, { get: (obj, key) => obj[key] ?? (() => {}) });
  const cv = { clientWidth: 350, getContext: () => ctx };
  for (const portrait of [true, false]) {
    const scene = renderer(cv, games[4], demoTanks.map((b) => b.tank.name), portrait, portrait, [,,54]);
    scene.resize();
    for (const [time, expected] of [[0,"0.6s"],[274,"0.0s"],[275,"0.9s"],[34.99,"0.1s"],[35,"0.9s"],[197,"0.0s"]]) {
      clocks.length = 0;
      scene.draw(time, true);
      assert.deepEqual(clocks, [expected]);
    }
  }
});
