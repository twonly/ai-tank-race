import assert from "node:assert/strict";
import { test } from "node:test";
import { ammoPath, liveRenderer, renderer } from "../app/[lang]/tanks/draw.ts";

// Read the actual canvas transform rather than repeating the camera algorithm.
function setup(t, game, portrait, live = false) {
  globalThis.window = { devicePixelRatio: 2 };
  t.after(() => { delete globalThis.window; });
  const ops = [];
  const ctx = new Proxy({ measureText: text => ({ width: text.length * 12 }) }, {
    get: (obj, key) => obj[key] ?? ((...args) => ops.push([key, ...args])),
  });
  const canvas = {
    clientWidth: portrait ? 320 : 960,
    getContext: () => ctx,
    toggleAttribute(name, value) { this[name] = value; },
    getBoundingClientRect() {
      return { left: 31, top: 75, width: this.clientWidth, height: this.clientWidth * this.height / this.width };
    },
  };
  const names = game.frames[0][0].map((_, i) => "Seat " + i);
  const scene = (live ? liveRenderer : renderer)(canvas, game, names, false, portrait, names.map(() => 60));
  scene.resize();
  function draw(...args) {
    ops.length = 0;
    scene.draw(...args);
    return ops.slice();
  }
  function hit(u, v) {
    const { left, top, width, height } = canvas.getBoundingClientRect();
    return scene.seatAt(left + width * (portrait ? 1 - v : u), top + height * (portrait ? u : v));
  }
  return { canvas, scene, draw, hit };
}

const markers = ops => ops.filter(([op, , , radius]) => op === "arc" && radius === 27);
const text = ops => ops.filter(([op]) => op === "fillText").map(([, label]) => label);

function framing(ops) {
  const scale = ops.findIndex(([name]) => name === "scale");
  return ops.slice(scale, scale + 2);
}

test("choosing any tank keeps automatic framing throughout an elimination, zoom and reverse seek", t => {
  const frames = Array.from({ length: 120 }, (_, f) => [
    [[430 + f, 280, 0, 1], [715, 430, 0, 1], [1120, 730, 0, Number(f < 20)]], [],
  ]);
  for (const portrait of [false, true]) {
    const { draw } = setup(t, { frames, walls: [] }, portrait);
    const original = framing(draw(0, true));
    assert.equal(original[0][1], 1);
    assert(framing(draw(100, true))[0][1] > 1);
    for (const f of [0, 19.99, 20, 21.5, 42.75, 100, 119, 35.25, 0]) {
      const auto = framing(draw(f, true));
      for (const seat of [0, 1]) {
        const selected = draw(f, true, seat);
        assert.deepEqual(framing(selected), auto);
        assert.equal(markers(selected).length, 4);
      }
    }
  }
});

test("the key panel avoids the selected tank in screen coordinates after auto follow pans", t => {
  const frames = Array.from({ length: 100 }, (_, f) => [
    [[480, 510, 0, 1], [780, 300, 0, 1], [1140, 650, 0, Number(f < 5)]], [],
  ]);
  const { canvas, draw } = setup(t, { frames, walls: [] }, true);
  draw(0, true, 0);
  assert.equal(canvas["data-keys-bottom"], false);
  draw(90, true, 0);
  assert.equal(canvas["data-keys-bottom"], true);
  draw(90, true, 1);
  assert.equal(canvas["data-keys-bottom"], false);
});

test("seat selection, labelled sprites and hit testing share the same transform until the exact exit tick", t => {
  const frames = Array.from({ length: 32 }, (_, f) => [
    [[64, 50, 0, 1], [640, 400, 0, Number(f < 20)], [768, 480, 0, 1]], [],
  ]);
  for (const portrait of [false, true]) {
    const { draw, hit, canvas, scene } = setup(t, { frames, walls: [] }, portrait);
    assert.equal(hit(0.5, 0.5), null);
    assert.deepEqual(draw(10, false, 0), draw(10, false));
    assert.equal(hit(64 / 1280, 50 / 800), 0);
    assert.equal(hit(0.6, 0.6), 2);
    assert.equal(hit(0.75, 0.75), null);
    const ops = draw(19.99, true, 1);
    assert.equal(markers(ops).length, 4);
    assert(text(ops).includes("Seat 0"));
    assert(text(ops).includes("Seat 1") && text(ops).includes("Seat 2"));
    assert.equal(hit(0.5, 0.5), 1);
    assert.equal(hit(0.75, 0.75), null);
    assert.equal(hit(0.6, 0.6), 2);
    assert.equal(hit(64 / 1280, 50 / 800), 0);
    assert.equal(hit(1.1, 0.5), null);
    canvas.clientWidth *= 2;
    scene.resize();
    assert.equal(hit(0.5, 0.5), null);
    draw(19.99, true, 1);
    assert.equal(hit(0.6, 0.6), 2);
    assert.deepEqual(draw(20, true, 1), draw(20, true));
    assert.equal(hit(0.5, 0.5), null);
    assert.deepEqual(draw(10, true, 999), draw(10, true));
    assert.deepEqual(draw(10, true, null), draw(10, true));
  }
});

test("live drawing highlights the selected seat without changing the full map", t => {
  const frames = [[[[64, 50, 0, 1], [640, 400, 0, 1]], []]];
  const { draw, hit } = setup(t, { frames, walls: [] }, true, true);
  const full = draw();
  assert.equal(hit(64 / 1280, 50 / 800), 0);
  const selected = draw(1);
  assert.deepEqual(framing(selected), framing(full));
  assert.equal(markers(selected).length, 4);
  assert.equal(markers(selected)[0][1], 640);
  assert.equal(hit(64 / 1280, 50 / 800), 0);
  assert.deepEqual(draw(null), full);
  for (let f = 1; f <= 120; f++) frames.push([[[64, 50, 0, 1], [640 + f, 400, 0, 1]], []]);
  const latest = draw(1);
  assert.equal(markers(latest)[0][1], 760);
  assert.deepEqual(framing(latest), framing(full));
  assert.equal(hit(760 / 1280, 0.5), 1);
  assert.deepEqual(draw(1), latest);
  frames.push([[[64, 50, 0, 1], [760, 400, 0, 0]], []]);
  assert.deepEqual(draw(1), draw());
});

test("frenzy retains names without showing classic slot counts or cooldowns in live play or replays", t => {
  const dots = Array.from({ length: 6 }, (_, id) => [200 + 20 * id, 100, 0, id]);
  const game = { mode: "frenzy", walls: [], frames: [[[[640, 400, 0, 1]], dots]] };
  assert.deepEqual(ammoPath(game, [60]), []);
  for (const live of [false, true]) {
    const { draw } = setup(t, game, true, live);
    const ops = live ? draw(0) : draw(0, true, 0);
    assert.deepEqual(text(ops), ["Seat 0"]);
    const labels = ops.slice(ops.findLastIndex(([op]) => op === "restore") + 1);
    assert(!labels.some(([op]) => op === "arc"));
  }
});
