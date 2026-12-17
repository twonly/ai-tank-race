import { evolutionPrompt, parseEvolutionReply, type RaceSummary, type GameFocus, type EvolutionAttempt } from "./coach.ts";
import { scoreReport, type EvolutionConfig, type FitnessBreakdown } from "./objective.ts";
import { strategyFingerprint, type EvalReport } from "./training.ts";
import type { Strategy } from "./types.ts";

export const maxRounds = 10;

export type RoundChoice = {
  /** 0 or 1 to adopt that candidate as next champion; -1 to keep current champion. */
  selectedIndex: number;
  note?: string;
  stopEarly?: boolean;
};

export type RoundResult = {
  round: number;
  analysis: string;
  attempts: EvolutionAttempt[];
  best: EvolutionAttempt;
  userNote?: string;
  userPicked?: number;
};
export type Session = {
  baseline: EvalReport;
  baselineFitness?: FitnessBreakdown;
  config?: EvolutionConfig;
  rounds: RoundResult[];
  // Keep the best model output separate from the incumbent. Even a losing
  // model must be measured on held-out maps, not credited with the original.
  finalist: EvolutionAttempt;
  failure?: "request" | "invalid";
};

type Experiment = {
  strategy: Strategy;
  players: number;
  rounds: number;
  race?: RaceSummary;
  focus?: GameFocus;
  config?: EvolutionConfig;
  en: boolean;
  signal: AbortSignal;
  evaluate: (plans: Strategy[], round: number) => Promise<EvalReport[]>;
  ask: (prompt: string, round: number) => Promise<string>;
  onBaseline: (report: EvalReport, fitness?: FitnessBreakdown) => void;
  onRound: (result: RoundResult) => void;
  chooseRound?: (result: RoundResult) => Promise<RoundChoice | null>;
};

export class EvolutionError extends Error {
  constructor(code: "request" | "invalid") {
    super(code);
  }
}

function isBetter(
  candidate: { wins: number; fitness?: number },
  incumbent: { wins: number; fitness?: number },
  useFitness: boolean,
): boolean {
  if (!useFitness) return candidate.wins > incumbent.wins;
  const cf = candidate.fitness ?? candidate.wins;
  const bf = incumbent.fitness ?? incumbent.wins;
  if (cf !== bf) return cf > bf;
  return candidate.wins > incumbent.wins;
}

/** Only the selected model writes proposals. Never retry a failed round with another model or a local search. */
export async function evolve(input: Experiment): Promise<Session> {
  const { rounds: totalRounds, strategy, players, race, config, signal } = input;
  if (!Number.isInteger(totalRounds) || totalRounds < 1 || totalRounds > maxRounds) throw new RangeError("Invalid round count");
  signal.throwIfAborted();
  const [baseline] = await input.evaluate([strategy], 0);
  signal.throwIfAborted();
  const useFitness = !!config;
  const baselineFitness = config ? scoreReport(baseline, config, players) : undefined;
  input.onBaseline(baseline, baselineFitness);
  let champion = baseline;
  let championScore = { wins: baseline.score.wins, fitness: baselineFitness?.total };
  let finalist: EvolutionAttempt | undefined;
  let pendingNote: string | undefined;
  const history: EvolutionAttempt[] = [];
  const rounds: RoundResult[] = [];
  const seen = new Set([strategyFingerprint(strategy)]);
  for (let round = 1; round <= totalRounds; round++) {
    signal.throwIfAborted();
    const { prompt } = evolutionPrompt(
      { players, round, totalRounds, race, focus: input.focus, config, userNote: pendingNote, baseline, champion, history },
      input.en,
    );
    let answer: string | undefined;
    let reply;
    try {
      answer = await input.ask(prompt, round);
      signal.throwIfAborted();
      reply = parseEvolutionReply(answer, seen, config?.lock ?? "none", champion.strategy);
    } catch {
      signal.throwIfAborted();
      const failure = answer === undefined ? "request" : "invalid";
      // A partial run is still usable. No additional inference on failure.
      if (finalist) return { baseline, baselineFitness, config, rounds, finalist, failure };
      throw new EvolutionError(failure);
    }
    const reports = await input.evaluate(reply.candidates.map((c) => c.strategy), round);
    signal.throwIfAborted();
    if (reports.length !== reply.candidates.length || reports.some((report, i) =>
      report.games !== baseline.games || strategyFingerprint(report.strategy) !== strategyFingerprint(reply.candidates[i].strategy)
    )) throw new Error("Mismatched evaluation");
    const attempts: EvolutionAttempt[] = reports.map((report, i) => {
      seen.add(strategyFingerprint(report.strategy));
      const breakdown = config ? scoreReport(report, config, players) : undefined;
      return {
        round,
        strategy: report.strategy,
        reason: reply.candidates[i].reason || reply.analysis,
        wins: report.score.wins,
        games: report.games,
        winRate: report.winRate,
        earlyExits: report.metrics.earlyExits,
        selfExits: report.metrics.selfExits,
        adopted: false,
        ...(breakdown ? { fitness: breakdown.total, breakdown } : {}),
        ...(report.behavior ? { behavior: report.behavior } : {}),
      };
    });
    // Tie breaks are stable. A worse last round never overwrites an earlier best.
    let best = attempts.reduce((a, b) => (isBetter(b, a, useFitness) ? b : a));
    let promoted = isBetter(best, championScore, useFitness);

    const log: RoundResult = { round, analysis: reply.analysis, attempts, best };

    if (input.chooseRound && round < totalRounds) {
      const choice = await input.chooseRound(log);
      signal.throwIfAborted();
      if (choice) {
        pendingNote = choice.note?.trim() || undefined;
        log.userNote = pendingNote;
        if (choice.selectedIndex >= 0 && choice.selectedIndex < attempts.length) {
          log.userPicked = choice.selectedIndex;
          best = attempts[choice.selectedIndex];
          log.best = best;
          promoted = true;
          finalist = best;
        } else if (choice.selectedIndex === -1) {
          log.userPicked = -1;
          promoted = false;
        }
        if (promoted) {
          const idx = attempts.indexOf(best);
          champion = reports[idx];
          championScore = { wins: best.wins, fitness: best.fitness };
          best.adopted = true;
        }
        if (!finalist || isBetter(best, finalist, useFitness)) finalist = best;
        history.push(...attempts);
        rounds.push(log);
        input.onRound(log);
        if (choice.stopEarly) break;
        continue;
      }
    }

    if (!finalist || isBetter(best, finalist, useFitness)) finalist = best;
    if (promoted) {
      champion = reports[attempts.indexOf(best)];
      championScore = { wins: best.wins, fitness: best.fitness };
      best.adopted = true;
    }
    history.push(...attempts);
    rounds.push(log);
    input.onRound(log);
  }
  if (!finalist) throw new Error("No strategy evaluated");
  return { baseline, ...(baselineFitness ? { baselineFitness } : {}), ...(config ? { config } : {}), rounds, finalist };
}
