"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Game, Match, Strategy } from "@/lib/tanks/types";
import { reviewGame, type ReviewEvent } from "@/lib/tanks/review";
import { parseGameAdvice, reviewPrompt, type GameAdvice, type GameFocus } from "@/lib/tanks/coach";
import { askCoach, CoachSettings, useCoach } from "./Coach";
import { renderer, tankColors } from "./draw";
import { ReviewMovement } from "./RaceStory";
import styles from "./MatchReview.module.css";

type Props = {
  match: Match;
  initialLeg: number;
  initialSeat: number;
  ownSeat: number;
  plan?: Strategy;
  en: boolean;
  light: boolean;
  cooldowns: (number | undefined)[];
  answers: ReviewAnswers;
  save: (key: string, answer: Answer) => void;
  onBack: () => void;
  onEvolve: (focus: GameFocus) => void;
};
type Answer = { label: string; advice: GameAdvice };
export type ReviewAnswers = Record<string, Answer>;

// Re-use the exact replay renderer. A bookmark is a simulation tick, not
// elapsed wall time, and never re-runs or resamples the game.
function Still({ game, match, light, cooldowns, frame }: Pick<Props, "match" | "light" | "cooldowns"> & {
  game: Game; frame: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<ReturnType<typeof renderer> | null>(null);
  const tick = useRef(frame);
  useEffect(() => {
    const cv = canvas.current!;
    const view = renderer(cv, game, match.players.map(p => p.name), light, false, cooldowns);
    scene.current = view;
    const paint = () => {
      if (!cv.clientWidth) return;
      view.resize();
      view.draw(tick.current, true);
    };
    const observer = new ResizeObserver(paint);
    observer.observe(cv);
    paint();
    return () => { observer.disconnect(); scene.current = null; };
  }, [game, match, light, cooldowns]);
  useEffect(() => {
    tick.current = frame;
    scene.current?.draw(frame, true);
  }, [frame]);
  return <canvas ref={canvas} aria-label={match.players.map(p => p.name).join(" vs ")} />;
}

export default function MatchReview(props: Props) {
  const { match, initialLeg, initialSeat, en, onBack } = props;
  const t = (zh: string, eng: string) => en ? eng : zh;
  const [leg, setLeg] = useState(initialLeg);
  const [seat, setSeat] = useState(initialSeat);
  const [busy, setBusy] = useState(false);
  const coach = useCoach();
  const own = props.ownSeat === seat && !!props.plan;
  const key = [leg, seat, own].join("-");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <h1 ref={heading} tabIndex={-1}>{t("对局复盘", "Game review")}</h1>
        <button className="textBtn" onClick={onBack}>{t("返回回放", "Back to replay")} ↗</button>
      </header>
      <div className={styles.pickers}>
        <select aria-label={t("复盘局次", "Review game")} value={leg} disabled={busy} onChange={e => setLeg(+e.target.value)}>
          {match.games.map((_, i) => <option key={i} value={i}>{t("第 " + (i+1) + " 局", "Game " + (i+1))}</option>)}
        </select>
        <select aria-label={t("复盘坦克", "Review tank")} value={seat} disabled={busy} onChange={e => setSeat(+e.target.value)}
          style={{ color: tankColors(props.light)[seat] }}>
          {match.players.map((p, i) => <option key={i} value={i}>{p.name}{i === props.ownSeat ? t(" · 我的", " · Mine") : ""}</option>)}
        </select>
      </div>
      <Analysis key={key} {...props} leg={leg} seat={seat} plan={own ? props.plan : undefined}
        coach={coach} busy={busy} setBusy={setBusy} answer={props.answers[key]}
        onAnswer={answer => props.save(key, answer)} />
    </section>
  );
}

function Analysis({ match, leg, seat, en, plan, light, cooldowns, onEvolve, coach, busy, setBusy, answer, onAnswer }: Props & {
  leg: number; seat: number; coach: ReturnType<typeof useCoach>;
  busy: boolean; setBusy: (value: boolean) => void; answer?: Answer; onAnswer: (a: Answer) => void;
}) {
  const t = (zh: string, eng: string) => en ? eng : zh;
  const game = match.games[leg];
  const data = useMemo(() => reviewGame(game, seat), [game, seat]);
  const [frame, setFrame] = useState(() => (data.events.find(e => e.kind === "fullSlots") ?? data.events[0])?.frame ?? 0);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  const model = coach.model;
  const focus = { game: leg + 1, report: data };
  const sec = (v: number) => v.toFixed(2) + " s";
  const result = data.result === "win" ? t("获胜", "Win") : data.result === "loss" ? t("失利", "Loss") : t("平局", "Draw");
  const labels: Record<ReviewEvent["kind"], string> = {
    firstShot: t("首次发射", "First shot"),
    fullSlots: t("最长满槽开始", "Longest full stretch starts") + " · " + sec(data.longestFullSec),
    duel: t("进入最后两车", "Final two"),
    eliminated: t("出局", "Eliminated"),
    end: t("比赛结束", "Game over"),
  };
  useEffect(() => () => controller.current?.abort(), []);
  async function analyze() {
    if (!model || controller.current) return;
    const job = new AbortController();
    controller.current = job;
    setBusy(true);
    setError("");
    let received = false;
    try {
      const raw = await askCoach(model, reviewPrompt(focus, en, plan), job.signal);
      job.signal.throwIfAborted();
      received = true;
      onAnswer({ label: model.model, advice: parseGameAdvice(raw) });
    } catch {
      if (!job.signal.aborted) setError(received
        ? t("模型没有给出完整的复盘建议。可以重新请求或换个模型。", "Incomplete review. Try again or choose another model.")
        : t("模型请求未完成，请检查本机解锁码和模型配置。", "Request failed. Check the local coach token and model settings."));
    } finally {
      if (controller.current === job) { controller.current = null; setBusy(false); }
    }
  }
  return (
    <>
      <div className={styles.metrics}>
        {[
          [t("本局结果", "Result"), result],
          [t("存活时间", "Survival"), sec(data.survivalSec)],
          [t("发射次数", "Shots"), data.shots],
          [t("满槽时间", "All slots busy"), sec(data.fullSlotsSec)],
          [t("移动占比", "Moving"), data.movingPct + "%"],
          [t("本局时长", "Duration"), sec(data.durationSec)],
        ].map(([k, v]) => <div key={k}><small>{k}</small><strong>{v}</strong></div>)}
      </div>
      <ReviewMovement match={match} leg={leg} seat={seat} en={en} light={light} seek={setFrame} />
      <div className={styles.columns}>
        <div>
          <div className={styles.title}>
            <h2>{t("关键时刻", "Key moments")}</h2>
            <span>{sec(frame / 60)} / {sec(data.durationSec)}</span>
          </div>
          <Still game={game} match={match} cooldowns={cooldowns} light={light} frame={frame} />
          <input aria-label={t("复盘进度", "Review timeline")} type="range" min={0} max={game.frames.length-1}
            value={frame} onChange={e => setFrame(+e.target.value)} />
          <div className={styles.events}>
            {data.events.map(e => (
              <button key={e.kind} aria-pressed={frame === e.frame} onClick={() => setFrame(e.frame)}>
                <b>{sec(e.sec)}</b><span>{labels[e.kind]}</span><span>↗</span>
              </button>
            ))}
          </div>
          <p className={styles.note}>{t("满槽指自己的 3 颗子弹同时在场。满槽时间可能与冷却重叠。", "All three slots are busy while three shots are in play. This can overlap cooldown.")}</p>
        </div>
        <div className={styles.adviser}>
          <h2>{t("AI 复盘建议", "AI feedback")}</h2>
          {!answer && <p className={styles.note}>{t("让模型结合本局数据，指出一个值得改的地方，再给出验证办法。", "Ask a model what to change and how to test it using this game.")}</p>}
          {answer && <div aria-live="polite" className={styles.result}>
            <small>{answer.label} · {t("第 " + (leg + 1) + " 局", "Game " + (leg + 1))}</small>
            <h3>{t("本局观察", "Observation")}</h3><p>{answer.advice.observation}</p>
            <h3>{t("建议尝试", "What to try")}</h3><p>{answer.advice.suggestion}</p>
            <h3>{t("怎么验证", "How to check")}</h3><p>{answer.advice.check}</p>
          </div>}
          {plan && answer && <button className={"primary " + styles.action} disabled={busy}
            onClick={() => onEvolve({ ...focus, advice: answer.advice })}>{t("带着建议去进化", "Evolve with this advice")} →</button>}
          <CoachSettings en={en} coach={coach} review={plan ? "own" : "public"} disabled={busy} />
          {error && <p className={styles.error} role="alert">{error}</p>}
          {busy ? <button className={"outline " + styles.action} onClick={() => {
            controller.current?.abort();
            controller.current = null;
            setBusy(false);
          }}>{t("分析中 · 取消", "Analyzing · Cancel")}</button>
            : <button disabled={!model} className={(answer ? "outline " : "primary ") + styles.action} onClick={analyze}>
                {answer ? t("重新分析本局", "Analyze again") : t("获取 AI 建议", "Get AI feedback")}
              </button>}
          {!plan ? <p className={styles.note}>{t("可复盘任意坦克。进化只用于你自己的当前版本或同一份试赛草稿。", "Review any tank. Only your current entry or matching practice draft can evolve.")}</p>
            : !answer && <button className={"textBtn " + styles.skip} disabled={busy} onClick={() => onEvolve(focus)}>
                {t("直接用本局战报进化", "Evolve from the game summary")} ↗
              </button>}
        </div>
      </div>
    </>
  );
}
