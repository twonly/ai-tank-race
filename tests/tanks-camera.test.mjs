import assert from "node:assert/strict";
import { test } from "node:test";
import { cameraPath, chassisPath, renderer, tankColors } from "../app/[lang]/tanks/draw.ts";
import { simulateSeries } from "../lib/tanks/engine.ts";
import { maxPlayers } from "../lib/tanks/types.ts";

const full = [640, 400, 1];
const plan = { format: "tokrace.tanks/2", route: "shortest", shoot: "onSight", rerouteMs: 1000 };
const names = ["6.3-Astra", "6.2-Sol", "DeepSeek 1214", "超长中文名字".repeat(4)];
const games = simulateSeries([plan, { ...plan, speed: "fast" }, { ...plan, dodge: "sidestep" }, plan], 42);

test("chassis follows horizontal travel, reverses without flipping and holds steady at rest", () => {
  const frames = Array.from({ length: 96 }, (_, f) => {
    const x = 300 + Math.min(f, Math.max(0, 80 - f));
    const y = f > 88 ? 200 + (f % 3) * 0.1 : 200;
    return [[[x, y, Math.PI / 2 + 0.04 * f, 1]], []];
  });
  const snapshot = structuredClone(frames);
  const [angles] = chassisPath({ frames });
  assert.equal(angles[0], Math.PI / 2);
  for (let f = 1; f < frames.length; f++) {
    assert.ok(Math.abs(angles[f] - angles[f - 1]) < 0.15);
    if (f >= 24) assert.ok(Math.abs(Math.sin(angles[f])) < 0.01);
    if (f >= 84) assert.equal(angles[f], angles[83]);
  }
  assert.deepEqual(frames, snapshot);
});

test("seeking the canvas preserves the recorded centre and aim independently of the tracks", (t) => {
  globalThis.window = { devicePixelRatio: 1 };
  t.after(() => {
    delete globalThis.window;
  });
  const frames = Array.from({ length: 40 }, (_, f) => [[[300 + f, 200, 1.2 + f * 0.01, 1]], []]);
  const rotations = [];
  let centre;
  const ctx = new Proxy(
    {
      measureText: () => ({ width: 60 }),
      rotate: (angle) => rotations.push(angle),
      translate(x, y) {
        centre = [x, y];
      },
    },
    { get: (obj, key) => obj[key] ?? (() => {}) },
  );
  const canvas = { clientWidth: 1280, getContext: () => ctx };
  const scene = renderer(canvas, { frames, walls: [] }, ["Orbit"], false, false);
  scene.resize();
  for (const f of [25.5, 0, 39, 25.5]) {
    rotations.length = 0;
    scene.draw(f, false);
    assert.deepEqual(centre, [300 + f, 200]);
    const [body, offset] = rotations;
    if (f) assert.ok(Math.abs(Math.sin(body)) < 0.01);
    assert.ok(Math.abs(body + offset - (1.2 + f * 0.01)) < 1e-9);
  }
});

test("full field until an exit, then a single smooth transition per survivor count", () => {
  for (const count of [2, 3, 4]) {
    const frames = Array.from({ length: 250 }, (_, f) => [
      [
        [570, 360],
        [650 + Math.sin(f / 10) * 27, 360],
        [570, 430],
        [650, 430],
      ]
        .slice(0, count)
        .map(([x, y], i) => [x, y, 0, Number(i < count - Math.floor(f / 85))]),
      [],
    ]);
    const views = cameraPath({ frames });
    for (let f = 0; f <= 85; f++) assert.deepEqual(views[f], full);
    for (const [f, [, , fraction]] of views.entries()) {
      if (!f) continue;
      const change = views[f - 1][2] - fraction;
      assert.ok(change >= 0 && change < 0.025);
      if (f % 85 > 48 || f % 85 === 0) assert.equal(change, 0);
    }
    if (count === 2) assert.ok(views.every(([, , fraction]) => fraction === 1));
    if (count > 2) assert.ok(views[150][2] < 1);
    if (count === 4) assert.ok(views[220][2] < views[150][2]);
  }
});

test("interpolated camera contains every moving sprite with room at the edges, including exit ticks", () => {
  for (const game of games) {
    const views = cameraPath(game);
    const { frames } = game;
    for (const [f, [cars]] of frames.entries()) {
      const end = Math.min(f + 1, frames.length - 1);
      if (cars.every((car) => car[3])) assert.deepEqual(views[f], full);
      for (const t of [0, 0.25, 0.5, 0.99999]) {
        const [cx, cy, fraction] = views[f].map((n, i) => n + (views[end][i] - n) * t);
        cars.forEach(([x, y, , alive], i) => {
          if (!alive) return;
          const [nx, ny] = frames[end][0][i];
          assert.ok(Math.abs(x + (nx - x) * t - cx) + 26 <= fraction * 640);
          assert.ok(Math.abs(y + (ny - y) * t - cy) + 26 <= fraction * 400);
        });
      }
    }
  }
});

// Record the actual canvas label positions without a browser or native fonts.
// One em per glyph also exercises the canvas maxWidth for longer names.
function record(canvas, portrait, game, players = names, light = false) {
  const labels = [];
  const ctx = new Proxy(
    {
      measureText(text) {
        return { width: Array.from(text).length * Number.parseFloat(this.font.split(" ")[1]) };
      },
      fillText(text, x, y, maxWidth) {
        const w = Math.min(this.measureText(text).width, maxWidth) + 14;
        const h = Math.ceil(Number.parseFloat(this.font.split(" ")[1]) * 1.35);
        labels.push({ text, x, y, w, h, color: this.fillStyle });
      },
    },
    { get: (obj, key) => obj[key] ?? (() => {}) },
  );
  canvas.getContext = () => ctx;
  const scene = renderer(canvas, game, players, light, portrait);
  const views = cameraPath(game);
  const W = portrait ? 800 : 1280,
    H = portrait ? 1280 : 800;
  return (time, follow = true) => {
    labels.length = 0;
    scene.resize();
    assert.equal(canvas.width / canvas.height, W / H);
    scene.draw(time, follow);
    const f = Math.floor(time),
      end = Math.min(f + 1, game.frames.length - 1);
    const mix = (a, b) => a + (b - a) * (time - f);
    const [cx, cy, fraction] = follow ? views[f].map((a, i) => mix(a, views[end][i])) : full;
    const cars = game.frames[f][0];
    const rendered = new Map();
    for (const { color, text } of labels) rendered.set(color, (rendered.get(color) ?? "") + text);
    assert.deepEqual(
      [...rendered],
      players.map((name, i) => [tankColors(light)[i], name]).filter((_, i) => cars[i][3]),
    );
    const boxes = [];
    cars.forEach(([x, y, , alive], i) => {
      if (!alive) return;
      const [nx, ny] = game.frames[end][0][i];
      const u = 640 + (mix(x, nx) - cx) / fraction,
        v = 400 + (mix(y, ny) - cy) / fraction;
      const sprite = { x: portrait ? W - v : u, y: portrait ? u : v, w: 48 / fraction, h: 48 / fraction };
      assert.ok(sprite.x - sprite.w / 2 >= 2 && sprite.x + sprite.w / 2 <= W - 2);
      assert.ok(sprite.y - sprite.h / 2 >= 2 && sprite.y + sprite.h / 2 <= H - 2);
      boxes.push(sprite);
    });
    for (const label of labels) {
      const { x, y, w, h } = label;
      assert.ok(x - w / 2 >= 10 && x + w / 2 <= W - 10);
      assert.ok(y - h / 2 >= 10 && y + h / 2 <= H - 10);
      for (const p of boxes)
        assert.ok(Math.abs(x - p.x) + 1e-6 >= (w + p.w) / 2 || Math.abs(y - p.y) + 1e-6 >= (h + p.h) / 2);
      boxes.push(label);
    }
    return labels.slice();
  };
}

test("every name stays visible in both orientations on seek, reset, full map and fullscreen resize", (t) => {
  globalThis.window = { devicePixelRatio: 2 };
  t.after(() => {
    delete globalThis.window;
  });
  const corner = {
    walls: [],
    frames: [
      [
        [
          [28, 28, 0, 1],
          [66, 28, 0, 1],
          [28, 66, 0, 1],
          [66, 66, 0, 1],
        ],
        [],
      ],
    ],
  };
  for (const portrait of [false, true]) {
    const canvas = { clientWidth: 240 };
    record(canvas, portrait, corner)(0);
    for (const game of games) {
      const render = record(canvas, portrait, game);
      const end = game.frames.length - 1;
      const first = render(0);
      for (let f = end; f > 0; f -= 5) render(f - 0.001);
      render(end, false);
      const middle = render(end * 0.8);
      canvas.clientWidth = portrait ? 640 : 1920;
      render(end * 0.8);
      render(end);
      canvas.clientWidth = 240;
      assert.deepEqual(render(end * 0.8), middle);
      assert.deepEqual(render(0), first);
    }
  }
});

test("every seat has a distinct colour with readable contrast on either background", () => {
  for (const light of [true, false]) {
    const colors = tankColors(light);
    assert.equal(new Set(colors).size, maxPlayers);
    for (const color of colors) {
      assert.match(color, /^#[a-f0-9]{6}$/i);
      const [r, g, b] = color
        .slice(1)
        .match(/../g)
        .map((n) => Number.parseInt(n, 16) / 255)
        .map((x) => (x < 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      assert.ok((light ? 1.05 / (l + 0.05) : (l + 0.05) / 0.05) >= 4.5, color);
    }
  }
});

test("up to 16 cars retain full names and safe framing when crowded or eliminated", (t) => {
  globalThis.window = { devicePixelRatio: 2 };
  t.after(() => {
    delete globalThis.window;
  });
  const longNames = Array.from(
    { length: maxPlayers },
    (_, i) => "星".repeat(22) + String(i).padStart(2, "0"),
  );
  const cluster = longNames.map((_, i) => [28 + (i % 4) * 40, 28 + Math.floor(i / 4) * 40, i, 1]);
  const dense = { walls: [], frames: [[cluster, []]] };
  const plans = longNames.map((_, i) => ({
    ...plan,
    speed: ["normal", "slow", "fast"][i % 3],
    route: i % 2 ? "shortest" : "fewTurns",
    dodge: ["off", "sidestep", "brake"][i % 3],
  }));
  const [game] = simulateSeries(plans, 17077);
  const players = longNames.map((name, i) => (i % 3 ? "Pilot " + (i + 1) : name));
  const views = cameraPath(game);
  for (const [f, [cars]] of game.frames.entries()) {
    if (cars.every((c) => c[3])) assert.deepEqual(views[f], full);
    const [x, y, scale] = views[f];
    assert.ok(Number.isFinite(x) && Number.isFinite(y));
    assert.ok(scale > 0 && scale <= (views[f - 1]?.[2] ?? 1) + 1e-9);
  }
  for (const portrait of [true, false]) {
    const canvas = { clientWidth: 240 };
    const labels = record(canvas, portrait, dense, longNames)(0);
    assert.ok(labels.length > maxPlayers, "long names wrap without dropping characters");
    const draw = record(canvas, portrait, game, players, portrait);
    for (let f = game.frames.length - 1; f > 0; f--) draw(f - 0.001);
    const first = draw(0);
    assert.deepEqual(draw(0, false), first);
    canvas.clientWidth = portrait ? 640 : 1920;
    draw(game.frames.length - 1);
    draw(0);
    canvas.clientWidth = 240;
    assert.deepEqual(draw(0), first);
  }
});
