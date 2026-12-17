import assert from "node:assert/strict";
import { test } from "node:test";
import { createHumanGame, frenzyRules, humanInputAt, simulateScores, simulateSeries } from "../lib/tanks/engine.ts";
import { parseStrategy, presets } from "../lib/tanks/strategy.ts";
import { maxPlayers } from "../lib/tanks/types.ts";

const idle = { x: 0, y: 0, turn: 0, autoAim: false, fire: false };

test("Frenzy is local to the round and never changes classic replays, strategies or scoring", () => {
  const plans = structuredClone(presets);
  const classic = simulateSeries(plans, 42);
  const games = simulateSeries(plans, 42, "frenzy");
  assert.ok(games.every((game) => game.mode === "frenzy"));
  assert.ok(classic.every((game) => !("mode" in game)));
  for (const [i, game] of games.entries()) {
    assert.deepEqual(game.frames[0], classic[i].frames[0]);
    assert.deepEqual(game.walls, classic[i].walls);
  }
  assert.deepEqual(plans, presets);
  assert.deepEqual(classic, simulateSeries(plans, 42, "classic"));
  assert.deepEqual(simulateScores(plans, 42), classic.map((game) => game.winner));
  assert.throws(() => parseStrategy(JSON.stringify({ ...plans[0], mode: "frenzy" })), /strategy\.mode/);
  // All automated seats request continuously, irrespective of draft settings.
  const slower = plans.map((p) => ({ ...p, shoot: "onSight", fireIntervalMs: 3000 }));
  assert.deepEqual(games, simulateSeries(slower, 42, "frenzy"));
});

test("holding fire in a clear lane never stalls for a reload, and releasing stops new dots", () => {
  const round = createHumanGame([presets[0]], 42, 0, "frenzy");
  assert.deepEqual(round.cooldowns, [12, 12]);
  assert.deepEqual(frenzyRules(2), { maxPerTank: 6, intervalTicks: 12, lifeTicks: 72 });
  const ticks = [];
  for (let t = 1; t <= 420; t++) {
    const before = round.game.shots[0];
    round.step({ ...idle, fire: t <= 335 });
    if (round.game.shots[0] > before) ticks.push(t);
  }
  assert.deepEqual(ticks, Array.from({ length: 26 }, (_, i) => 35 + i * 12));
  const mine = (tick) => round.game.frames[tick][1].filter((dot) => dot[2] === 0);
  assert.equal(mine(95).length, 6);
  assert.equal(mine(105)[0][3], 0);
  assert.ok(mine(106).every((dot) => dot[3] !== 0));
  assert.equal(mine(420).length, 0);
});

test("Frenzy shares the screen budget evenly and keeps replays deterministic on crowded maps", () => {
  for (let count = 2; count <= maxPlayers; count++) {
    const { maxPerTank, intervalTicks, lifeTicks } = frenzyRules(count);
    assert.ok(maxPerTank * count <= 36);
    assert.ok(maxPerTank * intervalTicks >= lifeTicks);
    assert.equal(lifeTicks, 72);
  }
  for (const count of [4, 6, 9, maxPlayers]) {
    const plans = Array.from({ length: count }, (_, i) => presets[i % presets.length]);
    const { maxPerTank, lifeTicks } = frenzyRules(count);
    for (const game of simulateSeries(plans, 42, "frenzy")) {
      const seen = new Map();
      for (const [tick, [, dots]] of game.frames.entries()) {
        const active = Array(count).fill(0);
        for (const [, , owner, id] of dots) {
          assert.equal(id % count, owner);
          assert.ok(++active[owner] <= maxPerTank);
          if (!seen.has(id)) seen.set(id, tick);
          assert.ok(tick - seen.get(id) < lifeTicks);
        }
      }
      assert.equal(seen.size, game.shots.reduce((a, b) => a + b));
    }
  }
});

test("human controls are per-tick local snapshots, never synthetic input for bots or eliminated players", () => {
  for (const mode of ["classic", "frenzy"]) {
    const round = createHumanGame(presets, 0, 0, mode);
    const command = { ...idle, fire: true, autoAim: true, turn: -1, y: 1 };
    const first = { ...command };
    round.step(command);
    Object.assign(command, idle);
    round.step(command);
    assert.equal(humanInputAt(round.game, 0), undefined);
    assert.deepEqual(humanInputAt(round.game, 1), first);
    assert.deepEqual(humanInputAt(round.game, 2), idle);
    assert.equal(round.game.shots[0], 0);
    assert.equal(humanInputAt(structuredClone(round.game), 1), undefined);
    assert.equal(humanInputAt(simulateSeries(presets.slice(0, 2), 1, mode)[0], 1), undefined);

    const live = createHumanGame(presets, 0, 0, mode);
    while (!live.done) live.step(idle);
    const exit = live.game.frames.findIndex(([cars]) => !cars[0][3]);
    assert.ok(exit > 0 && exit < live.game.frames.length - 1);
    assert.deepEqual(humanInputAt(live.game, exit), idle);
    assert.equal(humanInputAt(live.game, exit + 1), undefined);
  }
});
