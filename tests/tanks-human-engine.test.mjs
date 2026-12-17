import { test } from "node:test";
import assert from "node:assert/strict";
import { createHumanGame, simulateSeries } from "../lib/tanks/engine.ts";
import { presets } from "../lib/tanks/strategy.ts";
import { maxPlayers } from "../lib/tanks/types.ts";

const idle = Object.freeze({ x: 0, y: 0, turn: 0, autoAim: false, fire: false });
const pose = (round) => round.game.frames.at(-1)[0][0];

test("human rounds use seat zero on the same arena and start rotations as AI rounds", () => {
  assert.throws(() => createHumanGame([], 0), RangeError);
  assert.throws(() => createHumanGame(Array(maxPlayers).fill(presets[0]), 0), RangeError);
  for (const leg of [-1, 0.5, 2]) assert.throws(() => createHumanGame([presets[0]], 0, leg), RangeError);
  const full = createHumanGame(Array(maxPlayers - 1).fill(presets[0]), 0);
  full.step(idle);
  assert.equal(full.game.frames[1][0].length, maxPlayers);

  for (const [leg, botGame] of simulateSeries(presets, 42).entries()) {
    const live = createHumanGame(presets.slice(1), 42, leg);
    assert.deepEqual(live.game.walls, botGame.walls);
    assert.deepEqual(live.game.frames, [botGame.frames[0]]);
    assert.deepEqual(live.cooldowns, [54, 72, 90, 54]);
    assert.equal(live.done, false);
  }
});

test("world-space movement is independent from turning, normalized diagonally and blocked by walls", () => {
  for (const [x, y] of [[1, 0], [1, 1], [-1, 1], [0, -1]]) {
    const live = createHumanGame([presets[0]], 42);
    const [startX, startY, heading] = pose(live);
    for (let t = 0; t < 6; t++) live.step({ ...idle, x, y });
    const [endX, endY, angle] = pose(live);
    assert.equal(angle, heading);
    assert.equal(Math.sign(endX - startX), x);
    assert.equal(Math.sign(endY - startY), y);
    assert.ok(Math.abs(Math.hypot(endX - startX, endY - startY) - 1.95 * 6) < 0.1);
    live.step(idle);
    assert.deepEqual(pose(live), live.game.frames[6][0][0]);
  }
  const edge = createHumanGame([presets[0]], 0);
  for (let t = 0; t < 60; t++) edge.step({ ...idle, x: -1 });
  assert.ok(pose(edge)[0] >= 17);
  assert.deepEqual(pose(edge), edge.game.frames[59][0][0]);
});

test("auto mode follows only the closest visible rival and yields to manual input with inertia", () => {
  // Seed 30 has a hidden left rival closer than the visible right one,
  // and a more distant visible rival to the left.
  const rivals = [...presets, ...presets];
  const auto = createHumanGame(rivals, 30);
  const start = pose(auto)[2];
  auto.step({ ...idle, autoAim: true });
  assert.ok(pose(auto)[2] > start);
  const manual = createHumanGame(rivals, 30);
  manual.step({ ...idle, autoAim: true, turn: -1 });
  const turning = pose(manual)[2];
  assert.ok(turning < start);
  manual.step(idle);
  assert.ok(pose(manual)[2] < turning && turning - pose(manual)[2] < start - turning);

  const hidden = createHumanGame([presets[0]], 0);
  hidden.step({ ...idle, autoAim: true });
  assert.equal(pose(hidden)[2], 0);
  hidden.step({ ...idle, autoAim: true, y: 1 });
  assert.equal(pose(hidden)[2], 0.014);
  const visible = createHumanGame([presets[0]], 12);
  for (let i = 0; i < 60; i++) visible.step({ ...idle, autoAim: true });
  assert.equal(visible.game.shots[0], 0);
  assert.deepEqual(pose(visible).slice(0, 2), visible.game.frames[0][0][0].slice(0, 2));
});

test("holding fire respects initial 35 ticks, 54-tick cooldown and three occupied slots", () => {
  const live = createHumanGame([presets[0]], 42);
  const ticks = [];
  for (let tick = 1; tick <= 275; tick++) {
    const before = live.game.shots[0];
    live.step({ ...idle, fire: true });
    if (live.game.shots[0] > before) ticks.push(tick);
    assert.ok(live.game.frames[tick][1].filter((dot) => dot[2] === 0).length <= 3);
  }
  assert.deepEqual(ticks, [35, 89, 143, 275]);
});

test("the same replay grows past human elimination, ignores later input and freezes at game end", () => {
  const live = createHumanGame(presets, 0);
  const repeat = createHumanGame(presets, 0);
  const { game } = live;
  let eliminated = false;
  for (let tick = 1; !live.done && tick <= 3600; tick++) {
    if (pose(live)[3] === 0) eliminated = true;
    live.step(eliminated ? { ...idle, x: 1, turn: 1, fire: true } : idle);
    repeat.step(idle);
    assert.equal(game.frames.length, tick + 1);
    assert.equal(pose(live)[0], game.frames[0][0][0][0]);
    assert.equal(pose(live)[1], game.frames[0][0][0][1]);
  }
  assert.equal(eliminated, true);
  assert.equal(live.done, true);
  assert.equal(game.shots[0], 0);
  assert.ok(game.winner > 0);
  live.step(idle);
  assert.equal(live.game, game);
  assert.deepEqual(game, repeat.game);
  assert.deepEqual(JSON.parse(JSON.stringify(game)), game);
});
