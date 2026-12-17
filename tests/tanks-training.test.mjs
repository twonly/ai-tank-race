import assert from "node:assert/strict";
import { test } from "node:test";
import { simulateScores, simulateSeries } from "../lib/tanks/engine.ts";
import { evaluateStrategies, trainingFixtures, trainingPlan, trainStrategy } from "../lib/tanks/training.ts";
import { bots, initialStrategy, parseStrategy, presets } from "../lib/tanks/strategy.ts";
import { maxPlayers } from "../lib/tanks/types.ts";

const count = (score) => score.wins + score.draws + score.losses;
const shadowed = {
  ...initialStrategy,
  rules: [
    { when: "crowded", target: "leader" },
    { when: "duel", speed: "fast" },
    { when: "danger", dodge: "sidestep" },
  ],
};

test("score-only training uses the exact game, every starting position and only the trainee's rules", () => {
  for (const players of [2, 4, 9, maxPlayers]) {
    const plans = [shadowed, ...Array.from({ length: players - 1 }, (_, i) => bots[i % bots.length].strategy)];
    const trace = shadowed.rules.map(({ when }) => ({ when, available: 0, selected: 0 }));
    const events = [];
    const scores = simulateScores(plans, 42, trace, events);
    const matches = simulateSeries(plans, 42);
    assert.deepEqual(scores, matches.map((game) => game.winner));
    assert.equal(events.length, players);
    for (const [i, game] of matches.entries()) {
      const exitFrame = game.frames.findIndex(([cars]) => !cars[0][3]);
      const endFrame = exitFrame < 0 ? game.frames.length - 1 : exitFrame;
      const duel = game.frames.slice(0, -1).some(([cars]) =>
        cars[0][3] === 1 && cars.filter(c => c[3]).length === 2);
      assert.equal(events[i].end === "win", game.winner === 0);
      assert.equal(events[i].end === "timeout", exitFrame < 0 && game.reason === "timeout");
      assert.equal(events[i].sec, Math.round(endFrame * 100 / 60) / 100);
      assert.equal(events[i].duel, duel);
    }
    const decisions = matches.reduce((sum, game) =>
      sum + game.frames.slice(0, -1).filter(([cars]) => cars[0][3] === 1).length, 0);
    assert.equal(trace[0].selected + trace[1].selected, decisions);
    assert.equal(trace[2].selected, 0);
    assert.ok(trace[2].available > 0);
    if (players === 2) assert.equal(trace[0].available, 0);
  }
  assert.throws(() => simulateScores([], 0), RangeError);
  assert.throws(() => simulateScores(Array(maxPlayers + 1).fill(initialStrategy), 0), RangeError);
});

test("a rebound counts only against its own driver, even when both games end in a self hit", () => {
  const drivers = [presets[0], presets[0]];
  const events = [];
  simulateScores(drivers, 0, undefined, events);
  const games = simulateSeries(drivers, 0);
  assert.deepEqual(games.map(g => [g.reason, g.winner]), [["self", 1], ["self", 0]]);
  assert.deepEqual(events.map(e => e.end), ["self", "win"]);
});

test("all field sizes balance practice bots, avoid exact clones and reserve separate holdout maps", () => {
  const normalized = plan => parseStrategy(JSON.stringify(plan));
  const key = plan => JSON.stringify(normalized(plan));
  // Built-in rules can have a different JSON key order than their parsed copies.
  const exclude = [presets[2], presets[3]].map(normalized);
  for (let players = 2; players <= maxPlayers; players++) {
    const { searchMaps, batchMaps, rounds } = trainingPlan(players);
    assert.equal(searchMaps, Math.ceil(32 / players));
    assert.equal(batchMaps, Math.ceil(64 / players));
    assert.equal(rounds, 3);
    for (const seed of [200, 2147483647]) {
      const seeds = new Set();
      for (const batch of [0, 1, 2]) {
        const skip = batch ? exclude : exclude.slice(0, 1);
        const fixtures = trainingFixtures(seed, players, batch, skip);
        assert.equal(fixtures.length, batch ? batchMaps : searchMaps);
        assert.deepEqual(fixtures, trainingFixtures(seed, players, batch, skip.toReversed()));
        const counts = new Map();
        let last;
        for (const { seed: mapSeed, opponents } of fixtures) {
          assert.ok(!seeds.has(mapSeed));
          seeds.add(mapSeed);
          const roster = opponents.map(key);
          assert.equal(roster.length, players - 1);
          assert.equal(new Set(roster).size, players - 1);
          for (const bot of skip) assert.ok(!roster.includes(key(bot)));
          if (players === 2) assert.notEqual(roster[0], last);
          last = roster[0];
          for (const bot of roster) counts.set(bot, (counts.get(bot) ?? 0) + 1);
        }
        assert.equal(counts.size, Math.max(batch ? bots.length - skip.length : 4, players - 1));
        assert.ok(Math.max(...counts.values()) - Math.min(...counts.values()) <= 1);
      }
    }
  }
});

test("three-round training is reproducible, keeps the incumbent and validates on two held-out batches", () => {
  const strategy = Object.freeze({ ...presets[1] });
  const original = JSON.stringify(strategy);
  const request = { strategy, players: 2, seed: 911000 };
  const progress = [];
  const report = trainStrategy(request, (item) => progress.push(item));
  assert.deepEqual(trainStrategy(request), report);
  assert.equal(JSON.stringify(strategy), original);
  assert.deepEqual(report.strategy, strategy);
  assert.equal(report.rounds.length, 3);
  let incumbent = report.baseline;
  let incumbentPlan = report.strategy;
  let plans = 1;
  for (const { strategy: candidate, tried, score } of report.rounds) {
    assert.deepEqual(parseStrategy(JSON.stringify(candidate)), candidate);
    assert.equal(count(score), count(incumbent));
    if (score.wins === incumbent.wins) assert.deepEqual(candidate, incumbentPlan);
    else assert.ok(score.wins > incumbent.wins);
    incumbentPlan = candidate;
    assert.ok(tried > 0 && tried <= 6);
    incumbent = score;
    plans += tried;
  }
  assert.equal(report.trainGames, count(incumbent) * plans);
  assert.deepEqual(report.candidate, report.rounds.at(-1).strategy);
  assert.equal(report.batches.length, 2);
  assert.equal(report.totalGames, report.trainGames + 2 * count(report.comparison.before));
  for (const batch of [...report.batches, report.comparison]) {
    assert.equal(count(batch.before), count(batch.after));
    assert.equal(2 * (batch.mapWins + batch.mapTies + batch.mapLosses), count(batch.before));
    assert.equal(batch.deltaPP, 100 * (batch.after.wins - batch.before.wins) / count(batch.before));
    assert.ok(batch.intervalPP[0] <= batch.intervalPP[1]);
  }
  for (const key of ["before", "after"]) {
    for (const stat of ["wins", "draws", "losses"]) {
      assert.equal(report.comparison[key][stat], report.batches.reduce((sum, b) => sum + b[key][stat], 0));
    }
  }
  assert.equal(report.recommended,
    report.changed && report.batches.every((b) => b.deltaPP > 0) && report.comparison.intervalPP[0] > 0);
  assert.equal(progress[0].percent, 0);
  assert.equal(progress.at(-1).percent, 100);
  assert.equal(progress.at(-1).games, report.totalGames);
  assert.ok(progress.every((p, i) => !i || (p.percent > progress[i - 1].percent && p.games >= progress[i - 1].games)));
  assert.deepEqual([...new Set(progress.map((p) => p.phase + p.round))],
    ["search1", "search2", "search3", "validation1", "validation2"]);
});

test("an external candidate is compared without search or mutation; reversing it reverses the measured difference", () => {
  const original = shadowed;
  const alternate = { ...shadowed, rules: [shadowed.rules[2], ...shadowed.rules.slice(0, 2)] };
  const compare = (strategy, candidate) => trainStrategy({ strategy, candidate, players: 2, seed: 2147483647 });
  const report = compare(original, alternate);
  const inverse = compare(alternate, original);
  assert.deepEqual(report.candidate, alternate);
  assert.deepEqual(report.rounds, []);
  assert.equal(report.trainGames, count(report.baseline));
  assert.equal(report.rules[2].selected, 0);
  assert.ok(report.rules[2].available > 0);
  assert.equal(report.changed, true);
  assert.equal(inverse.rules[0].available, inverse.rules[0].selected);
  for (const [i, batch] of report.batches.entries()) {
    assert.deepEqual(batch.before, inverse.batches[i].after);
    assert.deepEqual(batch.after, inverse.batches[i].before);
  }
  assert.equal(report.recommended, true);
  assert.ok(report.batches.every(b => b.deltaPP > 0) && report.comparison.intervalPP[0] > 0);
  assert.equal(inverse.recommended, false);
  const { before, after, examples } = report.review;
  assert.deepEqual(before, inverse.review.after);
  assert.deepEqual(after, inverse.review.before);
  assert.equal(before.rules[2].selected, 0);
  assert.ok(before.rules[2].available > 0);
  assert.equal(after.rules[0].selected, after.rules[0].available);
  for (const key of ["before", "after"]) {
    const stats = report.review[key];
    const score = report.comparison[key];
    assert.equal(stats.games, count(score));
    assert.equal(stats.duels, stats.games);
    assert.equal(stats.duelWins, score.wins);
    assert.ok(stats.exits >= score.losses && stats.exits <= score.losses + score.draws);
    assert.ok(stats.earlyExits <= stats.exits && stats.selfExits <= stats.exits);
    assert.ok(stats.medianExitSec > 0 && stats.medianExitSec < 60);
  }
  assert.ok(examples.length > 0 && examples.length <= 3);
  assert.equal(new Set(examples.map(e => [e.batch, e.map, e.start].join("-"))).size, examples.length);
  assert.doesNotMatch(JSON.stringify(report.review), /frames|strategy|route|players|bot-|opponents/);
  for (const example of examples) {
    const fixture = trainingFixtures(report.seed, report.players, example.batch, [original, alternate])[example.map - 1];
    for (const [side, plan] of [["before", original], ["after", alternate]]) {
      const events = [];
      simulateScores([plan, ...fixture.opponents], fixture.seed, undefined, events);
      assert.deepEqual(example[side], events[example.start - 1]);
    }
  }
});

test("both gains and regressions appear even when the paired estimate is too uncertain to upgrade", () => {
  const strategy = presets[1];
  const candidate = { ...strategy, route: "shortest" };
  const report = trainStrategy({ strategy, candidate, players: 4, seed: 911000 });
  const { before, after, examples } = report.review;
  assert.ok(report.batches.every(b => b.deltaPP > 0));
  assert.ok(report.comparison.intervalPP[0] <= 0);
  assert.equal(report.recommended, false);
  for (const stats of [before, after]) {
    assert.ok(stats.duels < stats.games && stats.duels >= stats.duelWins);
    assert.ok(stats.earlyExits > 0 && stats.selfExits > 0);
  }
  assert.ok(examples.some(e => e.before.end !== "win" && e.after.end === "win"));
  assert.ok(examples.some(e => e.before.end === "win" && e.after.end !== "win"));
  assert.equal(new Set(examples.map(e => e.batch)).size, 2);
});

test("equivalent explicit defaults never prompt a recommendation", () => {
  const candidate = { ...initialStrategy, speed: "normal", target: "nearest", dodge: "off", fireIntervalMs: 900 };
  const report = trainStrategy({ strategy: initialStrategy, candidate, players: 2, seed: 0 });
  assert.equal(report.changed, false);
  assert.equal(report.recommended, false);
  assert.equal(report.comparison.deltaPP, 0);
  assert.deepEqual(report.comparison.before, report.comparison.after);
  assert.deepEqual(report.comparison.intervalPP, [0, 0]);
  assert.deepEqual(report.review.before, report.review.after);
  assert.deepEqual(report.review.examples, []);
});

test("bad roster sizes, invalid seeds and malformed strategies fail before starting any simulation", () => {
  const valid = { strategy: initialStrategy, players: 2, seed: 0 };
  let ran = false;
  const reject = (args) => assert.throws(() => trainStrategy({ ...valid, ...args }, () => { ran = true; }));
  for (const players of [1, maxPlayers + 1, 2.5, NaN, "4"]) reject({ players });
  for (const seed of [-1, 2147483648, Infinity, 1.5]) reject({ seed });
  reject({ strategy: {} });
  reject({ candidate: { ...initialStrategy, script: "no" } });
  assert.equal(ran, false);
});

test("evaluateStrategies returns reproducible win rates, diagnostics and per-opponent matchups", () => {
  const { reports, games } = evaluateStrategies({
    strategies: [presets[0], presets[1]],
    players: 4,
    seed: 911000,
    exclude: [presets[1]],
  });
  assert.equal(reports.length, 2);
  assert.equal(games, reports[0].games + reports[1].games);
  for (const rep of reports) {
    assert.equal(rep.games, count(rep.score));
    assert.equal(rep.metrics.games, rep.games);
    assert.ok(rep.winRate >= 0 && rep.winRate <= 100);
    assert.ok(rep.vsOpponents.length >= 3);
    assert.ok(rep.vsOpponents.every((o) => o.name && o.games > 0 && o.wins <= o.games && o.opponentWins <= o.games));
  }
});
