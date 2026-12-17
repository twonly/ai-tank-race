"use client";

import { useMemo, useState } from "react";
import {
  movementStory,
  observedStyle,
  sampleAt,
  type Beat,
  type Motion,
  type Story,
} from "@/lib/tanks/story";
import { movementPresets } from "@/lib/tanks/movement";
import type { Match, Game } from "@/lib/tanks/types";
import { tankColors } from "./draw";
import styles from "./RaceStory.module.css";
import { ModelNote, StyleReport } from "./StyleReport";
import { Mascot, styleNames } from "./Mascot";
import { MovementGuide } from "./MovementEditor";

const pair = (en: boolean, zh: string, english: string) => (en ? english : zh);
const speak = (en: boolean, s: Motion) => {
  const t = (zh: string, eng: string) => pair(en, zh, eng);
  switch (observedStyle(s)) {
    case "chase":
      return t("紧追不放", "In pursuit");
    case "close":
      return t("主动靠近", "Closing in");
    case "local":
      return t("起点徘徊", "Near home");
    case "roam":
      return t("四处游走", "Roaming");
    case "range":
      return t("跨区移动", "Exploring");
    case "still":
      return t("停留较久", "Mostly still");
    case "small":
      return t("小范围移动", "Local moves");
    default:
      return t("短暂出场", "Brief run");
  }
};
function describe(beat: Beat, match: Match, en: boolean) {
  const [a, b] = beat.seats.map((i) => match.players[i].name);
  const t = (zh: string, eng: string) => pair(en, zh, eng);
  switch (beat.kind) {
    case "win":
      return t(a + " 拿下这一局", a + " wins the game");
    case "draw":
      return t("这局以平局结束", "The game ends in a draw");
    case "duel":
      return t("只剩 " + a + " 和 " + b, "Final two · " + a + " and " + b);
    case "meet":
      return t(a + " 和 " + b + " 近距离相遇", a + " and " + b + " meet up close");
    case "exit":
      return beat.seats.length > 1
        ? t(beat.seats.length + " 辆车同时出局", beat.seats.length + " tanks go out together")
        : t(a + " 出局", a + " is out");
    case "chase":
      return t(a + " 紧跟着 " + b, a + " follows " + b + " on the move");
    case "hold":
      return t(a + " 前 5 秒几乎没离开出生地", a + " stayed close to home for the opening 5s");
    case "roam":
      return t(a + " 第一个走过 8 格", a + " is first to visit 8 cells");
  }
}
function evidence(s: Motion, en: boolean) {
  const t = (zh: string, eng: string) => pair(en, zh, eng);
  const home = Math.round((100 * s.nearHome) / Math.max(1, s.seconds * 60));
  if (s.seconds < 0.2)
    return t(
      "从圆圈出发，实心点是当前位置。",
      "The ring marks the start. The dot shows the current position.",
    );
  if (s.longest >= 0.8)
    return t(
      "最长连续跟随 " + s.longest.toFixed(1) + " 秒，主动靠近共 " + s.closing.toFixed(1) + " 秒。",
      "Longest pursuit " + s.longest.toFixed(1) + "s · " + s.closing.toFixed(1) + "s closing in.",
    );
  return t(
    "主动靠近 " + s.closing.toFixed(1) + " 秒，" + home + "% 的时间留在起点附近。",
    s.closing.toFixed(1) + "s closing in · " + home + "% of time near home.",
  );
}

// Only expose the outcome on the last frame, or after the user explicitly asks.
function headline(match: Match, leg: number, story: Story, en: boolean) {
  const t = (zh: string, eng: string) => pair(en, zh, eng);
  const game = match.games[leg],
    winner = game.winner;
  const stats = story.samples.at(-1)!.cars;
  const n = (seat: number) => match.players[seat].name;
  if (winner === null)
    return game.reason === "double"
      ? t("最后一刻，一起出局", "A simultaneous exit")
      : t("时间耗尽，仍未分出胜负", "Still standing at the buzzer");
  const win = n(winner);
  const chase = story.beats.find((b) => b.kind === "chase" && b.seats[1] === winner);
  const held = story.beats.find((b) => b.kind === "hold" && b.seats[0] === winner);
  if (held && stats[winner].cells >= 5) return t(win + " 从家门口走到最后", win + " leaves home and wins");
  if (chase)
    return t(
      n(chase.seats[0]) + "紧追，" + win + "赢下这局",
      win + " wins after " + n(chase.seats[0]) + " gave chase",
    );
  if (stats[winner].longest >= 0.8)
    return t(
      win + " 紧追 " + stats[winner].longest.toFixed(1) + " 秒，笑到最后",
      win + " wins with a " + stats[winner].longest.toFixed(1) + "s chase",
    );
  if (leg && match.results[leg - 1] === winner)
    return t("换个起点，" + win + " 再下一局", win + " wins from another start");
  const runner = stats.findIndex((s, i) => i !== winner && s.travel >= stats[winner].travel + 4);
  if (runner !== -1)
    return t(
      n(runner) + " 走得更远，" + win + " 留到最后",
      n(runner) + " travels farther. " + win + " wins.",
    );
  return t(
    win + " 走过 " + stats[winner].cells + " 格，拿下这局",
    win + " wins across " + stats[winner].cells + " cells",
  );
}

function Finale({ match, leg, story, en, light }: Props & { story: Story }) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const title = headline(match, leg, story, en);
  async function download() {
    setSaving(true);
    setFailed(false);
    try {
      const { savePostcard } = await import("./postcard");
      await savePostcard(match, leg, story, en, light, title);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className={styles.finale}>
      <strong>{title}</strong>
      <button type="button" disabled={saving} onClick={download}>
        {failed ? pair(en, "保存失败，重试", "Save failed · Retry") : pair(en, "保存战报", "Save card")} ↓
      </button>
    </div>
  );
}

function Paths({
  game,
  story,
  seat,
  index,
  colors,
  en,
  portrait,
}: {
  game: Game;
  story: Story;
  seat: number;
  index: number;
  colors: string[];
  en: boolean;
  portrait?: boolean;
}) {
  const lines = useMemo(
    () =>
      story.tracks.map((track) =>
        track
          .slice(0, index + 1)
          .map((p) => p.join(","))
          .join(" "),
      ),
    [story, index],
  );
  const active = game.frames[story.samples[index].frame][0];
  return (
    <svg
      className={styles.maze}
      viewBox={portrait ? "-10 -10 820 1300" : "-10 -10 1300 820"}
      aria-label={pair(en, "实际走位轨迹", "Recorded paths")}
      role="img"
    >
      <g transform={portrait ? "translate(800 0) rotate(90)" : undefined}>
        {game.walls.map(([x, y, w, h], i) => (
          <rect key={i} x={x} y={y} width={w} height={h} fill="var(--mute)" opacity=".42" />
        ))}
        {lines.map((points, i) => (
          <polyline
            key={i}
            points={points}
            fill="none"
            stroke={colors[i]}
            strokeWidth={i === seat ? 14 : 8}
            opacity={i === seat ? 1 : 0.38}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
        {active.map(([x, y, , alive], i) => (
          <g key={i} opacity={i === seat ? 1 : 0.65}>
            {i === seat && (
              <circle
                cx={story.tracks[i][0][0]}
                cy={story.tracks[i][0][1]}
                r="22"
                fill="var(--bg)"
                stroke={colors[i]}
                strokeWidth="10"
              />
            )}
            {alive ? (
              <circle
                cx={x}
                cy={y}
                r={i === seat ? 24 : 15}
                fill={colors[i]}
                stroke="var(--bg)"
                strokeWidth="6"
              />
            ) : (
              <path
                d={"M" + (x - 17) + " " + (y - 17) + "l34 34m-34 0l34 -34"}
                strokeWidth="10"
                stroke={colors[i]}
              />
            )}
          </g>
        ))}
      </g>
    </svg>
  );
}

type Props = { match: Match; leg: number; light: boolean; en: boolean };
export function StoryTicker({
  match,
  leg,
  story,
  frame,
  en,
  onDetails,
}: Pick<Props, "match" | "leg" | "en"> & {
  story: Story;
  frame: number;
  onDetails: () => void;
}) {
  const beat = story.beats.findLast((b) => b.frame <= frame);
  const voice =
    beat && frame - beat.frame <= 200
      ? describe(beat, match, en)
      : match.id === "styles" || match.id === "stylePractice"
        ? pair(en, "赤狐主动，蓝猫保守，青龟守区", "Fox pursues · Cat hangs back · Turtle guards")
        : pair(en, "看谁主动靠近，谁留在起点附近", "See who closes in and who stays near home");
  return (
    <button
      type="button"
      aria-label={pair(en, "暂停并查看本局故事", "Pause to read the game story")}
      className={styles.ticker}
      onClick={onDetails}
    >
      <span>{voice}</span>
      <b>{pair(en, "走位", "Paths")} ↓</b>
    </button>
  );
}

export function StoryPanel({
  match,
  leg,
  light,
  en,
  story,
  frame,
  playMoment,
  swap,
  compareLineup,
  joinStyles,
  useStyle,
  selectedSeat,
  onSelectSeat,
  showAll,
  pause,
  portrait,
}: Props & {
  story: Story;
  portrait: boolean;
  frame: number;
  playMoment: (beat: Beat) => void;
  swap?: () => void;
  compareLineup?: () => void;
  joinStyles?: () => void;
  useStyle?: (seat: number) => void;
  selectedSeat?: number | null;
  onSelectSeat?: (seat: number) => void;
  showAll: boolean;
  pause: () => void;
}) {
  const game = match.games[leg];
  const challenge = match.id === "stylePractice";
  const [pathSeat, setPathSeat] = useState(challenge ? 3 : 0);
  const seat = selectedSeat != null && match.players[selectedSeat] ? selectedSeat : pathSeat;
  const [all, setAll] = useState(false);
  const t = (zh: string, eng: string) => pair(en, zh, eng);
  const colors = tankColors(light);
  const index = sampleAt(story, frame);
  const sample = story.samples[index];
  const beats = story.beats.filter((b) => b.frame <= frame);
  const selected = sample.cars[seat];
  const featured = match.id === "styles" || challenge;
  const frenzy = game.mode === "frenzy";
  const experiment = match.id === "tryouts";
  const pinned = experiment || match.id === "lineup";
  const showcase = pinned || match.id === "demo";
  const preset = featured ? movementPresets[seat] : null;
  const seen = all ? story.beats : beats.slice(-3);
  const latest = beats.at(-1);
  const current = latest && frame - latest.frame < 164;
  const voice = current
    ? describe(latest, match, en)
    : featured && frame < 160
      ? t("赤狐会追上谁？青龟会走多远？", "Who will Fox chase? How far will Turtle go?")
      : null;
  return (
    <aside className={styles.panel} aria-label={t("本局故事", "Game story")}>
      <div className={styles.title}>
        <h2>{t("本局故事", "Game story")}</h2>
        {swap && (
          <button className={styles.swap} onClick={swap}>
            {challenge ? t("返回三车赛", "Back to trio")
              : featured || pinned ? t("看模型赛", "Watch models") : t("看性格赛", "Style race")} ↗
          </button>
        )}
      </div>
      {pinned && (
        <p className={styles.caption}>
          {experiment
            ? t("试验赛 · 五个模型各自挑选的新打法，不计分。", "Tryouts · Each model chose a new style. Unranked.")
            : t("正式阵容 · 与试验赛使用同一地图和起点。", "Current lineup · Same map and starts as the tryouts.")}
        </p>
      )}
      {challenge ? (
        <p className={styles.caption}>
          {t("你的草稿对阵赤狐、蓝猫、青龟。同图轮换 4 局，不计分。",
            "Your draft vs Fox, Cat and Turtle. Four rotating starts on one map. Unranked.")}
        </p>
      ) : featured && (
        <div className={styles.join}>
          <p>{t("同一份 Sol 策略，只改移动偏好。每局换起点。",
            "Three movement styles share one Sol strategy. Starts rotate each game.")}</p>
          <button type="button" className="primary" disabled={!joinStyles} onClick={joinStyles}>
            {t("带我的坦克参赛", "Race my tank")} →
          </button>
          <p>{t("用当前草稿同图试赛 4 局，不提交、不计分。", "4 games on this map with your draft. No submission or ranking.")}</p>
        </div>
      )}
      {all || showAll ? (
        <Finale match={match} leg={leg} story={story} en={en} light={light} />
      ) : (
        <div className={styles.voice}>
          <i />
          {voice ??
            t(
              "第 " +
                (leg + 1) +
                " 局 · 场上还剩 " +
                game.frames[frame][0].filter((v) => v[3]).length +
                " 辆",
              "Game " + (leg + 1) + " · " + game.frames[frame][0].filter((v) => v[3]).length + " still in",
            )}
        </div>
      )}
      <div className={styles.map}>
        <Paths
          game={game}
          story={story}
          seat={seat}
          index={index}
          colors={colors}
          en={en}
          portrait={portrait}
        />
        <div className={styles.key}>
          <span style={{ color: colors[seat] }}>{match.players[seat].name}</span>
          <span>
            {t("轨迹", "Path")} · {selected.travel.toFixed(1)} {t("格", "cells")}
          </span>
        </div>
      </div>
      <div className={styles.choices} role="group" aria-label={t("选择走位轨迹", "Choose a path")}>
        {match.players.map((p, i) => {
          const s = sample.cars[i],
            alive = game.frames[frame][0][i][3];
          return (
            <button
              key={p.id}
              aria-pressed={i === seat}
              onClick={() => {
                setPathSeat(i);
                if (selectedSeat != null) onSelectSeat?.(i);
              }}
              title={p.name}
              style={{ color: colors[i] }}
            >
              <b>
                {featured && movementPresets[i] && <Mascot index={i} />}
                {p.name}
                {featured && <em> · {styleNames(en)[i] ?? t("我的草稿", "My draft")}</em>}
              </b>
              <span>{s.seconds < 1.8 && alive ? t("观察中", "Watching") : speak(en, s)}</span>
              <small>
                {s.cells} {t("格", s.cells === 1 ? "cell" : "cells")}
              </small>
            </button>
          );
        })}
      </div>
      <p className={styles.evidence}>{evidence(selected, en)}</p>
      {showcase && (
        <div className={styles.note}>
          {!frenzy && <ModelNote id={match.players[seat].id} en={en} color={colors[seat]} experiment={experiment} />}
          <button type="button" onClick={compareLineup}>
            {experiment ? t("同图看正式阵容", "Compare current lineup")
              : pinned ? t("同图看试验阵容", "Compare tryouts") : t("看五模型试验赛", "Watch model tryouts")} →
          </button>
        </div>
      )}
      {featured && (
        <div className={styles.preset}>
          {preset && <div>
            {t(
              "间距 " +
                preset.preferredGap +
                " 格 · 跟随 " +
                preset.pursuitMs / 1000 +
                " 秒 · 范围 " +
                preset.roamRadius +
                " 格",
              "Gap " +
                preset.preferredGap +
                " · Pursuit " +
                preset.pursuitMs / 1000 +
                "s · Radius " +
                preset.roamRadius,
            )}
          </div>}
          {preset && useStyle && (
            <button onClick={() => useStyle(seat)}>
              {t("试用", "Try ")}
              {styleNames(en)[seat]}
              {t("风格", " style")} →
            </button>
          )}
          <details className={styles.help}>
            <summary>{t("间距、跟随时间和范围怎么选？", "How do gap, pursuit and radius work?")}</summary>
            <MovementGuide en={en} />
          </details>
        </div>
      )}
      <div className={styles.divider}>
        <strong>{t("关键片段", "Highlights")}</strong>
        {story.beats.length > 0 && (
          <button
            aria-expanded={all}
            onClick={() => {
              if (!all) pause();
              setAll(!all);
            }}
          >
            {all
              ? t("收起片段", "Collapse")
              : showAll
                ? t("全部片段", "View all")
                : t("揭晓整局", "Reveal result")}{" "}
            {all ? "−" : "+"}
          </button>
        )}
      </div>
      <div className={styles.moments}>
        {!seen.length && <span>{t("等他们相遇…", "Waiting for the first encounter…")}</span>}
        {seen.map((b) => (
          <button key={b.kind + b.frame} onClick={() => playMoment(b)}>
            <time>{(b.frame / 60).toFixed(1)}s</time>
            <span>{describe(b, match, en)}</span>
            <span aria-hidden>▷</span>
          </button>
        ))}
      </div>
      {!frenzy && !challenge && (featured || showcase) && (
        <StyleReport
          en={en}
          featured={featured}
          experiment={experiment}
          colors={colors}
          names={match.players.map((p) => p.name)}
          ids={match.players.map((p) => p.id)}
        />
      )}
      <details className={styles.help}>
        <summary>{t("这些标签怎么算？", "How are labels measured?")}</summary>
        <p>
          {t(
            "根据本局已播放的轨迹归纳，点击车名看走位。格数指走过的不同格子，轨迹长度按格折算。起点附近指直线 1.5 格以内。只统计向 4 格内最近的可见对手靠近的时间，对手也在远离且连续跟上至少 0.8 秒才标记追赶。轨迹不能证明意图或区分卡墙。",
            "Labels use the visible replay so far. Select a name to see its path. Cells count unique tiles. Near home means within 1.5 cells of spawn. Closing counts your own movement toward the nearest visible rival within 4 cells. Pursuit requires the rival moving away for at least 0.8s. Tracks cannot establish intent or why a tank stopped.",
          )}
        </p>
      </details>
    </aside>
  );
}

export function ReviewMovement({
  match,
  leg,
  seat,
  light,
  en,
  seek,
}: Props & { seat: number; seek: (n: number) => void }) {
  const game = match.games[leg];
  const story = useMemo(() => movementStory(game), [game]);
  const s = story.samples.at(-1)!.cars[seat];
  const moments = story.beats.filter((b) => b.seats.includes(seat));
  const t = (zh: string, eng: string) => pair(en, zh, eng);
  return (
    <section className={styles.review}>
      <Paths
        game={game}
        story={story}
        seat={seat}
        index={story.samples.length - 1}
        colors={tankColors(light)}
        en={en}
      />
      <div>
        <Finale match={match} leg={leg} story={story} en={en} light={light} />
        <h2>
          <span style={{ color: tankColors(light)[seat] }}>{match.players[seat].name}</span> · {speak(en, s)}
        </h2>
        <p>
          {t(
            "本局走过 " + s.cells + " 个格子，路程 " + s.travel.toFixed(1) + " 格。",
            "Visited " +
              s.cells +
              (s.cells === 1 ? " cell" : " cells") +
              " and moved " +
              s.travel.toFixed(1) +
              " cells. ",
          )}
          {evidence(s, en)}
        </p>
        {moments.map((b) => (
          <button key={b.kind + b.frame} onClick={() => seek(b.frame)}>
            {(b.frame / 60).toFixed(1)}s　{describe(b, match, en)} ↗
          </button>
        ))}
      </div>
    </section>
  );
}
