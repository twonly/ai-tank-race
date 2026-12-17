import assert from "node:assert/strict";
import { test } from "node:test";
import { evolutionBudget, evolutionPrompt, parseEvolutionReply } from "../lib/tanks/coach.ts";
import { simulateScores } from "../lib/tanks/engine.ts";
import { evolve, EvolutionError } from "../lib/tanks/evolution.ts";
import { conditions, initialStrategy, presets } from "../lib/tanks/strategy.ts";
import { evaluateStrategies, strategyFingerprint, trainingFixtures, trainStrategy } from "../lib/tanks/training.ts";

const seed = 911000;
const source = presets[1];
const shadowed = {
  ...initialStrategy,
  rules: [{ when: "duel", speed: "fast" }, { when: "danger", dodge: "brake" }],
};

test("evolution scores are reproducible across rounds, candidate order and separate worker jobs", () => {
  const input = { players: 4, seed, exclude: [source] };
  const strategies = [source, presets[2]];
  const progress = [];
  const { reports, games } = evaluateStrategies({ ...input, strategies }, p => progress.push(p));
  assert.equal(games, 64);
  assert.equal(progress[0].percent, 0);
  assert.equal(progress.at(-1).percent, 100);
  assert.equal(progress.at(-1).games, games);
  assert.ok(progress.every((p, i) => !i || p.percent > progress[i - 1].percent));
  assert.deepEqual(evaluateStrategies({ ...input, strategies: strategies.toReversed() }).reports, reports.toReversed());
  const fixtures = trainingFixtures(seed, input.players, 0, input.exclude);
  for (const [i, report] of reports.entries()) {
    const plan = strategies[i];
    assert.deepEqual(evaluateStrategies({ ...input, strategies: [plan] }), { reports: [report], games: 32 });
    const outcomes = fixtures.flatMap(m => simulateScores([plan, ...m.opponents], m.seed));
    const wins = outcomes.filter(w => w === 0).length;
    const draws = outcomes.filter(w => w === null).length;
    assert.equal(report.games, 32);
    assert.equal(report.metrics.games, report.games);
    assert.deepEqual(report.score, { wins, draws, losses: report.games - wins - draws });
    assert.equal(report.winRate, Math.round(wins * 1000 / report.games) / 10);
    assert.ok(!report.vsOpponents.some(o => o.name === "Orbit"));
    // Each game contributes to three opponent rows, but only one opponent can win.
    const sum = key => report.vsOpponents.reduce((n, o) => n + o[key], 0);
    assert.equal(sum("games"), report.games * 3);
    assert.equal(sum("wins"), wins * 3);
    assert.equal(sum("opponentWins"), report.score.losses);
  }
});

test("evaluation rejects invalid inputs before starting a match and accepts empty batches", () => {
  const input = { players: 2, seed: 0, strategies: [source] };
  assert.deepEqual(evaluateStrategies({ ...input, strategies: [] }), { reports: [], games: 0 });
  const progress = [];
  for (const bad of [{ seed: -1 }, { seed: 2 ** 31 }, { seed: 1.5 }, { players: 1 }, { players: 17 },
    { strategies: [{ ...source, speed: "turbo" }] }, { exclude: [{ ...source, rerouteMs: -1 }] }]) {
    assert.throws(() => evaluateStrategies({ ...input, ...bad }, p => progress.push(p)));
  }
  assert.deepEqual(progress, []);
});

function payload(input, en) {
  const { prompt, bytes } = evolutionPrompt(input, en);
  assert.equal(bytes, Buffer.byteLength(prompt));
  assert.ok(bytes <= evolutionBudget);
  for (const key of ["preferredGap", "pursuitMs", "roamRadius"]) assert.ok(prompt.includes(key));
  assert.doesNotMatch(prompt, /tkr_PRIVATE|apiKey|"frames"/);
  return JSON.parse(prompt.split("\n").at(-1));
}

test("the next round receives both successful and rejected attempts, diagnostics and only public race counts", () => {
  const { reports: [baseline, champion] } = evaluateStrategies({
    players: 2, seed, strategies: [source, shadowed], exclude: [source],
  });
  const race = { games: 2, wins: 1, exits: 1, earlyExits: 0, duels: 2 };
  const extra = { apiKey: "tkr_PRIVATE", frames: [[0]] };
  const history = [presets[2], shadowed, presets[0], presets[3]].map((strategy, i) => ({
    round: i < 2 ? 1 : 2, reason: "换路线", strategy, wins: i === 1 ? 24 : 8, games: 32,
    winRate: i === 1 ? 75 : 25, earlyExits: i, selfExits: 0, adopted: i === 1,
  }));
  Object.assign(champion.metrics.rules[0], extra);
  Object.assign(champion.vsOpponents[0], extra);
  const input = { players: 2, round: 3, totalRounds: 5, baseline, champion,
    history: history.map(h => ({ ...h, ...extra })), race: { ...race, ...extra } };
  for (const en of [false, true]) {
    const report = payload(input, en);
    assert.deepEqual([report.players, report.round, report.totalRounds], [2, 3, 5]);
    assert.deepEqual(report.lastRace, race);
    assert.equal(report.baseline.wins, baseline.score.wins);
    assert.equal(report.champion.wins, champion.score.wins);
    assert.equal(report.champion.duels, champion.games);
    assert.equal(report.champion.duelWins, champion.score.wins);
    assert.ok(report.champion.rules[1].available > 0);
    assert.equal(report.champion.rules[1].selected, 0);
    assert.deepEqual(report.champion.vsOpponents, champion.vsOpponents.map(o => ({
      name: o.name, games: o.games, myWins: o.wins, oppWins: o.opponentWins,
    })));
    assert.deepEqual(report.history, history);
  }
});

test("ten-round runs keep every score and the last pair of strategies even when full histories exceed the prompt budget", () => {
  const settings = { route: "shortest", shoot: "onSight", speed: "normal", target: "visible", dodge: "sidestep",
    preferredGap: 2.5, pursuitMs: 3000, roamRadius: 8 };
  const rules = conditions.map(when => ({ when, ...settings }));
  const history = Array.from({ length: 18 }, (_, i) => ({
    round: 1 + Math.floor(i / 2), reason: "换一套新规则".repeat(10),
    strategy: { ...source, ...settings, targetStability: "focused", rerouteMs: 1000 + i, rules }, wins: i, games: 32,
    winRate: Math.round(i * 1000 / 32) / 10, earlyExits: 3, selfExits: 1, adopted: i % 2 === 1,
  }));
  assert.ok(Buffer.byteLength(JSON.stringify(history)) > evolutionBudget);
  const { reports: [baseline, champion] } = evaluateStrategies({
    players: 4, seed, strategies: [source, history.at(-1).strategy], exclude: [source],
  });
  const input = { players: 4, round: 10, totalRounds: 10, baseline, champion, history };
  const snapshot = structuredClone(history);
  const score = ({ round, wins, games, winRate, adopted }) => ({ round, wins, games, winRate, adopted });
  for (const en of [false, true]) {
    const report = payload(input, en);
    assert.equal("lastRace" in report, false);
    const focus = { game: 3, report: { players: 4, result:"loss", shots:10, survivalSec:20,
        durationSec:30, movingPct:80, fullSlotsSec:10, longestFullSec:2.1, rivalsLeft:1,
        events:Array.from({length:5},(_,i)=>({kind:"firstShot", frame:i*60, sec:i})) },
      advice: { suggestion:"多局测试换一种路线".repeat(20), check:"新地图换边".repeat(30) } };
    const reviewed = payload({...input, focus},en);
    assert.equal(reviewed.selectedGame.game,3);
    assert.equal(reviewed.history.length,history.length);
    assert.deepEqual(reviewed.history.slice(-2).map(h=>h.strategy), snapshot.slice(-2).map(h=>h.strategy));
    const noisy = payload({
      ...input, history: history.map(item => ({ ...item, reason: "改动" + "\u0000".repeat(60) })),
      focus: { ...focus, advice: { suggestion: "保留" + "\u0001".repeat(160), check: "比较" + "\ud800".repeat(90) } },
    }, en);
    assert.deepEqual(noisy.selectedGame.advice, { suggestion: "保留", check: "比较" });
    assert.equal(noisy.history.at(-1).reason, "改动");
    assert.equal(noisy.history.length, history.length);
    assert.deepEqual(report.history.map(score), snapshot.map(score));
    assert.deepEqual(report.history.slice(-2).map(h => h.strategy), snapshot.slice(-2).map(h => h.strategy));
    assert.deepEqual(history, snapshot);
  }
});

test("AI replies skip invalid, previously evaluated and equivalent plans before counting two distinct proposals", () => {
  const seen = new Set([strategyFingerprint(initialStrategy)]);
  const explicitDefaults = { ...initialStrategy, speed: "normal", dodge: "off", target: "nearest",
    targetStability: "flexible", fireIntervalMs: 900, rules: [] };
  const reversed = { ...shadowed, rules: shadowed.rules.toReversed() };
  const reply = JSON.stringify({
    analysis: "  先看\n规则  ",
    candidates: [
      null, { strategy: { ...initialStrategy, speed: "turbo" } }, explicitDefaults,
      { strategy: { ...source, rules: [shadowed.rules[0], shadowed.rules[0]] } },
      { reason: "  先试\n加速 ", strategy: shadowed },
      { strategy: { ...shadowed, speed: "normal" } },
      { reason: "换顺序", strategy: reversed }, { strategy: presets[3] },
    ],
  });
  const result = parseEvolutionReply("说明\n```json\n" + reply + "\n```", seen);
  assert.deepEqual(result, { analysis: "先看 规则", candidates: [
    { reason: "先试 加速", strategy: shadowed }, { reason: "换顺序", strategy: reversed },
  ] });
  assert.deepEqual([...seen], [strategyFingerprint(initialStrategy)]);
  for (const item of result.candidates) seen.add(strategyFingerprint(item.strategy));
  assert.throws(() => parseEvolutionReply(JSON.stringify({ candidates: [explicitDefaults, reversed, shadowed] }), seen));
});

test("the reply scanner respects quoted braces and rejects duplicate keys inside a strategy", () => {
  const wrapped = { reason: 'keep "} and {"', strategy: source };
  assert.deepEqual(parseEvolutionReply("Result " + JSON.stringify(wrapped) + " done.").candidates, [wrapped]);
  const duplicate = JSON.stringify(source).replace('"shoot":', '"sh\\u006fot":"always","shoot":');
  assert.throws(() => parseEvolutionReply('{"candidates":[{"strategy":' + duplicate + '}]}'), /Duplicate JSON key/);
  for (const bad of ["{", '{"candidates":[]}', '{"candidates":[null,1,{}]}',
    JSON.stringify({ strategy: { ...source, apiKey: "tkr_PRIVATE" } })]) {
    assert.throws(() => parseEvolutionReply(bad));
  }
});

// Script the model and training scores so ties and losing streaks are independent of game balance.
function experiment(rounds, winsFor = (round, index) => round + index) {
  const controller = new AbortController();
  const prompts = [], evaluated = [], logs = [], baselines = [];
  const input = {
    rounds, strategy: source, players: 2, en: false, signal: controller.signal,
    onBaseline: report => baselines.push(report),
    onRound: log => logs.push(log),
    async ask(prompt, round) {
      prompts.push(JSON.parse(prompt.split("\n").at(-1)));
      return JSON.stringify({ analysis: "Try both", candidates: [0, 1].map(i => ({
        strategy: { ...source, rerouteMs: 500 + 2 * round + i },
      })) });
    },
    async evaluate(plans, round) {
      evaluated.push(round);
      return plans.map((strategy, i) => {
        const wins = round === 0 ? 20 : winsFor(round, i);
        return {
          strategy, games: 32, score: { wins, draws: 0, losses: 32 - wins },
          winRate: Math.round(wins * 1000 / 32) / 10, vsOpponents: [],
          metrics: { games: 32, exits: 32 - wins, earlyExits: 1, selfExits: 0, duels: 32,
            duelWins: wins, medianExitSec: 10, rules: [] },
        };
      });
    },
  };
  return { input, controller, prompts, evaluated, logs, baselines };
}

test("even a losing model sends its own best proposal to validation, never the original or a later tie", async () => {
  const wins = [[1, 2], [4, 4], [3, 4], [2, 0]];
  const { input, prompts, logs } = experiment(wins.length, (round, i) => wins[round - 1][i]);
  const session = await evolve(input);
  assert.deepEqual(session.rounds, logs);
  assert.deepEqual(session.finalist, logs[1].attempts[0]);
  assert.equal(session.finalist.wins, 4);
  assert.notDeepEqual(session.finalist.strategy, source);
  assert.ok(logs.every(log => log.attempts.every(a => !a.adopted)));
  for (const [i, prompt] of prompts.entries()) {
    assert.deepEqual(prompt.champion.strategy, source);
    assert.deepEqual(prompt.history.map(h => h.wins), wins.slice(0, i).flat());
  }
  const validation = trainStrategy({
    strategy: source, candidate: session.finalist.strategy, players: input.players, seed: 42,
  });
  assert.equal(validation.changed, true);
  assert.deepEqual(validation.candidate, logs[1].attempts[0].strategy);
  assert.equal(validation.batches.length, 2);
  assert.deepEqual(validation.rounds, []);
});

test("only a strict win promotes a champion and both proposals reach the next round", async () => {
  const { input, prompts, logs } = experiment(3, (round, i) => [[20, 12], [21, 23], [23, 22]][round - 1][i]);
  const session = await evolve(input);
  assert.deepEqual(prompts[1].champion.strategy, source);
  assert.deepEqual(prompts[2].champion.strategy, logs[1].attempts[1].strategy);
  assert.deepEqual(prompts[2].history.map(h => h.adopted), [false, false, false, true]);
  assert.deepEqual(session.finalist, logs[1].attempts[1]);
  assert.ok(logs[2].attempts.every(a => !a.adopted));
});

test("a failed or duplicate reply stops requests immediately and preserves only completed rounds", async () => {
  for (const failure of ["request", "invalid"]) {
    for (const failAt of [1, 3]) {
      const { input, prompts, evaluated, logs } = experiment(5);
      const ask = input.ask;
      input.ask = async (prompt, round) => {
        const reply = await ask(prompt, round);
        if (round !== failAt) return reply;
        if (failure === "request") throw new Error("offline");
        return JSON.stringify(logs[0]?.best.strategy ?? source);
      };
      if (failAt === 1) {
        await assert.rejects(evolve(input), e => e instanceof EvolutionError && e.message === failure);
      } else {
        const partial = await evolve(input);
        assert.equal(partial.failure, failure);
        assert.deepEqual(partial.rounds, logs);
        assert.deepEqual(partial.finalist, logs[1].best);
      }
      assert.equal(prompts.length, failAt);
      assert.deepEqual(evaluated, failAt === 1 ? [0] : [0, 1, 2]);
      assert.equal(logs.length, failAt - 1);
    }
  }
});

test("cancellation before work, during a request or during evaluation never returns a partial finalist", async () => {
  for (const stage of ["before", "ask", "rejected", "evaluate"]) {
    const { input, controller, prompts, evaluated, logs } = experiment(4);
    if (stage === "before") controller.abort();
    else {
      const method = stage === "rejected" ? "ask" : stage;
      const run = input[method];
      input[method] = async (value, round) => {
        const result = await run(value, round);
        if (round === 2) {
          controller.abort();
          if (stage === "rejected") throw new Error("connection closed");
        }
        return result;
      };
    }
    await assert.rejects(evolve(input), { name: "AbortError" });
    assert.equal(prompts.length, stage === "before" ? 0 : 2);
    assert.deepEqual(evaluated, stage === "before" ? [] : stage === "evaluate" ? [0, 1, 2] : [0, 1]);
    assert.equal(logs.length, stage === "before" ? 0 : 1);
  }
});

test("evolution accepts 1–10 whole rounds, rejecting bad counts before evaluation or inference", async () => {
  for (const count of [0, -1, 1.5, 11, "3", NaN]) {
    const { input, prompts, evaluated } = experiment(count);
    await assert.rejects(evolve(input), RangeError);
    assert.deepEqual([prompts, evaluated], [[], []]);
  }
  for (const count of [1, 10]) {
    const { input, prompts, evaluated, baselines } = experiment(count);
    const session = await evolve(input);
    assert.deepEqual(baselines, [session.baseline]);
    assert.deepEqual(evaluated, Array.from({ length: count + 1 }, (_, i) => i));
    assert.equal(session.rounds.length, count);
    assert.equal(prompts.length, count);
    assert.equal(prompts.at(-1).history.length, 2 * (count - 1));
  }
});


test("16-player variant names keep individual stats bounded and paired validation uses one roster across models", () => {
  const { reports: [one] } = evaluateStrategies({ players: 16, seed, strategies: [source], exclude: [source] });
  assert.equal(one.vsOpponents.length, 15);
  assert.equal(new Set(one.vsOpponents.map(r => r.name)).size, 15);
  assert.ok(one.vsOpponents.every(o => o.games === one.games));
  const validate = candidate => trainStrategy({ strategy: source, candidate, players: 2, seed, fixedRoster: true });
  const a = validate(presets[0]), b = validate(presets[3]);
  assert.deepEqual(a.batches.map(x => x.before), b.batches.map(x => x.before));
  assert.deepEqual(a.review.before, b.review.before);
  assert.deepEqual(a.rounds, []);
  assert.deepEqual(b.rounds, []);
});
