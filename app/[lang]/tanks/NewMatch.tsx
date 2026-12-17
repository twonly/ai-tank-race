import { useEffect, useMemo, useRef } from "react";
import { frenzyRules, previewMap } from "@/lib/tanks/engine";
import { bots } from "@/lib/tanks/strategy";
import { styleLineup } from "@/lib/tanks/style-lineup";
import { contestantTanks, liveTanks } from "@/lib/tanks/showcase-current";
import { maxPlayers, type GameMode, type Tank } from "@/lib/tanks/types";
import PartyPicker, { type Party } from "./PartyPicker";
import { renderer, tankColors } from "./draw";
import { Mascot, styleNames } from "./Mascot";
import PixelAvatar from "./PixelAvatar";
import styles from "./NewMatch.module.css";

export type MatchOptions = {
  kind: "drive" | "strategy" | "watch" | "friends";
  ids: string[];
  map: string;
  mode: GameMode;
};

export const defaultOptions: MatchOptions = {
  kind: "drive", ids: styleLineup(false).map(e => e.tank.id), map: "30", mode: "classic",
};
// Presets use the normal maze generator. The three layouts contain 37, 31 and 53 interior walls.
const maps = [[30, "推荐", "Featured"], [194, "开阔", "Open"], [942, "多墙", "Dense"]] as const;

function MapPreview({ map, names, light, en }: { map: number; names: string[]; light: boolean; en: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = canvas.current!;
    const scene = renderer(cv, {
      ...previewMap(map, names.length), winner: null, reason: "timeout", shots: names.map(() => 0),
    }, names, light, false);
    const paint = () => { scene.resize(); scene.draw(0, false); };
    paint();
    const observer = new ResizeObserver(paint);
    observer.observe(cv);
    return () => observer.disconnect();
  }, [map, names, light]);
  return <canvas ref={canvas} width={1280} height={800} data-map={map} data-players={names.length}
    aria-label={(en ? "First game on map " : "首局地图 ") + map + " · " + names.join(" / ")} />;
}

function Step({ n, title }: { n: number; title: string }) {
  return <h2><span aria-hidden="true">0{n}</span>{title}</h2>;
}

type Props = {
  en: boolean;
  light: boolean;
  value: MatchOptions;
  change: (next: MatchOptions) => void;
  randomSeed: (last: number | null) => number;
  lastMap?: number;
  draftName: string;
  draftLabel: string;
  invalidDraft: boolean;
  busy: boolean;
  mine?: Tank;
  owned: Tank[];
  party: Party;
  changeParty: (party: Party) => void;
  draftChanged: boolean;
  startParty: (players: Tank[], joined: boolean, seed: number) => void;
  openGarage: () => void;
  ranked: () => void;
  start: (rivals: typeof bots, seed: number, guest: string) => void;
};

export default function NewMatch({ en, light, value, change, lastMap, draftName, draftLabel, invalidDraft,
  busy, mine, owned, party, changeParty, draftChanged, startParty, openGarage, ranked, randomSeed, start }: Props) {
  const t = (zh: string, eng: string) => en ? eng : zh;
  const { kind, ids, map, mode } = value;
  const update = (patch: Partial<MatchOptions>) => change({ ...value, ...patch });
  const trio = useMemo(() => styleLineup(en), [en]);
  const rivals = useMemo(() => {
    const entries = [...trio, ...contestantTanks, ...bots];
    return ids.map(id => entries.find(e => e.tank.id === id)!);
  }, [ids, trio]);
  const human = kind === "drive", watch = kind === "watch";
  const friends = kind === "friends";
  const joined = !!mine && (party.join ?? true);
  const players = useMemo(() => joined && mine ? [mine, ...party.cars] : party.cars, [joined, mine, party.cars]);
  const count = friends ? players.length : rivals.length + (watch ? 0 : 1);
  const limit = maxPlayers - (watch ? 0 : 1);
  const seed = /^\d{1,10}$/.test(map) && Number(map) <= 2147483647 ? Number(map) : null;
  const guest = rivals.some(e => e.tank.name === draftName) ? t("我的", "My ") + draftName : draftName;
  const names = useMemo(() => {
    if (friends) return players.map(p => p.name);
    const other = rivals.map(e => e.tank.name);
    if (watch) return other;
    const mine = human ? en ? "YOU" : "你" : guest;
    return kind === "strategy" && ids.join() === defaultOptions.ids.join() ? [...other, mine] : [mine, ...other];
  }, [rivals, guest, en, kind, ids, watch, human, friends, players]);
  const issue = friends && party.restore ? t("请先确认组局阵容", "Check the lineup first")
    : friends && joined && party.cars.some(car => car.id === mine?.id || owned.some(o => o.id === car.id))
      ? t("请移除同账号的坦克或取消「我也参赛」", "Remove your other tanks or spectate")
    : count < 2 ? watch || (friends && !joined) ? t("至少选 2 辆参赛车", "Pick at least 2 tanks") : t("请至少选 1 个对手", "Pick at least 1 rival")
    : count > maxPlayers ? t("请取消 1 辆车，为自己留出位置", "Remove a tank to make room for yours")
    : seed === null ? t("地图编号须为 0 至 2147483647 的整数", "Enter a map number from 0 to 2147483647")
    : kind === "strategy" && invalidDraft ? t("请在「我的坦克」中修正策略", "Fix the draft in Garage first") : "";
  const colors = tankColors(light);
  const frenzy = frenzyRules(Math.max(2, count));
  const modes = [
    ["drive", t("亲自驾驶", "Drive")],
    ["strategy", t("策略出战", "My strategy")],
    ["watch", t("AI 对战", "AI vs AI")],
    ["friends", t("朋友组局", "Friends")],
  ] as const;
  const choose = (entries: typeof bots) => update({ ids: entries.map(e => e.tank.id) });
  function option({ tank }: typeof bots[number], index: number) {
    const selected = ids.includes(tank.id);
    const mascot = tank.id.startsWith("style-");
    return <button key={tank.id} type="button" aria-pressed={selected} aria-label={tank.name}
      disabled={!selected && ids.length >= limit}
      onClick={() => update({ ids: selected ? ids.filter(id => id !== tank.id) : [...ids, tank.id] })}>
      {mascot
        ? <span style={{ color: colors[index] }}><Mascot index={index} /></span>
        : <PixelAvatar seed={tank.id} size={22} />}
      <span>{tank.name}{mascot && <small>{styleNames(en)[index]}</small>}</span>
      <i aria-hidden="true">{selected ? "✓" : ""}</i>
    </button>;
  }
  return (
    <section className={styles.setup} data-match-start="" aria-labelledby="new-match-title">
      <div className={styles.heading}>
        <h1 id="new-match-title">{t("新建比赛", "New match")}</h1>
        <span>{friends ? t("友谊赛 · 不计排名", "Friendly · Unranked") : t("自由试玩 · 不计排名（排位请去挑战大厅）", "Free play · Unranked (use Matches for ranked)")}</span>
        <button type="button" onClick={() => document.getElementById("match-map")?.scrollIntoView({ block: "start" })}>
          {t("地图和模式", "Map & mode")} ↓
        </button>
      </div>
      <div className={styles.grid}>
        <div className={styles.pickers}>
          <Step n={1} title={t("怎么玩", "How to play")} />
          <div className={styles.roles} role="group" aria-label={t("参赛方式", "Play as")}>
            {modes.map(([id, title]) => <button key={id} type="button" aria-pressed={kind === id}
              onClick={() => update({ kind: id })}>{title}</button>)}
          </div>
          <div className={styles.hint}>
            {friends ? t("选 2–16 辆玩家坦克，用最新策略对战。朋友无需在线。", "Pick 2–16 player tanks. Their submitted strategies play even when friends are offline.")
              : human ? t("你控制一辆坦克，和 AI 打 1 局。支持键盘和触屏。", "Drive against AI for one game. Keyboard or touch.")
              : watch ? t("选 2 至 16 辆 AI 坦克，自动比赛，你来观战。", "Pick 2–16 AI tanks and watch them compete.")
              : <><span>{t("我的坦克自动出战 · ", "Auto-play with ")}{draftLabel}</span>
                <button onClick={openGarage}>{t("编辑策略", "Edit strategy")} ↗</button></>}
          </div>
          {friends ? <PartyPicker en={en} selection={party} change={changeParty} mine={mine} owned={owned}
            joined={joined} draftChanged={draftChanged} garage={openGarage} mode={mode} seed={seed} busy={busy} /> : <>
          <div className={styles.row}>
            <Step n={2} title={watch ? t("选参赛车", "Pick tanks") : t("选对手", "Pick opponents")} />
            <span aria-live="polite">{t("已选 ", "")}{ids.length}/{limit}</span>
            <button disabled={!ids.length} onClick={() => choose([])}>{t("清空", "Clear")}</button>
          </div>
          <div className={styles.shortcuts}>
            <span>{t("快速选择", "Quick picks")}</span>
            <button onClick={() => choose(watch ? liveTanks.slice(0, 2) : trio.slice(0, 1))}>{t("单挑", "Duel")}</button>
            <button onClick={() => choose(trio)}>{t("三辆性格车", "Style trio")}</button>
            <button onClick={() => choose(liveTanks)}>{t("五个模型", "Five models")}</button>
            <button onClick={() => choose(contestantTanks)}>{t("六个模型", "Six models")}</button>
          </div>
          <div className={styles.roster}>
            <div className={styles.trio}>{trio.map(option)}</div>
            <div className={styles.entries}>{contestantTanks.map(option)}</div>
            <details>
              <summary>{t("更多陪练", "More bots")} · {bots.length}
                {bots.some(e => ids.includes(e.tank.id)) && <b>　{t("已选 ", "Selected ")}{bots.filter(e => ids.includes(e.tank.id)).length}</b>}
              </summary>
              <div className={styles.entries}>{bots.map(option)}</div>
            </details>
          </div>
          </>}
        </div>
        <div className={styles.field} id="match-map">
          <div className={styles.row}>
            <Step n={3} title={t("选地图", "Map")} />
            <button onClick={() => update({ map: String(randomSeed(seed)) })} aria-label={t("随机换图", "Shuffle map")}>
              <span aria-hidden="true">↻ </span>{t("随机换图", "Shuffle map")}
            </button>
          </div>
          <div className={styles.maps} role="group" aria-label={t("地图选择", "Map presets")}>
            {maps.map(([number, zh, eng]) => (
              <button key={number} aria-pressed={seed === number} onClick={() => update({ map: String(number) })}>
                {t(zh, eng)} <span>#{number}</span>
              </button>
            ))}
          </div>
          <div className={styles.preview}>
            <div className={styles.map}>
              {seed !== null && count >= 2 && count <= maxPlayers
                ? <MapPreview light={light} names={names} en={en} map={seed} />
                : <p>{issue}</p>}
            </div>
            <div className={styles.locations}>
              <label>{t("地图编号", "Map number")}
                <input inputMode="numeric" value={map} aria-invalid={seed === null}
                  onChange={event => update({ map: event.target.value.trim() })} />
              </label>
              {lastMap !== undefined && <button onClick={() => update({ map: String(lastMap) })}
                disabled={seed === lastMap}>{t("沿用上场", "Last map")}</button>}
            </div>
          </div>
          <Step n={4} title={t("选模式", "Game mode")} />
          <div className={styles.rules} role="group" aria-label={t("比赛模式", "Game mode")}>
            {(["classic", "frenzy"] as const).map(m => <button key={m} aria-pressed={mode === m}
              aria-label={m === "classic" ? t("经典模式", "Classic mode") : t("狂暴模式", "Frenzy mode")}
              onClick={() => update({ mode: m })}>
              <strong>{m === "classic" ? t("经典", "Classic") : t("狂暴", "Frenzy")}</strong>
              <span>{m === "classic" ? t("每车最多 3 颗 · 最长 4 秒", "3 per tank · up to 4s")
                : t("无限连发 · 最长 1.2 秒", "Unlimited · up to 1.2s")}</span>
            </button>)}
          </div>
          <small>{mode === "frenzy"
            ? t("每车同屏最多 " + frenzy.maxPerTank + " 颗，命中即消失。", "Up to " + frenzy.maxPerTank + " live shots per tank. Shots disappear on hit.")
            : t("子弹命中即消失，碰墙反弹不会重置时间。", "Shots disappear on hit. Bounces don't reset the timer.")}</small>
        </div>
        <div className={styles.footer}>
          <div aria-live="polite">
            {issue ? <span className={styles.error}>{issue}</span> : <>
              <strong>{modes.find(([id]) => id === kind)?.[1]} · {mode === "classic" ? t("经典", "Classic") : t("狂暴", "Frenzy")}</strong>
              <span>{count}{t(" 辆车", " tanks")} · {human ? t("1 局", "1 game") : t("轮换 " + count + " 局", count + " rotating starts")}</span>
              {friends && <span>{joined ? t("保存回放", "Replay saved") : t("仅观战 · 不保存", "Watch only · Unsaved")}</span>}
            </>}
          </div>
          <button className={styles.go} disabled={!!issue || busy} aria-label={t("开始比赛", "Start match")}
            onClick={() => {
              if (issue || seed === null) return;
              if (friends) startParty(players, joined, seed);
              else start(rivals, seed, guest);
            }}>
            {friends && busy ? t("准备中…", "Preparing…") : t("开始比赛", "Start match")} <span aria-hidden="true">→</span>
          </button>
        </div>
      </div>
      <div className={styles.public}>
        <button disabled={busy} onClick={ranked}>{t("公开约战", "Ranked match")} ↗</button>
        <span>{mine ? t("选择公开对手", "Choose public opponents") : t("先提交坦克，再选对手", "Enter a tank, then pick rivals")}
          {t(" · 随机地图 · 仅经典模式 · 计入排名", " · Random map · Classic only · Ranked")}</span>
      </div>
    </section>
  );
}
