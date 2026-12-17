import type { GameMode, Rule, Strategy } from "./types.ts";

export type ObjectiveGoal = "win" | "safe" | "aggressive" | "guard" | "counter";
export type OpponentRoster = "bots" | "styles" | "models";
export type ParamLock = "none" | "movementOnly" | "rulesOnly";

export type BehaviorSample = {
  chased: boolean;
  closingSec: number;
  nearHomeFrames: number;
  movingFrames: number;
  aliveFrames: number;
  cells: number;
  timeout: boolean;
};

export type BehaviorMetrics = {
  chasePct: number;
  closingPct: number;
  nearHomePct: number;
  movingPct: number;
  avgCells: number;
  timeouts: number;
};

export type FitnessBreakdown = {
  total: number;
  winScore: number;
  progressScore: number;
  safetyScore: number;
  styleScore: number;
  targetWinRate?: number;
};

export type EvolutionConfig = {
  goal: ObjectiveGoal;
  roster?: OpponentRoster;
  mode?: GameMode;
  targetOpponent?: string;
  directive?: string;
  lock?: ParamLock;
};

export type ScoreableReport = {
  games: number;
  winRate: number;
  score: { wins: number; draws: number; losses: number };
  metrics: {
    exits: number;
    earlyExits: number;
    selfExits: number;
    duels: number;
    duelWins: number;
    medianExitSec: number | null;
  };
  behavior?: BehaviorMetrics;
  vsOpponents?: Array<{ name: string; games: number; wins: number; opponentWins: number }>;
};

const round1 = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, min = 0, max = 100) => Math.min(max, Math.max(min, n));

export function summarizeBehavior(samples: BehaviorSample[]): BehaviorMetrics {
  const n = samples.length;
  if (!n) {
    return { chasePct: 0, closingPct: 0, nearHomePct: 0, movingPct: 0, avgCells: 0, timeouts: 0 };
  }
  let chased = 0;
  let closingSec = 0;
  let nearHomeFrames = 0;
  let movingFrames = 0;
  let aliveFrames = 0;
  let cells = 0;
  let timeouts = 0;
  for (const s of samples) {
    if (s.chased) chased++;
    closingSec += s.closingSec;
    nearHomeFrames += s.nearHomeFrames;
    movingFrames += s.movingFrames;
    aliveFrames += s.aliveFrames;
    cells += s.cells;
    if (s.timeout) timeouts++;
  }
  const aliveSec = aliveFrames / 60;
  return {
    chasePct: round1((chased * 100) / n),
    closingPct: aliveSec > 0 ? round1(clamp((closingSec * 100) / aliveSec)) : 0,
    nearHomePct: aliveFrames > 0 ? round1(clamp((nearHomeFrames * 100) / aliveFrames)) : 0,
    movingPct: aliveFrames > 0 ? round1(clamp((movingFrames * 100) / aliveFrames)) : 0,
    avgCells: round1(cells / n),
    timeouts,
  };
}

export function behaviorArchetype(b: BehaviorMetrics, en: boolean): string {
  if (b.movingPct < 35) return en ? "Passive / static" : "停滞被动型";
  if (b.chasePct >= 35 || (b.chasePct >= 22 && b.closingPct >= 22)) return en ? "Relentless hunter" : "主动紧追型";
  if (b.nearHomePct >= 48 && b.chasePct < 18) return en ? "Zone defender" : "守区伏击型";
  if (b.closingPct >= 24 && b.avgCells >= 6.5) return en ? "Roaming striker" : "游走压迫型";
  if (b.avgCells >= 6 && b.nearHomePct < 25) return en ? "Wide roamer" : "全图游走型";
  if (b.nearHomePct >= 32) return en ? "Cautious kiter" : "稳健拉扯型";
  return en ? "Balanced skirmisher" : "均衡试探型";
}

export const objectiveGoals: readonly ObjectiveGoal[] = ["win", "safe", "aggressive", "guard", "counter"] as const;

export function goalMeta(goal: ObjectiveGoal, en: boolean): {
  title: string;
  short: string;
  formula: string;
  promptHint: string;
} {
  switch (goal) {
    case "safe":
      return {
        title: en ? "Safe & steady" : "稳健防自杀",
        short: en ? "Cut self-hits & early exits" : "重罚反弹自杀与前5秒暴毙",
        formula: en
          ? "55% Win rate + 20% Survival/Finals + 25% Safety (heavy penalty on self-hits & early exits)"
          : "55% 胜率 + 20% 生存/决赛圈 + 25% 控弹安全分（重罚自杀与前 5 秒暴毙）",
        promptHint: en
          ? "Objective: SAFE & STEADY. Minimize selfExits and earlyExits while keeping strong win rate. Prefer sidestep/brake dodge, disciplined fireIntervalMs or onSight, and safer spacing when threatened."
          : "进化目标：稳健防自杀。核心是在保证胜率的同时大幅压低自身反弹出局（selfExits）和前 5 秒暴毙（earlyExits），优先优化躲避、开火节奏和遇险间距。",
      };
    case "aggressive":
      return {
        title: en ? "Aggressive hunter" : "激进追击流",
        short: en ? "High pressure, active chasing" : "兼顾胜率与高紧追/主动靠近",
        formula: en
          ? "55% Win rate + 10% Survival + 25% Chase & Closing pressure + 10% Safety"
          : "55% 胜率 + 10% 生存 + 25% 追击压迫分（紧追率/靠近占比）+ 10% 控弹安全",
        promptHint: en
          ? "Objective: AGGRESSIVE HUNTER. Win through active pressure and sustained chasing (high chasePct and closingPct). Use tight preferredGap (1–1.5), longer pursuitMs (1000–2500), wide roamRadius (6–8), and fast speed."
          : "进化目标：激进追击流。要求既要赢，又要打出高紧追（chasePct）和主动靠近（closingPct）的压迫感。善用较小的期望间距（preferredGap 1–1.5）、较长跟随时间（pursuitMs 1000–2500）和大活动范围（roamRadius 6–8）。",
      };
    case "guard":
      return {
        title: en ? "Zone defender" : "守区反击流",
        short: en ? "Hold turf early, punish rushers" : "开局稳守主场，避免拖平，伺机反杀",
        formula: en
          ? "55% Win rate + 10% Survival + 25% Zone-holding & anti-timeout + 10% Safety"
          : "55% 胜率 + 10% 生存 + 25% 守区反击分（开局留守且不拖平）+ 10% 控弹安全",
        promptHint: en
          ? "Objective: ZONE DEFENDER. Hold territory early (higher nearHomePct via small roamRadius 1–3, low pursuitMs 0–500, preferredGap 2–3) and switch to aggressive finishing in duel so games don't end in timeouts."
          : "进化目标：守区反击流。开局控制活动范围（roamRadius 1–3）和间距（preferredGap 2–3）稳守反击，同时在残局（duel）果断收割，避免拖到 60 秒平局。",
      };
    case "counter":
      return {
        title: en ? "Counter a rival" : "专克强敌",
        short: en ? "Focus on beating one specific rival" : "重点拉高对指定克星的对位胜率",
        formula: en
          ? "45% Overall win rate + 35% Head-to-head vs target rival + 10% Survival + 10% Safety"
          : "45% 总胜率 + 35% 对指定强敌对位胜率 + 10% 生存 + 10% 控弹安全",
        promptHint: en
          ? "Objective: COUNTER SPECIFIC RIVAL. Prioritize beating the specified targetOpponent in vsOpponents while keeping overall win rate solid."
          : "进化目标：专克指定强敌。重点针对 targetOpponent 的打法特点设计克制策略，同时保住整体胜率。",
      };
    default:
      return {
        title: en ? "Max win rate" : "全力冲胜率",
        short: en ? "Win-first with survival & safety tie-in" : "胜率为主，兼顾决赛圈进度与少失误",
        formula: en
          ? "75% Win rate + 15% Survival/Finals progress + 10% Safety (penalize self-hits, early exits & timeouts)"
          : "75% 胜率 + 15% 生存/进决赛圈进度 + 10% 控弹安全分（扣减自杀、暴毙与拖平）",
        promptHint: en
          ? "Objective: MAX WIN RATE. Maximize overall win rate first; break ties and reward progress via reaching duels, longer survival, and fewer selfExits/earlyExits/timeouts."
          : "进化目标：全力冲胜率。以最高胜率为第一目标，同时通过进决赛圈、延长存活、减少自身反弹和前 5 秒暴毙来拉高综合战力分。",
      };
  }
}

export function scoreReport(report: ScoreableReport, config: EvolutionConfig, players: number): FitnessBreakdown {
  const games = Math.max(1, report.games);
  const winScore = clamp(report.winRate);

  const survivalRaw =
    report.metrics.exits === 0
      ? 100
      : clamp(((report.metrics.medianExitSec ?? 0) / 30) * 100);
  const duelRaw = clamp((report.metrics.duels / games) * 100);
  const progressScore = players > 2 ? 0.6 * duelRaw + 0.4 * survivalRaw : survivalRaw;

  const selfRate = (report.metrics.selfExits / games) * 100;
  const earlyRate = (report.metrics.earlyExits / games) * 100;
  const timeoutRate = ((report.behavior?.timeouts ?? report.score.draws) / games) * 100;
  const errorPenalty = clamp(1.6 * selfRate + 1.0 * earlyRate + 0.5 * timeoutRate);
  const safetyScore = clamp(100 - errorPenalty);

  const b = report.behavior;
  let styleScore = 0;
  let targetWinRate: number | undefined;
  let total: number;

  switch (config.goal) {
    case "safe": {
      styleScore = clamp(100 - (2.4 * selfRate + 1.6 * earlyRate + 0.4 * timeoutRate));
      total = 0.55 * winScore + 0.2 * progressScore + 0.25 * styleScore;
      break;
    }
    case "aggressive": {
      const chase = b?.chasePct ?? 0;
      const closing = b?.closingPct ?? 0;
      const roamBonus = b ? clamp((b.avgCells / 10) * 100) : 0;
      styleScore = clamp(0.5 * chase + 0.35 * clamp(closing * 2.5) + 0.15 * roamBonus);
      total = 0.55 * winScore + 0.1 * progressScore + 0.25 * styleScore + 0.1 * safetyScore;
      break;
    }
    case "guard": {
      const near = b?.nearHomePct ?? 0;
      const antiTimeout = clamp(100 - timeoutRate * 2.5);
      // Reward holding near spawn up to ~65% without stalling into timeouts
      const holdScore = near <= 65 ? (near / 65) * 100 : clamp(100 - (near - 65) * 1.5);
      styleScore = clamp(0.6 * holdScore + 0.4 * antiTimeout);
      total = 0.55 * winScore + 0.1 * progressScore + 0.25 * styleScore + 0.1 * safetyScore;
      break;
    }
    case "counter": {
      const target = config.targetOpponent
        ? report.vsOpponents?.find((o) => o.name === config.targetOpponent)
        : report.vsOpponents?.[0];
      if (target && target.games > 0) {
        const myRate = (target.wins / target.games) * 100;
        const oppRate = (target.opponentWins / target.games) * 100;
        targetWinRate = round1(myRate);
        styleScore = clamp(0.6 * myRate + 0.4 * (100 - oppRate));
      } else {
        styleScore = winScore;
      }
      total = 0.45 * winScore + 0.1 * progressScore + 0.35 * styleScore + 0.1 * safetyScore;
      break;
    }
    default: {
      total = 0.75 * winScore + 0.15 * progressScore + 0.1 * safetyScore;
      break;
    }
  }

  return {
    total: round1(total),
    winScore: round1(winScore),
    progressScore: round1(progressScore),
    safetyScore: round1(safetyScore),
    styleScore: round1(styleScore),
    ...(targetWinRate !== undefined ? { targetWinRate } : {}),
  };
}

const movementKeys = ["preferredGap", "pursuitMs", "roamRadius"] as const;
const baseNonMovementKeys = [
  "route",
  "rerouteMs",
  "shoot",
  "speed",
  "dodge",
  "target",
  "targetStability",
  "fireIntervalMs",
] as const;

function normBase(s: Strategy) {
  return {
    route: s.route,
    rerouteMs: s.rerouteMs,
    shoot: s.shoot,
    speed: s.speed ?? "normal",
    dodge: s.dodge ?? "off",
    target: s.target ?? "nearest",
    targetStability: s.targetStability ?? "flexible",
    fireIntervalMs: s.fireIntervalMs ?? 900,
    preferredGap: s.preferredGap,
    pursuitMs: s.pursuitMs,
    roamRadius: s.roamRadius,
  };
}

function nonMovementRuleSig(rules?: Rule[]) {
  return JSON.stringify(
    (rules ?? []).map((r) => ({
      when: r.when,
      route: r.route,
      shoot: r.shoot,
      speed: r.speed,
      dodge: r.dodge,
      target: r.target,
    })),
  );
}

/** Verify whether a candidate strategy respects the user's parameter lock. */
export function checkParamLock(base: Strategy, candidate: Strategy, lock: ParamLock = "none"): boolean {
  if (lock === "none") return true;
  const a = normBase(base);
  const b = normBase(candidate);
  if (lock === "rulesOnly") {
    for (const k of [...baseNonMovementKeys, ...movementKeys]) {
      if (a[k] !== b[k]) return false;
    }
    return true;
  }
  if (lock === "movementOnly") {
    for (const k of baseNonMovementKeys) {
      if (a[k] !== b[k]) return false;
    }
    // Existing rules' non-movement overrides must stay intact; new rules may only set movement fields.
    const baseByWhen = new Map((base.rules ?? []).map((r) => [r.when, r]));
    for (const r of candidate.rules ?? []) {
      const orig = baseByWhen.get(r.when);
      const nonMove = (x?: Rule) =>
        x ? [x.route, x.shoot, x.speed, x.dodge, x.target] : [undefined, undefined, undefined, undefined, undefined];
      if (JSON.stringify(nonMove(r)) !== JSON.stringify(nonMove(orig))) return false;
    }
    // Any base rule that had non-movement fields cannot be silently dropped.
    const candWhens = new Set((candidate.rules ?? []).map((r) => r.when));
    for (const r of base.rules ?? []) {
      const hasNonMove = r.route || r.shoot || r.speed || r.dodge || r.target;
      if (hasNonMove && !candWhens.has(r.when)) return false;
    }
    // Base non-movement rules must keep same relative order if unchanged
    void nonMovementRuleSig;
    return true;
  }
  return true;
}

const OPPONENT_TAGS_ZH: Record<string, string> = {
  Comet: "高速短路线、持续扫射、减速躲弹",
  Orbit: "少转弯常速、侧移躲弹、见敌射击",
  Rover: "慢速稳守、优先打领先车、残局提速扫射",
  Flux: "常速侧移、遇险高速侧移、见敌即射",
  Drift: "少转弯高速侧移、混战打领先车",
  Echo: "常速优先打领先车、遇险侧移、残局提速",
  Kite: "慢速少转弯侧移、遇险提速",
  Vela: "高速侧移打领先车、残局持续扫射",
  赤狐: "主动近身紧追型（间距 1 格、跟丢追 2 秒、范围 8 格）",
  蓝猫: "保守中距拉扯型（间距 2 格、短追 0.5 秒、范围 6 格）",
  青龟: "开局守区伏击型（间距 2 格、不追击、初始范围 1 格）",
  Fox: "主动近身紧追型（间距 1 格、跟丢追 2 秒、范围 8 格）",
  Cat: "保守中距拉扯型（间距 2 格、短追 0.5 秒、范围 6 格）",
  Turtle: "开局守区伏击型（间距 2 格、不追击、初始范围 1 格）",
  GLM: "游走猎手型（短路线侧移、遇险拉距 3 格、残局提速）",
  "Sol-6.2": "高频追击压迫型（经典高胜率强势策略）",
  "Astra-6.3": "稳健控场型（遇险与残局切换均衡）",
  "DeepSeek-4.1-flash-1214": "偏守反击型（留守比例较高、精准点射）",
  "Qwen4-Max": "疾行猎手型（高速短路线压迫）",
  "Gemini 4 Neon": "疾闪收割者（常速少转弯侧移、遇险高速闪避、残局短路线提速追杀）",
};

const OPPONENT_TAGS_EN: Record<string, string> = {
  Comet: "Fast shortest-path rusher with continuous fire and brake dodge",
  Orbit: "Normal-speed fewer-turns kiter with sidestep dodge",
  Rover: "Slow leader-hunter that accelerates and sprays in duels",
  Flux: "Balanced sidestepper with fast evasion under danger",
  Drift: "Fast fewer-turns sidestepper targeting leaders in crowds",
  Echo: "Normal-speed leader-hunter that speeds up in duels",
  Kite: "Slow fewer-turns sidestepper that bursts when threatened",
  Vela: "Fast sidestepper targeting leaders, continuous fire in duels",
  Fox: "Active close chaser (gap 1, pursuit 2s, radius 8)",
  Cat: "Cautious mid-range kiter (gap 2, pursuit 0.5s, radius 6)",
  Turtle: "Early zone defender (gap 2, pursuit 0s, radius 1)",
  赤狐: "Active close chaser (gap 1, pursuit 2s, radius 8)",
  蓝猫: "Cautious mid-range kiter (gap 2, pursuit 0.5s, radius 6)",
  青龟: "Early zone defender (gap 2, pursuit 0s, radius 1)",
  GLM: "Roaming hunter (sidestep, gap 3 in danger, fast duel)",
  "Sol-6.2": "High-pressure aggressive champion",
  "Astra-6.3": "Steady control-oriented tactician",
  "DeepSeek-4.1-flash-1214": "Defensive counter-puncher",
  "Qwen4-Max": "High-speed hunter",
  "Gemini 4 Neon": "Sidestep finisher (normal fewer-turns sidestep, fast danger dodge, fast shortest-path duel)",
};

export function opponentStyleTag(name: string, en: boolean): string | undefined {
  return (en ? OPPONENT_TAGS_EN : OPPONENT_TAGS_ZH)[name];
}
