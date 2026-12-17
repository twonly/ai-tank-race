import { useEffect, useRef, useState } from "react";
import type { Profile, Tank } from "@/lib/tanks/types";
import PixelAvatar from "./PixelAvatar";
import { request } from "./util";
import css from "./Social.module.css";

type Participant = {
  en: boolean;
  mine?: Tank;
  owned: Tank[];
  pending: boolean;
  garage: () => void;
  invite: (id: string) => void;
};

function usePublicData<T>(path: string, refreshKey = "") {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ path: string; failed?: boolean; data?: T }>();
  useEffect(() => {
    let live = true;
    if (!path) return;
    setState({ path });
    request<T>(path).then(data => {
      if (live) setState({ path, data });
    }).catch(() => {
      if (live) setState({ path, failed: true });
    });
    return () => { live = false; };
  }, [path, attempt, refreshKey]);
  return { ...(state?.path === path ? state : {}), reload: () => setAttempt(n => n + 1) };
}

function byline(p: Profile, en: boolean) {
  return p.author || (p.linked ? (en ? "Linked account" : "已绑定账号") : (en ? "Guest" : "游客"));
}

function Cup() {
  return (
    <svg width="33" height="33" viewBox="0 0 18 18" shapeRendering="crispEdges" aria-hidden="true">
      <path fill="#d8891d" fillRule="evenodd" d="M1 3h16v4h-1v2h-2v1H4V9H2V7H1z M2 4v2h1v2h12V6h1V4z"/>
      <path fill="#ffc240" d="M4 2h10v6h-1v2h-2v1h-1v3h3v2H5v-2h3v-3H7v-1H5V8H4z"/>
      <path fill="#fff1a3" d="M4 1h10v2H4zM6 4h2v4H6z"/>
      <path fill="#ca7211" d="M12 3h2v5h-1v2h-2v1H8v-1h2V9h1V8h1zM4 16h10v1H4z"/>
    </svg>
  );
}

function Rank({ place }: { place: number }) {
  if (!place || place > 3) return <span className={css.rank}>{place || "—"}</span>;
  return <span className={css.badge} data-place={place}>
    <svg viewBox="0 0 24 28" shapeRendering="crispEdges" aria-hidden="true">
      <path fill="#55547e" d="M6 16h12v12h-2v-2h-2v-2h-4v2H8v2H6z"/>
      <path fill="currentColor" d="M7 0h10v2h3v3h2v3h2v8h-2v3h-2v2h-3v2H7v-2H4v-2H2v-3H0V8h2V5h2V2h3z"/>
      <path opacity=".23" d="M21 6h1v2h2v8h-2v3h-2v2h-3v2H7v-2h8v-2h3v-3h3z"/>
      <path fill="white" opacity=".7" d="M7 2h8v2H7zM4 5h3v2H4zM2 8h2v5H2z"/>
    </svg>
    <b>{place}</b>
  </span>;
}

const games = (entry: Profile) => entry.wins + entry.draws + entry.losses;

// A CLI key can still control a tank after it has been claimed. Only offer
// claiming for the currently connected, unclaimed tank. The server rechecks both credentials.
export function ClaimPrompt({ tank, en, pending, claim }: {
  tank: Tank;
  en: boolean;
  pending: boolean;
  claim?: () => void;
}) {
  const profile = usePublicData<Profile>("profile/" + tank.id);
  const t = (zh: string, eng: string) => en ? eng : zh;
  if (profile.failed) return <button className="textBtn" onClick={profile.reload}>
    {t("重新检查认领状态", "Check claim status again")}
  </button>;
  if (profile.data?.linked !== false) return null;
  return <div className={css.join}>
    <span><strong>{tank.name}</strong> · {claim
      ? t("认领后保留战绩，榜单将显示你的打码邮箱。", "Keep your record and show your masked email on the board.")
      : t("游客坦克。右上角登录后可认领，换设备也能找回。", "Guest tank. Sign in above to claim it and play across devices.")}</span>
    {claim && <button className="outline" disabled={pending} onClick={claim}>{t("认领坦克", "Claim tank")}</button>}
  </div>;
}

export function Leaderboard({ en, mine, owned, pending, invite, garage, bindTank }: Participant & {
  bindTank?: () => void;
}) {
  const t = (zh: string, eng: string) => en ? eng : zh;
  const [q, setQ] = useState("");
  const bound = !!mine && owned.some(car => car.id === mine.id);
  const { data, failed, reload } = usePublicData<{ entries: Profile[] }>("leaderboard", (mine?.id ?? "") + String(bound));
  const all = data?.entries ?? [];
  const isMine = (id: string) => mine?.id === id || owned.some(x => x.id === id);
  const query = q.trim().toLowerCase();
  let place = 0;
  const ranked = all.map((p, i) => {
    const last = all[i - 1];
    if (!last || last.wins !== p.wins || (p.wins && games(last) !== games(p))) place = i + 1;
    return { p, place: games(p) ? place : 0 };
  });
  const rows = ranked.filter(({p}) => p.name.toLowerCase().includes(query));
  const searchLabel = t("搜索坦克名", "Search tanks");
  return (
    <section className={css.league}>
      <div className={css.top}>
        <div>
          <h1><Cup />{t("排行榜", "Leaderboard")}</h1>
          <p>{t("打过公开赛就能上榜，游客也可以。先看胜场，再看胜率。", "One public match qualifies, even as a guest. Ranked by wins, then win rate.")}</p>
        </div>
        <div className={css.actions}>
          <label className={css.search}>
            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <circle cx="8.5" cy="8.5" r="6.1"/><path d="m13 13 5 5"/>
            </svg>
            <input type="search" placeholder={searchLabel} aria-label={searchLabel} value={q} onChange={e => setQ(e.target.value)} />
          </label>
          <button className="outline" disabled={pending} onClick={() => mine ? invite(mine.id) : garage()}>
            {mine ? t("邀请好友", "Invite a friend") : t("创建坦克", "Create tank")} ↗
          </button>
        </div>
      </div>
      {mine && !bound && <ClaimPrompt tank={mine} en={en} pending={pending} claim={bindTank} />}
      {failed ? <div className={css.center} role="alert">
        {t("暂时无法读取排行榜。", "Leaderboard unavailable.")}
        <button className="textBtn" onClick={reload}>{t("重试", "Retry")}</button>
      </div> : !data ? <div className={css.center} role="status">{t("正在加载…", "Loading…")}</div> :
        <div className={css.panel}>
          <table aria-label={t("公开胜场榜", "Public wins")}>
            <thead><tr>
              <th>{t("排名", "Rank")}</th><th>{t("坦克 / 作者", "Tank / Author")}</th>
              <th aria-sort="descending">{t("胜场", "Wins")}<span className={css.direction} aria-hidden="true"> ↓</span></th>
              <th className={css.wide}>{t("平", "Draws")}</th><th className={css.wide}>{t("负", "Losses")}</th>
              <th>{t("胜率", "Win %")}</th><th aria-label={t("操作", "Actions")} />
            </tr></thead>
            <tbody>
              {rows.map(({p, place}) => {
                const self = isMine(p.id);
                const percent = games(p) ? p.wins * 100 / games(p) : 0;
                return (
                  <tr key={p.id} data-tank-id={p.id} data-mine={self || undefined}>
                    <td><Rank place={place} /></td>
                    <th scope="row">
                      <div className={css.identity}>
                        <PixelAvatar seed={p.avatar} />
                        <div className={css.label}>
                          <div><strong>{p.name}</strong>{self && <em>{t("我的", "You")}</em>}</div>
                          <small>{byline(p, en)}</small>
                        </div>
                      </div>
                    </th>
                    <td className={css.wins}>{p.wins}</td>
                    <td className={css.wide}>{p.draws}</td><td className={css.wide}>{p.losses}</td>
                    <td><div className={css.rate}>
                      <span><i style={{ width: percent + "%" }}/></span>{games(p) ? percent.toFixed(1) + "%" : "—"}
                    </div></td>
                    <td><button className={css.rowAction} disabled={pending}
                      aria-label={(self ? t("邀请好友挑战 ", "Invite a friend to challenge ") : t("友谊赛对战 ", "Friendly against ")) + p.name}
                      onClick={() => invite(p.id)}>{self ? t("邀请", "Invite") : t("友谊赛", "Friendly")} <span>↗</span></button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <div className={css.center}>
            {query ? t("没有匹配的坦克", "No matching tanks") : t("还没有坦克上榜。去挑战大厅完成一场公开赛吧。", "No entries yet. Play a public match to join the board.")}
            {query && <button className="textBtn" onClick={() => setQ("")}>{t("清空搜索", "Clear search")}</button>}
          </div>}
        </div>}
      <div className={css.foot}>
        <small>{t("展示前 200 辆。公开挑战陪练也计分，友谊赛、试赛和人机赛不计分。", "Top 200. Public matches against bots count. Friendlies, practice and human play are unranked.")}</small>
        <button className="textBtn" disabled={!failed && !data} onClick={reload}>{t("刷新", "Refresh")} ↻</button>
      </div>
      <details className={css.claimHelp}>
        <summary>{t("如何认领游客坦克？", "How do I claim a guest tank?")}</summary>
        <p>{t("在原浏览器登录，确认车名后点「认领坦克」。换设备或清过浏览器数据？用单车密钥或备份找回。仅凭车名无法认领。", "Sign in on the original browser, check the tank name and select Claim tank. On another device or after clearing browser data, restore the tank with its key or backup. A name alone is not enough.")}</p>
        <button className="textBtn" onClick={garage}>{t("去我的坦克", "Open garage")} →</button>
      </details>
    </section>
  );
}

type FriendProps = Participant & {
  id: string;
  draftChanged: boolean;
  leaderboard: () => void;
  start: (target: Profile) => void;
};

function Player({ profile, en, self }: { profile: Profile; en: boolean; self?: boolean }) {
  return <div className={css.player}>
    <PixelAvatar seed={profile.avatar} size={84} />
    <strong>{profile.name}</strong>
    <small>{self ? en ? "Your tank" : "我的坦克" : byline(profile, en)} · v{profile.version}</small>
  </div>;
}

export function Friendly({ id, en, mine, owned, pending, garage, leaderboard, start, draftChanged }: FriendProps) {
  const t = (zh: string, eng: string) => en ? eng : zh;
  const target = usePublicData<Profile>("profile/" + id);
  const host = id === mine?.id || owned.some(c => c.id === id);
  const challenger = usePublicData<Profile>(mine && !host ? "profile/" + mine.id : "");
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState(false);
  const link = useRef<HTMLInputElement>(null);
  const url = location.origin + location.pathname + "?invite=" + id;
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setManual(false);
    } catch {
      setManual(true);
      link.current?.select();
    }
  }
  const failed = target.failed || (!host && challenger.failed);
  const source = target.data;
  return <section className={css.room}>
    <button className="textBtn" onClick={leaderboard} disabled={pending}>← {t("排行榜", "Leaderboard")}</button>
    {failed ? <div className={css.center} role="alert">
      {t("无法加载这场邀请，请检查链接或重试。", "Could not load this invitation. Check the link or try again.")}
      <button className="outline" onClick={() => { target.reload(); challenger.reload(); }}>{t("重试", "Retry")}</button>
    </div> : !source || (mine && !host && !challenger.data) ?
      <div className={css.center} role="status">{t("正在准备…", "Loading…")}</div> :
      <div className={css.ticket}>
        <h1>{host ? t("邀请好友", "Invite a friend") : t("友谊赛", "Friendly match")}</h1>
        <p>{t("一对一 · 换边两局 · 不计入战绩和排名", "1v1 · Two games with sides swapped · No effect on records or rankings")}</p>
        <div className={css.versus}>
          <Player profile={source} en={en} self={host} />
          <b>VS</b>
          {!host && challenger.data ? <Player profile={challenger.data} en={en} self /> :
            <div className={css.player}>
              <div className={css.unknown} aria-hidden="true">?</div>
              <strong>{host ? t("好友的坦克", "Friend’s tank") : t("你的坦克", "Your tank")}</strong>
              <small>{host ? t("等待应战", "Open invitation") : t("登录或创建", "Sign in or create")}</small>
            </div>}
        </div>
        {host ? <>
          <p>{t("把链接发给朋友。你不在线也能开赛，每次使用最新提交的策略。", "Share the link. Your latest submitted strategy will play even when you’re offline.")}</p>
          <div className={css.link}>
            <input aria-label={t("邀请链接", "Invitation link")} ref={link} value={url} readOnly onFocus={e => e.currentTarget.select()} />
            <button className="primary" onClick={copyLink}>{copied ? t("已复制", "Copied") : t("复制邀请链接", "Copy invite link")}</button>
          </div>
          {manual && <small role="status">{t("已选中链接，请手动复制。", "Copy the selected link manually.")}</small>}
        </> : mine ? <>
          {draftChanged && <p>{t("草稿有修改。本场使用已提交版本。", "Your draft has changes. This match uses the submitted version.")}</p>}
          <button className="primary" disabled={pending} onClick={() => start(source)}>
            {pending ? t("正在准备…", "Preparing…") : t("开始友谊赛", "Start friendly")} →
          </button>
        </> : <>
          <p>{t("已有坦克？在右上角登录。新玩家可以用模板快速创建。", "Sign in above to use your tank or start with a template.")}</p>
          <button className="primary" disabled={pending} onClick={garage}>{t("创建坦克应战", "Create tank to play")} →</button>
        </>}
        <small className={css.terms}>{t("赛后双方可在「挑战大厅 → 我的」查看。持有回放链接的人也能观看。", "Both players can open Matches → Mine. Anyone with the replay link can watch.")}</small>
        {mine && <button className="textBtn" disabled={pending} onClick={garage}>
          {host ? t("回到我的坦克", "Back to garage") : t("切换或编辑坦克", "Switch or edit tank")} →
        </button>}
      </div>}
  </section>;
}
