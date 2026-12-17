import { simulateScores, type RuleUsage, type TrainingEvent } from "./engine.ts";
import {
  summarizeBehavior,
  type BehaviorMetrics,
  type BehaviorSample,
  type OpponentRoster,
} from "./objective.ts";
import { contestantTanks } from "./showcase-current.ts";
import { bots, parseStrategy, strategyFingerprint as fingerprint } from "./strategy.ts";
import { styleLineup } from "./style-lineup.ts";
import { maxPlayers, type GameMode, type Rule, type Strategy } from "./types.ts";

export type { TrainingEvent, BehaviorMetrics, OpponentRoster };
export type TrainingMetrics = {
  games: number;
  exits: number;
  earlyExits: number;
  selfExits: number;
  duels: number;
  duelWins: number;
  medianExitSec: number | null;
  rules: RuleUsage[];
  behavior?: BehaviorMetrics;
};
export type TrainingExample = {
  batch: 1 | 2;
  map: number;
  start: number;
  before: TrainingEvent;
  after: TrainingEvent;
};
export type TrainingRequest = {
  strategy: Strategy;
  players: number;
  seed?: number;
  /** Compare a supplied candidate without searching for a replacement. */
  candidate?: Strategy;
  /** Holdout opponents must not depend on which proposal the model sent. */
  fixedRoster?: boolean;
  mode?: GameMode;
  roster?: OpponentRoster;
  en?: boolean;
};
export type TrainingScore = { wins: number; draws: number; losses: number };
export type TrainingComparison = {
  before: TrainingScore;
  after: TrainingScore;
  deltaPP: number;
  intervalPP: [number, number];
  mapWins: number;
  mapTies: number;
  mapLosses: number;
};
export type TrainingResult = {
  strategy: Strategy;
  candidate: Strategy;
  changed: boolean;
  players: number;
  seed: number;
  mode?: GameMode;
  roster?: OpponentRoster;
  trainGames: number;
  totalGames: number;
  baseline: TrainingScore;
  rounds: { strategy: Strategy; score: TrainingScore; tried: number }[];
  batches: TrainingComparison[];
  comparison: TrainingComparison;
  rules: RuleUsage[];
  /** Paired validation only. No player identifiers or opponent plans. */
  review: { before: TrainingMetrics; after: TrainingMetrics; examples: TrainingExample[] };
  recommended: boolean;
};
export type TrainingProgress = {
  phase: "search" | "validation";
  round: number;
  games: number;
  percent: number;
};
export type TrainingMessage =
  | { type: "progress"; progress: TrainingProgress }
  | { type: "done"; result: TrainingResult }
  | { type: "evaluated"; reports: EvalReport[]; games: number }
  | { type: "error"; error: string };

export type OpponentStat = {
  name: string;
  games: number;
  wins: number;
  opponentWins: number;
};
export type EvalReport = {
  strategy: Strategy;
  score: TrainingScore;
  winRate: number;
  metrics: TrainingMetrics;
  behavior?: BehaviorMetrics;
  vsOpponents: OpponentStat[];
  games: number;
};
export type EvaluateRequest = {
  kind: "evaluate";
  strategies: Strategy[];
  players: number;
  seed: number;
  exclude?: Strategy[];
  mode?: GameMode;
  roster?: OpponentRoster;
  en?: boolean;
};
// Browser matches can only score submitted plans. Offline tools retain the legacy search API.
export type WorkerRequest = (TrainingRequest & { candidate: Strategy }) | EvaluateRequest;

type Fixture = { seed: number; opponents: Strategy[]; opponentNames?: string[] };
type Pair = { before: TrainingScore; after: TrainingScore };
const normalize = (plan: Strategy) => parseStrategy(JSON.stringify(plan));

export { fingerprint as strategyFingerprint };
const botNameByFingerprint = new Map(bots.map((b) => [fingerprint(b.strategy), b.tank.name]));

export function rosterOpponents(roster: OpponentRoster, en = false): { name: string; strategy: Strategy }[] {
  if (roster === "styles") {
    return styleLineup(en).map((item) => ({ name: item.tank.name, strategy: item.strategy }));
  }
  if (roster === "models") {
    return contestantTanks.map((item) => ({ name: item.tank.name, strategy: item.strategy }));
  }
  return bots.map((item) => ({ name: item.tank.name, strategy: item.strategy }));
}

function random(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

/** All candidates complete a whole rotation on every map, including 16-player fields. */
export function trainingPlan(players: number) {
  if (!Number.isInteger(players) || players < 2 || players > maxPlayers)
    throw new Error("Invalid player count / 参赛数量无效");
  return { searchMaps: Math.ceil(32 / players), batchMaps: Math.ceil(64 / players), rounds: 3 };
}

// Hold back opponents during search if space permits. Large fields and exact
// bot matches get deterministic variants; these never use uploaded strategies.
function trainingBots(
  players: number,
  batch: number,
  exclude: Strategy[],
  roster: OpponentRoster = "bots",
  en = false,
): { plan: Strategy; name?: string }[] {
  if (roster === "styles" || roster === "models") {
    const featured = rosterOpponents(roster, en);
    const pool: { plan: Strategy; name?: string }[] = featured.map((item) => ({
      plan: item.strategy,
      name: item.name,
    }));
    if (pool.length >= players - 1) return pool;
    const occupied = new Set([...exclude.map(fingerprint), ...pool.map((p) => fingerprint(p.plan))]);
    for (const bot of bots) {
      const sig = fingerprint(bot.strategy);
      if (occupied.has(sig)) continue;
      occupied.add(sig);
      pool.push({ plan: bot.strategy, name: bot.tank.name });
      if (pool.length >= players - 1) return pool;
    }
    for (const pace of ["fast", "slow"] as const) {
      for (const { strategy: bot } of bots) {
        const variant: Strategy = {
          ...bot,
          route: bot.route === "shortest" ? "fewTurns" : "shortest",
          speed: bot.speed === pace ? "normal" : pace,
        };
        if (batch === 1) variant.target = bot.target === "nearest" ? "visible" : "nearest";
        if (batch === 2) variant.shoot = bot.shoot === "always" ? "onSight" : "always";
        const sig = fingerprint(variant);
        if (occupied.has(sig)) continue;
        occupied.add(sig);
        pool.push({ plan: variant });
        if (pool.length >= players - 1) return pool;
      }
    }
    throw new Error("Insufficient distinct practice opponents");
  }
  const occupied = new Set(exclude.map(fingerprint));
  const pool: Strategy[] = [];
  function add(plan: Strategy) {
    const signature = fingerprint(plan);
    if (occupied.has(signature)) return;
    occupied.add(signature);
    pool.push(plan);
  }
  for (const bot of bots) add(bot.strategy);
  if (batch === 0) pool.splice(Math.max(4, players - 1));
  if (pool.length >= players - 1) return pool.map((plan) => ({ plan, name: botNameByFingerprint.get(fingerprint(plan)) }));

  // Two variants per preset cover even a 16-player game with two excluded
  // presets. Holdout variants differ from those seen during search.
  for (const pace of ["fast", "slow"] as const) {
    for (const { strategy: bot } of bots) {
      const variant: Strategy = {
        ...bot,
        route: bot.route === "shortest" ? "fewTurns" : "shortest",
        speed: bot.speed === pace ? "normal" : pace,
      };
      if (batch === 1) variant.target = bot.target === "nearest" ? "visible" : "nearest";
      if (batch === 2) variant.shoot = bot.shoot === "always" ? "onSight" : "always";
      add(variant);
      if (pool.length === players - 1) return pool.map((plan) => ({ plan, name: botNameByFingerprint.get(fingerprint(plan)) }));
    }
  }
  throw new Error("Insufficient distinct practice opponents");
}

/** Equalize opponent exposure per batch; shuffle ties and rotate all starts. */
export function trainingFixtures(
  seed: number,
  players: number,
  batch: 0 | 1 | 2,
  exclude: Strategy[],
  roster: OpponentRoster = "bots",
  en = false,
): Fixture[] {
  const { searchMaps, batchMaps } = trainingPlan(players);
  const pool = trainingBots(players, batch, exclude, roster, en).map((item) => ({ ...item, visits: 0 }));
  const start = seed + batch * 100;
  const rng = random(start ^ 0x31a1897b);
  let last: Strategy | undefined;
  return Array.from({ length: batch ? batchMaps : searchMaps }, (_, i) => {
    for (let j = pool.length - 1; j > 0; j--) {
      const k = Math.floor(rng() * (j + 1));
      [pool[j], pool[k]] = [pool[k], pool[j]];
    }
    pool.sort((a, b) => a.visits - b.visits || Number(a.plan === last) - Number(b.plan === last));
    const chosen = pool.slice(0, players - 1);
    const opponents = chosen.map((item) => {
      item.visits++;
      return item.plan;
    });
    const opponentNames = chosen.map((item, idx) => item.name ?? `Bot ${idx + 1}`);
    if (players === 2) last = opponents[0];
    return { seed: (start + i) & 0x7fffffff, opponents, opponentNames };
  });
}

function proposals(plan: Strategy, players: number, round: number, trace: RuleUsage[]): Strategy[] {
  const alternate = plan.route === "fewTurns" ? "shortest" : "fewTurns";
  const pace = plan.speed === "fast" ? "normal" : "fast";
  const variants: Strategy[] = [];
  if (round === 1) {
    variants.push(
      { ...plan, dodge: "sidestep" },
      { ...plan, speed: pace },
      { ...plan, fireIntervalMs: 900 },
      { ...plan, route: alternate },
      { ...plan, rerouteMs: 500 },
      { ...plan, speed: "slow" },
      { ...plan, dodge: "brake" },
    );
  } else if (round === 2) {
    const rules = plan.rules ?? [];
    // Try restoring a shadowed condition first. Do not delete other rules or
    // change the order of any unrelated conditions.
    const blocked = trace
      .filter((r) => r.available > 0 && r.selected === 0)
      .sort((a, b) => b.available - a.available);
    for (const { when } of blocked) {
      const rule = rules.find((r) => r.when === when);
      if (rule) variants.push({ ...plan, rules: [rule, ...rules.filter((r) => r !== rule)] });
    }
    const edits: Rule[] = [
      { when: "danger", dodge: "sidestep" },
      { when: "duel", speed: pace },
      ...(players > 2 ? [{ when: "crowded", target: "leader" } as const] : []),
      { when: "hidden", speed: "fast" },
      { when: "visible", speed: "slow" },
      { when: "stuck", route: alternate },
    ];
    for (const edit of edits) {
      if (rules.some((r) => r.when === edit.when)) {
        variants.push({ ...plan, rules: rules.map((r) => r.when === edit.when ? { ...r, ...edit } : r) });
      } else if (rules.length < 8) {
        variants.push({ ...plan, rules: [edit, ...rules] });
      }
    }
  } else {
    if (players > 2) {
      variants.push({ ...plan, targetStability: plan.targetStability === "focused" ? "flexible" : "focused" });
    }
    variants.push(
      { ...plan, shoot: plan.shoot === "always" ? "onSight" : "always" },
      ...(players > 2 ? [{ ...plan, target: plan.target === "visible" ? "nearest" : "visible" } as const] : []),
      { ...plan, route: alternate },
      { ...plan, fireIntervalMs: 1200 },
      { ...plan, speed: pace },
      { ...plan, rerouteMs: 750 },
      { ...plan, fireIntervalMs: 1500 },
    );
  }
  return variants.map(normalize);
}

function total(rows: TrainingScore[]): TrainingScore {
  const score = { wins: 0, draws: 0, losses: 0 };
  for (const row of rows) {
    score.wins += row.wins;
    score.draws += row.draws;
    score.losses += row.losses;
  }
  return score;
}

// The games on each map are related. Resample whole paired maps, never starts.
function compare(pairs: Pair[], players: number): TrainingComparison {
  const before = total(pairs.map((r) => r.before));
  const after = total(pairs.map((r) => r.after));
  const diffs = pairs.map((r) => r.after.wins - r.before.wins);
  const pp = 100 / (pairs.length * players);
  const rng = random(84704);
  const samples = new Float64Array(10000);
  for (let i = 0; i < samples.length; i++) {
    let delta = 0;
    for (let j = 0; j < diffs.length; j++) delta += diffs[Math.floor(rng() * diffs.length)];
    samples[i] = delta * pp;
  }
  samples.sort();
  return {
    before, after,
    deltaPP: (after.wins - before.wins) * pp,
    intervalPP: [samples[249], samples[9749]],
    mapWins: diffs.filter((d) => d > 0).length,
    mapTies: diffs.filter((d) => d === 0).length,
    mapLosses: diffs.filter((d) => d < 0).length,
  };
}

type Audit = { rules: RuleUsage[]; events: TrainingEvent[]; behavior: BehaviorSample[] };

function audit(plan: Strategy): Audit {
  return { rules: plan.rules?.map(({ when }) => ({ when, available: 0, selected: 0 })) ?? [], events: [], behavior: [] };
}

/** Percentiles omit survivors rather than pretending they exited at match end. */
function metrics({ events, rules, behavior }: Audit): TrainingMetrics {
  const exited = events.filter(e => e.end !== "win" && e.end !== "timeout").sort((a, b) => a.sec - b.sec);
  const n = exited.length;
  const median = n ? (exited[Math.floor((n - 1) / 2)].sec + exited[Math.floor(n / 2)].sec) / 2 : null;
  const summary = behavior.length ? summarizeBehavior(behavior) : undefined;
  return {
    games: events.length,
    exits: n,
    earlyExits: exited.filter(e => e.sec <= 5).length,
    selfExits: exited.filter(e => e.end === "self").length,
    duels: events.filter(e => e.duel).length,
    duelWins: events.filter(e => e.duel && e.end === "win").length,
    medianExitSec: median === null ? null : Math.round(median * 100) / 100,
    rules,
    ...(summary ? { behavior: summary } : {}),
  };
}

// Sample a gain, a regression and a changed exit or duel. Include the other
// batch when possible, without choosing the most dramatic outlier.
function examples(before: TrainingEvent[], after: TrainingEvent[], players: number): TrainingExample[] {
  const picked: TrainingExample[] = [];
  const seen = new Set<number>();
  const half = before.length / 2;
  function first(predicate: (a: TrainingEvent, b: TrainingEvent) => boolean) {
    const match = (a: TrainingEvent, i: number) => !seen.has(i) && predicate(a, after[i]);
    let i = picked.length && picked.every(e => e.batch === 1)
      ? before.findIndex((a, i) => i >= half && match(a, i)) : -1;
    if (i < 0) i = before.findIndex(match);
    if (i < 0) return;
    seen.add(i);
    picked.push({
      batch: i < half ? 1 : 2,
      map: Math.floor((i % half) / players) + 1,
      start: i % players + 1,
      before: before[i],
      after: after[i],
    });
  }
  first((a, b) => a.end !== "win" && b.end === "win");
  first((a, b) => a.end === "win" && b.end !== "win");
  first((a, b) => a.end !== b.end && (a.end === "self" || b.end === "self"));
  if (picked.length < 3) first((a, b) => a.duel !== b.duel ||
    (a.end !== "win" && b.end !== "win" && (a.end !== b.end || (a.sec <= 5) !== (b.sec <= 5))));
  return picked;
}

/** Deterministically reconstruct the exact paired fixture for any validation example without bloating review data. */
export function exampleFixture(
  result: Pick<TrainingResult, "seed" | "players" | "strategy" | "candidate" | "roster" | "mode">,
  example: Pick<TrainingExample, "batch" | "map" | "start">,
  fixedRoster = true,
  en = false,
) {
  const exclude = fixedRoster ? [result.strategy] : [result.strategy, result.candidate];
  const batch = trainingFixtures(result.seed, result.players, example.batch, exclude, result.roster ?? "bots", en);
  const fixture = batch[example.map - 1];
  if (!fixture) return null;
  return {
    mapSeed: fixture.seed,
    leg: example.start - 1,
    opponents: fixture.opponents,
    opponentNames: fixture.opponentNames ?? fixture.opponents.map((_, i) => `Bot ${i + 1}`),
    mode: result.mode ?? ("classic" as GameMode),
  };
}

/** CPU-only. Invoke from the dedicated worker so termination always cancels immediately. */
export function trainStrategy(input: TrainingRequest, notify?: (progress: TrainingProgress) => void): TrainingResult {
  const { players } = input;
  const mode: GameMode = input.mode ?? "classic";
  const roster: OpponentRoster = input.roster ?? "bots";
  const en = !!input.en;
  const seed = input.seed ?? (crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0x7fffffff) throw new Error("Invalid seed / 地图种子无效");
  const plan = trainingPlan(players);
  const strategy = normalize(input.strategy);
  const supplied = input.candidate === undefined ? undefined : normalize(input.candidate);
  // Keep the number of full-field series bounded even with 16 entrants.
  const limit = players >= 12 ? 3 : players >= 7 ? 4 : 6;
  const search = trainingFixtures(seed, players, 0, [strategy], roster, en);
  const batchSize = plan.batchMaps;
  const rules = audit(strategy).rules;
  let totalGames = 0;
  let lastPercent = -1;
  const searchBudget = search.length * (supplied ? 1 : 1 + plan.rounds * limit);
  const work = searchBudget + 4 * batchSize;
  function progress(phase: TrainingProgress["phase"], round: number, step: number) {
    const percent = Math.floor((step * 100) / work);
    if (percent !== lastPercent) {
      notify?.({ phase, round, games: totalGames, percent });
      lastPercent = percent;
    }
  }
  function run(
    plan: Strategy,
    match: Fixture,
    trace?: RuleUsage[],
    events?: TrainingEvent[],
    behavior?: BehaviorSample[],
  ): TrainingScore {
    const winners = simulateScores([plan, ...match.opponents], match.seed, trace, events, mode, behavior);
    totalGames += winners.length;
    const wins = winners.filter((w) => w === 0).length;
    const draws = winners.filter((w) => w === null).length;
    return { wins, draws, losses: winners.length - wins - draws };
  }
  function grade(plan: Strategy, round: number, trace?: RuleUsage[]) {
    return total(search.map((match) => {
      progress("search", round, totalGames / players);
      return run(plan, match, trace);
    }));
  }
  const baseline = grade(strategy, 1, rules);
  let candidate = supplied ?? strategy;
  let best = baseline;
  const rounds: TrainingResult["rounds"] = [];
  const visited = new Set([fingerprint(strategy)]);
  if (!supplied) {
    for (let round = 1; round <= plan.rounds; round++) {
      let tried = 0;
      for (const proposal of proposals(candidate, players, round, rules)) {
        const key = fingerprint(proposal);
        if (visited.has(key)) continue;
        visited.add(key);
        const score = grade(proposal, round);
        // Optimize the same thing the user sees: a tie in wins keeps the earlier plan.
        if (score.wins > best.wins) {
          candidate = proposal;
          best = score;
        }
        if (++tried === limit) break;
      }
      rounds.push({ strategy: candidate, score: best, tried });
    }
  }
  const trainGames = totalGames;
  const changed = fingerprint(candidate) !== fingerprint(strategy);
  // Freeze the winner before generating either evaluation batch. Neither is
  // consulted by the search, even when the second batch reverses the first.
  const pairs: Pair[] = [];
  const batches: TrainingComparison[] = [];
  const original = audit(strategy), proposed = audit(candidate);
  for (const round of [1, 2] as const) {
    const batch = trainingFixtures(
      seed,
      players,
      round,
      input.fixedRoster ? [strategy] : [strategy, candidate],
      roster,
      en,
    );
    const rows = batch.map((match, i) => {
      const step = searchBudget + 2 * ((round - 1) * batchSize + i);
      progress("validation", round, step);
      const before = run(strategy, match, original.rules, original.events, original.behavior);
      progress("validation", round, step + 1);
      return { before, after: run(candidate, match, proposed.rules, proposed.events, proposed.behavior) };
    });
    pairs.push(...rows);
    batches.push(compare(rows, players));
  }
  const comparison = compare(pairs, players);
  const recommended = changed && batches.every((b) => b.deltaPP > 0) && comparison.intervalPP[0] > 0;
  progress("validation", 2, work);
  return {
    strategy, candidate, players, seed,
    ...(mode !== "classic" ? { mode } : {}),
    ...(roster !== "bots" ? { roster } : {}),
    changed, trainGames, totalGames, baseline,
    rounds, batches, comparison, rules, recommended,
    review: {
      before: metrics(original), after: metrics(proposed),
      examples: examples(original.events, proposed.events, players),
    },
  };
}

/** Fast diagnostic evaluation of one or more strategies on the same training fixtures. */
export function evaluateStrategies(
  input: Omit<EvaluateRequest, "kind">,
  notify?: (progress: TrainingProgress) => void,
): { reports: EvalReport[]; games: number } {
  const { players, seed } = input;
  const mode: GameMode = input.mode ?? "classic";
  const roster: OpponentRoster = input.roster ?? "bots";
  const en = !!input.en;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0x7fffffff) throw new Error("Invalid seed / 地图种子无效");
  trainingPlan(players);
  if (!input.strategies.length) return { reports: [], games: 0 };
  const exclude = (input.exclude ?? []).map(normalize);
  const fixtures = trainingFixtures(seed, players, 0, exclude, roster, en);
  const totalSteps = Math.max(1, input.strategies.length * fixtures.length);
  let step = 0;
  let totalGames = 0;
  let lastPercent = -1;
  function reportProgress() {
    const percent = Math.floor((step * 100) / totalSteps);
    if (percent !== lastPercent) {
      notify?.({ phase: "search", round: 1, games: totalGames, percent });
      lastPercent = percent;
    }
  }
  const reports: EvalReport[] = [];
  // Large fields use additional bots. Give each a stable name so its games
  // are counted once per fixture, even if several variants play together.
  const names = new Map(botNameByFingerprint);
  if (roster === "styles" || roster === "models") {
    for (const entry of rosterOpponents(roster, en)) {
      names.set(fingerprint(entry.strategy), entry.name);
    }
  }
  let variant = 0;
  for (const match of fixtures) {
    for (let j = 0; j < match.opponents.length; j++) {
      const bot = match.opponents[j];
      const key = fingerprint(bot);
      if (!names.has(key)) names.set(key, match.opponentNames?.[j] ?? "Variant " + ++variant);
    }
  }
  for (const rawPlan of input.strategies) {
    const plan = normalize(rawPlan);
    const a = audit(plan);
    const score = { wins: 0, draws: 0, losses: 0 };
    const byOpponent = new Map<string, OpponentStat>();
    for (const match of fixtures) {
      reportProgress();
      const winners = simulateScores([plan, ...match.opponents], match.seed, a.rules, a.events, mode, a.behavior);
      totalGames += winners.length;
      const wins = winners.filter((w) => w === 0).length;
      const draws = winners.filter((w) => w === null).length;
      score.wins += wins;
      score.draws += draws;
      score.losses += winners.length - wins - draws;
      for (let j = 0; j < match.opponents.length; j++) {
        const name = names.get(fingerprint(match.opponents[j]))!;
        const stat = byOpponent.get(name) ?? { name, games: 0, wins: 0, opponentWins: 0 };
        stat.games += winners.length;
        stat.wins += wins;
        stat.opponentWins += winners.filter((w) => w === j + 1).length;
        byOpponent.set(name, stat);
      }
      step++;
    }
    const games = score.wins + score.draws + score.losses;
    const vsOpponents = [...byOpponent.values()].sort(
      (x, y) => y.opponentWins / Math.max(1, y.games) - x.opponentWins / Math.max(1, x.games) || x.name.localeCompare(y.name),
    );
    const m = metrics(a);
    reports.push({
      strategy: plan,
      score,
      winRate: games ? Math.round((score.wins * 1000) / games) / 10 : 0,
      metrics: m,
      ...(m.behavior ? { behavior: m.behavior } : {}),
      vsOpponents,
      games,
    });
  }
  notify?.({ phase: "search", round: 1, games: totalGames, percent: 100 });
  return { reports, games: totalGames };
}
