import assert from "node:assert/strict";
import { test } from "node:test";
import { demoTanks, showcaseSeed } from "../lib/tanks/showcase.ts";
import { bots, parseStrategy } from "../lib/tanks/strategy.ts";
import { simulateScores, simulateSeries } from "../lib/tanks/engine.ts";
import { strategyFingerprint, trainStrategy } from "../lib/tanks/training.ts";

test("five original model entries use separate IDs, leaving the ranked bot pool intact", () => {
  assert.deepEqual(demoTanks.map(d => [d.tank.name, d.model, d.choice]), [
    ["GLM", "glm-5.4", "3A"], ["Sol-6.2", "gpt-6.2-sol", "1B"],
    ["Astra-6.3", "gpt-6.3-astra", "1A"], ["DeepSeek-4.1-flash-1214", "deepseek-flash", "0"],
    ["Qwen4-Max", "qwen4-max", "1B"],
  ]);
  const combined = [...bots, ...demoTanks];
  assert.equal(new Set(combined.map(d => d.tank.id)).size, 13);
  assert.equal(new Set(combined.map(d => strategyFingerprint(d.strategy))).size, 13);
  for (const { tank, strategy, initial, choice } of demoTanks) {
    assert(tank.bot && tank.id.startsWith("demo-"));
    assert.deepEqual(parseStrategy(JSON.stringify(strategy)), strategy);
    assert.equal(strategyFingerprint(strategy) === strategyFingerprint(initial), choice === "0");
  }
});

test("all displayed picks, including regressions, reproduce their fresh-map validation scores", () => {
  for (const { strategy, initial, before, after, model } of demoTanks) {
    const result = trainStrategy({ strategy: initial, candidate: strategy, seed: showcaseSeed, players: 4, fixedRoster: true });
    assert.deepEqual(result.rounds, []);
    assert.equal(result.review.before.games, 128);
    assert.equal(result.review.after.games, 128);
    assert.deepEqual([result.comparison.before.wins, result.comparison.after.wins], [before, after], model);
  }
});

test("five model entries play five rotations and new seeds produce new mazes", () => {
  const plans = demoTanks.map(d => d.strategy);
  const games = simulateSeries(plans, 48201);
  assert.equal(games.length, 5);
  assert.deepEqual(games.map(g => g.winner), simulateScores(plans, 48201));
  const starts = games.map(g => g.frames[0][0][0].slice(0, 2).join(","));
  assert.equal(new Set(starts).size, 5);
  for (const game of games) assert.deepEqual(game.walls, games[0].walls);
  assert.notDeepEqual(games[0].walls, simulateSeries(plans, 48202)[0].walls);
});
