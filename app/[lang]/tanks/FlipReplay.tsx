"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { simulateSeries } from "@/lib/tanks/engine";
import { exampleFixture, type TrainingExample, type TrainingResult } from "@/lib/tanks/training";
import { renderer } from "./draw";
import styles from "./FlipReplay.module.css";

type Props = {
  result: TrainingResult;
  name: string;
  en: boolean;
  light: boolean;
};

type Translate = (zh: string, en: string) => string;

function endLabel(end: TrainingExample["before"]["end"], sec: number, t: Translate) {
  const s = sec.toFixed(1) + t("秒", "s");
  switch (end) {
    case "win":
      return t(`${s} 获胜`, `Won at ${s}`);
    case "self":
      return t(`${s} 反弹自杀`, `Self-hit at ${s}`);
    case "timeout":
      return t(`${s} 超时平局`, `Draw at ${s}`);
    default:
      return t(`${s} 被击出局`, `Out at ${s}`);
  }
}

function exampleTitle(ex: TrainingExample, index: number, t: Translate) {
  if (ex.before.end !== "win" && ex.after.end === "win") return t("翻盘获胜局", "Comeback win");
  if (ex.before.end === "self" && ex.after.end !== "self") return t("避免自杀局", "Self-hit fixed");
  if (ex.before.end === "win" && ex.after.end !== "win") return t("新版失手局", "Regression sample");
  return t(`对照样例 #${index + 1}`, `Sample #${index + 1}`);
}

export default function FlipReplay({ result, name, en, light }: Props) {
  const t: Translate = (zh, eng) => (en ? eng : zh);
  const examples = result.review.examples;
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState(0);
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(1.5);
  const [frame, setFrame] = useState(0);

  const beforeCanvas = useRef<HTMLCanvasElement>(null);
  const afterCanvas = useRef<HTMLCanvasElement>(null);
  const clockRef = useRef(0);

  const activeIndex = Math.min(picked, Math.max(0, examples.length - 1));
  const activeExample = examples[activeIndex];

  const sim = useMemo(() => {
    if (!open || !activeExample) return null;
    const fx = exampleFixture(result, activeExample, true, en);
    if (!fx) return null;
    const names = [name || t("我的坦克", "My tank"), ...fx.opponentNames];
    const beforeGame = simulateSeries([result.strategy, ...fx.opponents], fx.mapSeed, fx.mode)[fx.leg];
    const afterGame = simulateSeries([result.candidate, ...fx.opponents], fx.mapSeed, fx.mode)[fx.leg];
    if (!beforeGame || !afterGame) return null;
    const maxFrame = Math.max(beforeGame.frames.length, afterGame.frames.length) - 1;
    return { beforeGame, afterGame, names, maxFrame, fx };
  }, [open, activeExample, result, name, en]);

  useEffect(() => {
    if (!sim || !beforeCanvas.current || !afterCanvas.current) return;
    const rBefore = renderer(beforeCanvas.current, sim.beforeGame, sim.names, light, false);
    const rAfter = renderer(afterCanvas.current, sim.afterGame, sim.names, light, false);
    rBefore.resize();
    rAfter.resize();

    const onResize = () => {
      rBefore.resize();
      rAfter.resize();
      rBefore.draw(Math.min(clockRef.current, sim.beforeGame.frames.length - 1), false, 0);
      rAfter.draw(Math.min(clockRef.current, sim.afterGame.frames.length - 1), false, 0);
    };
    window.addEventListener("resize", onResize);

    let raf = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      if (!paused) {
        const next = Math.min(sim.maxFrame, clockRef.current + dt * 60 * speed);
        clockRef.current = next;
        setFrame(Math.floor(next));
        if (next >= sim.maxFrame) setPaused(true);
      }
      rBefore.draw(Math.min(clockRef.current, sim.beforeGame.frames.length - 1), false, 0);
      rAfter.draw(Math.min(clockRef.current, sim.afterGame.frames.length - 1), false, 0);
      raf = requestAnimationFrame(tick);
    };
    rBefore.draw(Math.min(clockRef.current, sim.beforeGame.frames.length - 1), false, 0);
    rAfter.draw(Math.min(clockRef.current, sim.afterGame.frames.length - 1), false, 0);
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
    };
  }, [sim, light, paused, speed]);

  if (!result.changed || !examples.length || !activeExample) return null;

  const first = examples[0];
  const isComeback = first.before.end !== "win" && first.after.end === "win";

  function selectExample(idx: number) {
    setPicked(idx);
    clockRef.current = 0;
    setFrame(0);
    setPaused(false);
  }

  function scrub(nextFrame: number) {
    clockRef.current = nextFrame;
    setFrame(nextFrame);
    setPaused(true);
  }

  function restart() {
    clockRef.current = 0;
    setFrame(0);
    setPaused(false);
  }

  return (
    <div className={styles.flipBox}>
      <div className={styles.flipBanner}>
        <div className={styles.flipBannerText}>
          <strong>
            {isComeback
              ? t("同图同起点翻盘实录", "Same-map comeback replay")
              : t("同图同起点新旧对比回放", "Same-map before vs. after replay")}
          </strong>
          <small>
            {t("原版", "Original")}：{endLabel(first.before.end, first.before.sec, t)} → {t("新版", "New")}：
            {endLabel(first.after.end, first.after.sec, t)}
          </small>
        </div>
        <button
          type="button"
          className="outline"
          onClick={() => {
            if (!open) {
              clockRef.current = 0;
              setFrame(0);
              setPaused(false);
            }
            setOpen((v) => !v);
          }}
        >
          {open ? t("收起对比回放", "Hide replay") : t("▶ 看原版 vs 新版对比", "▶ Watch before vs. after")}
        </button>
      </div>

      {open && sim && (
        <div className={styles.flipStage}>
          {examples.length > 1 && (
            <div className={styles.exampleTabs} role="tablist" aria-label={t("对比样例", "Comparison samples")}>
              {examples.map((ex, i) => (
                <button
                  key={`${ex.batch}-${ex.map}-${ex.start}`}
                  type="button"
                  role="tab"
                  aria-selected={i === activeIndex}
                  className={`${styles.exampleTab} ${i === activeIndex ? styles.exampleTabActive : ""}`}
                  onClick={() => selectExample(i)}
                >
                  {exampleTitle(ex, i, t)} · {t(`图 ${ex.map}`, `Map ${ex.map}`)}
                </button>
              ))}
            </div>
          )}

          <div className={styles.pairGrid}>
            <div className={styles.pane}>
              <div className={styles.paneHead}>
                <span className={styles.paneTag}>{t("原版", "Original")}</span>
                <span className={activeExample.before.end === "win" ? styles.paneOutcomeWin : styles.paneOutcomeLoss}>
                  {endLabel(activeExample.before.end, activeExample.before.sec, t)}
                </span>
              </div>
              <canvas ref={beforeCanvas} className={styles.paneCanvas} aria-label={t("原版回放", "Original replay")} />
            </div>

            <div className={`${styles.pane} ${styles.paneNew}`}>
              <div className={styles.paneHead}>
                <span className={styles.paneTag}>{t("新版", "New")}</span>
                <span className={activeExample.after.end === "win" ? styles.paneOutcomeWin : styles.paneOutcomeLoss}>
                  {endLabel(activeExample.after.end, activeExample.after.sec, t)}
                </span>
              </div>
              <canvas ref={afterCanvas} className={styles.paneCanvas} aria-label={t("新版回放", "New replay")} />
            </div>
          </div>

          <div className={styles.controls}>
            <button
              type="button"
              className="outline"
              onClick={() => {
                if (paused && clockRef.current >= sim.maxFrame) {
                  restart();
                } else {
                  setPaused((p) => !p);
                }
              }}
            >
              {paused ? t("播放", "Play") : t("暂停", "Pause")}
            </button>
            <button type="button" className="textBtn" onClick={restart}>
              {t("重播", "Replay")}
            </button>
            <button
              type="button"
              className="textBtn"
              onClick={() => setSpeed((s) => (s === 1 ? 1.5 : s === 1.5 ? 2.5 : 1))}
            >
              {speed}x
            </button>
            <input
              type="range"
              className={styles.scrubber}
              aria-label={t("对比进度", "Comparison timeline")}
              min={0}
              max={Math.max(1, sim.maxFrame)}
              value={Math.min(frame, sim.maxFrame)}
              onChange={(e) => scrub(Number(e.target.value))}
            />
            <span className={styles.clock}>
              {(frame / 60).toFixed(1)}s / {(sim.maxFrame / 60).toFixed(1)}s
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
