import { useEffect, useState } from "react";
import { maxPlayers, type GameMode, type Tank } from "@/lib/tanks/types";
import PixelAvatar from "./PixelAvatar";
import { request } from "./util";
import css from "./PartyPicker.module.css";

export type Party = {
  cars: Tank[];
  join?: boolean;
  restore?: string[];
};

export function lineupQuery(ids: string[], seed: number, mode: GameMode) {
  return "?tab=start&kind=friends&players=" + ids.join(",") + "&seed=" + seed + "&mode=" + mode;
}

type Props = {
  en: boolean;
  selection: Party;
  change: (party: Party) => void;
  mine?: Tank;
  owned: Tank[];
  joined: boolean;
  draftChanged: boolean;
  garage: () => void;
  seed: number | null;
  mode: GameMode;
  busy: boolean;
};

const tankId = /^t_[a-f0-9]{24}$/;
function searchTerm(text: string) {
  const value = text.trim();
  // Only put a public ID or a plausible tank name in search requests.
  if (!value || tankId.test(value)) return value;
  if (/^[\p{L}\p{N} ._-]{1,24}$/u.test(value) && !value.startsWith("tkr_")) return value;
  try {
    const id = new URL(value, location.origin).searchParams.get("invite");
    if (id && tankId.test(id)) return id;
  } catch { /* Not an invitation. */ }
  return null;
}

export default function PartyPicker({ en, selection, change, mine, owned, joined, draftChanged, garage, seed, mode, busy }: Props) {
  const t = (zh: string, eng: string) => en ? eng : zh;
  const [search, setSearch] = useState("");
  const [result, setResult] = useState<{ term: string; tanks?: Tank[] }>();
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState(false);
  const [manualLink, setManualLink] = useState("");
  const [copied, setCopied] = useState("");
  const { cars, restore, join } = selection;
  const term = searchTerm(search);
  const count = cars.length + Number(joined);
  const ids = joined && mine ? [mine.id, ...cars.map(c => c.id)] : cars.map(c => c.id);
  const link = count && count <= maxPlayers && seed !== null
    ? location.origin + location.pathname + lineupQuery(ids, seed, mode) : "";

  useEffect(() => {
    if (!restore || busy) return;
    if (!restore.length || restore.length > maxPlayers || new Set(restore).size !== restore.length ||
        !restore.every(id => tankId.test(id))) {
      setFailure(true);
      return;
    }
    let active = true;
    setFailure(false);
    request<{ tanks: Tank[] }>("players?ids=" + restore.join(",")).then(({ tanks }) => {
      if (!active) return;
      if (tanks.length !== restore.length) return setFailure(true);
      const enter = join ?? (!!mine && restore.includes(mine.id));
      change({ cars: tanks.filter(c => !(enter && c.id === mine?.id)), join: enter });
    }).catch(() => { if (active) setFailure(true); });
    return () => { active = false; };
  }, [restore, attempt, join, mine, busy, change]);

  useEffect(() => {
    if (restore || term === null) return;
    let active = true;
    const timeout = setTimeout(() => {
      request<{ tanks: Tank[] }>("players?q=" + encodeURIComponent(term)).then(({ tanks }) => {
        if (active) setResult({ term, tanks });
      }).catch(() => { if (active) setResult({ term }); });
    }, term ? 230 : 0);
    return () => { active = false; clearTimeout(timeout); };
  }, [term, attempt, restore]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(""), 2400);
    return () => clearTimeout(timer);
  }, [copied]);

  async function share() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(link);
      setManualLink("");
    } catch { setManualLink(link); }
  }
  function remove(id: string) {
    change({ cars: cars.filter(c => c.id !== id), join });
  }
  const refresh = () => { setResult(undefined); setAttempt(n => n + 1); };
  if (restore) return (
    <div className={css.empty} role="status">
      {failure ? <>
        <p>{t("组局链接无效或有车无法加载，请重试或重新选车。", "Could not load the full lineup. Retry or pick tanks again.")}</p>
        <button onClick={refresh}>{t("重试", "Retry")}</button>
        <button onClick={() => change({ cars: [] })}>{t("重新选车", "Start over")}</button>
      </> : t("正在读取组局阵容…", "Loading lineup…")}
    </div>
  );

  const self = (car: Tank) => car.id === mine?.id || owned.some(other => other.id === car.id);
  const choices = result?.tanks?.filter(car => !joined || !self(car));
  return (
    <div className={css.picker} data-party-picker="">
      <div className={css.mine}>
        {mine ? <>
          <button type="button" aria-pressed={joined} disabled={busy || (!joined && count >= maxPlayers && !ids.includes(mine.id))}
            onClick={() => change({ join: !joined, cars: cars.filter(c => c.id !== mine.id) })}>
            <i aria-hidden="true">{joined ? "✓" : ""}</i>{t("我也参赛", "Enter my tank")}
          </button>
          <span>{joined ? mine.name + " · v" + mine.version : t("只观战", "Spectating")}</span>
          {draftChanged && joined && <button onClick={garage}>{t("去提交新版", "Update tank")} ↗</button>}
        </> : <>
          <span>{t("仅观战", "Watch only")}</span>
          <button onClick={garage}>{t("提交我的坦克参赛", "Enter my own tank")} ↗</button>
        </>}
      </div>
      {joined && draftChanged && <p className={css.note}>{t("本场使用已提交版本，未提交的草稿不参赛。", "Uses your submitted version. Draft changes are excluded.")}</p>}
      <div className={css.bar}>
        <h2><span aria-hidden="true">02</span>{t("选玩家坦克", "Player tanks")}</h2>
        <span aria-live="polite">{count}/{maxPlayers}</span>
        <button disabled={!cars.length || busy} onClick={() => change({ cars: [], join })}>{t("清空", "Clear")}</button>
      </div>
      {cars.length > 0 && <div className={css.chips} aria-label={t("已选玩家", "Selected players")}>
        {cars.map(car => <button key={car.id} disabled={busy} aria-label={t("移除 ", "Remove ") + car.name}
          onClick={() => remove(car.id)}>{car.name} <span aria-hidden="true">×</span></button>)}
      </div>}
      <div className={css.search}>
        <input type="search" autoComplete="off" spellCheck={false} value={search}
          placeholder={t("搜车名、车号或粘贴好友邀请链接", "Tank name, ID or invite link")}
          aria-label={t("搜索玩家坦克", "Search player tanks")} onChange={e => setSearch(e.target.value)} />
        <button onClick={refresh} aria-label={t("刷新名单", "Refresh players")} title={t("刷新名单", "Refresh players")}>↻</button>
      </div>
      <div className={css.list} key={term}>
        {term === null ? <p role="status">{t("请输入车名、公开车号或好友邀请链接。", "Enter a name, public tank ID or invite link.")}</p>
          : result?.term !== term ? <p role="status">{t("正在查找…", "Searching…")}</p>
          : !choices ? <p role="alert">{t("暂时无法读取玩家名单。", "Player list unavailable.")} <button onClick={refresh}>{t("重试", "Retry")}</button></p>
          : !choices.length ? <p role="status">{term
            ? t("没找到其他玩家的车，试试车号或好友邀请链接。", "No matches. Try a tank ID or friend’s invite link.")
            : t("还没有其他玩家的坦克。朋友提交后，点刷新就能选。", "No other tanks yet. Refresh after a friend submits one.")}</p>
          : choices.map(car => {
            const selected = ids.includes(car.id);
            return <button type="button" key={car.id} aria-label={car.name} title={car.id}
              aria-pressed={selected} disabled={busy || (!selected && count >= maxPlayers)}
              onClick={() => selected ? remove(car.id) : change({ cars: [...cars, car], join })}>
              <PixelAvatar seed={car.id} size={24} />
              <strong>{car.name}</strong><small>v{car.version}</small>
              <span>{car.wins}{t(" 胜", " wins")}</span>
              <i aria-hidden="true">{selected ? "✓" : ""}</i>
            </button>;
          })}
      </div>
      <div className={css.share}>
        <button disabled={!link || busy} onClick={share}>
          {copied && copied === link ? t("已复制", "Copied") : t("复制组局链接", "Copy lineup link")}
        </button>
        <span>{t("朋友打开后可调整阵容，带自己的车参赛。", "Friends can edit this lineup and add their tank.")}</span>
      </div>
      {manualLink === link && link && <input aria-label={t("组局链接", "Lineup link")} readOnly value={link} onFocus={e => e.target.select()} />}
    </div>
  );
}
