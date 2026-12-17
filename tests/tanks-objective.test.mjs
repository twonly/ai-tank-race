import assert from "node:assert/strict";
import { test } from "node:test";
import { evolutionBudget, evolutionPrompt, parseEvolutionReply } from "../lib/tanks/coach.ts";
import { simulateScores, simulateSeries } from "../lib/tanks/engine.ts";
import { evolve } from "../lib/tanks/evolution.ts";
import {
  behaviorArchetype,
  checkParamLock,
  scoreReport,
  summarizeBehavior,
} from "../lib/tanks/objective.ts";
import { movementStory } from "../lib/tanks/story.ts";
import { initialStrategy, presets } from "../lib/tanks/strategy.ts";
import { styleLineup } from "../lib/tanks/style-lineup.ts";
import { evaluateStrategies, exampleFixture, trainStrategy } from "../lib/tanks/training.ts";

test("score-only behavior tracking agrees with story.ts movement measurements", () => {
  const styles = styleLineup(false);
  const plans = styles.map((s) => s.strategy);
  const samples = [];
  simulateScores(plans, 30, undefined, undefined, "classic", samples);
  const games = simulateSeries(plans, 30, "classic");
  assert.equal(samples.length, games.length);

  let storyChased = 0;
  let storyClosing = 0;
  let storyNearHome = 0;
  let storyAliveFrames = 0;
  let storyCells = 0;
  for (const g of games) {
    const st = movementStory(g);
    const last = st.samples.at(-1).cars[0];
    if (last.longest >= 0.8) storyChased++;
    storyClosing += last.closing;
    storyNearHome += last.nearHome;
    storyAliveFrames += Math.round(last.seconds * 60);
    storyCells += last.cells;
  }
  const fast = summarizeBehavior(samples);
  const storyChasePct = Math.round((storyChased * 1000) / games.length) / 10;
  const storyNearPct = Math.round((storyNearHome * 1000) / storyAliveFrames) / 10;
  const storyAvgCells = Math.round((storyCells * 10) / games.length) / 10;
  assert.equal(fast.chasePct, storyChasePct);
  assert.ok(Math.abs(fast.nearHomePct - storyNearPct) <= 2, `nearHome ${fast.nearHomePct} vs ${storyNearPct}`);
  assert.ok(Math.abs(fast.avgCells - storyAvgCells) <= 0.5, `avgCells ${fast.avgCells} vs ${storyAvgCells}`);
});

test("objective presets differentiate aggressive, guard, safe and counter strategies", () => {
  const [fox, cat, turtle] = styleLineup(false).map((s) => s.strategy);
  const { reports } = evaluateStrategies({
    strategies: [fox, cat, turtle],
    players: 4,
    seed: 12345,
    roster: "styles",
    en: false,
  });
  const [foxRep, , turtleRep] = reports;
  assert.ok(foxRep.behavior && turtleRep.behavior);
  assert.ok(foxRep.behavior.chasePct > turtleRep.behavior.chasePct);
  assert.ok(turtleRep.behavior.nearHomePct > foxRep.behavior.nearHomePct);
  assert.equal(behaviorArchetype(foxRep.behavior, false), "主动紧追型");
  assert.equal(behaviorArchetype(turtleRep.behavior, false), "守区伏击型");

  const aggFox = scoreReport(foxRep, { goal: "aggressive" }, 4);
  const aggTurtle = scoreReport(turtleRep, { goal: "aggressive" }, 4);
  assert.ok(aggFox.styleScore > aggTurtle.styleScore, "Fox should score higher on aggressive style");

  const guardFox = scoreReport(foxRep, { goal: "guard" }, 4);
  const guardTurtle = scoreReport(turtleRep, { goal: "guard" }, 4);
  assert.ok(guardTurtle.styleScore > guardFox.styleScore, "Turtle should score higher on guard style");

  const risky = {
    games: 32,
    winRate: 50,
    score: { wins: 16, draws: 0, losses: 16 },
    metrics: { exits: 16, earlyExits: 8, selfExits: 10, duels: 16, duelWins: 16, medianExitSec: 6 },
    behavior: { chasePct: 10, closingPct: 15, nearHomePct: 20, movingPct: 90, avgCells: 6, timeouts: 0 },
  };
  const clean = {
    ...risky,
    metrics: { exits: 16, earlyExits: 0, selfExits: 0, duels: 24, duelWins: 16, medianExitSec: 18 },
  };
  assert.ok(scoreReport(clean, { goal: "safe" }, 4).total > scoreReport(risky, { goal: "safe" }, 4).total + 15);

  const counterHigh = {
    ...clean,
    vsOpponents: [{ name: "赤狐", games: 32, wins: 24, opponentWins: 4 }],
  };
  const counterLow = {
    ...clean,
    vsOpponents: [{ name: "赤狐", games: 32, wins: 6, opponentWins: 22 }],
  };
  assert.ok(
    scoreReport(counterHigh, { goal: "counter", targetOpponent: "赤狐" }, 4).total >
      scoreReport(counterLow, { goal: "counter", targetOpponent: "赤狐" }, 4).total + 18,
  );
});

test("paramLock strictly validates movementOnly and rulesOnly constraints in parseEvolutionReply", () => {
  const base = {
    ...initialStrategy,
    speed: "normal",
    dodge: "sidestep",
    rules: [{ when: "danger", dodge: "sidestep" }],
  };
  const validMove = { ...base, preferredGap: 1.5, pursuitMs: 1200, roamRadius: 6 };
  const invalidMove = { ...base, speed: "fast", preferredGap: 1.5 };
  const validRule = { ...base, rules: [{ when: "danger", dodge: "sidestep" }, { when: "duel", speed: "fast" }] };
  const invalidRule = { ...base, preferredGap: 1, rules: validRule.rules };

  assert.equal(checkParamLock(base, validMove, "movementOnly"), true);
  assert.equal(checkParamLock(base, invalidMove, "movementOnly"), false);
  assert.equal(checkParamLock(base, validRule, "rulesOnly"), true);
  assert.equal(checkParamLock(base, invalidRule, "rulesOnly"), false);

  const raw = JSON.stringify({
    analysis: "test lock",
    candidates: [
      { reason: "bad speed change", strategy: invalidMove },
      { reason: "valid movement tweak", strategy: validMove },
    ],
  });
  const parsed = parseEvolutionReply(raw, new Set(), "movementOnly", base);
  assert.equal(parsed.candidates.length, 1);
  assert.deepEqual(parsed.candidates[0].strategy.preferredGap, 1.5);
});

test("styles, models and frenzy mode evaluate cleanly and exampleFixture reproduces paired replays", () => {
  const stylesEval = evaluateStrategies({
    strategies: [presets[1]],
    players: 4,
    seed: 77,
    roster: "styles",
    mode: "frenzy",
    en: false,
  });
  assert.equal(stylesEval.reports[0].vsOpponents.length, 3);
  assert.deepEqual(
    stylesEval.reports[0].vsOpponents.map((o) => o.name).sort(),
    ["蓝猫", "赤狐", "青龟"].sort(),
  );

  const modelsEval = evaluateStrategies({
    strategies: [presets[1]],
    players: 6,
    seed: 77,
    roster: "models",
    en: false,
  });
  assert.equal(modelsEval.reports[0].vsOpponents.length, 6);
  assert.ok(modelsEval.reports[0].vsOpponents.some((o) => o.name === "Gemini 4 Neon"));

  const validation = trainStrategy({
    strategy: presets[0],
    candidate: presets[3],
    players: 4,
    seed: 88,
    roster: "styles",
    mode: "classic",
    fixedRoster: true,
    en: false,
  });
  assert.ok(validation.review.examples.length > 0);
  const ex = validation.review.examples[0];
  const fx = exampleFixture(validation, ex, true, false);
  assert.ok(fx);
  const beforeGame = simulateSeries([validation.strategy, ...fx.opponents], fx.mapSeed, fx.mode)[fx.leg];
  const afterGame = simulateSeries([validation.candidate, ...fx.opponents], fx.mapSeed, fx.mode)[fx.leg];
  assert.equal(beforeGame.winner === 0, ex.before.end === "win");
  assert.equal(afterGame.winner === 0, ex.after.end === "win");
});

test("evolve with config and chooseRound injects objective, behavior, directive and round coaching notes", async () => {
  const prompts = [];
  const chosenHistory = [];
  const controller = new AbortController();
  const base = presets[1];
  const config = {
    goal: "aggressive",
    roster: "styles",
    mode: "frenzy",
    directive: "保持近身压迫，别在开局自杀",
    lock: "none",
  };
  const session = await evolve({
    strategy: base,
    players: 4,
    rounds: 3,
    config,
    en: false,
    signal: controller.signal,
    onBaseline: () => {},
    onRound: (r) => chosenHistory.push(r),
    async evaluate(plans) {
      return evaluateStrategies({
        strategies: plans,
        players: 4,
        seed: 55,
        roster: "styles",
        mode: "frenzy",
        en: false,
      }).reports;
    },
    async ask(prompt, round) {
      assert.ok(Buffer.byteLength(prompt) <= evolutionBudget);
      prompts.push(JSON.parse(prompt.split("\n").at(-1)));
      return JSON.stringify({
        analysis: `第${round}轮分析`,
        candidates: [
          {
            reason: "近身快速追击",
            strategy: { ...base, speed: "fast", preferredGap: 1, pursuitMs: 1500 + round * 200, roamRadius: 8 },
          },
          {
            reason: "中距拉扯",
            strategy: { ...base, speed: "normal", preferredGap: 2.5, pursuitMs: 250 * round, roamRadius: 4 },
          },
        ],
      });
    },
    async chooseRound(log) {
      // User picks candidate B in round 1 and adds a note; stops early after round 2.
      if (log.round === 1) return { selectedIndex: 1, note: "下轮把间距缩到 1.5 格以内" };
      return { selectedIndex: 0, stopEarly: true };
    },
  });

  assert.equal(session.rounds.length, 2, "Should stop early after round 2");
  assert.equal(prompts[0].objective.goal, "aggressive");
  assert.equal(prompts[0].mode, "frenzy");
  assert.equal(prompts[0].roster, "styles");
  assert.equal(prompts[0].userDirective, "保持近身压迫，别在开局自杀");
  assert.ok(prompts[0].champion.behavior);
  assert.ok(prompts[0].opponentProfiles["赤狐"]);
  assert.equal(prompts[1].roundNote, "下轮把间距缩到 1.5 格以内");
  assert.equal(session.rounds[0].userPicked, 1);
  assert.equal(session.rounds[0].attempts[1].adopted, true);
  assert.ok(typeof session.baselineFitness?.total === "number");
});
