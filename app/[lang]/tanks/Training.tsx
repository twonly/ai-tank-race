"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  coachBrief,
  evolutionPrompt,
  type RaceSummary, type GameFocus,
} from "@/lib/tanks/coach";
import {
  behaviorArchetype,
  goalMeta,
  objectiveGoals,
  scoreReport,
  type EvolutionConfig,
  type FitnessBreakdown,
  type ObjectiveGoal,
  type OpponentRoster,
  type ParamLock,
} from "@/lib/tanks/objective";
import {
  rosterOpponents,
  trainingPlan,
  type EvalReport,
  type TrainingMessage,
  type TrainingProgress,
  type TrainingResult,
  type TrainingScore,
  type WorkerRequest,
} from "@/lib/tanks/training";
import type { GameMode, Rule, Strategy, MatchSummary } from "@/lib/tanks/types";
import { evolve, EvolutionError, maxRounds, type RoundChoice, type RoundResult, type Session } from "@/lib/tanks/evolution";
import { askCoach, CoachSettings, useCoach } from "./Coach";
import FlipReplay from "./FlipReplay";
import PixelAvatar from "./PixelAvatar";
import TrainingKit from "./TrainingKit";
import styles from "./Training.module.css";
import { download } from "./util";

type Props = {
  trainingSeed: number;
  race?: RaceSummary;
  focus?: GameFocus;
  onReview?: () => void;
  recentGames: MatchSummary[];
  reviewRecent: (id: string) => void;
  strategy: Strategy;
  players: number;
  name: string;
  version?: number;
  en: boolean;
  light?: boolean;
  initialMode?: GameMode;
  initialRoster?: OpponentRoster;
  pending: boolean;
  onClose: () => void;
  onApply: (candidate: Strategy) => void;
  onApplyDraft?: (candidate: Strategy) => void;
  candidate?: Strategy;
};

type Stage = "setup" | "running" | "done";
const totalGamesOf = (s: TrainingScore) => s.wins + s.draws + s.losses;
const winRateOf = (s: TrainingScore) => (totalGamesOf(s) ? (s.wins * 100) / totalGamesOf(s) : 0);
const fmtDelta = (n: number) => (n > 0 ? "+" : "") + n.toFixed(1);
const pretty = (s: Strategy) => JSON.stringify(s, null, 2);
type Translate = (zh: string, en: string) => string;

function conditionLabel(when: Rule["when"], t: Translate) {
  return {
    danger: t("遇到危险", "Danger"),
    crowded: t("三车以上", "3+ active"),
    duel: t("只剩两车", "Last two"),
    blocked: t("前方受阻", "Blocked"),
    stuck: t("受阻超时", "Stuck"),
    visible: t("对手可见", "In sight"),
    hidden: t("对手不可见", "Out of sight"),
    moving: t("正在移动", "Moving"),
  }[when];
}

function summarizeChanges(before: Strategy, after: Strategy, t: Translate): string[] {
  const fields = {
    route: t("路线偏好", "Route"),
    shoot: t("发射时机", "When to fire"),
    speed: t("移动速度", "Speed"),
    dodge: t("躲避子弹", "Dodge"),
    target: t("多人目标", "Target"),
    targetStability: t("换目标", "Switch targets"),
    preferredGap: t("期望间距", "Preferred gap"),
    pursuitMs: t("跟随时间", "Pursuit time"),
    roamRadius: t("活动范围", "Roam radius"),
    rerouteMs: t("遇阻改道", "Reroute"),
    fireIntervalMs: t("发射间隔", "Interval"),
  };
  const values: Record<string, string> = {
    shortest: t("短路线", "Shortest"),
    fewTurns: t("少转弯", "Fewer turns"),
    slow: t("慢速", "Slow"),
    normal: t("常速", "Normal"),
    fast: t("快速", "Fast"),
    off: t("保持路线", "Off"),
    brake: t("减速避让", "Brake"),
    sidestep: t("侧移避让", "Sidestep"),
    visible: t("可见优先", "Visible first"),
    leader: t("领先的车", "Leader"),
    nearest: t("最近的车", "Nearest"),
    flexible: t("灵活", "Flexible"),
    focused: t("专注", "Focused"),
    always: t("持续发射", "Always"),
    onSight: t("看到对手时", "On sight"),
  };
  const show = (key: keyof typeof fields, v: string | number | undefined) => {
    if (v === undefined) {
      if (key === "roamRadius") return t("不限", "Unlimited");
      return key === "preferredGap" ? t("自动", "Auto") : t("默认", "Default");
    }
    if (typeof v === "string") return values[v];
    if (key === "preferredGap" || key === "roamRadius") return v + t(" 格", v === 1 ? " cell" : " cells");
    return v / 1000 + t(" 秒", " s");
  };

  const keys = Object.keys(fields) as (keyof typeof fields)[];
  const defaults = {
    speed: "normal",
    dodge: "off",
    target: "nearest",
    targetStability: "flexible",
    fireIntervalMs: 900,
  };
  const oldPlan = { ...defaults, ...before };
  const newPlan = { ...defaults, ...after };
  const out: string[] = [];

  for (const k of keys) {
    if (oldPlan[k] !== newPlan[k]) {
      out.push(`${fields[k]} ${show(k, oldPlan[k])} → ${show(k, newPlan[k])}`);
    }
  }

  function describeRule(s: Strategy, when: Rule["when"]) {
    const rule = s.rules?.find((r) => r.when === when);
    if (!rule) return "";
    return keys
      .flatMap((k) =>
        k === "rerouteMs" || k === "fireIntervalMs" || k === "targetStability" || rule[k] === undefined
          ? []
          : [fields[k] + " " + show(k, rule[k])],
      )
      .join(" / ");
  }

  const original = before.rules ?? [];
  const revised = after.rules ?? [];
  const kept = (a: Rule[], b: Rule[]) => a.filter((r) => b.some((other) => r.when === other.when));
  const oldOrder = kept(original, revised);
  const newOrder = kept(revised, original);

  for (const when of new Set([...revised, ...original].map((r) => r.when))) {
    const oldIndex = oldOrder.findIndex((r) => r.when === when);
    if (oldIndex >= 0 && JSON.stringify(oldOrder[oldIndex]) === JSON.stringify(newOrder[oldIndex])) continue;
    const from = describeRule(before, when);
    const to = describeRule(after, when);
    const label = conditionLabel(when, t);
    if (!to) out.push(t(`取消「${label}」规则`, `Remove ${label.toLowerCase()} rule`));
    else if (!from) out.push(t(`新增「${label}」时：${to}`, `When ${label.toLowerCase()}: ${to}`));
    else if (from === to) out.push(t(`调整「${label}」规则优先级`, `Reorder ${label.toLowerCase()} rule`));
    else out.push(t(`「${label}」时：${from} → ${to}`, `When ${label.toLowerCase()}: ${from} → ${to}`));
  }
  return out;
}

function runWorker(
  req: WorkerRequest,
  signal: AbortSignal,
  onProgress?: (p: TrainingProgress) => void,
): Promise<{ result?: TrainingResult; reports?: EvalReport[]; games?: number }> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    let worker: Worker | undefined;
    let settled = false;
    const cleanup = () => {
      signal.removeEventListener("abort", onAbort);
      worker?.terminate();
      worker = undefined;
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      worker = new Worker(new URL("../../../lib/tanks/training.worker.ts", import.meta.url), { type: "module" });
      const onFail = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error("Worker failed"));
      };
      worker.onerror = onFail;
      worker.onmessageerror = onFail;
      worker.onmessage = ({ data }: MessageEvent<TrainingMessage>) => {
        if (settled) return;
        if (data.type === "progress") {
          onProgress?.(data.progress);
          return;
        }
        settled = true;
        cleanup();
        if (data.type === "done") resolve({ result: data.result });
        else if (data.type === "evaluated") resolve({ reports: data.reports, games: data.games });
        else reject(new Error(data.error || "Training failed"));
      };
      worker.postMessage(req);
    } catch (err) {
      if (!settled) {
        settled = true;
        cleanup();
        reject(err instanceof Error ? err : new Error("Worker unavailable"));
      }
    }
  });
}

function verdictSummary(
  result: TrainingResult,
  t: Translate,
  beforeFit?: FitnessBreakdown,
  afterFit?: FitnessBreakdown,
  goal?: ObjectiveGoal,
) {
  const { changed, recommended, comparison } = result;
  const diff = comparison.after.wins - comparison.before.wins;
  const total = totalGamesOf(comparison.before);
  const beforeRate = winRateOf(comparison.before).toFixed(1);
  const afterRate = winRateOf(comparison.after).toFixed(1);
  const fitDelta = beforeFit && afterFit ? afterFit.total - beforeFit.total : undefined;
  const fitNote =
    fitDelta !== undefined && beforeFit && afterFit
      ? t(
          ` 综合战力分 ${beforeFit.total.toFixed(1)} → ${afterFit.total.toFixed(1)}（${fmtDelta(fitDelta)}）。`,
          ` Composite score ${beforeFit.total.toFixed(1)} → ${afterFit.total.toFixed(1)} (${fmtDelta(fitDelta)}).`,
        )
      : "";

  if (!changed) {
    return {
      title: t("两版策略相同", "Same strategy"),
      detail: t("没有需要升级的改动。", "No changes to apply."),
      preferNew: false,
    };
  }
  if (recommended) {
    return {
      title: t("建议使用新版", "Stronger version found"),
      detail:
        t(
          `换全新地图各打 ${total} 局，胜率从 ${beforeRate}% 提升到 ${afterRate}%（多赢 ${diff} 局），两组新图都领先。`,
          `Across ${total} unseen games each, win rate rose from ${beforeRate}% to ${afterRate}% (+${diff} wins) on both map sets.`,
        ) + fitNote,
      preferNew: true,
    };
  }
  if (goal && goal !== "win" && fitDelta !== undefined && fitDelta >= 4 && diff >= 0) {
    return {
      title: t("已达成设定目标，可考虑升级", "Goal achieved · worth trying"),
      detail:
        t(
          `换全新地图各打 ${total} 局，胜率 ${beforeRate}% → ${afterRate}%，目标维度明显提升。`,
          `Across ${total} unseen games each, win rate moved ${beforeRate}% → ${afterRate}% with clear gains on your chosen goal.`,
        ) + fitNote,
      preferNew: true,
    };
  }
  if (diff > 0) {
    return {
      title: t("新版多赢了几局", "Slight edge · optional"),
      detail:
        t(
          `换全新地图各打 ${total} 局，新版多赢 ${diff} 局（${beforeRate}% → ${afterRate}%），但不同地图仍有波动。`,
          `Across ${total} unseen games each, the new version won ${diff} more (${beforeRate}% → ${afterRate}%), with some map variance.`,
        ) + fitNote,
      preferNew: false,
    };
  }
  return {
    title: t("建议保留原版", "Keep original"),
    detail:
      (diff === 0
        ? t(`换全新地图各打 ${total} 局，新旧版本打平（同为 ${beforeRate}%）。`, `Tied at ${beforeRate}% across ${total} unseen games each.`)
        : t(`换全新地图后，新版少赢了 ${-diff} 局（${beforeRate}% → ${afterRate}%）。`, `On unseen maps the new version won ${-diff} fewer games (${beforeRate}% → ${afterRate}%).`)) +
      fitNote,
    preferNew: false,
  };
}

type Finished = {
  result: TrainingResult;
  session?: Session;
  model?: string;
  rounds: number;
  config?: EvolutionConfig;
  lastPrompt?: string;
  language: "en" | "zh-CN";
};

function quickHints(en: boolean) {
  return en
    ? [
        "Avoid self-hits",
        "Survive opening 5s",
        "Press hard in final two",
        "Sidestep in danger",
        "Avoid 60s draws",
      ]
    : [
        "少自杀别乱连发",
        "前5秒先保命",
        "残局大胆贴脸",
        "遇险用侧移别刹车",
        "别拖60秒平局",
      ];
}

function toggleHint(current: string, phrase: string, en: boolean): string {
  const sep = en ? "; " : "，";
  const parts = current
    .split(/[，,;；]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const idx = parts.indexOf(phrase);
  if (idx >= 0) {
    parts.splice(idx, 1);
    return parts.join(sep);
  }
  const next = [...parts, phrase].join(sep);
  return next.length <= 120 ? next : current;
}

function EvolutionCurve({
  t,
  baseline,
  baselineFitness,
  rounds,
}: {
  t: Translate;
  baseline: EvalReport;
  baselineFitness?: FitnessBreakdown;
  rounds: RoundResult[];
}) {
  if (!rounds.length) return null;
  const pts = [
    {
      label: t("原版", "Base"),
      win: baseline.winRate,
      fit: baselineFitness?.total ?? baseline.winRate,
    },
    ...rounds.map((r) => ({
      label: `R${r.round}`,
      win: r.best.winRate,
      fit: r.best.fitness ?? r.best.winRate,
    })),
  ];
  const W = 520;
  const H = 132;
  const padL = 32;
  const padR = 18;
  const padT = 16;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const vals = pts.flatMap((p) => [p.win, p.fit]);
  const lo = Math.max(0, Math.floor((Math.min(...vals) - 8) / 10) * 10);
  const hi = Math.min(100, Math.ceil((Math.max(...vals) + 8) / 10) * 10);
  const span = Math.max(10, hi - lo);
  const xAt = (i: number) => padL + (pts.length === 1 ? plotW / 2 : (i * plotW) / (pts.length - 1));
  const yAt = (v: number) => padT + plotH - ((v - lo) / span) * plotH;
  const pathOf = (key: "fit" | "win") =>
    pts.map((p, i) => `${i === 0 ? "M" : "L"} ${xAt(i).toFixed(1)} ${yAt(p[key]).toFixed(1)}`).join(" ");

  return (
    <div className={styles.curveBox}>
      <div className={styles.legend}>
        <h3>{t("进化走势", "Evolution curve")}</h3>
        <div className={styles.curveLegend}>
          <span><i className={styles.dotBlue} />{t("综合战力分", "Composite score")}</span>
          <span><i className={styles.dotGray} />{t("胜率 %", "Win rate %")}</span>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className={styles.curveSvg} role="img" aria-label={t("各轮进化走势图", "Evolution progress chart")}>
        {[lo, Math.round((lo + hi) / 2), hi].map((tick) => (
          <g key={tick}>
            <line x1={padL} x2={W - padR} y1={yAt(tick)} y2={yAt(tick)} stroke="var(--rule)" strokeWidth="1" strokeDasharray="3 3" />
            <text x={padL - 6} y={yAt(tick) + 4} textAnchor="end" fontSize="10.5" fill="var(--mute)">{tick}</text>
          </g>
        ))}
        <path d={pathOf("win")} fill="none" stroke="var(--mute)" strokeWidth="1.8" strokeDasharray="5 4" />
        <path d={pathOf("fit")} fill="none" stroke="var(--blue)" strokeWidth="2.4" />
        {pts.map((p, i) => (
          <g key={i}>
            <circle cx={xAt(i)} cy={yAt(p.win)} r="3" fill="var(--mute)" />
            <circle cx={xAt(i)} cy={yAt(p.fit)} r="4.2" fill="var(--blue)" />
            <text x={xAt(i)} y={yAt(p.fit) - 8} textAnchor="middle" fontSize="10.5" fontWeight="600" fill="var(--blue)">
              {p.fit.toFixed(0)}
            </text>
            <text x={xAt(i)} y={H - 6} textAnchor="middle" fontSize="11" fill="var(--mute)">
              {p.label}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

function Timeline({ t, rounds, baseline, baselineFitness, finalist, en }: {
  t: Translate;
  rounds: RoundResult[];
  baseline: EvalReport;
  baselineFitness?: FitnessBreakdown;
  finalist?: number;
  en: boolean;
}) {
  return (
    <div className={styles.timelineBox}>
      <div className={styles.legend}>
        <h3>{t("每轮表现", "Round history")}</h3>
        <small>
          {t(`练习地图 · 原版 ${baseline.score.wins}/${baseline.games} 胜`, `Practice maps · Original ${baseline.score.wins}/${baseline.games} wins`)}
          {baselineFitness && ` · ${t("综合分", "Score")} ${baselineFitness.total.toFixed(1)}`}
        </small>
      </div>
      <ol className={styles.timeline}>
        {rounds.map(({ round, best, attempts, analysis, userPicked, userNote }) => (
          <li key={round} className={`${styles.timelineItem} ${finalist === round ? styles.timelineAdopted : ""}`}>
            <div className={styles.timelineTop}>
              <div className={styles.timelineLeft}>
                <strong>{t(`第 ${round} 轮`, `Round ${round}`)}</strong>
                {finalist === round && <span className={`${styles.badge} ${styles.badgeWin}`}>{t("入选复测", "Finalist")}</span>}
                {userPicked !== undefined && userPicked >= 0 && (
                  <span className={styles.badge}>{t(`你选了 ${userPicked ? "B" : "A"}`, `Picked ${userPicked ? "B" : "A"}`)}</span>
                )}
              </div>
              <span>{attempts.map((a, i) => (
                <span key={i}>
                  {i > 0 && "  ·  "}
                  <span className={best === a ? styles.best : undefined}>
                    {i ? "B" : "A"} {a.wins}/{a.games}{t("胜", "W")}
                    {a.fitness !== undefined && ` (${a.fitness.toFixed(1)})`}
                  </span>
                </span>
              ))}</span>
            </div>
            {analysis && <p className={styles.timelineDiag}>{t("诊断：", "Diagnosis: ")}{analysis}</p>}
            {best.reason && (
              <p className={styles.timelineReason}>
                {best === attempts[0] ? "A" : "B"} · {best.reason}
                {best.behavior && ` · ${behaviorArchetype(best.behavior, en)}`}
              </p>
            )}
            {userNote && <p className={styles.timelineReason}>{t("你的补充指令：", "Your note: ")}{userNote}</p>}
          </li>
        ))}
      </ol>
    </div>
  );
}

export default function Training({
  trainingSeed,
  strategy,
  players,
  name,
  version,
  race,
  focus,
  onReview,
  recentGames,
  reviewRecent,
  en,
  light = false,
  initialMode = "classic",
  initialRoster = "bots",
  pending,
  onClose,
  onApply,
  onApplyDraft,
  candidate,
}: Props) {
  const t: Translate = (zh, eng) => en ? eng : zh;
  const coach = useCoach();
  const [rounds, setRounds] = useState(3);
  const [fieldSize, setFieldSize] = useState(players);
  const [goal, setGoal] = useState<ObjectiveGoal>("win");
  const [roster, setRoster] = useState<OpponentRoster>(initialRoster);
  const [mode, setMode] = useState<GameMode>(initialMode);
  const [lock, setLock] = useState<ParamLock>("none");
  const [directive, setDirective] = useState("");
  const [targetOpponent, setTargetOpponent] = useState("");
  const [interactive, setInteractive] = useState(false);

  const [stage, setStage] = useState<Stage>(candidate ? "running" : "setup");
  const [finished, setFinished] = useState<Finished>();
  const [baseline, setBaseline] = useState<EvalReport>();
  const [baselineFitness, setBaselineFitness] = useState<FitnessBreakdown>();
  const [logs, setLogs] = useState<RoundResult[]>([]);
  const [pendingChoice, setPendingChoice] = useState<{
    log: RoundResult;
    resolve: (choice: RoundChoice) => void;
  } | null>(null);
  const [roundNote, setRoundNote] = useState("");
  const [modelLabel, setModelLabel] = useState("");
  const [status, setStatus] = useState("");
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState("");
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const plan = trainingPlan(fieldSize);
  const trialGames = plan.searchMaps * fieldSize;
  const validationGames = 2 * plan.batchMaps * fieldSize;

  const rosterList = useMemo(() => rosterOpponents(roster, en), [roster, en]);
  const effectiveTarget = useMemo(() => {
    if (goal !== "counter") return undefined;
    if (targetOpponent && rosterList.some((o) => o.name === targetOpponent)) return targetOpponent;
    return rosterList[0]?.name;
  }, [goal, targetOpponent, rosterList]);

  const cancel = useCallback(() => {
    setPendingChoice(null);
    controller.current?.abort();
    controller.current = null;
  }, []);

  function failureText(reason: string) {
    if (reason === "invalid") return t("模型没有返回有效的新策略，已停止请求。", "No valid new strategy. Further calls stopped.");
    if (reason === "request") return t("模型请求未完成，已停止。请检查本机解锁码和模型配置。", "Request failed. Check the local coach token and model settings.");
    return t("本机模拟未完成，已停止。", "Local simulation failed. The run stopped.");
  }

  async function start(external?: Strategy) {
    const model = external ? undefined : coach.model;
    if (pending || controller.current || (!external && !model)) return;
    const job = new AbortController();
    controller.current = job;
    const { signal } = job;
    const label = model?.model || "";
    const activeConfig: EvolutionConfig = {
      goal,
      roster,
      mode,
      lock,
      ...(effectiveTarget ? { targetOpponent: effectiveTarget } : {}),
      ...(directive.trim() ? { directive: directive.trim() } : {}),
    };
    const fixed = {
      seed: trainingSeed,
      players: fieldSize,
      ...(mode !== "classic" ? { mode } : {}),
      ...(roster !== "bots" ? { roster, en } : {}),
    };
    const matchRace = fieldSize === players ? race : undefined;
    const matchFocus = fieldSize === players ? focus : undefined;
    setModelLabel(label);
    setError("");
    setCopiedPrompt(false);
    setPendingChoice(null);
    setRoundNote("");
    setStage("running");
    setFinished(undefined);
    setLogs([]);
    setBaseline(undefined);
    setBaselineFitness(undefined);
    setPercent(0);
    setStatus(t("正在测试原版…", "Testing the original…"));
    window.scrollTo(0, 0);
    try {
      let session: Session | undefined;
      let lastSentPrompt: string | undefined;
      if (model) {
        session = await evolve({
          strategy,
          players: fieldSize,
          rounds,
          race: matchRace,
          focus: matchFocus,
          config: activeConfig,
          en,
          signal,
          onBaseline: (rep, fit) => {
            setBaseline(rep);
            setBaselineFitness(fit ?? scoreReport(rep, activeConfig, fieldSize));
          },
          onRound: (log) => setLogs((prev) => [...prev, log]),
          chooseRound: interactive
            ? (log) =>
                new Promise<RoundChoice>((resolve, reject) => {
                  if (signal.aborted) {
                    reject(new DOMException("Aborted", "AbortError"));
                    return;
                  }
                  const onAbort = () => {
                    setPendingChoice(null);
                    reject(new DOMException("Aborted", "AbortError"));
                  };
                  signal.addEventListener("abort", onAbort, { once: true });
                  setStatus(
                    t(
                      `第 ${log.round}/${rounds} 轮完成 · 等你拍板下一轮方向`,
                      `Round ${log.round}/${rounds} ready · Pick next base`,
                    ),
                  );
                  setRoundNote("");
                  setPendingChoice({
                    log,
                    resolve: (choice) => {
                      signal.removeEventListener("abort", onAbort);
                      setPendingChoice(null);
                      resolve(choice);
                    },
                  });
                })
            : undefined,
          async ask(prompt, round) {
            lastSentPrompt = prompt;
            setStatus(t(`第 ${round}/${rounds} 轮 · 模型正在分析战报`, `Round ${round}/${rounds} · Reading results`));
            return askCoach(model, prompt, signal);
          },
          async evaluate(strategies, round) {
            const step = 70 / rounds;
            if (round) {
              setStatus(t(`第 ${round}/${rounds} 轮 · 本机试赛，每套 ${trialGames} 局`, `Round ${round}/${rounds} · ${trialGames} games per proposal`));
              setPercent(10 + (round - 0.5) * step);
            }
            const { reports } = await runWorker(
              { kind: "evaluate", ...fixed, strategies, exclude: [strategy] }, signal,
              p => setPercent(round ? 10 + (round - 0.5 + p.percent / 200) * step : p.percent / 10),
            );
            if (!reports?.length) throw new Error("No scores");
            return reports;
          },
        });
      }
      signal.throwIfAborted();
      const selected = external ?? session?.finalist.strategy;
      if (!selected) throw new Error("No candidate");
      setStatus(t(`新地图复测 · 原版和新版各打 ${validationGames} 局`, `Unseen maps · ${validationGames} games per version`));
      setPercent(external ? 0 : 80);
      const { result } = await runWorker({ ...fixed, strategy, candidate: selected }, signal,
        p => setPercent(external ? p.percent : 80 + p.percent / 5));
      signal.throwIfAborted();
      if (!result) throw new Error("Incomplete comparison");
      setFinished({
        result,
        session,
        model: model?.model,
        rounds,
        config: activeConfig,
        lastPrompt: lastSentPrompt,
        language: en ? "en" : "zh-CN",
      });
      setStage("done");
      window.scrollTo(0, 0);
    } catch (err) {
      if (signal.aborted) return;
      setError(failureText(err instanceof EvolutionError ? err.message : "simulation"));
      setStage("setup");
    } finally {
      if (controller.current === job) controller.current = null;
    }
  }

  useEffect(() => {
    // Only an explicitly uploaded JSON can start local validation on mount.
    if (candidate) void start(candidate);
    return cancel;
    // A session is mounted with a frozen strategy. Model requests always require a click.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidate, cancel]);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [stage]);

  const { session, result } = finished ?? {};
  const resultConfig: EvolutionConfig = finished?.config ?? { goal: "win", roster: "bots", mode: "classic" };
  const valBeforeFit = result
    ? scoreReport(
        {
          games: totalGamesOf(result.comparison.before),
          winRate: winRateOf(result.comparison.before),
          score: result.comparison.before,
          metrics: result.review.before,
          behavior: result.review.before.behavior,
        },
        resultConfig,
        result.players,
      )
    : undefined;
  const valAfterFit = result
    ? scoreReport(
        {
          games: totalGamesOf(result.comparison.after),
          winRate: winRateOf(result.comparison.after),
          score: result.comparison.after,
          metrics: result.review.after,
          behavior: result.review.after.behavior,
        },
        resultConfig,
        result.players,
      )
    : undefined;
  const verdict = result && verdictSummary(result, t, valBeforeFit, valAfterFit, finished?.config?.goal);
  const changes = result ? summarizeChanges(result.strategy, result.candidate, t) : [];
  const seconds = (n: number | null) => n === null ? "—" : n.toFixed(1) + t(" 秒", " s");
  const headingTitle = stage === "setup" ? t("AI 进化", "AI evolution")
    : stage === "running" ? (modelLabel ? t("正在进化", "Evolving") : t("正在复测", "Comparing"))
    : session ? t("进化结果", "Evolution results") : t("复测结果", "Comparison results");

  function exportRecord() {
    if (!finished || !session || !result) return;
    // Explicit allowlist. No endpoint, provider credential, tank identity or replay.
    const record = {
      format: "tokrace.evolution/1",
      model: finished.model,
      language: finished.language,
      players: result.players,
      seed: result.seed,
      config: finished.config,
      requestedRounds: finished.rounds,
      completedRounds: session.rounds.length,
      stoppedBy: session.failure,
      lastRace: race,
      selectedGame: focus,
      original: session.baseline,
      rounds: session.rounds.map(({ round, analysis, attempts, userPicked, userNote }) => ({
        round, analysis, attempts, ...(userPicked !== undefined ? { userPicked } : {}), ...(userNote ? { userNote } : {}),
      })),
      finalist: session.finalist,
      validation: { batches: result.batches, comparison: result.comparison, recommended: result.recommended },
    };
    download("tokrace-evolution.json", JSON.stringify(record, null, 2));
  }

  const activeGoalMeta = goalMeta(goal, en);
  const hints = useMemo(() => quickHints(en), [en]);
  const rosterShort =
    roster === "styles" ? t("性格三杰", "Style trio") : roster === "models" ? t("模型阵容", "6 models") : t("内置陪练", "Bots");
  const modeShort = mode === "frenzy" ? t("狂暴模式", "Frenzy") : t("经典模式", "Classic");
  const lockShort =
    lock === "movementOnly" ? t("只调移动", "Movement only") : lock === "rulesOnly" ? t("只调规则", "Rules only") : "";
  const advSummary = [t(`${fieldSize} 车赛`, `${fieldSize} tanks`), rosterShort, modeShort, lockShort, interactive ? t("每轮拍板", "Interactive") : t("自动连跑", "Auto")]
    .filter(Boolean)
    .join(" · ");

  const samplePrompt = useMemo(() => {
    try {
      const dummy: EvalReport = {
        strategy,
        score: { wins: 0, draws: 0, losses: trialGames },
        winRate: 0,
        games: trialGames,
        metrics: {
          games: trialGames,
          exits: trialGames,
          earlyExits: 0,
          selfExits: 0,
          duels: 0,
          duelWins: 0,
          medianExitSec: 12,
          rules: (strategy.rules ?? []).map((r) => ({ when: r.when, available: 0, selected: 0 })),
        },
        behavior: { chasePct: 0, closingPct: 0, nearHomePct: 0, movingPct: 100, avgCells: 6, timeouts: 0 },
        vsOpponents: rosterList.slice(0, Math.min(4, Math.max(1, fieldSize - 1))).map((o) => ({
          name: o.name,
          games: trialGames,
          wins: 0,
          opponentWins: 0,
        })),
      };
      const cfg: EvolutionConfig = {
        goal,
        roster,
        mode,
        lock,
        ...(effectiveTarget ? { targetOpponent: effectiveTarget } : {}),
        ...(directive.trim() ? { directive: directive.trim() } : {}),
      };
      return evolutionPrompt(
        {
          players: fieldSize,
          round: 1,
          totalRounds: rounds,
          race: fieldSize === players ? race : undefined,
          focus: fieldSize === players ? focus : undefined,
          config: cfg,
          baseline: dummy,
          champion: dummy,
          history: [],
        },
        en,
      ).prompt;
    } catch {
      return "";
    }
  }, [strategy, trialGames, rosterList, fieldSize, players, goal, roster, mode, lock, effectiveTarget, directive, rounds, race, focus, en]);

  return (
    <section className={styles.training}>
      <header className={styles.heading}>
        <div className={styles.headingMeta}>
          <h1 ref={heading} tabIndex={-1}>{headingTitle}</h1>
          <small>
            {name} · {version ? "v" + version : t("草稿", "Draft")} · {t(`${fieldSize} 车赛`, `${fieldSize} tanks`)}
            {mode === "frenzy" && ` · ${t("狂暴模式", "Frenzy")}`}
            {roster === "styles" && ` · ${t("性格三杰", "Style trio")}`}
            {roster === "models" && ` · ${t("模型阵容", "Model roster")}`}
          </small>
        </div>
        {stage !== "running" && <button type="button" className="textBtn" disabled={pending} onClick={onClose}>{t("返回", "Back")}</button>}
      </header>

      {stage === "setup" && (
        <>
          {recentGames.length > 0 && (
            <div className={styles.focus}>
              <label htmlFor="review-recent"><b>{t("对局复盘", "Game review")}</b></label>
              <select id="review-recent" value="" disabled={pending} onChange={e => reviewRecent(e.target.value)}>
                <option disabled value="">{t("选择最近的比赛", "Select a recent match")}</option>
                {recentGames.map(m => (
                  <option key={m.id} value={m.id}>
                    {m.id === "practice" ? t("本地试赛", "Practice") : m.friendly ? t("友谊赛", "Friendly") : t("公开约战", "Match")}
                    {" · " + new Date(m.createdAt).toLocaleString(en ? "en" : "zh-CN",
                      { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                    {" · " + m.players.map(p => p.name).join(" / ")}
                  </option>
                ))}
              </select>
            </div>
          )}
          {onReview && (
            <div className={styles.focus}>
              <div>
                <b>{focus ? t(`已选第 ${focus.game} 局`, `Game ${focus.game} selected`) : t("复盘刚才的比赛", "Review the match")}</b>
                <p>{focus
                  ? focus.advice
                    ? t("会把本局战报和 AI 建议交给模型验证。", "The model will test this game's report and advice.")
                    : t("每轮会参考本局战报。也可以先看 AI 建议。", "Every round uses this game. You can ask for advice first.")
                  : t("本局与当前策略不匹配，仅供查看。", "This game used a different entry. View only.")}</p>
              </div>
              <button className="outline" onClick={onReview}>{t("查看复盘", "View review")}</button>
            </div>
          )}
          <div className={styles.panel}>
            <div className={styles.verdict}>
              <PixelAvatar seed="tokrace-coach" size={48} />
              <div>
                <h2>{t("设定目标，让模型带你的坦克实战进化", "Set a goal and evolve your tank")}</h2>
                <p>{t("你定训练目标和考场，模型读走位与战报逐轮改策略。最后换新地图复测，还能看同图翻盘回放。",
                  "Pick an objective and arena. The model reads movement telemetry and battle stats each round, then proves gains on unseen maps with before/after replays.")}</p>
              </div>
            </div>
            <div className={styles.setupFields}>
              <div>
                <span className={styles.fieldLabel}>{t("1. 进化目标（目标函数）", "1. Evolution objective")}</span>
                <div className={styles.goalGrid} role="group" aria-label={t("进化目标", "Evolution objective")}>
                  {objectiveGoals.map((g) => {
                    const meta = goalMeta(g, en);
                    return (
                      <button
                        key={g}
                        type="button"
                        aria-pressed={goal === g}
                        className={`${styles.goalCard} ${goal === g ? styles.goalCardActive : ""}`}
                        onClick={() => setGoal(g)}
                      >
                        <strong>{meta.title}</strong>
                        <small>{meta.short}</small>
                      </button>
                    );
                  })}
                </div>
                <div className={styles.formulaBar}>
                  <b>{t("当前评分公式：", "Scoring formula: ")}</b>
                  {activeGoalMeta.formula}
                </div>
              </div>

              {goal === "counter" && (
                <div className={styles.roundRow}>
                  <div>
                    <label className={styles.fieldLabel} htmlFor="counter-target">{t("指定要克制的强敌", "Target rival to counter")}</label>
                    <small>{t("该对手在综合战力分里占 35% 权重。", "Counts for 35% of the composite score.")}</small>
                  </div>
                  <select
                    id="counter-target"
                    value={effectiveTarget ?? ""}
                    onChange={(e) => setTargetOpponent(e.target.value)}
                  >
                    {rosterList.map((o) => (
                      <option key={o.name} value={o.name}>{o.name}</option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className={styles.fieldLabel} htmlFor="evolution-directive">{t("2. 给模型的提示（可选）", "2. Coaching hint (optional)")}</label>
                <div className={styles.hintChips} role="group" aria-label={t("快捷提示", "Quick hints")}>
                  {hints.map((h) => {
                    const active = directive.includes(h);
                    return (
                      <button
                        key={h}
                        type="button"
                        aria-pressed={active}
                        className={`${styles.hintChip} ${active ? styles.hintChipActive : ""}`}
                        onClick={() => setDirective((cur) => toggleHint(cur, h, en))}
                      >
                        {active ? "✓ " : "+ "}{h}
                      </button>
                    );
                  })}
                </div>
                <input
                  id="evolution-directive"
                  type="text"
                  maxLength={120}
                  className={styles.directiveInput}
                  value={directive}
                  onChange={(e) => setDirective(e.target.value)}
                  placeholder={t("点上方快捷标签，或自己写一句方向（如：专防赤狐紧追）", "Tap a quick hint above or type your own direction")}
                />
              </div>

              <div>
                <span className={styles.fieldLabel}>{t("3. 本机教练与轮数", "3. Local coach & rounds")}</span>
                <CoachSettings en={en} coach={coach} />
              </div>

              <div className={styles.roundRow}>
                <div>
                  <label className={styles.fieldLabel} htmlFor="evolution-count">{t("进化轮数", "Evolution rounds")}</label>
                  <small>{t(`每轮最多试 2 套，每套 ${trialGames} 局。`, `Up to 2 proposals/round, ${trialGames} games each.`)}</small>
                </div>
                <select id="evolution-count" value={rounds} onChange={e => setRounds(Number(e.target.value))}>
                  {Array.from({ length: maxRounds }, (_, i) => <option key={i} value={i + 1}>{i + 1} {t("轮", i ? "rounds" : "round")}</option>)}
                </select>
              </div>

              <details className={styles.advDetails}>
                <summary>
                  <span>{t("考场、模式与执教设置", "Arena, mode & coaching")}</span>
                  <span className={styles.advSummaryMeta}>{advSummary}</span>
                </summary>
                <div className={styles.advBody}>
                  <div className={styles.arenaRow}>
                    <div>
                      <label className={styles.fieldLabel} htmlFor="evolution-roster">{t("训练考场（对手池）", "Training opponents")}</label>
                      <select
                        id="evolution-roster"
                        value={roster}
                        onChange={(e) => setRoster(e.target.value as OpponentRoster)}
                      >
                        <option value="bots">{t("内置陪练（Comet / Orbit 等）", "Built-in bots (Comet, Orbit...)")}</option>
                        <option value="styles">{t("性格三杰（赤狐 · 蓝猫 · 青龟）", "Style trio (Fox · Cat · Turtle)")}</option>
                        <option value="models">{t("模型阵容（含 Gemini 4 Neon 等 6 车）", "Model lineup (6 models incl. Gemini 4 Neon)")}</option>
                      </select>
                    </div>
                    <div>
                      <label className={styles.fieldLabel} htmlFor="evolution-mode">{t("比赛模式", "Game mode")}</label>
                      <select
                        id="evolution-mode"
                        value={mode}
                        onChange={(e) => setMode(e.target.value as GameMode)}
                      >
                        <option value="classic">{t("经典模式（3 弹槽）", "Classic (3-shot rack)")}</option>
                        <option value="frenzy">{t("狂暴模式（高射速弹幕）", "Frenzy (rapid fire)")}</option>
                      </select>
                    </div>
                  </div>

                  <div className={styles.arenaRow}>
                    <div>
                      <label className={styles.fieldLabel} htmlFor="evolution-players">{t("训练车数", "Field size")}</label>
                      <select
                        id="evolution-players"
                        value={fieldSize}
                        onChange={(e) => setFieldSize(Number(e.target.value))}
                      >
                        {[2, 3, 4, 5, 6, 8, 9].map((n) => (
                          <option key={n} value={n}>{n} {t("车赛", "tanks")}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={styles.fieldLabel} htmlFor="evolution-lock">{t("参数调整范围", "Editable scope")}</label>
                      <select
                        id="evolution-lock"
                        value={lock}
                        onChange={(e) => setLock(e.target.value as ParamLock)}
                      >
                        <option value="none">{t("全部放开（推荐）", "Full strategy (recommended)")}</option>
                        <option value="movementOnly">{t("只调移动偏好（间距/追击/范围）", "Movement preferences only")}</option>
                        <option value="rulesOnly">{t("保持基础打法，只调条件规则", "Conditional rules only")}</option>
                      </select>
                    </div>
                  </div>

                  <label className={styles.checkRow}>
                    <input
                      type="checkbox"
                      checked={interactive}
                      onChange={(e) => setInteractive(e.target.checked)}
                    />
                    <span>
                      {t("每轮暂停，由我拍板选方案并补充下一轮指令", "Pause after each round so I can pick the base & add notes")}
                      <small>{t("勾选后可亲自在方案 A / B 中二选一，带模型一起调教坦克。", "Turns evolution into turn-by-turn coaching instead of pure auto-run.")}</small>
                    </span>
                  </label>
                </div>
              </details>
            </div>
            {error && <div role="alert" className={styles.alert}>{error} {t("原版未改动。", "Original unchanged.")}</div>}
            <div className={styles.setupActions}>
              <button type="button" className={`primary ${styles.primaryBtn}`} disabled={!coach.model || pending} onClick={() => void start()}>
                {t(`开始进化 · ${rounds} 轮`, `Start evolution · ${rounds} ${rounds > 1 ? "rounds" : "round"}`)}
              </button>
              <small>{t(`每轮最多试 2 套（每套 ${trialGames} 局），请求模型最多 ${rounds} 次。可随时取消，是否升级由你决定。`, `Up to 2 proposals/round (${trialGames} games each), max ${rounds} calls. Cancel anytime.`)}</small>
            </div>
          </div>
          <details className={styles.more}>
            <summary>{t("模型会看到什么？怎么打分？", "Model input and objective function")}</summary>
            <div className={styles.report}>
              <p>{t("输入（给模型的战报）：当前策略、胜负与出局原因、被遮挡的死规则、走位行为画像（紧追率、主动靠近、起点留守、探索格数、超时平局）、各对手胜负及风格标签、以及你的目标与叮嘱。不会发送录像、车名、坦克密钥或其他玩家私有策略。",
                "Input to model: your plan, wins/exits, shadowed rules, movement telemetry (chase %, closing %, near-home %, cells explored, timeouts), opponent matchup tags, and your coaching goal/note. No video, tank name, keys, or private plans.")}</p>
              <p>{t("目标函数（打分裁判）：", "Objective function: ")}{activeGoalMeta.formula}</p>
              {race && <p>{t(`另附刚才比赛的摘要，${race.games} 局赢了 ${race.wins} 局。`, `Includes a summary of the last match, with ${race.wins} wins in ${race.games} games.`)}</p>}
              <p>{t(`进化结束后，会把最终入选版本和原版放到两批全新未见地图上各打 ${validationGames} 局配对复测（复测不反馈给模型），并抽出典型翻盘局供你亲眼回放对比。`,
                `After evolution, the finalist and original play ${validationGames} unseen paired games each (never shown to the model), plus synchronized before/after replays.`)}</p>
              {samplePrompt && (
                <details className={styles.promptPreview}>
                  <summary>{t("预览将发给模型的 Prompt 结构", "Preview model prompt structure")}</summary>
                  <pre className={styles.promptPre}>{samplePrompt}</pre>
                </details>
              )}
            </div>
          </details>
          <details className={styles.more}>
            <summary>{t("用自己的 AI 训练", "External agent kit")}</summary>
            <div className={styles.report}><TrainingKit en={en} strategy={strategy} compare={proposal => void start(proposal)} /></div>
          </details>
        </>
      )}

      {stage === "running" && (
        <div className={styles.busy}>
          <div className={styles.busyHeader}><h2 role="status">{status}</h2><strong>{Math.round(percent)}%</strong></div>
          <progress aria-label={headingTitle} max={100} value={percent} />
          <small className={styles.busyNote}>
            {modelLabel && modelLabel + " · "}{t("请保持页面打开。不会自动升级。", "Keep this page open. No changes are applied automatically.")}
          </small>
          <div className={styles.busyActions}>
            <button className="outline" onClick={() => { cancel(); if (candidate) onClose(); else setStage("setup"); }}>
              {modelLabel ? t("取消进化", "Cancel evolution") : t("取消复测", "Cancel comparison")}
            </button>
          </div>

          {pendingChoice && (
            <div className={styles.coachPick} role="region" aria-label={t("教练拍板", "Round decision")}>
              <div className={styles.coachPickHead}>
                <strong>{t(`第 ${pendingChoice.log.round} 轮跑完 · 请选下一轮的底座`, `Round ${pendingChoice.log.round} done · Pick the base for next round`)}</strong>
                {pendingChoice.log.analysis && <p>{t("模型诊断：", "Diagnosis: ")}{pendingChoice.log.analysis}</p>}
              </div>
              <div className={styles.pickCards}>
                {pendingChoice.log.attempts.map((a, idx) => (
                  <div key={idx} className={styles.pickCard}>
                    <div className={styles.pickCardTop}>
                      <strong>{idx === 0 ? t("方案 A", "Proposal A") : t("方案 B", "Proposal B")}</strong>
                      <span className={styles.best}>
                        {a.fitness !== undefined ? `${t("综合分", "Score")} ${a.fitness.toFixed(1)}` : `${a.winRate}%`}
                      </span>
                    </div>
                    <div className={styles.pickCardStats}>
                      <div>{a.wins}/{a.games}{t(" 胜", " W")}（{a.winRate}%）· {t("自杀", "Self")} {a.selfExits} · {t("前5秒出局", "≤5s")} {a.earlyExits}</div>
                      {a.behavior && (
                        <div>
                          {behaviorArchetype(a.behavior, en)} · {t("紧追", "Chase")} {a.behavior.chasePct}% · {t("留守", "Home")} {a.behavior.nearHomePct}%
                        </div>
                      )}
                      {a.reason && <div>{a.reason}</div>}
                    </div>
                    <button
                      type="button"
                      className={a === pendingChoice.log.best ? "primary" : "outline"}
                      onClick={() => pendingChoice.resolve({ selectedIndex: idx, note: roundNote })}
                    >
                      {idx === 0 ? t("选方案 A 继续", "Continue with A") : t("选方案 B 继续", "Continue with B")}
                    </button>
                  </div>
                ))}
              </div>
              <div className={styles.hintChips}>
                {hints.slice(0, 3).map((h) => {
                  const active = roundNote.includes(h);
                  return (
                    <button
                      key={h}
                      type="button"
                      className={`${styles.hintChip} ${active ? styles.hintChipActive : ""}`}
                      onClick={() => setRoundNote((cur) => toggleHint(cur, h, en))}
                    >
                      {active ? "✓ " : "+ "}{h}
                    </button>
                  );
                })}
              </div>
              <input
                type="text"
                maxLength={120}
                className={styles.directiveInput}
                value={roundNote}
                onChange={(e) => setRoundNote(e.target.value)}
                placeholder={t("给下一轮补一句建议（可选），例如：方向不错，把自杀压下去", "Optional note for next round, e.g. Good direction, reduce self-hits")}
              />
              <div className={styles.pickFooter}>
                <button
                  type="button"
                  className="outline"
                  onClick={() => pendingChoice.resolve({ selectedIndex: -1, note: roundNote })}
                >
                  {t("都不采用，沿用原底座继续", "Keep current base")}
                </button>
                <button
                  type="button"
                  className="textBtn"
                  onClick={() =>
                    pendingChoice.resolve({
                      selectedIndex: pendingChoice.log.attempts.indexOf(pendingChoice.log.best),
                      stopEarly: true,
                    })
                  }
                >
                  {t("满意了，直接进入新图复测 →", "Stop & validate best now →")}
                </button>
              </div>
            </div>
          )}

          {baseline && <EvolutionCurve t={t} baseline={baseline} baselineFitness={baselineFitness} rounds={logs} />}
          {baseline && <Timeline baseline={baseline} baselineFitness={baselineFitness} t={t} rounds={logs} en={en} />}
        </div>
      )}

      {stage === "done" && finished && result && verdict && (
        <>
          <div className={styles.panel}>
            <div className={styles.verdict} role="status">
              <PixelAvatar seed="tokrace-coach" size={48} />
              <div>
                {session && (
                  <small>
                    {modelLabel} · {t(`完成 ${session.rounds.length}/${finished.rounds} 轮 · 复测第 ${session.finalist.round} 轮方案`,
                      `${session.rounds.length}/${finished.rounds} rounds · Finalist from round ${session.finalist.round}`)}
                    {finished.config && ` · ${goalMeta(finished.config.goal, en).title}`}
                  </small>
                )}
                <h2>{verdict.title}</h2>
                <p>{verdict.detail}</p>
              </div>
            </div>
            {result.changed && (
              <div className={styles.quickActionBar}>
                <small>
                  {version
                    ? t(
                        `满意这版？点右侧「升级到 v${version + 1}」会直接发布为正式参赛版本（无需再去「我的坦克」点提交）。`,
                        `Happy with it? "Upgrade to v${version + 1}" publishes directly to your live entry.`,
                      )
                    : t(
                        "满意这版？先点右侧「应用到草稿」，回到「我的坦克」填好坦克名并点「提交」才会正式参赛。",
                        'Happy with it? Click "Apply to draft", then submit in My Tank to enter live matches.',
                      )}
                </small>
                <a href="#evolution-decision" className={styles.quickJump}>
                  {version ? t(`去升级 v${version + 1} ↓`, `Upgrade to v${version + 1} ↓`) : t("去应用新版 ↓", "Apply new version ↓")}
                </a>
              </div>
            )}
            {session?.failure && <div className={styles.alert} role="alert">{failureText(session.failure)} {t("仅比较已完成轮次中的最佳方案。", "Only completed rounds are included.")}</div>}

            {/* 4D Growth Card */}
            <div className={styles.growthGrid} aria-label={t("四维成长对比", "Four-dimension growth summary")}>
              {(() => {
                const bRate = winRateOf(result.comparison.before);
                const aRate = winRateOf(result.comparison.after);
                const rDiff = aRate - bRate;
                const earlyDiff = result.review.after.earlyExits - result.review.before.earlyExits;
                const selfDiff = result.review.after.selfExits - result.review.before.selfExits;
                const bBeh = result.review.before.behavior;
                const aBeh = result.review.after.behavior;
                const bArch = bBeh ? behaviorArchetype(bBeh, en) : "—";
                const aArch = aBeh ? behaviorArchetype(aBeh, en) : "—";
                return (
                  <>
                    <div className={styles.growthCard}>
                      <div className={styles.growthLabel}>
                        <span>{t("新图胜率", "Unseen win rate")}</span>
                        <span className={rDiff > 0 ? styles.deltaGood : rDiff < 0 ? styles.deltaWarn : ""}>
                          {fmtDelta(rDiff)} pp
                        </span>
                      </div>
                      <div className={styles.growthValue}>{bRate.toFixed(1)}% → {aRate.toFixed(1)}%</div>
                      <div className={styles.growthSub}>
                        {valBeforeFit && valAfterFit
                          ? t(`综合分 ${valBeforeFit.total.toFixed(1)} → ${valAfterFit.total.toFixed(1)}`, `Score ${valBeforeFit.total.toFixed(1)} → ${valAfterFit.total.toFixed(1)}`)
                          : t(`${result.comparison.before.wins} → ${result.comparison.after.wins} 胜`, `${result.comparison.before.wins} → ${result.comparison.after.wins} W`)}
                      </div>
                    </div>
                    <div className={styles.growthCard}>
                      <div className={styles.growthLabel}>
                        <span>{t("前 5 秒暴毙", "Out within 5s")}</span>
                        <span className={earlyDiff < 0 ? styles.deltaGood : earlyDiff > 0 ? styles.deltaWarn : ""}>
                          {earlyDiff === 0 ? t("持平", "Same") : earlyDiff < 0 ? `↓ ${-earlyDiff}` : `↑ ${earlyDiff}`}
                        </span>
                      </div>
                      <div className={styles.growthValue}>{result.review.before.earlyExits} → {result.review.after.earlyExits}</div>
                      <div className={styles.growthSub}>
                        {t("出局中位 ", "Median exit ")}
                        {seconds(result.review.before.medianExitSec)} → {seconds(result.review.after.medianExitSec)}
                      </div>
                    </div>
                    <div className={styles.growthCard}>
                      <div className={styles.growthLabel}>
                        <span>{t("自身反弹自杀", "Self-rebound exits")}</span>
                        <span className={selfDiff < 0 ? styles.deltaGood : selfDiff > 0 ? styles.deltaWarn : ""}>
                          {selfDiff === 0 ? t("持平", "Same") : selfDiff < 0 ? `↓ ${-selfDiff}` : `↑ ${selfDiff}`}
                        </span>
                      </div>
                      <div className={styles.growthValue}>{result.review.before.selfExits} → {result.review.after.selfExits}</div>
                      <div className={styles.growthSub}>
                        {result.players > 2
                          ? t(`进决赛圈 ${result.review.before.duels} → ${result.review.after.duels} 次`, `Final two ${result.review.before.duels} → ${result.review.after.duels}`)
                          : t(`各打 ${validationGames} 局未见地图`, `${validationGames} unseen games each`)}
                      </div>
                    </div>
                    <div className={styles.growthCard}>
                      <div className={styles.growthLabel}>
                        <span>{t("走位性格演变", "Movement archetype")}</span>
                        {bBeh && aBeh && (
                          <span>{t(`紧追 ${bBeh.chasePct}%→${aBeh.chasePct}%`, `Chase ${bBeh.chasePct}%→${aBeh.chasePct}%`)}</span>
                        )}
                      </div>
                      <div className={styles.growthValue}>{bArch === aArch ? aArch : `${bArch} → ${aArch}`}</div>
                      <div className={styles.growthSub}>
                        {bBeh && aBeh
                          ? t(`靠近 ${bBeh.closingPct}%→${aBeh.closingPct}% · 留守 ${bBeh.nearHomePct}%→${aBeh.nearHomePct}%`,
                              `Close ${bBeh.closingPct}%→${aBeh.closingPct}% · Home ${bBeh.nearHomePct}%→${aBeh.nearHomePct}%`)
                          : t("已记录全量走位特征", "Movement profile recorded")}
                      </div>
                    </div>
                  </>
                );
              })()}
            </div>

            <div className={styles.chart}>
              <div className={styles.legend}>
                <h3>{t("新地图胜率", "Win rate on unseen maps")}</h3>
                <small>{t(`相同对手和起点 · 各打 ${validationGames} 局`, `Same rivals and starts · ${validationGames} games each`)}</small>
              </div>
              {[result.comparison.before, result.comparison.after].map((sc, i) => (
                <div className={styles.score} key={i}>
                  <span>{i ? t("新版", "New") : t("原版", "Original")}</span>
                  <div className={styles.track} aria-hidden="true"><i style={{ width: winRateOf(sc) + "%" }} /></div>
                  <b>{winRateOf(sc).toFixed(1)}%</b><span>{t(`${sc.wins} 胜`, `${sc.wins} W`)}</span>
                </div>
              ))}
            </div>

            <FlipReplay result={result} name={name} en={en} light={light} />

            {changes.length > 0 && <div className={styles.changes}>
              <h3>{t("新版改了什么", "What changed")}</h3>
              <ul>{changes.slice(0, 4).map((line, i) => <li key={i}>{line}</li>)}</ul>
              {changes.length > 4 && <small>{t(`另有 ${changes.length - 4} 处改动，详见下方数据。`, `${changes.length - 4} more changes in details below.`)}</small>}
            </div>}
            <div id="evolution-decision" className={styles.decisionGuide}>
              <strong>
                {version
                  ? t(`怎么应用这版？点「升级到 v${version + 1}」即直接正式发布`, `How to apply: "Upgrade to v${version + 1}" publishes immediately`)
                  : t("怎么应用这版？两步：先应用到草稿 → 再回「我的坦克」提交", 'How to apply: 1) Apply to draft → 2) Submit in My Tank')}
              </strong>
              <p>
                {version
                  ? t(
                      `「升级到 v${version + 1}」= 自动保存并替代当前线上 v${version}，不需要再去「我的坦克」点「提交新版本」（战绩保留，随时可还原）。如果想先自己试一场再决定，点下方「仅放入草稿试玩」。`,
                      `"Upgrade to v${version + 1}" replaces your live v${version} immediately (no extra submit needed; record stays intact). Want to playtest first? Put it in your local draft below.`,
                    )
                  : t(
                      "「应用到草稿」只把新版写进本地编辑器，方便你先「试一场」或继续微调；回到「我的坦克」点「提交参赛 / 提交新版本」才会正式用于公开赛和排行榜。",
                      '"Apply to draft" loads the new strategy locally so you can test or tweak it. Submit in My Tank when you want it live on the leaderboard.',
                    )}
              </p>
            </div>
            <div className={styles.decisions}>
              <button className={verdict.preferNew ? "outline" : "primary"} disabled={pending} onClick={onClose}>{t("保留原版", "Keep original")}</button>
              {result.changed && <button className={verdict.preferNew ? "primary" : "outline"} disabled={pending} onClick={() => onApply(result.candidate)}>
                {pending ? t("保存中…", "Saving…") : version ? t(`升级到 v${version + 1}`, `Upgrade to v${version + 1}`) : t("应用到草稿", "Apply to draft")}
              </button>}
            </div>
            <div className={styles.decisionFoot}>
              <div className={styles.decisionFootLeft}>
                {result.changed && version && onApplyDraft && (
                  <button type="button" className="textBtn" disabled={pending} onClick={() => onApplyDraft(result.candidate)}>
                    {t("仅放入草稿试玩（暂不发布）", "Save to draft only (don't publish yet)")}
                  </button>
                )}
                {(!version || !onApplyDraft) && (
                  <small>{version ? t("升级后下场生效，保留已有战绩。", "Upgrading preserves your record.") : t("只改本地草稿，提交后才会用于公开参赛。", "Updates local draft only until submitted.")}</small>
                )}
              </div>
              <button className="textBtn" disabled={pending} onClick={() => { setStage("setup"); window.scrollTo(0, 0); }}>
                {t("换模型再试", "Try another model")}
              </button>
            </div>
            {session && (
              <EvolutionCurve
                t={t}
                baseline={session.baseline}
                baselineFitness={session.baselineFitness ?? valBeforeFit}
                rounds={session.rounds}
              />
            )}
            {session && (
              <Timeline
                t={t}
                rounds={session.rounds}
                baseline={session.baseline}
                baselineFitness={session.baselineFitness}
                finalist={session.finalist.round}
                en={en}
              />
            )}
          </div>
          <details className={styles.more}>
            <summary>{t("查看详细数据与 JSON", "Detailed stats & JSON")}</summary>
            <div className={styles.report}>
              {session && <div className={styles.reportBlock}>
                <div className={styles.legend}>
                  <h4>{t("模型进化记录", "Evolution record")}</h4>
                  <button type="button" className="textBtn" onClick={exportRecord}>{t("导出进化记录", "Export record")} ↓</button>
                </div>
                <p>{finished.model} · {t("含原版、每轮方案、目标配置和复测成绩。请妥善保管策略文件。", "Includes your original, proposals, objective config and validation scores. Keep your plans private.")}</p>
              </div>}
              {changes.length > 4 && <div className={styles.reportBlock}>
                <h4>{t("全部改动", "All changes")}</h4>
                {changes.map((line, i) => <p key={i}>{line}</p>)}
              </div>}
              <div className={styles.reportBlock}>
                <h4>{t("实战与走位诊断对比", "Battle & movement diagnostics")}</h4>
                <table className={styles.usage}>
                  <thead>
                    <tr>
                      <th>{t("指标", "Metric")}</th>
                      <th>{t("原版", "Original")}</th>
                      <th>{t("新版", "New")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">{t("前 5 秒出局", "Out within 5s")}</th>
                      <td>{result.review.before.earlyExits}</td>
                      <td>{result.review.after.earlyExits}</td>
                    </tr>
                    <tr>
                      <th scope="row">{t("自身反弹出局", "Own rebound")}</th>
                      <td>{result.review.before.selfExits}</td>
                      <td>{result.review.after.selfExits}</td>
                    </tr>
                    <tr>
                      <th scope="row">{t("出局时间中位数", "Median exit")}</th>
                      <td>{seconds(result.review.before.medianExitSec)}</td>
                      <td>{seconds(result.review.after.medianExitSec)}</td>
                    </tr>
                    {result.players > 2 && (
                      <>
                        <tr>
                          <th scope="row">{t("进入最后两车", "Reached final two")}</th>
                          <td>{result.review.before.duels}</td>
                          <td>{result.review.after.duels}</td>
                        </tr>
                        <tr>
                          <th scope="row">{t("决赛圈胜场", "Final-two wins")}</th>
                          <td>{result.review.before.duelWins}</td>
                          <td>{result.review.after.duelWins}</td>
                        </tr>
                      </>
                    )}
                    {result.review.before.behavior && result.review.after.behavior && (
                      <>
                        <tr>
                          <th scope="row">{t("持续紧追局占比", "Sustained chase %")}</th>
                          <td>{result.review.before.behavior.chasePct}%</td>
                          <td>{result.review.after.behavior.chasePct}%</td>
                        </tr>
                        <tr>
                          <th scope="row">{t("主动靠近时间占比", "Active closing %")}</th>
                          <td>{result.review.before.behavior.closingPct}%</td>
                          <td>{result.review.after.behavior.closingPct}%</td>
                        </tr>
                        <tr>
                          <th scope="row">{t("起点附近留守占比", "Near spawn %")}</th>
                          <td>{result.review.before.behavior.nearHomePct}%</td>
                          <td>{result.review.after.behavior.nearHomePct}%</td>
                        </tr>
                        <tr>
                          <th scope="row">{t("平均探索格数", "Avg cells visited")}</th>
                          <td>{result.review.before.behavior.avgCells}</td>
                          <td>{result.review.after.behavior.avgCells}</td>
                        </tr>
                        <tr>
                          <th scope="row">{t("60 秒超时平局", "60s timeouts")}</th>
                          <td>{result.review.before.behavior.timeouts}</td>
                          <td>{result.review.after.behavior.timeouts}</td>
                        </tr>
                      </>
                    )}
                  </tbody>
                </table>
              </div>

              {session && <div className={styles.reportBlock}>
                <h4>{t("原版对阵各对手表现（练习地图）", "Original vs. practice opponents")}</h4>
                <div className={styles.chipList}>
                  {session.baseline.vsOpponents.map(o => <span className={styles.chip} key={o.name}>
                    {o.name} · {o.wins}/{o.games} {t("胜", "W")}
                  </span>)}
                </div>
              </div>}
              <div className={styles.reportBlock}>
                <h4>{t("两组新地图的成绩", "Validation map batches")}</h4>
                <div className={styles.batchRow}>
                  {result.batches.map((b, i) => (
                    <span key={i}>
                      {t(`第 ${i + 1} 批`, `Batch ${i + 1}`)}：{b.before.wins} → {b.after.wins}
                      {t(" 胜", " W")} (
                      <strong className={b.deltaPP > 0 ? styles.gain : b.deltaPP < 0 ? styles.loss : ""}>
                        {fmtDelta(b.deltaPP)} {t("个百分点", "pp")}
                      </strong>
                      )
                    </span>
                  ))}
                </div>
                <p>
                  {t(
                    `按地图比较：多赢 ${result.comparison.mapWins} 张、持平 ${result.comparison.mapTies} 张、少赢 ${result.comparison.mapLosses} 张（种子 ${result.seed}）。`,
                    `By map: won ${result.comparison.mapWins}, tied ${result.comparison.mapTies}, lost ${result.comparison.mapLosses} (seed ${result.seed}).`,
                  )}
                </p>
              </div>

              {finished.lastPrompt && (
                <div className={styles.reportBlock}>
                  <details className={styles.promptPreview}>
                    <summary>{t("查看最近一轮实际发给模型的 Prompt", "Inspect actual prompt sent to model")}</summary>
                    <pre className={styles.promptPre}>{finished.lastPrompt}</pre>
                  </details>
                </div>
              )}

              <div className={styles.reportBlock}>
                <h4>{t("策略 JSON", "Strategy JSON")}</h4>
                <div className={styles.jsonActions}>
                  <button
                    type="button"
                    className="textBtn"
                    onClick={() => download("original.json", pretty(result.strategy))}
                  >
                    {t("下载原版 JSON", "Download original")}
                  </button>
                  {result.changed && (
                    <button
                      type="button"
                      className="textBtn"
                      onClick={() => download("candidate.json", pretty(result.candidate))}
                    >
                      {t("下载新版 JSON", "Download new")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="textBtn"
                    onClick={async () => {
                      const { prompt } = coachBrief(result, en, race);
                      try {
                        await navigator.clipboard.writeText(prompt);
                        setCopiedPrompt(true);
                      } catch {
                        window.prompt(t("复制复盘给外部 AI", "Copy prompt for your AI"), prompt);
                      }
                    }}
                  >
                    {copiedPrompt ? t("已复制复盘", "Copied brief") : t("复制复盘给外部 AI", "Copy brief for external AI")}
                  </button>
                </div>
                <div className={styles.jsonGrid}>
                  <div>
                    <small>{t("原版", "Original")}</small>
                    <pre>{pretty(result.strategy)}</pre>
                  </div>
                  {result.changed && (
                    <div>
                      <small>{t("新版", "New")}</small>
                      <pre>{pretty(result.candidate)}</pre>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
