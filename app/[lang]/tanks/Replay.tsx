"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { FollowKeys } from "./FollowKeys";
import { GameModePicker, modeSummary } from "./GameModePicker";
import type { GameMode, Match } from "@/lib/tanks/types";
import { SoundSwitches, useGameAudio } from "./GameAudio";
import { renderer, tankColors } from "./draw";
import styles from "./Replay.module.css";
import { movementStory, type Beat } from "@/lib/tanks/story";
import { StoryPanel, StoryTicker } from "./RaceStory";
import { Mascot, styleNames } from "./Mascot";
import storyStyles from "./RaceStory.module.css";

export default function Replay({
  match,
  cooldowns,
  light,
  en,
  share,
  nextDemo,
  training,
  onTrain,
  onReview,
  trainLabel,
  swapShow,
  nextStyle,
  compareLineup,
  useStyle,
  joinStyles,
  onModeChange,
}: {
  match: Match;
  cooldowns: (number | undefined)[];
  light: boolean;
  en: boolean;
  share?: () => void;
  nextDemo?: () => void;
  training: boolean;
  onTrain?: (leg: number) => void;
  onReview?: (leg: number) => void;
  trainLabel?: string;
  swapShow?: () => void;
  nextStyle?: () => void;
  compareLineup?: () => void;
  useStyle?: (seat: number) => void;
  joinStyles?: () => void;
  onModeChange?: (mode: GameMode) => void;
}) {
  const t = (zh: string, eng: string) => (en ? eng : zh);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [round, setRound] = useState(0);
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [showAmmo, setShowAmmo] = useState(true);
  const [frame, setFrame] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [portrait, setPortrait] = useState(false);
  const [camera, setCamera] = useState<"full" | "auto" | number>(
    match.id === "stylePractice" ? 3 : match.id === "human" ? 0 : "auto",
  );
  const follow = camera !== "full";
  const clock = useRef(0);
  const phase = useRef(0);
  const display = useRef<ReturnType<typeof renderer> | null>(null);
  const block = useRef<HTMLDivElement>(null);
  const game = match.games[round],
    end = game.frames.length - 1;
  const story = useMemo(() => movementStory(game), [game]);
  const a = match.players[0],
    b = match.players[1];
  const demo = match.id === "demo",
    practice = match.id === "practice";
  const human = match.id === "human";
  const joined = match.id === "stylePractice";
  const stylesMatch = match.id === "styles" || joined;
  const frenzy = game.mode === "frenzy";
  const seat = typeof camera === "number" && game.frames[frame]?.[0][camera]?.[3] ? camera : null;
  const lost = typeof camera === "number" && seat === null;
  const comparison = match.id === "tryouts" || match.id === "lineup";
  const exhibition = match.id === "exhibition";
  const local = demo || practice || human || stylesMatch || comparison || exhibition;
  const clipEnd = useRef<number | null>(null);
  const crowded = match.players.length > (local ? 5 : 4);
  const layout = crowded ? styles.crowd : local ? styles.local : "";
  // The fifth seat leaves one spare cell on small screens. Prefer a model
  // name over the guest's custom name (the guest always sits first).
  const wideSeat =
    local && match.players.length === 5 ? match.players.findLastIndex((p) => p.name.length > 14) : -1;
  const colors = tankColors(light);
  const results = match.results.slice(0, round + Number(frame === end));
  const finished = frame === end;
  const audio = useGameAudio(!paused && !training && !finished);
  function playerName(index: number) {
    const player = match.players[index];
    const alive = !!game.frames[frame]?.[0][index]?.[3];
    const action = !alive ? t("已出局", "Out") : seat === index ? t("退出单车跟拍", "Stop following") : t("跟拍", "Follow");
    return (
      <button type="button" className={styles.name} disabled={!alive} aria-pressed={index === seat}
        aria-label={action + " " + player.name} title={action + " " + player.name + (player.version ? " v" + player.version : "")}
        onClick={() => setCamera(seat === index ? "auto" : index)}>
        <strong>{player.name}</strong>
      </button>
    );
  }
  function pick(index: number) {
    clipEnd.current = null;
    clock.current = 0;
    phase.current = 0;
    setFrame(0);
    if (index === round) display.current?.draw(0, follow, seat);
    setRound(index);
  }
  function switchGame(index: number) {
    pick(index);
    setPaused(false);
  }
  function nextShowcase() {
    // A new lineup can have different seats. Navigating this match keeps the selected tank.
    if (typeof camera === "number") setCamera("auto");
    switchGame(0);
    nextDemo?.();
  }
  function jump(n: number) {
    clipEnd.current = null;
    setPaused(true);
    phase.current = 0;
    clock.current = Math.min(end, Math.max(0, n));
    display.current?.draw(clock.current, follow, seat);
    setFrame(clock.current);
  }
  function playMoment(beat: Beat) {
    phase.current = 0;
    clock.current = beat.start;
    clipEnd.current = Math.min(end, beat.frame + 36);
    display.current?.draw(beat.start, follow, seat);
    setFrame(beat.start);
    setPaused(false);
    block.current?.scrollIntoView({ block: "nearest" });
  }
  function toggle() {
    clipEnd.current = null;
    if (paused && finished) pick(round);
    if (!paused) setFrame(Math.floor(clock.current));
    setPaused((v) => !v);
  }
  useEffect(() => {
    const mode = window.matchMedia("(max-width:640px) and (orientation:portrait)");
    const resize = () => setPortrait(mode.matches);
    const fs = () => setExpanded(document.fullscreenElement === block.current);
    resize();
    mode.addEventListener("change", resize);
    document.addEventListener("fullscreenchange", fs);
    return () => {
      mode.removeEventListener("change", resize);
      document.removeEventListener("fullscreenchange", fs);
    };
  }, []);
  useEffect(() => {
    const cv = canvas.current!;
    const scene = renderer(
      cv,
      game,
      match.players.map((p) => p.name),
      light,
      portrait,
      showAmmo ? cooldowns : undefined,
    );
    display.current = scene;
    const redraw = () => {
      scene.resize();
      scene.draw(Math.min(end, clock.current), follow, seat);
    };
    redraw();
    const obs = new ResizeObserver(redraw);
    obs.observe(cv);
    return () => {
      obs.disconnect();
      display.current = null;
    };
  }, [game, light, portrait, match.players, end, follow, seat, cooldowns, showAmmo]);
  useEffect(() => {
    if (paused || training) return;
    let last = 0,
      lastUI = 0,
      raf = 0;
    const update = (time: number) => {
      const dt = last && !document.hidden ? Math.min(125, time - last) : 0;
      last = time;
      if (clock.current >= end) {
        phase.current += dt;
        if (phase.current > 1500) {
          if (round + 1 < match.games.length) pick(round + 1);
          else if (demo) nextShowcase();
          else setPaused(true);
          return;
        }
      } else {
        const previous = clock.current;
        clock.current = Math.min(clipEnd.current ?? end, previous + dt * speed * 0.06);
        audio.advance(game.frames, previous, clock.current, portrait);
        if (clipEnd.current !== null && clock.current >= clipEnd.current) {
          clock.current = clipEnd.current;
          clipEnd.current = null;
          display.current?.draw(clock.current, follow, seat);
          setFrame(clock.current);
          setPaused(true);
          return;
        }
        // Paint each animation tick, including fractional positions at ¼×.
        // Updating the React controls only at 15 Hz keeps the canvas independent.
        display.current?.draw(clock.current, follow, seat);
        if (clock.current === end || time - lastUI >= 1000 / 15) {
          lastUI = time;
          setFrame(Math.floor(clock.current));
        }
      }
      raf = requestAnimationFrame(update);
    };
    raf = requestAnimationFrame(update);
    return () => cancelAnimationFrame(raf);
  }, [paused, training, end, round, speed, match, demo, nextDemo, follow, seat, camera, audio, game, portrait]);
  useEffect(() => {
    if (training) return;
    function keys(e: KeyboardEvent) {
      if (e.key === "Escape" && !document.fullscreenElement) setExpanded(false);
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        (e.target as HTMLElement)?.matches?.("button,select,input,a,textarea")
      )
        return;
      if (e.code === "Space") {
        e.preventDefault();
        toggle();
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        jump(Math.floor(clock.current) + (e.key === "ArrowLeft" ? -1 : 1));
      }
    }
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  });
  async function fullscreen() {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    if (expanded) {
      setExpanded(false);
      return;
    }
    try {
      await block.current!.requestFullscreen();
    } catch {
      setExpanded(true);
    }
  }
  function inspect(open: (leg: number) => void) {
    setPaused(true);
    setFrame(Math.floor(clock.current));
    if (document.fullscreenElement === block.current) void document.exitFullscreen().catch(() => {});
    setExpanded(false);
    open(round);
  }
  const state = finished
    ? game.winner == null
      ? game.reason === "double"
        ? t("同时出局 · 平", "All out · draw")
        : t("超时 · 平", "Time’s up · draw")
      : match.players[game.winner].name +
        t(" 获胜", " wins") +
        (game.reason === "self" && match.players.length === 2
          ? t(" · 对方自淘汰", " · opponent hit itself")
          : "")
    : paused
      ? t("已暂停", "Paused")
      : t("回放中", "Playing");
  return (
    <div className={storyStyles.stage}>
      <div
        ref={block}
        data-styles={match.id === "styles" || undefined}
        data-mode={game.mode ?? "classic"}
        data-players={match.players.length}
        className={"spectator" + (expanded ? " expanded" : "") + (layout ? " " + layout : "")}
      >
        {match.players.length > 2 ? (
          <div
            className={crowded ? styles.board : "teamGrid"}
            role="region"
            tabIndex={crowded ? 0 : undefined}
            aria-label={t("每车已胜局数", "Games won per tank")}
          >
            {match.players.map((player, i) => (
              <div
                className={crowded ? styles.score : "team p" + i}
                style={{ color: colors[i] }}
                data-wide={i === wideSeat || undefined}
                key={player.id}
              >
                {stylesMatch && i < 3 ? <Mascot index={i} /> : <i />}
                {playerName(i)}
                {stylesMatch && i < 3 && <small className={storyStyles.chip}>{styleNames(en)[i]}</small>}
                <b>{results.filter((r) => r === i).length}</b>
              </div>
            ))}
          </div>
        ) : (
          <div className="matchup">
            <div className="team orange">
              <i />
              {playerName(0)}
              {!demo && !human && <small>{a.version ? "v" + a.version : t("草稿", "Draft")}</small>}
            </div>
            <div className="total" title={t("已完成的胜局", "Game wins so far")}>
              <b>{results.filter((r) => r === 0).length}</b>
              <span>:</span>
              <b>{results.filter((r) => r === 1).length}</b>
            </div>
            <div className="team blue">
              <i />
              {playerName(1)}
              {!demo && !human && <small>v{b.version}</small>}
            </div>
          </div>
        )}
        {!expanded && (
          <StoryTicker
            match={match}
            leg={round}
            story={story}
            frame={frame}
            en={en}
            onDetails={() => {
              jump(Math.floor(clock.current));
              block.current?.nextElementSibling?.scrollIntoView({ block: "start" });
            }}
          />
        )}
        <div className={styles.viewport}>
          <canvas
            ref={canvas}
            width={2560}
            height={1600}
            onClick={event => {
              const hit = display.current?.seatAt(event.clientX, event.clientY);
              if (hit == null) toggle();
              else setCamera(hit);
            }}
            aria-label={match.players.map((p) => p.name).join(" vs ")}
          />
          {seat !== null && (
            <FollowKeys game={game} frame={frame} seat={seat} portrait={portrait} name={match.players[seat].name}
              color={colors[seat]} human={human && seat === 0} en={en} close={() => setCamera("auto")} />
          )}
        </div>
        <div className="playbar">
          <button onClick={toggle} aria-label={paused ? t("播放", "Play") : t("暂停", "Pause")}>
            <svg viewBox="0 0 24 24" fill="currentColor">
              <path d={paused ? "M6 3L21 12L6 21Z" : "M5 4H10V20H5ZM14 4H19V20H14Z"} />
            </svg>
          </button>
          <span className="clock">
            {(frame / 60).toFixed(2)}
            <span> / {(end / 60).toFixed(2)}</span> s
          </span>
          <input
            type="range"
            min="0"
            max={end}
            aria-label={t("进度", "Seek")}
            value={frame}
            onChange={(e) => jump(+e.target.value)}
          />
          <SoundSwitches en={en} />
          <select aria-label={t("倍速", "Speed")} value={speed} onChange={(e) => setSpeed(+e.target.value)}>
            {[0.25, 0.5, 1, 1.25, 1.5, 2, 4].map((x) => (
              <option key={x} value={x}>
                {x}×
              </option>
            ))}
          </select>
          {match.games.length > 1 && (
            <div className="swap" role="group" aria-label={t("切换对局", "Game navigation")}>
              <button type="button" disabled={round === 0} onClick={() => switchGame(round - 1)}
                title={t("上一局", "Previous game")} aria-label={t("上一局", "Previous game")}>
                &lt;
              </button>
              <span aria-live="polite" aria-atomic="true"
                title={match.games.length === 2 ? (round === 0 ? t("首局", "Opening game") : t("换边局", "Swapped starts")) : undefined}>
                {round + 1}/{match.games.length}{t(" 局", "")}
              </span>
              <button type="button" disabled={round === match.games.length - 1} onClick={() => switchGame(round + 1)}
                title={t("下一局", "Next game")} aria-label={t("下一局", "Next game")}>
                &gt;
              </button>
            </div>
          )}
          <div className="seg cameraModes" role="group" aria-label={t("回放视角", "Camera view")}>
            <button
              type="button"
              aria-pressed={!follow}
              onClick={() => setCamera("full")}
              title={
                follow
                  ? t("切换至全景", "Switch to full map")
                  : t("当前为全景，始终显示整张地图", "Full map selected. The entire map stays in view.")
              }
            >
              {t("全景", "Full map")}
            </button>
            <button
              type="button"
              aria-pressed={follow}
              onClick={() => { if (!follow || lost) setCamera("auto"); }}
              title={
                seat !== null ? t("正在跟拍 ", "Following ") + match.players[seat].name : follow
                  ? t("当前为跟拍，有车出局后自动调整视野", "Follow selected. The camera tracks the remaining tanks.")
                  : t("切换至跟拍", "Switch to follow")
              }
            >
              {t("跟拍", "Follow")}
            </button>
          </div>
          <button
            aria-label={expanded ? t("退出全屏", "Exit full screen") : t("全屏", "Full screen")}
            onClick={fullscreen}
          >
            <svg viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="2">
              <path
                d={expanded ? "M4 9H9V4m6 0V9H20m0 6H15V20m-6 0V15H4" : "M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"}
              />
            </svg>
          </button>
        </div>
        <div className={styles.hudKey}>
          {seat === null ? (
            <span>{lost && typeof camera === "number" && match.players[camera]
              ? match.players[camera].name + t(" 已出局，已恢复自动跟拍", " is out. Auto follow resumed.")
              : t("点车名或车身跟拍", "Select a name or tank to follow")}</span>
          ) : (
            <button onClick={() => setCamera("auto")}>{t("返回自动跟拍", "Return to auto follow")}</button>
          )}
          {frenzy ? <span>{modeSummary(en, match.players.length)}</span> : showAmmo && (
            <>
              <span>{t("● 空闲　○ 占用", "● Free　○ In play")}</span>
              {cooldowns.some((n) => n !== undefined) && <span>{t("秒数为剩余冷却", "Cooldown in s")}</span>}
              {cooldowns.includes(undefined) && (
                <span>{t("未公开的冷却不显示", "Private timers hidden")}</span>
              )}
            </>
          )}
          {!frenzy && <button onClick={() => setShowAmmo((v) => !v)}>
            {showAmmo ? t("隐藏弹槽", "Hide slots") : t("显示弹槽", "Show slots")}
          </button>}
        </div>
        <div className="caption">
          <span>
            {comparison
              ? match.id === "tryouts" ? t("五模型试验赛", "Model tryouts") : t("正式阵容", "Current lineup")
              : exhibition ? t("AI 对战", "AI vs AI")
              : joined ? t("性格挑战", "Style challenge")
              : stylesMatch ? t("性格赛", "Style race")
              : human
                ? t("人机赛", "Human vs AI")
                : demo
                  ? t("模型策略赛", "Model showcase")
                  : practice
                    ? t("本地试赛", "Local practice")
                    : match.id === "scrimmage" ? t("朋友组局 · 仅观战", "Friends · Watch only")
                    : match.party ? t("朋友组局 · 不计分", "Friends · Unranked")
                    : match.friendly
                      ? t("友谊赛 · 不计分", "Friendly · Unranked")
                      : t("公开约战", "Public match")}{" "}
            · {match.seed}
          </span>
          {onModeChange && !expanded && (
            <GameModePicker en={en} value={game.mode ?? "classic"} count={match.players.length}
              onChange={onModeChange} replay />
          )}
          {frenzy && (!onModeChange || expanded) && <b className={styles.frenzy}>{t("狂暴模式", "Frenzy")}</b>}
          <span className="outcome" aria-live="polite">
            {state}
          </span>
          {onReview && (
            <button className={styles.review} onClick={() => inspect(onReview)}>
              {t("本局复盘", "Review game")} ↗
            </button>
          )}
          {!demo && !stylesMatch && !comparison && onTrain && (
            <button
              className={finished && round === match.games.length - 1 ? "primary trainAfter" : "trainNow"}
              onClick={() => inspect(onTrain)}
            >
              {trainLabel} ↗
            </button>
          )}
          {stylesMatch || comparison ? (
            <button onClick={nextStyle}>{t("换张地图", "New map")} →</button>
          ) : demo ? (
            <button onClick={nextShowcase}>
              {t("下一组", "Next match")} →
            </button>
          ) : !practice && !exhibition && share ? (
            <button onClick={share}>{match.id === "scrimmage" ? t("复制组局链接", "Copy lineup link") : t("复制回放链接", "Copy replay link")}</button>
          ) : null}
        </div>
      </div>
      <StoryPanel
        story={story}
        key={match.seed + "-" + round}
        match={match}
        leg={round}
        frame={frame}
        en={en}
        light={light}
        portrait={portrait}
        swap={swapShow}
        compareLineup={compareLineup}
        useStyle={useStyle}
        joinStyles={joinStyles}
        selectedSeat={seat}
        onSelectSeat={index => setCamera(game.frames[frame][0][index]?.[3] ? index : "auto")}
        playMoment={playMoment}
        showAll={finished}
        pause={() => jump(Math.floor(clock.current))}
      />
    </div>
  );
}
