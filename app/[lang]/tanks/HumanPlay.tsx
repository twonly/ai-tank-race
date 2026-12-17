"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { createHumanGame, type HumanInput } from "@/lib/tanks/engine";
import { contestantTanks as demoTanks } from "@/lib/tanks/showcase-current";
import { bots } from "@/lib/tanks/strategy";
import { FollowKeys } from "./FollowKeys";
import { GameModePicker, modeSummary } from "./GameModePicker";
import { styleLineup } from "@/lib/tanks/style-lineup";
import type { GameMode, Match, Strategy, Tank } from "@/lib/tanks/types";
import { SoundSwitches, useGameAudio } from "./GameAudio";
import { liveRenderer, tankColors } from "./draw";
import Replay from "./Replay";
import styles from "./HumanPlay.module.css";

type Labels = { en: boolean; light: boolean };
type Phase = "ready" | "running" | "paused" | "finished";
export type HumanLaunch = { mode: GameMode; seed: number; rivals: { tank: Tank; strategy: Strategy }[] };
type Setup = { mode: GameMode; seed: number; opponent: string | HumanLaunch["rivals"]; start: boolean; serial: number };
type SetupLink = { onSetup?: (current: HumanLaunch) => void };
type Translator = (zh: string, en: string) => string;
const opponents = [...demoTanks, ...bots];
const portraitQuery = "(max-width: 900px) and (orientation: portrait)";
const validKeys = new Set(["KeyW", "KeyA", "KeyS", "KeyD", "ArrowLeft", "ArrowRight", "Space"]);
const dt = 1000 / 60;

function controls() {
  const held = new Set<string>();
  const tapped = new Set<string>();
  const pointers = new Map<number, string>();
  let stick = { x: 0, y: 0 };
  return {
    down(code: string) { held.add(code); tapped.add(code); },
    up(code: string) { held.delete(code); },
    press(id: number, code: string) { pointers.set(id, code); tapped.add(code); },
    release(id: number) { pointers.delete(id); },
    move(x: number, y: number) { stick = { x, y }; },
    clear() {
      held.clear(); tapped.clear(); pointers.clear(); stick = { x: 0, y: 0 };
    },
    read(autoAim: boolean, portrait: boolean): HumanInput {
      const pressed = pointers.size ? [...pointers.values()] : null;
      const on = (code: string) => held.has(code) || tapped.has(code) || pressed?.includes(code) ? 1 : 0;
      const x = on("KeyD") - on("KeyA") || stick.x;
      const y = on("KeyS") - on("KeyW") || stick.y;
      // The portrait view rotates the maze clockwise. Inputs stay screen-relative.
      const command = {
        x: portrait ? y : x, y: portrait ? -x : y, turn: on("ArrowRight") - on("ArrowLeft"),
        autoAim, fire: !!on("Space"),
      };
      // Even a short tap between two animation callbacks gets one simulation tick.
      tapped.clear();
      return command;
    },
  };
}

export default function HumanPlay({ en, light, randomSeed, launch, onSetup }: Labels & SetupLink & {
  randomSeed: (previous: number | null) => number;
  launch?: HumanLaunch;
}) {
  const [config, setConfig] = useState<Setup>(() => {
    if (launch) return { mode: launch.mode, seed: launch.seed, opponent: launch.rivals, serial: 0, start: true };
    const initial = new URLSearchParams(window.location.search);
    return {
      mode: initial.get("mode") === "frenzy" ? "frenzy" : "classic",
      opponent: initial.get("opponent") === "styles" ? "styles" : demoTanks[0].tank.id,
      seed: randomSeed(null), serial: 0, start: false,
    };
  });
  const [autoAim, setAutoAim] = useState(true);
  function reset(start: boolean, sameMap: boolean, opponent = config.opponent, mode = config.mode) {
    // The quick picker cannot represent a custom lineup. Return it to the full setup intact.
    if (!start && typeof opponent !== "string") {
      if (onSetup) return onSetup({ mode, seed: config.seed, rivals: opponent });
      opponent = demoTanks[0].tank.id;
    }
    setConfig({ mode, seed: sameMap ? config.seed : randomSeed(config.seed), opponent, serial: config.serial + 1, start });
  }
  return <Round key={config.serial} config={config} autoAim={autoAim} setAutoAim={setAutoAim}
    en={en} light={light} reset={reset} onSetup={onSetup} />;
}

function Round({ config, en, light, autoAim, setAutoAim, reset, onSetup }: Labels & SetupLink & {
  config: Setup; autoAim: boolean; setAutoAim: (value: boolean) => void;
  reset: (start: boolean, sameMap: boolean, opponent?: string, mode?: GameMode) => void;
}) {
  const t: Translator = (zh, eng) => en ? eng : zh;
  const { seed, opponent, mode } = config;
  const frenzy = mode === "frenzy";
  const rivals = useMemo(() => typeof opponent !== "string" ? opponent : opponent === "styles" ? styleLineup(en)
    : opponent === "all" ? demoTanks : opponents.filter(r => r.tank.id === opponent), [en, opponent]);
  const multiple = rivals.length > 1;
  const [round] = useState(() => createHumanGame(rivals.map(r => r.strategy), seed, 0, mode));
  const [keys] = useState(controls);
  const [camera, setCamera] = useState<number | null>(null);
  const cameraRef = useRef<number | null>(null);
  const [phase, setPhase] = useState<Phase>(config.start ? "running" : "ready");
  const [viewReplay, setViewReplay] = useState(false);
  const [tick, setTick] = useState(0);
  const [override, setOverride] = useState(false);
  const [portrait, setPortrait] = useState(() => matchMedia(portraitQuery).matches);
  const canvas = useRef<HTMLCanvasElement>(null);
  const display = useRef<ReturnType<typeof liveRenderer> | null>(null);
  const auto = useRef(autoAim);
  const running = phase === "running", finished = phase === "finished";
  const audio = useGameAudio(running && !viewReplay);
  const { game } = round;
  const names = useMemo(() => [en ? "YOU" : "你", ...rivals.map(r => r.tank.name)], [en, rivals]);
  const colors = tankColors(light);
  const [cars] = game.frames[tick];
  const [x, y, angle, alive] = cars[0];
  const seat = camera !== null && cars[camera]?.[3] ? camera : null;
  function focusTank(next: number | null) {
    cameraRef.current = next;
    setCamera(next);
    display.current?.draw(next);
    if (running) canvas.current?.focus({ preventScroll: true });
  }

  const pause = useCallback(() => {
    keys.clear();
    setOverride(false);
    setPhase(old => old === "running" ? "paused" : old);
    setTick(game.frames.length - 1);
  }, [keys, game]);
  const resume = useCallback(() => {
    keys.clear();
    setPhase("running");
    canvas.current?.focus({ preventScroll: true });
  }, [keys]);
  const aim = useCallback((enabled: boolean) => {
    auto.current = enabled;
    setAutoAim(enabled);
    setOverride(false);
    if (running) canvas.current?.focus({ preventScroll: true });
  }, [setAutoAim, running]);

  useEffect(() => {
    const mode = matchMedia(portraitQuery);
    const sync = () => { keys.clear(); setPortrait(mode.matches); };
    sync();
    mode.addEventListener("change", sync);
    return () => mode.removeEventListener("change", sync);
  }, [keys]);
  useEffect(() => {
    const cv = canvas.current;
    if (!cv || viewReplay) return;
    const scene = liveRenderer(cv, game, names, light, portrait, round.cooldowns);
    display.current = scene;
    const paint = () => { scene.resize(); scene.draw(cameraRef.current); };
    const observer = new ResizeObserver(paint);
    observer.observe(cv);
    paint();
    return () => { observer.disconnect(); display.current = null; };
  }, [game, names, light, portrait, round, viewReplay]);

  useEffect(() => {
    if (viewReplay || finished) return;
    const down = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.metaKey || event.altKey || event.ctrlKey || event.isComposing ||
        target.closest?.("select,input,textarea,[contenteditable=true],[role=dialog]")) return;
      if (event.code === "Escape" || event.code === "KeyP") {
        if (phase === "ready") return;
        event.preventDefault();
        if (!event.repeat) (running ? pause : resume)();
      } else if (event.code === "KeyF") {
        event.preventDefault();
        if (!event.repeat) aim(!auto.current);
      } else if (event.code === "Enter" && !running && !target.closest?.("button,a")) {
        event.preventDefault();
        if (!event.repeat) resume();
      } else if (running && validKeys.has(event.code)) {
        if (event.code === "Space" && (target.closest?.(".soundSwitches") || (target.closest?.("button,a") && !keysInArena(target)))) return;
        event.preventDefault();
        if (!event.repeat) keys.down(event.code);
      }
    };
    const up = (event: KeyboardEvent) => keys.up(event.code);
    const hidden = () => { if (document.hidden) pause(); };
    const leave = (event: FocusEvent) => {
      if (running && event.target instanceof HTMLElement && !keysInArena(event.target)) pause();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", pause);
    document.addEventListener("visibilitychange", hidden);
    document.addEventListener("focusin", leave);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", pause);
      document.removeEventListener("visibilitychange", hidden);
      document.removeEventListener("focusin", leave);
      keys.clear();
    };
  }, [running, phase, keys, aim, pause, resume, finished, viewReplay]);

  useEffect(() => {
    if (!running) return;
    canvas.current?.focus({ preventScroll: true });
    let last = performance.now(), lag = 0, request = 0, lastUpdate = -1;
    const loop = (now: number) => {
      lag += Math.max(0, Math.min(100, now - last));
      last = now;
      const prior = game.frames.length;
      let steering = false;
      while (lag >= dt && !round.done) {
        const input = keys.read(auto.current, portrait);
        steering = input.autoAim && input.turn !== 0;
        round.step(input);
        lag -= dt;
      }
      const current = game.frames.length - 1;
      if (game.frames.length !== prior) {
        display.current?.draw(cameraRef.current);
        audio.advance(game.frames, prior - 1, current, portrait);
      }
      if (current >= lastUpdate + (cameraRef.current !== null ? 3 : 6) || round.done) {
        setTick(current);
        setOverride(steering);
        lastUpdate = current;
      }
      if (round.done) setPhase("finished");
      else request = requestAnimationFrame(loop);
    };
    request = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(request);
  }, [round, running, game, keys, portrait, audio]);

  function skip() {
    if (alive || finished) return;
    const idle = { x: 0, y: 0, turn: 0, autoAim: false, fire: false };
    while (!round.done) round.step(idle);
    setTick(game.frames.length - 1);
    setPhase("finished");
    display.current?.draw(cameraRef.current);
  }
  if (viewReplay) {
    const replay: Match = {
      id: "human", games: [game], results: [game.winner], seed, createdAt: "",
      players: [
        { id: "human", name: names[0], bot: false, version: 0, wins: 0, losses: 0, draws: 0 },
        ...rivals.map(r => r.tank),
      ],
    };
    return <>
      <Replay match={replay} en={en} light={light} training={false} cooldowns={round.cooldowns} />
      <div className={styles.return}><button className="outline" onClick={() => setViewReplay(false)}>
        {t("返回赛果", "Back to results")}
      </button></div>
    </>;
  }
  const title = finished
    ? game.winner === 0 ? t("你赢了", "You win") : game.winner === null ? t("平局", "Draw") : names[game.winner] + t(" 获胜", " wins")
    : phase === "paused" ? t("已暂停", "Paused") : !alive ? t("你已出局", "You’re out") : t("人机对战", "Human vs AI");
  const pressed = (code: string) => ({
    onPointerDown(e: PointerEvent<HTMLButtonElement>) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      keys.press(e.pointerId, code);
    },
    onLostPointerCapture(e: PointerEvent<HTMLButtonElement>) { keys.release(e.pointerId); },
    onPointerUp(e: PointerEvent<HTMLButtonElement>) { keys.release(e.pointerId); },
    onPointerCancel(e: PointerEvent<HTMLButtonElement>) { keys.release(e.pointerId); },
  });
  return (
    <section data-human="" data-mode={mode} data-seed={seed} data-players={names.length}
      data-phase={phase} data-aim={autoAim ? "auto" : "manual"}
      data-tick={tick} data-shots={game.shots[0]} data-x={x} data-y={y} data-angle={angle}
      className={styles.arena}>
      <div className={styles.field}>
        <div className={styles.score}>
          <div><strong style={{ color: colors[0] }}>● {names[0]}</strong><span>vs</span>
            <strong style={{ color: colors[1] }}>{!multiple ? names[1]
              : opponent === "styles" ? t("三辆性格车", "Style trio")
              : opponent === "all" ? t("五个模型", "5 models")
              : t(`${rivals.length} 个对手`, `${rivals.length} rivals`)}</strong>
          </div>
          <select className={styles.camera} aria-label={t("人机赛视角", "Live camera")} value={seat ?? ""}
            onChange={event => focusTank(event.target.value === "" ? null : Number(event.target.value))}>
            <option value="">{t("全景", "Full map")}</option>
            {names.map((name, i) => <option key={i} disabled={!cars[i][3]} value={i}>
              {t("跟拍 · ", "Follow · ")}{name}
            </option>)}
          </select>
          <time>{((3600-tick)/60).toFixed(1)} s</time>
        </div>
        <div className={styles.viewport}>
          <canvas ref={canvas} tabIndex={-1} aria-label={names.join(" vs ")}
            onClick={event => {
              const hit = display.current?.seatAt(event.clientX, event.clientY);
              if (hit != null) focusTank(hit);
            }} />
          {seat !== null && <FollowKeys game={game} frame={tick} seat={seat} portrait={portrait} name={names[seat]}
            color={colors[seat]} human={seat === 0} en={en} close={() => focusTank(null)} />}
        </div>
        <div className={styles.under}>
          <span>{frenzy ? t("狂暴 · 无限连发", "Frenzy · Unlimited") : t("● 空闲　○ 占用　数字为剩余冷却", "● Free   ○ Busy   Timer in seconds")}</span>
          <SoundSwitches en={en} />
          {running ? <button onClick={pause}>{t("暂停", "Pause")}</button>
            : <span>{t("地图 ", "Map ")}{seed}</span>}
        </div>
      </div>
      <aside className={styles.side}>
        <div className={styles.heading}>
          <h1 aria-live="polite">{title}</h1>
          <small>{t("本地 · 不计分", "Local · Unranked")}</small>
        </div>
        {phase === "ready" && typeof opponent === "string" && <>
          <label className={styles.picker}>
            <span>{t("选择 AI 对手", "Choose AI opponent")}</span>
            <select aria-label={t("选择 AI 对手", "Choose AI opponent")} value={opponent} onChange={e => reset(false, true, e.target.value)}>
              <optgroup label={t("模型策略", "Model entries")}>
                {demoTanks.map(({tank}) => <option key={tank.id} value={tank.id}>{tank.name}</option>)}
              </optgroup>
              <optgroup label={t("经典预设", "Presets")}>
                {bots.map(({tank}) => <option key={tank.id} value={tank.id}>{tank.name}</option>)}
              </optgroup>
              <option value="styles">{t("赤狐、蓝猫、青龟", "Fox, Cat & Turtle")}</option>
              <option value="all">{t("五个模型混战", "All five models")}</option>
            </select>
          </label>
          <GameModePicker compact en={en} value={mode} count={names.length}
            onChange={next => reset(false, true, opponent, next)} />
        </>}
        {finished ? <>
          <div className={styles.summary}>
            {!multiple && game.reason === "self" && <p>{game.winner === 0
              ? t("对手被自己的反弹子弹击中。", "Your rival was hit by its own rebound.")
              : t("你被自己的反弹子弹击中。", "You were hit by your own rebound.")}</p>}
            <span>{t("本局用时", "Duration")} <b>{(tick / 60).toFixed(2)} s</b></span>
            <span>{t("你的发射次数", "Your shots")} <b>{game.shots[0]}</b></span>
          </div>
          <button className={"primary " + styles.action} onClick={() => reset(true, false)}>{t("再来一局", "Play again")}</button>
          <div className={styles.actions}>
            <button className="outline" onClick={() => reset(true, true)}>{t("同图再战", "Retry map")}</button>
            <button className="outline" onClick={() => setViewReplay(true)}>{t("看回放", "Replay")}</button>
          </div>
          <button className="textBtn" onClick={() => reset(false, false)}>{t("换对手", "Change opponent")}</button>
        </> : !alive && running ? <>
          <p>{t("其余坦克还在比赛，可以继续观战。", "The remaining tanks are still playing.")}</p>
          <button className="primary" onClick={skip}>{t("直接看赛果", "Skip to results")}</button>
        </> : <>
          <div className={styles.aim}>
            <span>{override && running ? t("临时手动", "Overriding") : t("炮口转向", "Aim")}</span>
            <div className="seg">
              <button aria-pressed={autoAim} onClick={() => aim(true)}>{t("自动", "Auto")}</button>
              <button aria-pressed={!autoAim} onClick={() => aim(false)}>{t("手动", "Manual")}</button>
            </div>
          </div>
          <p className={styles.help}><span className={styles.keyboardHint}>{autoAim
            ? t("自动转向最近的可见对手。按住 ← 或 → 可临时接管，松开恢复自动。", "Tracks the nearest visible rival. Hold a turn key to override, release to resume.")
            : t("炮口由左右方向键控制，与车身移动独立。", "Use left and right to turn independently of movement.")}</span>
            <span className={styles.touchHint}>{autoAim
              ? t("摇杆移动，点按发射。自动转向最近的可见对手，按住箭头可接管。", "Aim tracks the nearest visible rival. Hold ← or → to override.")
              : t("左侧摇杆移动，按住左右箭头转动炮口，点按或长按发射。", "Move with the pad. Hold an arrow to turn. Tap or hold Fire.")}</span>
          </p>
          <div className={styles.shortcuts}>
            {[
              [["W","A","S","D"], t("移动", "Move")],
              [["←","→"], t("转动炮口", "Turn")],
              [[t("空格", "Space")], t("发射 · 可长按", "Fire · hold to repeat")],
              [["F"], t("切换瞄准", "Toggle aim")],
              [["Esc"], t("暂停 / 继续", "Pause / resume")],
            ].map(([codes, label]) => (
              <div key={String(label)}><span>{label}</span><span>{(codes as string[]).map(code => <kbd key={code}>{code}</kbd>)}</span></div>
            ))}
          </div>
          {running && <div className={styles.touch}>
            <Stick keys={keys} label={t("移动", "Move")} />
            <div className={styles.touchKeys}>
              <button data-control="fire" {...pressed("Space")}>{t("发射", "Fire")}</button>
              <button aria-label={t("向左转", "Turn left")} {...pressed("ArrowLeft")}>←</button>
              <button aria-label={t("向右转", "Turn right")} {...pressed("ArrowRight")}>→</button>
            </div>
          </div>}
          {!running && <button className={"primary " + styles.action} onClick={resume}>
            {phase === "ready" ? t("开始对战", "Start match") : t("继续", "Resume")}
          </button>}
          {phase === "ready" && <div className={styles.maps}>
            <button className="textBtn" onClick={() => reset(false, false)}>{t("换张地图", "New map")} ↻</button>
            {onSetup && <button className="textBtn" onClick={() => onSetup({ mode, seed, rivals })}>
              {t("自选地图", "Pick map")} ↗
            </button>}
          </div>}
          {phase === "paused" && <button className="textBtn" onClick={() => reset(false, true)}>{t("重新选对手", "Change opponent")}</button>}
          <small className={styles.note}>{frenzy ? modeSummary(en, names.length) : t("开局约 0.58 秒后可发射，间隔 0.9 秒。每车最多 3 颗同时在场，命中或满 4 秒消失。", "First shot after 0.58s, then a 0.9s cooldown. Up to three shots per tank. Each expires on hit or after 4s.")}</small>
        </>}
      </aside>
    </section>
  );
}

function keysInArena(target: HTMLElement) {
  return !!target.closest("[data-human]");
}

function Stick({ keys, label }: { keys: ReturnType<typeof controls>; label: string }) {
  const finger = useRef<number | null>(null);
  function move(e: PointerEvent<HTMLDivElement>) {
    if (finger.current !== e.pointerId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left - rect.width / 2, y = e.clientY - rect.top - rect.height / 2;
    const distance = Math.hypot(x, y);
    const radius = Math.min(distance, rect.width * 0.28);
    const dx = distance > rect.width * 0.08 ? x / distance : 0;
    const dy = distance > rect.height * 0.08 ? y / distance : 0;
    keys.move(dx, dy);
    e.currentTarget.style.setProperty("--dx", dx * radius + "px");
    e.currentTarget.style.setProperty("--dy", dy * radius + "px");
  }
  function release(e: PointerEvent<HTMLDivElement>) {
    if (finger.current !== e.pointerId) return;
    finger.current = null;
    keys.move(0, 0);
    e.currentTarget.style.removeProperty("--dx");
    e.currentTarget.style.removeProperty("--dy");
  }
  return <div className={styles.stick} data-control="move" role="group" aria-label={label}
    onPointerDown={e => {
      if (finger.current !== null) return;
      e.preventDefault();
      finger.current = e.pointerId;
      e.currentTarget.setPointerCapture(e.pointerId);
      move(e);
    }} onPointerMove={move} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}>
    <i />
  </div>;
}
