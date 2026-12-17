import assert from "node:assert/strict";
import { test } from "node:test";
import { createHumanGame, simulateSeries } from "../lib/tanks/engine.ts";
import { shotEvents } from "../lib/tanks/sound-events.ts";
import { presets } from "../lib/tanks/strategy.ts";

test("each new ID sounds once, including simultaneous shots and dots gone before the next paint", () => {
  const frames = [
    [[], []],
    [[], [[20, 30, 0, 0], [55, 90, 1, 1]]],
    [[], [[25, 30, 0, 0]]],
    [[], [[20, 30, 0, 0], [35, 50, 0, 2]]],
    [[], []],
  ];
  const first = [
    { frame: 1, seat: 0, x: 20, y: 30 },
    { frame: 1, seat: 1, x: 55, y: 90 },
  ];
  const next = { frame: 3, seat: 0, x: 35, y: 50 };
  assert.deepEqual(shotEvents(frames, 0.8, 0.99), []);
  assert.deepEqual(shotEvents(frames, 0.99, 1), first);
  assert.deepEqual(shotEvents(frames, 1, 2.99), []);
  assert.deepEqual(shotEvents(frames, 2.99, 3.1), [next]);
  assert.deepEqual(shotEvents(frames, 0, 8), [...first, next]);
  assert.deepEqual(shotEvents(frames, 3, 1), []);
  assert.deepEqual(shotEvents(frames, 1, 1), []);
  assert.deepEqual(shotEvents([], -1, 0), []);
});

test("the first snapshot is a baseline on resume, with no invented events for missing IDs", () => {
  const frames = [
    [[], [[9, 7, 0, 0], [13, 4, 1]]],
    [[], [[10, 7, 0, 0], [12, 4, 1]]],
  ];
  assert.deepEqual(shotEvents(frames, -1, 0), [{ frame: 0, seat: 0, x: 9, y: 7 }]);
  assert.deepEqual(shotEvents(frames, 0, 1), []);
});

test("fractional playback with skipped ticks matches every recorded shot across rotations", () => {
  for (const game of simulateSeries(presets, 42)) {
    const frames = JSON.parse(JSON.stringify(game.frames));
    const events = [];
    for (let tick = 0; tick < frames.length - 1; tick += 5.25) {
      events.push(...shotEvents(frames, tick, tick + 5.25));
    }
    assert.deepEqual(events, shotEvents(frames, 0, frames.length - 1));
    assert.deepEqual(game.shots.map((_, i) => events.filter(e => e.seat === i).length), game.shots);
    assert.deepEqual(frames, game.frames);
  }
});

test("holding the live fire key emits only after a successful game tick", () => {
  const live = createHumanGame([presets[0]], 42);
  const events = [];
  for (let frame = 1; frame <= 275; frame++) {
    live.step({ x: 0, y: 0, turn: 0, autoAim: false, fire: true });
    events.push(...shotEvents(live.game.frames, frame - 1, frame));
  }
  assert.deepEqual(events.filter(e => e.seat === 0).map(e => e.frame), [35, 89, 143, 275]);
  assert.deepEqual(events, shotEvents(live.game.frames, 0, 275));
});
