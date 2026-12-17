import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { resolveFocus, simulateScores, simulateSeries } from "../lib/tanks/engine.ts";
import { bots, initialStrategy, parseStrategy, presets } from "../lib/tanks/strategy.ts";
import { trainStrategy } from "../lib/tanks/training.ts";

const normalize = plan => parseStrategy(JSON.stringify(plan));
const focused = plan => ({ ...plan, targetStability: "focused" });
const flexible = plan => ({ ...plan, targetStability: "flexible" });
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");

test("old v2 and explicit flexible normalize to identical bytes; stability is a top-level setting", () => {
  for (const plan of [initialStrategy, ...bots.map(b => b.strategy)]) {
    assert.equal(JSON.stringify(normalize(flexible(plan))), JSON.stringify(normalize(plan)));
    assert.deepEqual(normalize(focused(plan)), focused(normalize(plan)));
  }
  for (const targetStability of ["", null, 0, true, "focus", ["focused"]])
    assert.throws(() => normalize({ ...initialStrategy, targetStability }), /targetStability/);
  assert.throws(() => normalize({ ...initialStrategy, rules: [focused({ when: "visible", speed: "fast" })] }), /unknown field/);
  assert.throws(() => parseStrategy(JSON.stringify(focused(initialStrategy)).replace(/}$/, ',"targetStability":"flexible"}')), /Duplicate/);
});

test("focused keeps ties until the challenger is at least 15% closer; a new rule, leader or exit overrides", () => {
  const old = { x: 100, y: 0, seat: 1, score: 2 };
  const rival = { x: 0, y: 86, seat: 2, score: 2 };
  function pick(style, best, lastStyle = style, alive = true) {
    const p = { x: 0, y: 0, seat: 0, focus: { seat: old.seat, style: lastStyle } };
    return resolveFocus({ walls: [] }, p, alive ? [p, old, best] : [p, best], style, best, true).other;
  }
  for (const style of ["nearest", "leader", "visible"]) {
    assert.equal(pick(style, rival), old);
    assert.equal(pick(style, { ...rival, y: 85 }).seat, rival.seat);
    assert.equal(pick(style, rival, style, false), rival);
  }
  assert.equal(pick("leader", { ...rival, y: 300, score: 3 }).seat, rival.seat);
  assert.equal(pick("nearest", rival, "visible"), rival);
});

test("visible preference needs six consecutive frames of the same visible alternative", () => {
  const maze = { walls: [[50, -10, 10, 20]] };
  const old = { x: 100, y: 0, seat: 1 };
  const rival = { x: 0, y: 50, seat: 2 };
  const third = { x: 0, y: -60, seat: 3 };
  const p = { x: 0, y: 0, seat: 0, focus: { seat: old.seat, style: "visible" } };
  const tick = best => {
    const result = resolveFocus(maze, p, [p, old, rival, third], "visible", best, best !== old);
    p.focus = result.focus;
    assert.equal(result.visible, result.other !== old);
    return result.other;
  };
  for (let i = 0; i < 5; i++) assert.equal(tick(rival), old);
  assert.equal(tick(third), old);
  assert.equal(tick(rival), old);
  assert.equal(tick(old), old);
  for (let i = 0; i < 5; i++) assert.equal(tick(rival), old);
  assert.equal(tick(rival), rival);
  assert.deepEqual(p.focus, { seat: rival.seat, style: "visible" });
});

test("pre-focus multiplayer replays are preserved and two-player focused is a no-op", () => {
  // Frozen under the previous v2 engine, before targetStability existed.
  const original = "c083ff97d8f0995a3c267f2001e861f1c8f4f767dbdbfe5af4aaacf03e39318c";
  assert.equal(hash(simulateSeries(presets, 42)), original);
  assert.equal(hash(simulateSeries(presets.map(flexible), 42)), original);
  assert.notEqual(hash(simulateSeries(presets.map(focused), 42)), original);
  const pair = presets.slice(0, 2);
  assert.deepEqual(simulateSeries(pair.map(focused), 42), simulateSeries(pair, 42));
});

test("focused memory is per seat and per leg, including when all players share one plan", () => {
  const plan = Object.freeze(focused(presets[1]));
  for (const n of [3, 4, 9, 16]) {
    const roster = Array(n).fill(plan);
    const winners = simulateScores(roster, 42);
    assert.deepEqual(simulateScores(roster, 42), winners);
    for (const [leg, winner] of winners.entries()) {
      assert.equal(winner, winners[0] === null ? null : (winners[0] + n - leg) % n);
    }
  }
  const roster = [plan, ...presets.slice(1)];
  const winners = simulateScores(roster, 17);
  assert.deepEqual(simulateSeries(roster, 17).map(game => game.winner), winners);
  const rotated = simulateScores([...roster.slice(1), roster[0]], 17);
  for (const [leg, winner] of winners.entries()) {
    assert.equal(rotated[(leg + 1) % 4], winner === null ? null : (winner + 3) % 4);
  }
});

test("multiplayer search tries focused and the two modes are distinct in paired retests", () => {
  const input = { players: 3, seed: 35, strategy: presets[1] };
  const result = trainStrategy(input);
  assert.equal(result.candidate.targetStability, "focused");
  const compare = trainStrategy({ ...input, candidate: focused(input.strategy) });
  assert.equal(compare.changed, true);
  assert.equal(compare.batches.length, 2);
  assert.equal(compare.candidate.targetStability, "focused");
  const defaults = trainStrategy({ ...input, candidate: flexible(input.strategy) });
  assert.equal(defaults.changed, false);
  assert.deepEqual(defaults.review.before, defaults.review.after);
});
