import assert from "node:assert/strict";
import { test } from "node:test";
import { ammoPath, liveRenderer, renderer } from "../app/[lang]/tanks/draw.ts";
import { simulateSeries } from "../lib/tanks/engine.ts";
import { demoTanks } from "../lib/tanks/showcase.ts";

function trace(width = 800) {
  const ops = [];
  const ctx = new Proxy({
    measureText: text => ({ width: text.length * 12 }),
  }, {
    get(obj, key) {
      return obj[key] ?? ((...args) => {
        for (const arg of args) if (typeof arg === "number") assert(Number.isFinite(arg), String(key));
        ops.push([key, ...args]);
      });
    },
  });
  const canvas = { clientWidth: width, getContext: () => ctx };
  function paint(scene, ...args) {
    ops.length = 0;
    scene.draw(...args);
    return ops.slice();
  }
  return { canvas, paint };
}

const clocks = ops => ops.filter(([op, value]) => op === "fillText" && /^\d\.\ds$/.test(value)).map(o => o[1]);
const markers = ops => ops.filter(([op, , , r, a, b]) => op === "arc" && r === 27 && b - a < Math.PI / 2);
const fakeWindow = t => {
  globalThis.window = { devicePixelRatio: 2 };
  t.after(() => { delete globalThis.window; });
};

const models = demoTanks.map(t => t.tank.name);
const delays = [84, 69, 54, 54, 60];
const game = simulateSeries(demoTanks.map(t => t.strategy), 763041874)[4];

test("a live map joins midway or skips paints without losing history or changing clocks", t => {
  fakeWindow(t);
  const expected = ammoPath(game, delays);
  const snapshot = JSON.stringify(game);
  for (const portrait of [false, true]) {
    const partial = { ...game, frames: [game.frames[0]] };
    const { canvas, paint } = trace(portrait ? 360 : 920);
    const make = () => liveRenderer(canvas, partial, models, portrait, portrait, delays);
    const scene = make();
    scene.resize();
    const last = game.frames.length - 1;
    const death = game.frames.findIndex(([cars]) => !cars[0][3]);
    const checkpoints = new Set([0, 34, 35, 36, 89, 143, 197, 273, 274, 275, death, last]);
    for (let f = 0; f <= last; f++) {
      if (f) partial.frames.push(game.frames[f]);
      if (!checkpoints.has(f)) continue;
      const ops = paint(scene);
      const [cars] = game.frames[f];
      assert.deepEqual(clocks(ops), expected.flatMap(({ remaining }, i) =>
        cars[i][3] ? [(Math.ceil(remaining[f] / 6) / 10).toFixed(1) + "s"] : []));
      assert.deepEqual(ops.filter(o => o[0] === "scale"), [["scale", 1, 1]]);
      const rings = markers(ops);
      assert.equal(rings.length, cars[0][3] ? 4 : 0);
      for (const [, x, y] of rings) assert.deepEqual([x, y], cars[0].slice(0, 2));
      assert.deepEqual(paint(scene), ops, "a second paint of the same tick must be inert");
      const joined = make();
      joined.resize();
      assert.deepEqual(paint(joined), ops, "joining at tick " + f);
      if (f === 275) {
        const w = canvas.clientWidth;
        canvas.clientWidth = 240;
        scene.resize();
        assert.deepEqual(clocks(paint(scene)), clocks(ops));
        canvas.clientWidth = w;
        scene.resize();
        assert.deepEqual(paint(scene), ops);
      }
    }
    assert.equal(canvas.width / canvas.height, portrait ? 800 / 1280 : 1280 / 800);
  }
  assert.equal(JSON.stringify(game), snapshot, "drawing never edits recorded poses or shots");
});

test("live tracks use actual movement and never rescan expired history", t => {
  fakeWindow(t);
  let oldest = 0;
  const frames = new Proxy([], {
    get(target, key) {
      if (typeof key === "string" && /^\d+$/.test(key)) assert(+key >= oldest, "read old tick " + key);
      return target[key];
    },
  });
  const frame = f => [[[300 + f, 140, 1.5, 1], [800, 340, 0, 1]],
    f >= 35 && f <= 53 ? [[220 + f, 200, 0, 0]] : []];
  frames.push(frame(0));
  const { canvas, paint } = trace();
  const scene = liveRenderer(canvas, { frames, walls: [] }, ["Player", "AI"], false, false, [54, 72]);
  scene.resize();
  paint(scene);
  for (let f = 1; f <= 130; f++) {
    frames.push(frame(f));
    if (f !== 34 && f !== 55 && f % 10) continue;
    const ops = paint(scene);
    if (f === 55) assert.deepEqual(clocks(ops), ["0.6s", "0.0s"], "a vanished shot still starts a cooldown");
    if (f > 30) {
      const [chassis, offset] = ops.filter(o => o[0] === "rotate").map(o => o[1]);
      assert(Math.abs(chassis) < 0.01);
      assert(Math.abs(chassis + offset - 1.5) < 1e-8);
    }
    oldest = Math.max(0, f - 30);
    assert.deepEqual(paint(scene), ops);
  }
});

test("live and replay share shot indicators but only the active player is marked", t => {
  fakeWindow(t);
  const { canvas, paint } = trace(980);
  const frames = game.frames.slice(0, 221);
  const partial = { ...game, frames };
  const live = liveRenderer(canvas, partial, models, false, false, delays);
  const replay = renderer(canvas, partial, models, false, false, delays);
  live.resize();
  replay.resize();
  const a = paint(live), b = paint(replay, frames.length - 1, false);
  const slots = ops => ops.slice(ops.findLastIndex(o => o[0] === "restore")).filter(o => o[0] === "arc").map(o => o[3]);
  assert.equal(slots(a).length, frames.at(-1)[0].filter(p => p[3]).length * 3);
  assert.deepEqual(slots(a), slots(b));
  assert.deepEqual(clocks(a), clocks(b));
  assert.equal(markers(a).length, 4);
  assert.equal(markers(b).length, 0);
});
