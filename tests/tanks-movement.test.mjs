import assert from "node:assert/strict";
import { test } from "node:test";
import { createHumanGame, simulatePair, simulateScores, simulateSeries } from "../lib/tanks/engine.ts";
import { initialStrategy as base } from "../lib/tanks/strategy.ts";

const sidestep = { ...base, dodge: "sidestep" };
const guard = Object.freeze({ ...sidestep, speed: "slow", roamRadius: 1, preferredGap: 2.5, pursuitMs: 0 });
const cell = ([x, y]) => Math.floor(x / 128) + 10 * Math.floor(y / 100);

// Reconstruct the guard's legal rooms from replay walls alone.
function reachable(walls, origin, radius) {
  const rooms = new Set([cell(origin)]);
  for (let i = 0; i < radius; i++) {
    for (const room of [...rooms]) {
      const x = (room % 10 + 0.5) * 128, y = (Math.floor(room / 10) + 0.5) * 100;
      for (const [dx, dy] of [[64, 0], [-64, 0], [0, 50], [0, -50]]) {
        if (walls.some(([l, t, w, h]) => x + dx >= l && x + dx <= l + w && y + dy >= t && y + dy <= t + h)) continue;
        rooms.add(cell([x + 2 * dx, y + 2 * dy]));
      }
    }
  }
  return rooms;
}

test("all five spacing choices move farther from a stationary player on the same approach", () => {
  let previous = 0;
  for (const preferredGap of [1, 1.5, 2, 2.5, 3]) {
    const round = createHumanGame([{ ...base, preferredGap }], 101);
    const idle = { x: 0, y: 0, turn: 0, autoAim: false, fire: false };
    while (!round.done) round.step(idle);
    const { frames } = round.game;
    const minimum = Math.min(...frames.map(([[[x, y], [u, v]]]) => Math.hypot((u - x) / 128, (v - y) / 100)));
    assert.ok(minimum > previous, String(preferredGap));
    assert.ok(Math.abs(minimum - preferredGap) < 0.4);
    assert.ok(frames.every(([[p]]) => p[0] === frames[0][0][0][0] && p[1] === frames[0][0][0][1]));
    previous = minimum;
  }
});

test("pursuit starts on loss of sight, rounds up to ticks, and resets on reacquisition", () => {
  const run = (pursuitMs, seed = 0) => simulatePair({ ...sidestep, pursuitMs }, sidestep, seed)[0].frames;
  const long = run(3000);
  // On this map the first sighting is at frame 189 and the corner hides
  // the rival at 223. The first decision using that snapshot is tick 224.
  for (const [ms, tick] of [[0, 224], [500, 254], [501, 255]]) {
    const short = run(ms);
    assert.deepEqual(short.slice(0, tick), long.slice(0, tick));
    assert.notDeepEqual(short[tick][0][0], long[tick][0][0]);
  }
  // Seed 3's interruption lasts only 23 ticks.
  assert.deepEqual(run(500, 3), run(3000, 3));
  assert.deepEqual(simulatePair({ ...sidestep, rules: [{ when: "hidden", pursuitMs: 0 }] }, sidestep, 0)[0].frames, run(0));
});

test("guard patrols reachable rooms from the actual rotated start and can leave to break a tie", () => {
  for (const plan of [guard, { ...base, roamRadius: 2 }]) {
    for (const { frames, walls, reason } of simulatePair(plan, plan, 0)) {
      const area = reachable(walls, frames[0][0][0], plan.roamRadius);
      const path = frames.map(([[p]]) => cell(p));
      const early = new Set(path.slice(0, 16 * 60 + 1));
      assert.ok(early.size > 1);
      assert.ok([...early].every(room => area.has(room)));
      assert.ok(path.some(room => !area.has(room)));
      assert.notEqual(reason, "timeout");
    }
  }
});

test("guards may sidestep outside their patrol area and return on the next move", () => {
  const fast = { ...guard, speed: "fast" };
  const [, game] = simulatePair(fast, fast, 31);
  const area = reachable(game.walls, game.frames[0][0][0], 1);
  const path = game.frames.slice(0, 16 * 60).map(([[p]]) => area.has(cell(p)));
  const excursion = path.indexOf(false);
  assert.ok(excursion > 0);
  assert.ok(path[excursion + 1]);
  const [, plain] = simulatePair({ ...fast, dodge: "off" }, fast, 31);
  assert.ok(game.frames.length > plain.frames.length);
});

test("the patrol expands one connected room per two seconds and late duel rules cannot restart it", () => {
  const [{ walls, frames }] = simulatePair(guard, guard, 12);
  for (let radius = 2; radius <= 5; radius++) {
    const area = reachable(walls, frames[0][0][0], radius);
    const start = 60 * (16 + 2 * (radius - 2));
    const segment = frames.slice(start + 1, start + 121).map(([[p]]) => cell(p));
    assert.ok(segment.every(room => area.has(room)));
    const inner = reachable(walls, frames[0][0][0], radius - 1);
    assert.ok(segment.some(room => !inner.has(room)));
  }
  const run = (plan) => simulateSeries(Array(3).fill(plan), 0)[0].frames;
  const original = run(guard);
  const duel = original.findIndex(([cars]) => cars.filter(car => car[3]).length === 2);
  assert.ok(duel > 36 * 60);
  const changed = run({ ...guard, rules: [{ when: "duel", roamRadius: 8, preferredGap: 1, pursuitMs: 3000 }] });
  assert.deepEqual(changed.slice(duel), original.slice(duel));
});

test("first matching rule can override all three preferences, including a zero pursuit", () => {
  const settings = { roamRadius: 1, preferredGap: 2.5, pursuitMs: 0 };
  const duel = { when: "duel", ...settings };
  const hidden = { when: "hidden", roamRadius: 6, preferredGap: 1, pursuitMs: 2000 };
  const plan = { ...guard, roamRadius: 7, preferredGap: 1, pursuitMs: 3000, rules: [duel, hidden] };
  assert.deepEqual(simulatePair(plan, base, 0), simulatePair(guard, base, 0));
  const shadowed = { ...base, rules: [{ when: "duel", route: base.route }, { when: "hidden", ...settings }] };
  assert.deepEqual(simulatePair(shadowed, base, 0), simulatePair(base, base, 0));
});

test("navigation is per seat, private to the engine and identical with or without replay capture", () => {
  const roster = Array(4).fill(guard);
  const games = simulateSeries(roster, 42);
  assert.deepEqual(simulateScores(roster, 42), games.map(g => g.winner));
  for (const [leg, game] of games.entries()) {
    assert.deepEqual(Object.keys(game).sort(), ["frames", "reason", "shots", "walls", "winner"]);
    assert.equal(game.frames.length, games[0].frames.length);
    for (const [t, [cars]] of game.frames.entries()) {
      const original = games[0].frames[t][0];
      assert.deepEqual(cars, [...original.slice(leg), ...original.slice(0, leg)]);
    }
  }
});
