"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { I18nProvider } from "@/components/I18nProvider";
import type { Locale } from "@/lib/i18n";
import { Language } from "./Language";
import { GameSchema, Overview } from "./Overview";
import { projectName, sourceRepository } from "./meta";
import dynamic from "next/dynamic";
import PixelAvatar from "./PixelAvatar";
import TrainingKit from "./TrainingKit";
import MovementEditor from "./MovementEditor";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { maxPlayers, type GameMode, type Tank, type Match, type MatchSummary, type Strategy, type Mine } from "@/lib/tanks/types";
import type { OpponentRoster } from "@/lib/tanks/objective";
import { styleLineup } from "@/lib/tanks/style-lineup";
import { contestantTanks, liveTanks as demoTanks, tryouts, showcaseMap } from "@/lib/tanks/showcase-current";
import ShowcaseRecord from "./ShowcaseRecord";
import { bots, parseStrategy, maxStrategyBytes } from "@/lib/tanks/strategy";
import { simulateSeries } from "@/lib/tanks/engine";
import Guide from "./Guide";
import { reviewGame } from "@/lib/tanks/review";
import { agentPrompt, firingRules, summarizeRace, type GameFocus, type RaceSummary } from "@/lib/tanks/coach";
import Replay from "./Replay";
import { GameAudioProvider } from "./GameAudio";
import { GameModePicker, modeSummary } from "./GameModePicker";
import { movementPresets } from "@/lib/tanks/movement";
import type { ReviewAnswers } from "./MatchReview";
import MatchSetup, { maxRivals, SelectionActions } from "./MatchSetup";
import NewMatch, { defaultOptions, type MatchOptions } from "./NewMatch";
import { lineupQuery, type Party } from "./PartyPicker";
import type { HumanLaunch } from "./HumanPlay";
import { tankColors } from "./draw";
import { request, download } from "./util";
import "./tanks.css";
import { tanksAuth } from "@/lib/tanks/auth-client";
import { AccountChip } from "@/components/AccountChip";
import Measure from "./Measure";
import { Leaderboard, Friendly, ClaimPrompt } from "./Social";
import type { Session } from "@supabase/supabase-js";
const HumanPlay = dynamic(() => import("./HumanPlay"), { ssr: false });
const MatchReview = dynamic(() => import("./MatchReview"), { ssr: false });
const Training = dynamic(() => import("./Training"), { ssr: false });
type TrainingSession = {
  trainingSeed: number;
  race?: RaceSummary;
  leg?: number;
  focus?: GameFocus;
  candidate?: Strategy;
  strategy: Strategy;
  players: number;
  name: string;
  tankId?: string;
  version?: number;
  mode?: GameMode;
  roster?: OpponentRoster;
  scroll: number;
};
const initialStrategy = demoTanks[1].strategy;
function unwrap(value: string) {
  const match = value.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match?.[1] ?? value;
}

type Board = { tanks: Tank[]; matches: MatchSummary[] };
type Pane = "watch" | "start" | "play" | "garage" | "lobby" | "leaderboard" | "invite" | "cli";
const sessionName = "tokrace.tanks.credential";
const pretty = (s: Strategy) => JSON.stringify(s, null, 2);
const classicStyles: Record<string, { zh: string; en: string }> = {
  Comet: { zh: "高速直追，瞄准近敌", en: "Fast pursuit · nearest rival" },
  Orbit: { zh: "少转弯，侧移避让", en: "Fewer turns · sidesteps" },
  Rover: { zh: "混战追领先者，单挑加速", en: "Tracks leaders · sprints in duels" },
  Flux: { zh: "遇险提速，单挑追近敌", en: "Speeds up in danger · closes in" },
  Drift: { zh: "快速绕行，混战追领先者", en: "Fast turns · tracks leaders" },
  Echo: { zh: "平时刹车，遇险侧移", en: "Brakes · sidesteps in danger" },
  Kite: { zh: "低速游走，遇险提速", en: "Slow cruise · bursts of speed" },
  Vela: { zh: "混战减速，单挑连续发射", en: "Slows in crowds · fires in duels" },
};
const classicTanks = bots.map(bot => ({ ...bot, style: classicStyles[bot.tank.name] }));
const templates = [...contestantTanks, ...classicTanks];
const templateIndex = new Map(templates.map(entry => [pretty(parseStrategy(pretty(entry.strategy))), entry]));
function practiceLineup(start: number, players: number) {
  return Array.from({ length: players - 1 }, (_, i) => bots[(i + start) % bots.length]);
}
function randomMapSeed(previous: number | null) {
  const draw = new Uint32Array(1);
  let next: number;
  do {
    next = crypto.getRandomValues(draw)[0] & 0x7fffffff;
  } while (next === previous);
  return next;
}
// Only local races know every strategy. Never send these timings to the
// replay API, nor reuse an edited draft for a recorded match.
type WatchMatch = Match & {
  localCooldowns?: number[];
  // Only local trials can restart. Keep their exact lineup out of serialized match data.
  restart?: (mode: GameMode, map?: number) => WatchMatch;
};
function cooldownTicks({ fireIntervalMs = 900 }: Strategy) {
  return Math.max(54, Math.ceil((fireIntervalMs * 60) / 1000));
}
function trial(entries: typeof bots, seed: number, id: string, mode: GameMode = "classic"): WatchMatch {
  const games = simulateSeries(
    entries.map((e) => e.strategy),
    seed,
    mode,
  );
  return {
    id,
    restart: (nextMode, map = seed) => trial(entries, map, id, nextMode),
    players: entries.map((e) => e.tank),
    localCooldowns: entries.map((e) => cooldownTicks(e.strategy)),
    seed,
    games,
    results: games.map((g) => g.winner),
    createdAt: new Date().toISOString(),
  };
}
// These are house variants. The five model submissions stay frozen.
const openingMap = 30; // Three rotating starts, three different winners.
function styleTrial(seed: number, en: boolean, mode: GameMode, draft?: { name: string; strategy: Strategy }): WatchMatch {
  const entries = styleLineup(en);
  if (draft) {
    const mirror = entries.some(entry => entry.tank.name === draft.name);
    const name = mirror ? (en ? "My " : "我的") + draft.name : draft.name;
    entries.push({
      tank: { id: "guest", name, version: 0, bot: false, wins: 0, losses: 0, draws: 0 },
      strategy: draft.strategy,
    });
  }
  return trial(entries, seed, draft ? "stylePractice" : "styles", mode);
}

function comparison(seed: number, experimental: boolean, mode: GameMode): WatchMatch {
  return trial(experimental ? tryouts : demoTanks, seed, experimental ? "tryouts" : "lineup", mode);
}
function pinned(m?: WatchMatch | null) {
  if (!m || !["styles", "tryouts", "lineup"].includes(m.id)) return "";
  return "?tab=" + m.id + "&seed=" + m.seed + (m.games[0].mode === "frenzy" ? "&mode=frenzy" : "");
}

export default function Tanks({ locale }: { locale: Locale }) {
  const path = usePathname();
  // The internal /zh-CN/tanks rewrite and the public /tanks path both mean Chinese.
  const current = path === "/en/tanks" ? "en" : path === "/tanks" ? "zh-CN" : locale;
  return (
    <I18nProvider locale={current}>
      <GameSchema locale={current} />
      <GameAudioProvider>
        <Arena en={current === "en"} />
      </GameAudioProvider>
    </I18nProvider>
  );
}

function Arena({ en }: { en: boolean }) {
  const t = (zh: string, eng: string) => (en ? eng : zh);
  const [light, lightSet] = useState(false);
  const [origin, originSet] = useState("");
  const [suffix, setSuffix] = useState("");
  const [pane, setPane] = useState<Pane>("watch");
  const [options, setOptions] = useState<MatchOptions>(defaultOptions);
  const [party, setParty] = useState<Party>({ cars: [] });
  const [returnToParty, setReturnToParty] = useState(false);
  const [humanLaunch, setHumanLaunch] = useState<HumanLaunch>();
  const [lastMap, setLastMap] = useState<number>();
  const [inviteId, setInviteId] = useState("");
  const [restored, setRestored] = useState(false);
  const practicePlan = useRef("");
  const [match, setMatch] = useState<WatchMatch | null>(null);
  const [practiceMode, setPracticeMode] = useState<GameMode>("classic");
  const matchMode = match?.games[0].mode ?? "classic";
  const frenzy = matchMode === "frenzy";
  const restart = match?.restart;
  const [board, setBoard] = useState<Board>({ tanks: bots.map((b) => b.tank), matches: [] });
  const [my, setMy] = useState<Mine | null>(null);
  const cooldowns = useMemo(() => {
    if (!match) return [];
    if (match.localCooldowns) return match.localCooldowns;
    return match.players.map((player) => {
      const entry = player.bot ? bots.find((bot) => bot.tank.id === player.id) : my;
      if (entry?.tank.id !== player.id || entry.tank.version !== player.version) return undefined;
      return cooldownTicks(entry.strategy);
    });
  }, [match, my]);
  const [name, setName] = useState("");
  const [raw, setRaw] = useState(pretty(initialStrategy));
  const [manual, setManual] = useState(false);
  const [editing, setEditing] = useState(false);
  const [classic, setClassic] = useState(false);
  const [seed, setSeed] = useState("");
  const [lastPracticeSeed, setLastPracticeSeed] = useState<number | null>(null);
  const [opponent, setOpponent] = useState(bots[0].tank.id);
  const [count, setCount] = useState(2);
  const [session, setSession] = useState<Session | null>(null);
  const [owned, setOwned] = useState<Tank[]>([]);
  const [saveHere, setSaveHere] = useState(true);
  const [key, setKey] = useState("");
  const [secret, setSecret] = useState("");
  const [pending, setPending] = useState(false);
  const [training, setTraining] = useState<TrainingSession | null>(null);
  const [answers, setAnswers] = useState<ReviewAnswers>({});
  const [review, setReview] = useState<{ leg: number; scroll: number } | null>(null);
  const [prior, setPrior] = useState<{ id: string; version: number; strategy: Strategy } | null>(null);
  // Keep the previous editor in memory while composing a separate entry.
  // The browser's active credential changes only after a successful submit.
  const [previous, setPrevious] = useState<{
    mine: Mine; key: string; bound: boolean; raw: string; prior: typeof prior;
    manual: boolean; editing: boolean; classic: boolean; count: number; seed: string; opponent: string;
  } | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [mineOnly, setMineOnly] = useState(false);
  const [focus, setFocus] = useState<Tank[]>([]);
  const [showKey, setShowKey] = useState(false);
  const [storage, setStorage] = useState<"browser" | "tab" | "memory">("memory");
  const [choosing, setChoosing] = useState(false);
  const [listStatus, setListStatus] = useState<"loading" | "ready" | "failed">("ready");
  const [reconnecting, setReconnecting] = useState(false);
  const demoSeq = useRef(0);
  const lastDemoSeed = useRef<number | null>(null);
  const lastRequest = useRef(0);
  const busy = useRef(false);
  const nextDemo = useCallback((mode: GameMode = "classic") => {
    setAnswers({});
    practicePlan.current = "";
    setChoosing(false);
    const n = demoSeq.current++;
    const rotation = [contestantTanks.length, 2, 3, 4];
    const seats = rotation[n % rotation.length];
    const demoSeed = randomMapSeed(lastDemoSeed.current);
    lastDemoSeed.current = demoSeed;
    setMatch(
      trial(
        Array.from({ length: seats }, (_, i) => contestantTanks[(i + n) % contestantTanks.length]),
        demoSeed,
        "demo",
        mode,
      ),
    );
  }, []);
  async function refresh() {
    const id = ++lastRequest.current;
    setListStatus("loading");
    try {
      const data = await request<Board>("list");
      if (lastRequest.current === id) {
        setBoard(data);
        setListStatus("ready");
      }
    } catch (e) {
      if (lastRequest.current === id) {
        setListStatus("failed");
        throw e;
      }
    }
  }
  function remember(v: string, persist = saveHere, linked = false) {
    // Linked tanks are restored via the account. Their CLI key stays in memory
    // for backup only, so signing out elsewhere can't leave a usable key here.
    setKey(v);
    const guestKey = linked ? "" : v;
    setStorage("memory");
    try {
      if (guestKey) {
        sessionStorage.setItem(sessionName, guestKey);
        setStorage("tab");
      } else sessionStorage.removeItem(sessionName);
    } catch {}
    try {
      if (guestKey && persist) {
        localStorage.setItem(sessionName, guestKey);
        setStorage("browser");
      } else localStorage.removeItem(sessionName);
    } catch {}
  }
  function loadMine(
    v: string, data: Mine, persist = saveHere,
    linked = !v || owned.some((x) => x.id === data.tank.id),
  ) {
    if (practicePlan.current) nextDemo();
    setPrevious(null);
    setTraining(null);
    setReview(null);
    setAnswers({});
    setPrior(null);
    remember(v, persist, linked);
    try {
      if (linked) localStorage.setItem("tanks.last", data.tank.id);
      else localStorage.removeItem("tanks.last");
    } catch {}
    setMineOnly(false);
    setFocus([]);
    setMy(data);
    setName(data.tank.name);
    setRaw(pretty(data.strategy));
    setSecret("");
    setShowKey(false);
  }
  function act<T>(path: string, body?: unknown) {
    const challengeInfo = path === "challenge" && my ? {
      tankId: my.tank.id, version: my.tank.version, onRetry: () => setReconnecting(true),
    } : undefined;
    if (key && my) return request<T>(path, body, key, undefined, undefined, challengeInfo);
    if (my && !session) throw new Error(t("请重新连接坦克。", "Reconnect your tank."));
    return request<T>(path, body, undefined, session?.access_token, my?.tank.id, challengeInfo);
  }
  function resetTankView() {
    if (practicePlan.current) nextDemo();
    setPrevious(null);
    setTraining(null);
    setReview(null);
    setAnswers({});
    setPrior(null);
    setKey("");
    setSecret("");
    setMy(null);
    setChoosing(false);
    setName("");
    setShowKey(false);
    setRaw(pretty(initialStrategy));
    setManual(false);
    setEditing(false);
    setMineOnly(false);
    setFocus([]);
  }
  function startNewTank() {
    if (!my || !restored || pending) return;
    resetTankView();
    setPrevious({ mine: my, key, bound, raw, prior, manual, editing, classic, count, seed, opponent });
    setClassic(false);
    setCount(2);
    setOpponent(bots[0].tank.id);
    setSeed("");
    setError("");
    setNotice("");
  }
  function cancelNewTank() {
    if (!previous || pending) return;
    if (practicePlan.current) nextDemo();
    setMy(previous.mine);
    setName(previous.mine.tank.name);
    setKey(previous.key);
    setRaw(previous.raw);
    setPrior(previous.prior);
    setManual(previous.manual);
    setEditing(previous.editing);
    setClassic(previous.classic);
    setCount(previous.count);
    setSeed(previous.seed);
    setOpponent(previous.opponent);
    setPrevious(null);
    setError("");
    setNotice("");
  }
  function forget() {
    remember("");
    resetTankView();
    try {
      localStorage.removeItem("tanks.last");
    } catch {}
  }
  async function takeSeat(id: string, token = session?.access_token) {
    if (!token) return;
    const data = await request<Mine>("mine", undefined, undefined, token, id);
    loadMine("", data, false);
  }
  function saveDraft() {
    if (!my && raw.length <= maxStrategyBytes && (name || raw !== pretty(initialStrategy)))
      sessionStorage.setItem("tanks.draft", JSON.stringify({ name, raw }));
    else sessionStorage.removeItem("tanks.draft");
  }
  function restoreTank(credential: string, data: Mine) {
    if (my && draftChanged && !confirm(t("连接另一辆车会替换当前草稿，继续？", "Replace the current draft with another tank?"))) return;
    loadMine(credential, data);
  }
  async function bind() {
    if (!session || !my || !key) return;
    const { tank } = await request<{ tank: Tank }>("bind", {}, key, session.access_token);
    setOwned((old) => [tank, ...old.filter((x) => x.id !== tank.id)]);
    remember(key, false, true);
    try {
      localStorage.setItem("tanks.last", tank.id);
    } catch {}
    setNotice(t("已认领「" + tank.name + "」，原有战绩已保留。", "Claimed " + tank.name + ". Your record is unchanged."));
  }
  async function renew() {
    if (
      !my ||
      !session ||
      !confirm(
        t(
          "重置后旧备份和使用旧密钥的 CLI 将失效。继续重置？",
          "Old backups and CLI credentials will stop working. Reset key?",
        ),
      )
    )
      return;
    const r = await request<{ key: string }>(
      "recover",
      { tankId: my.tank.id },
      undefined,
      session.access_token,
    );
    remember(r.key, false, true);
    setShowKey(true);
    setNotice(t("已重置，请重新备份", "Key reset. Save a new backup."));
  }
  function navigate(to: Pane, current = choosing ? null : match, invited = "") {
    if (to !== "garage" || invited) setReturnToParty(false);
    setTraining(null);
    setReview(null);
    setInviteId(invited);
    const query = invited ? (to === "garage" ? "?tab=garage&invite=" : "?invite=") + invited
      : to !== "watch" ? "?tab=" + to : current?.id.startsWith("m_") ? "?match=" + current.id
      : pinned(current);
    window.history.replaceState(null, "", location.pathname + query);
    setSuffix(query);
    setPane(to);
    setError("");
    setNotice("");
    setFocus([]);
    setShowKey(false);
    if (to === "lobby") {
      refresh().catch((e) => setError(e.message));
      if (my && (key || session))
        act<Mine>("mine")
          .then((info) => setMy((prev) => (prev?.tank.id === info.tank.id ? info : prev)))
          .catch((e) => setError(e.message));
    }
    window.scrollTo(0, 0);
  }
  function invite(id: string) {
    navigate("invite", null, id);
  }
  function prepareMatch() {
    navigate("watch", null);
    setChoosing(true);
    // Built-in opponents remain usable even when the public list is unavailable.
    void refresh().catch(() => {});
  }
  function chooseOpponents(cars: Tank[]) {
    if (pending) return;
    setFocus(cars);
    setError("");
  }
  function toggleOpponent(car: Tank) {
    if (pending || car.id === my?.tank.id) return;
    setFocus((old) => old.some((x) => x.id === car.id)
      ? old.filter((x) => x.id !== car.id)
      : old.length < maxRivals ? [...old, car] : old);
    setError("");
  }
  function saveTankKey(tank: Tank, credential: string) {
    download(
      tank.id + ".private.json",
      JSON.stringify({ server: location.origin, tank: tank.name, key: credential }),
    );
  }
  function backup() {
    if (key && my) saveTankKey(my.tank, key);
  }
  function play(m: WatchMatch) {
    if (match !== m) setAnswers({});
    if (m.id !== "practice" && m.id !== "stylePractice") practicePlan.current = "";
    setChoosing(false);
    setMatch(m);
    navigate("watch", m);
  }
  async function run(fn: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("操作失败", "Request failed"));
    } finally {
      busy.current = false;
      setReconnecting(false);
      setPending(false);
    }
  }
  useEffect(() => {
    let live = true;
    originSet(location.origin);
    setSuffix(location.search + location.hash);
    try {
      lightSet(localStorage.getItem("tokrace.spectate.theme") === "light");
    } catch {}
    const params = new URLSearchParams(location.search);
    const tab = params.get("tab");
    const invitation = params.get("invite");
    if (invitation !== null) {
      if (/^t_[0-9a-f]{24}$/.test(invitation)) {
        setInviteId(invitation);
        setPane(tab === "garage" ? "garage" : "invite");
      } else {
        setPane("leaderboard");
        setError(t("邀请链接无效", "Invalid invitation"));
      }
    } else if (tab === "start") {
      const map = params.get("seed") ?? "";
      const kind = params.get("kind");
      if (kind === "friends" && params.has("players")) {
        setParty({ cars: [], restore: params.get("players")!.split(",", maxPlayers + 1) });
      }
      setOptions({
        ...defaultOptions,
        kind: kind === "friends" || kind === "watch" || kind === "strategy" ? kind : "drive",
        mode: params.get("mode") === "frenzy" ? "frenzy" : "classic",
        map: /^\d{1,10}$/.test(map) && Number(map) <= 2147483647 ? map : defaultOptions.map,
      });
      setPane("start");
    } else if (tab === "garage" || tab === "lobby" || tab === "play" || tab === "cli" || tab === "leaderboard") setPane(tab);
    const id = invitation === null && params.get("match");
    if (id) {
      if (/^m_[0-9a-f]{24}$/.test(id))
        request<Match>("replay/" + id)
          .then((m) => {
            if (live) setMatch(m);
          })
          .catch((e) => {
            if (live) setError(e.message);
          });
      else setError(t("无效比赛编号", "Invalid replay ID"));
    } else if (invitation === null && (tab === "styles" || tab === "tryouts" || tab === "lineup")) {
      const value = params.get("seed") ?? "";
      const map = /^\d{1,10}$/.test(value) && Number(value) <= 2147483647 ? Number(value) : tab === "styles" ? openingMap : showcaseMap;
      const mode = params.get("mode") === "frenzy" ? "frenzy" : "classic";
      setMatch(tab === "styles" ? styleTrial(map, en, mode) : comparison(map, tab === "tryouts", mode));
    } else {
      demoSeq.current = 0;
      nextDemo();
    }
    let last = "",
      persist = true;
    try {
      last = localStorage.getItem("tanks.last") || "";
      persist = localStorage.getItem("tanks.remember") !== "no";
      setSaveHere(persist);
    } catch {}
    if (params.get("login") === "failed")
      setError(en ? "Sign-in was not completed." : "登录未完成，仍可试赛或用坦克凭证找回游客坦克。");
    const client = tanksAuth();
    let activeUser: string | null | undefined;
    let generation = 0;
    async function restore(current: Session | null, start: number) {
      let k = "";
      try { k = sessionStorage.getItem(sessionName) || localStorage.getItem(sessionName) || ""; } catch {}
      const active = () => live && start === generation;
      let draft: {name: string; raw: string} | null = null;
      if (params.has("login")) {
        try {
          draft = JSON.parse(sessionStorage.getItem("tanks.draft") || "null");
          sessionStorage.removeItem("tanks.draft");
        } catch {}
      }
      let cars: Tank[] = [];
      if (current) {
        try {
          cars = (await request<{ tanks: Tank[] }>("account", undefined, undefined, current.access_token)).tanks;
          if (active()) setOwned(cars);
        } catch (e) {
          if (active()) setError((e as Error).message);
        }
      }
      if (!active()) return;
      if (k) {
        try {
          const data = await request<Mine>("mine", undefined, k);
          if (active()) loadMine(k, data, persist, cars.some((x) => x.id === data.tank.id));
          return;
        } catch (e) {
          if (active() && !cars.length) setError((e as Error).message);
        }
      }
      if (!active()) return;
      if (draft && typeof draft.raw === "string" && typeof draft.name === "string") {
        setName(draft.name);
        setRaw(draft.raw);
      } else if (cars.length && current) {
        const car = cars.find((c) => c.id === last) || cars[0];
        const data = await request<Mine>("mine", undefined, undefined, current.access_token, car.id);
        if (active()) loadMine("", data, false);
      }
    }
    function updateSession(current: Session | null) {
      if (!live) return;
      if (current?.user.is_anonymous) current = null;
      const id = current?.user.id ?? null;
      setSession(current);
      if (id === activeUser) return;
      if (activeUser) {
        // Account changes invalidate private reads but leave unlinked guest keys alone.
        resetTankView();
        last = "";
      }
      activeUser = id;
      setOwned([]);
      const start = ++generation;
      setRestored(false);
      restore(current, start).catch((e) => {
        if (live && start === generation) setError(e.message);
      }).finally(() => { if (live && start === generation) setRestored(true); });
    }
    const sub = client?.auth.onAuthStateChange((_event, s) => updateSession(s)).data.subscription;
    if (!client) updateSession(null);
    if (tab === "lobby")
      refresh().catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
      sub?.unsubscribe();
    };
  }, [nextDemo, en]);
  const bound = !!my && owned.some((x) => x.id === my.tank.id);
  const previousGuest = previous && !previous.bound && previous.key ? previous : null;

  useEffect(() => {
    if (!notice) return;
    const tm = setTimeout(() => setNotice(""), 3400);
    return () => clearTimeout(tm);
  }, [notice]);
  function theme(v: boolean) {
    lightSet(v);
    try {
      localStorage.setItem("tokrace.spectate.theme", v ? "light" : "dark");
    } catch {}
  }
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(t("已复制", "Copied"));
    } catch {
      setError(
        t("浏览器未允许复制，请在页面手动选择文本。", "Copy unavailable. Please select the text manually."),
      );
    }
  }
  let strategy: Strategy | undefined,
    problem = "";
  try {
    strategy = parseStrategy(raw);
  } catch (e) {
    problem = (e as Error).message;
  }
  const change = (fields: Partial<Strategy>) => {
    if (strategy) setRaw(pretty({ ...strategy, ...fields }));
  };
  function useMovement(index: number) {
    if (!strategy || pending || !restored) return;
    change(movementPresets[index]);
    setManual(false);
    setEditing(true);
    navigate("garage");
    setNotice(t("已更新草稿的移动偏好，原有条件规则仍生效。", "Draft preferences updated. Existing conditional rules still apply."));
    requestAnimationFrame(() => document.getElementById("movement-editor")?.scrollIntoView({block: "center"}));
  }
  const activeTemplate = strategy ? templateIndex.get(pretty(strategy)) : undefined;
  const trialLabel = classic
    ? t(`挑战 ${contestantTanks.length} 个模型`, `Play all ${contestantTanks.length} models`)
    : t("六车试赛", "Try six");
  function applyTemplate(entry: typeof templates[number]) {
    setRaw(pretty(entry.strategy));
    setManual(false);
    setError("");
    // When selecting a bot as our own draft, start with a different sparring partner.
    if (entry.tank.id === opponent) {
      setOpponent(bots[(bots.findIndex(b => b.tank.id === opponent) + 1) % bots.length].tank.id);
    }
  }
  const draftChanged = !!my && (!strategy || pretty(strategy) !== pretty(my.strategy));
  const lineup = practiceLineup(bots.findIndex((b) => b.tank.id === opponent), count);
  function setupGame(next: MatchOptions) {
    setOptions(next);
    navigate("start");
  }
  function partySetup(current: Match) {
    setParty({ cars: [], restore: current.players.map(p => p.id),
      join: current.id !== "scrimmage" && current.players.some(p => p.id === my?.tank.id) });
    setupGame({ ...options, kind: "friends", map: String(current.seed), mode: current.games[0].mode ?? "classic" });
  }
  function backToParty(tank = my?.tank) {
    if (tank) setParty(previous => ({ ...previous, cars: previous.cars.filter(c => c.id !== tank.id), join: true }));
    setupGame({ ...options, kind: "friends" });
  }
  async function startParty(players: Tank[], joined: boolean, seed: number) {
    const ids = players.map(p => p.id);
    const mode = options.mode;
    if (joined && (!my || ids[0] !== my.tank.id)) return;
    const game = joined
      ? await act<Match>("challenge", { opponentIds: ids.slice(1), friendly: true, seed, mode })
      : await request<Match>("scrimmage", { tankIds: ids, seed, mode });
    setLastMap(seed);
    play(game);
  }
  function startLocal(rivals: typeof bots, map: number, guest: string) {
    const { kind, mode, ids } = options;
    const seats = rivals.length + (kind === "watch" ? 0 : 1);
    if (pending || seats < 2 || seats > maxPlayers) return;
    setLastMap(map);
    if (kind === "drive") {
      setHumanLaunch({ rivals, seed: map, mode });
      navigate("play");
      return;
    }
    const trio = ids.join() === defaultOptions.ids.join();
    if (kind === "watch") {
      if (trio) play(styleTrial(map, en, mode));
      else if (ids.join() === demoTanks.map(e => e.tank.id).join()) play(comparison(map, false, mode));
      else play(trial(rivals, map, "exhibition", mode));
      return;
    }
    if (!strategy || !restored) return;
    if (trio) return joinStyles(map, mode);
    const tank = { ...bots[0].tank, id: "guest", name: guest, bot: false, version: 0 };
    practicePlan.current = pretty(strategy);
    setLastPracticeSeed(map);
    play(trial([{ tank, strategy }, ...rivals], map, "practice", mode));
  }
  function practiceMap() {
    if (seed !== "" && (!/^\d+$/.test(seed) || Number(seed) > 2147483647)) {
      setError(t("地图种子应为 0 至 2147483647 的整数", "Use an integer seed from 0 to 2147483647"));
      return;
    }
    return seed === "" ? randomMapSeed(lastPracticeSeed) : Number(seed);
  }
  function joinStyles(map: number | undefined, mode: GameMode) {
    if (!restored || pending || map === undefined) return;
    if (!strategy) {
      navigate("garage");
      setError(t("请先修正策略草稿，再挑战三辆车。", "Fix your draft before taking on the three tanks."));
      return;
    }
    practicePlan.current = pretty(strategy);
    setLastPracticeSeed(map);
    play(styleTrial(map, en, mode, { name: name.trim() || t("我的坦克", "My tank"), strategy }));
  }
  function test(entry?: typeof templates[number]) {
    const plan = entry?.strategy ?? strategy;
    if (!plan) return;
    const practiceSeed = practiceMap();
    if (practiceSeed === undefined) return;
    const rivals = entry ? contestantTanks.filter(b => b.tank.id !== entry.tank.id) : lineup;
    const templateName = (entry ?? activeTemplate)?.tank.name;
    const mirror = templateName && rivals.some(b => b.tank.name === templateName);
    const guest = {
      ...bots[0].tank,
      id: "guest",
      bot: false,
      name: name.trim() || (mirror ? t("我的 ", "My ") + templateName : templateName) || t("我的坦克", "My tank"),
      version: 0,
    };
    if (entry) setCount(rivals.length + 1);
    practicePlan.current = pretty(parseStrategy(pretty(plan)));
    setLastPracticeSeed(practiceSeed);
    play(trial([{ tank: guest, strategy: plan }, ...rivals], practiceSeed, "practice", practiceMode));
  }
  // Only connect a replay to an evolution if the actual entry is still
  // selected. Other seats and older versions get anonymous reviews.
  const reviewSeat = match?.id === "practice" ? 0 : match?.players.findIndex(p => p.id === my?.tank.id) ?? -1;
  const matchesDraft = !!strategy && practicePlan.current === pretty(strategy);
  const canEvolveSeat = !frenzy && match && strategy && reviewSeat >= 0 && (match.id === "practice"
    ? matchesDraft
    : !draftChanged && match.players[reviewSeat].version === my?.tank.version);
  const recentGames: MatchSummary[] = [];
  if (training && pane === "garage" && !training.candidate) {
    if (!frenzy && match && (match.id === "practice" || reviewSeat >= 0)) recentGames.push(match);
    for (const item of my?.matches ?? []) {
      if (item.id !== match?.id) recentGames.push(item);
    }
  }
  function reviewRecent(id: string) {
    if (!recentGames.some(m => m.id === id)) return;
    run(async () => {
      const replay = match?.id === id ? match : await request<Match>("replay/" + id);
      play(replay);
      setReview({ leg: 0, scroll: 0 });
    });
  }
  function openReview(leg: number) {
    setReview(prev => prev ?? { leg, scroll: training?.scroll ?? window.scrollY });
    setTraining(null);
    window.scrollTo(0, 0);
  }
  function beginTraining(players: number, candidate?: Strategy, leg?: number, feedback?: GameFocus) {
    if (pending || !strategy) return;
    setError("");
    setNotice("");
    // A replay contains public results only. Always train the owner's current
    // strategy or their local draft, never a spectator's copy of another car.
    const replay = leg !== undefined && canEvolveSeat ? match : undefined;
    const race = replay && summarizeRace(replay, draftChanged ? undefined : my?.tank, matchesDraft);
    const selected = race && replay && leg !== undefined
      ? { game: leg + 1, report: reviewGame(replay.games[leg], reviewSeat), advice: feedback?.advice }
      : undefined;
    const inferredMode: GameMode =
      leg !== undefined ? matchMode : practiceMode;
    const inferredRoster: OpponentRoster =
      leg !== undefined && (match?.id === "styles" || match?.id === "stylePractice")
        ? "styles"
        : leg !== undefined && (match?.id === "lineup" || match?.id === "tryouts")
          ? "models"
          : "bots";
    setTraining({
      race, leg, focus: selected, candidate, strategy, players, trainingSeed: randomMapSeed(null),
      name: name.trim() || activeTemplate?.tank.name || t("我的坦克", "My tank"),
      tankId: my?.tank.id, version: draftChanged ? undefined : my?.tank.version,
      mode: inferredMode, roster: inferredRoster,
      scroll: window.scrollY,
    });
    window.scrollTo(0, 0);
  }
  function closeTraining() {
    if (pending) return;
    const y = training?.scroll ?? 0;
    setTraining(null);
    setError("");
    requestAnimationFrame(() => window.scrollTo(0, y));
  }
  async function applyTraining(proposal: Strategy, draftOnly = false) {
    if (!training || training.tankId !== my?.tank.id || !strategy ||
        pretty(strategy) !== pretty(training.strategy) ||
        (training.version !== undefined && training.version !== my?.tank.version))
      throw new Error(t("策略已变，请重新开始。", "The strategy changed. Start again."));
    const updated = parseStrategy(pretty(proposal));
    if (pretty(updated) === pretty(training.strategy)) return closeTraining();
    if (draftOnly || !my || training.version === undefined) {
      setRaw(pretty(updated));
      setPrior({ id: my?.tank.id || "", version: my?.tank.version || 0, strategy: training.strategy });
      navigate("garage");
      setNotice(
        my
          ? t(`已将进化新版放入草稿（线上仍为 v${my.tank.version}）。可先「试一场」，满意再点「提交新版本」。`, `Loaded into your draft (live entry is still v${my.tank.version}). Try a match, then submit when ready.`)
          : t("已将进化新版放入草稿。填好坦克名并点「提交参赛」后才会正式上榜。", "Loaded into your draft. Enter a tank name and submit to join public matches."),
      );
      return;
    }
    await submit(pretty(updated));
    setPrior({ id: my.tank.id, version: my.tank.version + 1, strategy: training.strategy });
    setNotice(t(`已直接发布为 v${my.tank.version + 1} 并生效，无需再点提交。可在「我的坦克」找回原策略。`, `Published directly as v${my.tank.version + 1}. Restore the original from Garage anytime.`));
  }
  async function submit(value = raw) {
    const creating = !my;
    if (creating && previousGuest) saveTankKey(previousGuest.mine.tank, previousGuest.key);
    const r = await act<{ tank: Tank; key?: string }>("submit", {
      name, strategy: value, expectedVersion: my?.tank.version,
    });
    loadMine(
      r.key || key,
      { tank: r.tank, strategy: parseStrategy(value), matches: my?.matches || [] },
      saveHere,
      !!session && (bound || creating),
    );
    if (session && (bound || creating)) {
      setOwned((old) => [r.tank, ...old.filter((x) => x.id !== r.tank.id)]);
    }
    if (inviteId) invite(inviteId);
    else if (returnToParty) backToParty(r.tank);
    else prepareMatch();
  }
  async function friendly(id: string) {
    if (!my || inviteId !== id || my.tank.id === id || owned.some(c => c.id === id)) return;
    play(await act<Match>("challenge", { opponentIds: [id], friendly: true }));
  }
  async function challenge() {
    if (!focus.length || focus.length > maxRivals || !my || focus.some((v) => v.id === my.tank.id)) return;
    play(await act<Match>("challenge", { opponentIds: focus.map((v) => v.id) }));
  }
  const tabs: [Pane, string][] = [
    ["watch", t("观战台", "Watch")],
    ["play", t("人机赛", "Vs AI")],
    ["garage", t("我的坦克", "Garage")],
    ["lobby", t("挑战大厅", "Matches")],
    ["leaderboard", t("排行榜", "Leaderboard")],
    ["cli", "CLI"],
  ];
  const activeWatch = pane === "watch";
  const storageHint = bound
    ? t("已保存到账号，登录即可找回。", "Saved to your account. Sign in to recover it.")
    : storage === "browser"
      ? t("已在本机保存。打过公开赛就能上榜，登录后可认领。", "Saved here. A public match qualifies you. Sign in to claim your tank.")
      : storage === "tab"
        ? t("仅此标签页可用。关闭前请备份密钥或绑定账号。", "This tab only. Save your key or link an account before closing.")
        : t("未保存在浏览器，请立即备份密钥。", "Not stored in this browser. Back up your key now.");
  const candidates = board.tanks.filter((x) =>
    (x.name + " " + x.id).toLowerCase().includes(filter.toLowerCase().trim()),
  );
  const matches = mineOnly && my ? my.matches : board.matches;
  const colors = tankColors(light);
  return (
    <main className={"tanks-app" + (light ? " pale" : "")}>
      <header className="raceNav">
        <Link className="wordmark" href={en ? "/en/tanks" : "/tanks"}>
          <i />
          TOKRACE <span>{projectName}</span>
        </Link>
        <nav>
          <button type="button" className="newMatch" aria-label={t("新建比赛", "New match")}
            aria-current={pane === "start" ? "page" : undefined}
            onClick={() => {
              if (activeWatch && !choosing && match) setLastMap(match.seed);
              navigate("start");
            }}>
            <svg viewBox="0 0 12 14" width="11" height="13" fill="currentColor" aria-hidden="true">
              <path d="M1 1.6a1 1 0 0 1 1.52-.85l9 5.4a1 1 0 0 1 0 1.7l-9 5.4A1 1 0 0 1 1 12.4Z" />
            </svg>
            <span>{t("新建比赛", "New match")}</span><b>{t("开赛", "Play")}</b>
          </button>
          {tabs.map(([id, label]) => (
            <button key={id} aria-current={pane === id ? "page" : undefined} onClick={() => {
              if (id === "play" && pane !== "play") setHumanLaunch(undefined);
              navigate(id);
            }}>
              {label}
            </button>
          ))}
        </nav>
        <div className="raceAccount">
          <a className="tankSource" href={sourceRepository} target="_blank" rel="noopener noreferrer"
            title={t(`在 GitHub 查看 ${projectName} 源码`, `View ${projectName} on GitHub`)}>
            GitHub <span aria-hidden="true">↗</span>
          </a>
          <Language suffix={suffix} />
          <div className="palette">
            {[false, true].map((v) => (
              <button key={String(v)} aria-pressed={light === v} onClick={() => theme(v)}>
                {v ? t("白底", "White") : t("黑底", "Black")}
              </button>
            ))}
          </div>
          <AccountChip beforeRedirect={saveDraft} />
        </div>
      </header>
      {reconnecting && (
        <div className="feedback" role="status">
          {t("正在重连，不会重复创建比赛", "Reconnecting. This match won’t be created twice.")}
        </div>
      )}
      {!reconnecting && (notice || error) && (
        <div className={error ? "feedback failure" : "feedback"} role={error ? "alert" : "status"}>
          {error || notice}
          <button
            aria-label={t("关闭", "Dismiss")}
            onClick={() => {
              setError("");
              setNotice("");
            }}
          >
            ×
          </button>
        </div>
      )}
      {pane === "start" && <NewMatch en={en} light={light} value={options} change={setOptions}
        lastMap={lastMap ?? lastPracticeSeed ?? undefined} randomSeed={randomMapSeed}
        draftName={name.trim() || t("我的坦克", "My tank")}
        draftLabel={activeTemplate?.tank.name || t("自定义策略", "Custom strategy")}
        invalidDraft={!strategy} mine={my?.tank} owned={owned} draftChanged={draftChanged}
        busy={pending || (!restored && (options.kind === "strategy" || options.kind === "friends"))}
        party={party} changeParty={setParty} startParty={(players, joined, seed) => run(() => startParty(players, joined, seed))}
        openGarage={() => { setReturnToParty(options.kind === "friends"); navigate("garage"); }}
        ranked={() => my ? prepareMatch() : navigate("garage")}
        start={startLocal} />}
      {pane === "play" && <HumanPlay en={en} light={light} randomSeed={randomMapSeed} launch={humanLaunch}
        onSetup={({ mode, seed, rivals }) => {
          setLastMap(seed);
          setupGame({ kind: "drive", mode, map: String(seed), ids: rivals.map(e => e.tank.id) });
        }} />}
      {pane === "leaderboard" && (
        <Leaderboard en={en} mine={my?.tank} owned={owned} pending={pending || !restored}
          invite={invite} garage={() => navigate("garage")}
          bindTank={session && key && !bound ? () => run(bind) : undefined} />
      )}
      {pane === "invite" && inviteId && (
        restored ? <Friendly key={inviteId} en={en} mine={my?.tank} owned={owned} pending={pending}
          id={inviteId} draftChanged={draftChanged} invite={invite}
          garage={() => navigate("garage", null, my?.tank.id === inviteId || owned.some(c => c.id === inviteId) ? "" : inviteId)}
          leaderboard={() => navigate("leaderboard")} start={target => run(() => friendly(target.id))} />
          : <div className="desk" role="status">{t("正在加载…", "Loading…")}</div>
      )}
      {review && match && activeWatch && (
        <div hidden={!!training}>
          <MatchReview match={match} initialLeg={review.leg} initialSeat={match.id === "stylePractice" ? 3 : Math.max(0, reviewSeat)}
            answers={answers} save={(key, answer) => setAnswers(prev => ({ ...prev, [key]: answer }))}
            ownSeat={canEvolveSeat ? reviewSeat : -1} plan={canEvolveSeat ? strategy : undefined}
            en={en} light={light} cooldowns={cooldowns}
            onBack={() => {
              setReview(null);
              requestAnimationFrame(() => window.scrollTo(0, review.scroll));
            }}
            onEvolve={focus => beginTraining(match.players.length, undefined, focus.game - 1, focus)} />
        </div>
      )}
      {training && (
        <Training
          trainingSeed={training.trainingSeed}
          race={training.race}
          focus={training.focus}
          recentGames={recentGames}
          reviewRecent={reviewRecent}
          onReview={training.leg === undefined ? undefined : () => openReview(training.leg!)}
          strategy={training.strategy}
          candidate={training.candidate}
          players={training.players}
          name={training.name}
          version={training.version}
          en={en}
          light={light}
          initialMode={training.mode}
          initialRoster={training.roster}
          pending={pending}
          onClose={closeTraining}
          onApply={(candidate) => run(() => applyTraining(candidate, false))}
          onApplyDraft={(candidate) => run(() => applyTraining(candidate, true))}
        />
      )}
      {activeWatch &&
        (choosing && my ? (
          <MatchSetup
            own={my.tank}
            board={board.tanks}
            selected={focus}
            light={light}
            en={en}
            pending={pending}
            draftChanged={draftChanged}
            status={listStatus}
            toggle={toggleOpponent}
            choose={chooseOpponents}
            start={() => run(challenge)}
            retry={() => void refresh().catch(() => {})}
            watchDemo={() => nextDemo()}
            invite={() => invite(my.tank.id)}
            storageHint={storageHint}
            backup={key && !bound ? backup : undefined}
          />
        ) : match ? (
          <div hidden={!!training || !!review}>
            <Replay
              key={match.id + ":" + matchMode + (match.id === "demo" ? "" : ":" + match.seed)}
              match={match}
              onModeChange={restart ? mode => {
                if (mode !== matchMode) play(restart(mode));
              } : undefined}
              swapShow={match.id === "demo" ? () => play(styleTrial(openingMap, en, matchMode))
                : match.id === "stylePractice" ? () => play(styleTrial(match.seed, en, matchMode))
                : pinned(match) ? () => {
                demoSeq.current = 0;
                nextDemo(matchMode);
                navigate("watch", null);
              } : undefined}
              nextStyle={restart && (pinned(match) || match.id === "stylePractice") ? () => {
                const map = randomMapSeed(match.seed);
                if (match.id === "stylePractice") setLastPracticeSeed(map);
                play(restart(matchMode, map));
              } : undefined}
              compareLineup={() => play(comparison(match.seed, match.id !== "tryouts", matchMode))}
              joinStyles={match.id === "styles" && restored && !pending ? () => joinStyles(match.seed, matchMode) : undefined}
              useStyle={(match.id === "styles" || match.id === "stylePractice") && strategy && restored && !pending ? useMovement : undefined}
              cooldowns={cooldowns}
              light={light}
              en={en}
              share={() => copy(location.origin + location.pathname + (match.id === "scrimmage"
                ? lineupQuery(match.players.map(p => p.id), match.seed, matchMode)
                : pinned(match) || "?match=" + match.id))}
              nextDemo={() => nextDemo(matchMode)}
              training={!!training || !!review}
              onReview={frenzy ? undefined : openReview}
              onTrain={match.id !== "exhibition" && !match.party && strategy && !pending ? leg => beginTraining(match.players.length, undefined, leg) : undefined}
              trainLabel={match.id === "practice" || (my && match.players.some((v) => v.id === my.tank.id && v.version === my.tank.version) && !draftChanged)
                ? t("AI 进化", "AI evolution")
                : my && !draftChanged ? t("AI 进化我的坦克", "Evolve my tank") : t("AI 进化我的草稿", "Evolve my draft")}
            />
            <div className="actions watchLinks">
              {["practice", "stylePractice", "styles", "lineup", "exhibition"].includes(match.id) &&
                <button className="outline" onClick={() => setupGame({
                  kind: match.players.some(p => p.id === "guest") ? "strategy" : "watch",
                  ids: match.players.filter(p => p.id !== "guest").map(p => p.id),
                  mode: matchMode, map: String(match.seed),
                })}>{t("换对手或地图", "Change tanks or map")} ↗</button>}
              {match.party ? (
                <button className="primary" aria-label={t("原阵容再开", "Rematch setup")} onClick={() => partySetup(match)}>
                  {t("原阵容再开", "Rematch setup")} →
                </button>
              ) : match.friendly && my && match.players.some(p => p.id === my.tank.id) ? (
                <button className="primary" onClick={() => invite(match.players.find(p => p.id !== my.tank.id)!.id)}>
                  {t("再来一场友谊赛", "Friendly rematch")} →
                </button>
              ) : match.id === "practice" || match.id === "stylePractice" ? (
                <button className="primary" onClick={() => navigate("garage")}>
                  {t("回我的坦克修改或提交", "Edit or submit")} →
                </button>
              ) : match.id === "exhibition" ? null : (
                <button className="primary" onClick={() => my ? prepareMatch() : navigate("garage")}>
                  {my
                    ? match.id.startsWith("m_") ? t("更换对手", "Change opponents") : t("挑选对手", "Find opponents")
                    : t("提交我的策略", "Enter a strategy")} →
                </button>
              )}
              {match.id.startsWith("m_") ? (
                <a href={"/api/tanks/replay/" + match.id} download={match.id + ".json"}>
                  {t("下载回放", "Download replay")}
                </a>
              ) : match.party ? null : (
                <button onClick={() => navigate("cli")}>{t("用 CLI 参赛", "Use the CLI")}</button>
              )}
              {["demo", "lineup", "tryouts"].includes(match.id) && <ShowcaseRecord en={en} />}
              {!!pinned(match) && <button onClick={() => copy(location.origin + location.pathname + pinned(match))}>
                {t("复制同图链接", "Copy map link")}
              </button>}
              <details>
                <summary>{t("比赛规则", "Rules")}</summary>
                <p><b>{t("发射与弹槽", "Shots and slots")}</b><br />{frenzy ? modeSummary(en, match.players.length) : firingRules(en)}</p>
                <p><b>{t("胜负与换边", "Scoring and starts")}</b><br />{t(
                  "2 至 " + maxPlayers + " 辆车按同一张地图轮换所有起点。子弹碰墙反弹，一发命中即出局，也可能打到自己。最后一辆存活者获胜，全灭或 60 秒后仍有多辆存活则平局。",
                  "2–" + maxPlayers + " tanks rotate through every start on one map. Shots bounce off walls. One hit is out, including self hits. The last survivor wins. No survivors or multiple survivors after 60 seconds means a draw.",
                )}</p>
              </details>
            </div>
          </div>
        ) : (
          <div className={error ? "desk" : "spectator raceLoading"}>
            {error ? (
              <button
                className="outline"
                onClick={() => {
                  setError("");
                  history.replaceState(null, "", location.pathname);
                  setSuffix("");
                  nextDemo();
                }}
              >
                {t("看模型策略赛", "Watch models")}
              </button>
            ) : (
              <>
                <span role="status">{t("正在加载比赛…", "Loading match…")}</span>
                <noscript>{t("请启用 JavaScript 观看比赛和参赛。", "Enable JavaScript to watch or play.")}</noscript>
              </>
            )}
          </div>
        ))}
      {activeWatch && !training && !review && !choosing && (
        <Overview en={en} garage={() => navigate("garage")} cli={() => navigate("cli")} />
      )}
      {pane === "garage" && !training && (
        <div className="desk garage">
          {returnToParty && <div className="friendNotice">
            <span>{t("提交后会返回朋友组局，保留已选对手、地图和模式。", "Submitting returns to your lineup with the same map and mode.")}</span>
            <button className="outline" onClick={() => backToParty()}>{t("返回朋友组局", "Back to friends")} →</button>
          </div>}
          {inviteId && <div className="friendNotice">
            <span>{my ? t("已选好坦克，可以返回友谊赛。", "Your tank is ready for the friendly.")
              : t("提交坦克后会返回这场邀请，确认后再开赛。", "Enter a tank to return to the invitation. You choose when to start.")}</span>
            <button className="outline" onClick={() => invite(inviteId)}>{t("返回友谊赛", "Back to friendly")} →</button>
            <button className="textBtn" onClick={() => navigate("garage")}>{t("退出邀请", "Leave invite")}</button>
          </div>}
          <div className="intro">
            <div>
              <div className="actions">
                <h1>{my ? my.tank.name : t("新建坦克", "New tank")}</h1>
                {my && (
                  <button type="button" className="outline" disabled={pending || !restored} onClick={startNewTank}>
                    <span aria-hidden="true">＋</span>{t("新建坦克", "New tank")}
                  </button>
                )}
              </div>
              <p>
                {my
                  ? "v" + my.tank.version + " · " + my.tank.id
                  : previous
                  ? t("为新车取名，再选一套起始策略。原车和战绩会保留。", "Choose a name and starting strategy. Your other tank and its record stay intact.")
                  : session
                  ? t("提交参赛后，新坦克会保存到当前账号。", "Your new tank will be saved to this account when you enter.")
                  : t(
                      "无需登录。完成公开赛后自动参与排名。",
                      "No sign-in required. Play a public match to rank.",
                    )}
              </p>
            </div>
            <div className="actions garageTopActions">
              {my ? (
                <>
                  <button className="outline" onClick={() => setShowKey(!showKey)}>
                    {t("备份 / 找回坦克", "Backup & key")}
                  </button>
                  {returnToParty ? <button className="primary" onClick={() => backToParty()}>
                    {t("继续组局", "Continue setup")} →
                  </button> : inviteId ? <button className="primary" onClick={() => invite(inviteId)}>
                    {t("继续应战", "Continue to friendly")} →
                  </button> : <>
                    <button className="outline" onClick={() => invite(my.tank.id)}>{t("邀请好友", "Invite a friend")}</button>
                    <button className="primary" onClick={() => prepareMatch()}>
                      {t("挑选对手", "Find opponents")} →
                    </button>
                  </>}
                </>
              ) : previous ? (
                <button type="button" className="outline" disabled={pending} onClick={cancelNewTank}>
                  {t("取消新建", "Cancel creation")}
                </button>
              ) : (
                <button className="outline" onClick={() => setShowKey(!showKey)}>
                  {t("找回游客坦克", "Restore guest tank")}
                </button>
              )}
            </div>
          </div>
          {prior && prior.id === (my?.tank.id || "") && prior.version === (my?.tank.version || 0) && (
            <div className="trainRestore">
              <span>
                {!my || draftChanged
                  ? t(
                      my
                        ? `已载入 AI 进化新版到草稿（尚未正式发布，线上仍为 v${my.tank.version}）。可先试一场，满意后点下方「提交新版本」。`
                        : "已载入 AI 进化新版到草稿（尚未参赛）。填好坦克名后点下方「提交参赛」即可正式上榜。",
                      my
                        ? `Evolved strategy loaded in draft (live entry is still v${my.tank.version}). Try a match, then submit changes when ready.`
                        : "Evolved strategy loaded in draft (not entered yet). Add a tank name and enter the arena below.",
                    )
                  : t(
                      `已直接发布为正式版 v${my.tank.version}（无需再点提交）。已保留进化前策略，刷新后清除。`,
                      `Published live as v${my.tank.version} (no extra submit needed). The previous strategy stays here until reload.`,
                    )}
              </span>
              <button className="textBtn" onClick={() => {
                setRaw(pretty(prior.strategy));
                setPrior(null);
                setNotice(t("已还原到草稿，不影响参赛版本。", "Restored to the draft. The entry is unchanged."));
              }}>{t("还原到草稿", "Restore to draft")}</button>
            </div>
          )}
          <div className="accountLine">
            {previous ? (
              <span>{previousGuest
                ? t("提交新车时会下载「" + previous.mine.tank.name + "」的密钥备份。请保管好文件，之后可用它找回原车。",
                    "Entering downloads a private key backup for " + previous.mine.tank.name + ". Keep it safe to restore that tank.")
                : t("新车会自动保存到当前账号，创建后可在「我的坦克」切换。", "The new tank will be saved to your account. Switch tanks in My Tank after entering.")}</span>
            ) : session ? (
              <>
                <span>
                  {bound ? t("已绑定", "Linked") : t("已登录", "Signed in")} ·{" "}
                  {session.user.email || "TOKRACE"}
                </span>
                {owned.length > 0 && (
                  <select
                    aria-label={t("切换我的坦克", "Switch tank")}
                    disabled={pending || !restored}
                    value={bound ? my?.tank.id : ""}
                    onChange={(e) => {
                      const id = e.target.value;
                      if (my && key && !bound && !confirm(t(
                        "切换后要用备份找回当前未绑定的坦克。已备份并继续？",
                        "You'll need the backup to recover this unlinked tank. Continue switching?",
                      ))) return;
                      if (id) run(() => takeSeat(id));
                    }}
                  >
                    {!bound && <option value="" disabled>{t("选择已有坦克", "Select an existing tank")}</option>}
                    {owned.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name} v{x.version}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  className="textBtn"
                  onClick={() =>
                    run(async () => {
                      const result = await tanksAuth()?.auth.signOut({ scope: "local" });
                      if (result?.error) throw result.error;
                    })
                  }
                >
                  {t("退出账号", "Sign out")}
                </button>
              </>
            ) : (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={saveHere}
                    onChange={(e) => {
                      const v = e.target.checked;
                      setSaveHere(v);
                      remember(key, v);
                      try {
                        localStorage.setItem("tanks.remember", v ? "yes" : "no");
                      } catch {}
                    }}
                  />{" "}
                  {t("在此浏览器记住坦克", "Remember on this browser")}
                </label>
                <small>
                  {t("未登录时建议备份坦克凭证（单车密钥），换设备或清缓存后可随时找回。", "Back up your tank key. Sign in to claim the tank or restore your backup on another device.")}
                </small>
              </>
            )}
          </div>
          {session && my && key && !bound && (
            <ClaimPrompt tank={my.tank} en={en} pending={pending || !restored} claim={() => run(bind)} />
          )}
          {showKey && (
            <section className="card keybox">
              {my && (
                <>
                  <p>
                    {t(
                      "请勿分享单车密钥。持有者能更新策略、发起挑战，还能认领未绑定的坦克。",
                      "Keep your key private. Anyone with it can update and play, or claim an unlinked tank.",
                    )}
                  </p>
                  {key && bound && (
                    <p>{t("若要使用 CLI，请在离开前备份密钥。之后可登录找回坦克并重置密钥。", "Save your CLI key before leaving. Your account can recover the tank and reset the key.")}</p>
                  )}
                  <div className="actions">
                    {key && (
                      <>
                        <button className="outline" onClick={() => copy(key)}>
                          {t("复制密钥", "Copy key")}
                        </button>
                        <button className="outline" onClick={backup}>
                          {t("备份到本机", "Save private key")}
                        </button>
                      </>
                    )}
                    {bound && (
                      <button className="outline" onClick={() => run(renew)}>
                        {t("重置 CLI 密钥", "Reset CLI key")}
                      </button>
                    )}
                    <button
                      onClick={() => {
                        if (
                          confirm(
                            t(
                              "断开此车将移除本机记忆。未绑账号的坦克需备份密钥才能找回，继续？",
                              "Backed up your key? Reconnecting will require it.",
                            ),
                          )
                        ) {
                          forget();
                        }
                      }}
                    >
                      {t("断开此车", "Disconnect")}
                    </button>
                  </div>
                </>
              )}
              {bound && <p>{t("找回另一辆游客坦克", "Restore another guest tank")}</p>}
              {(!my || bound) && (
                <form
                  className="actions"
                  onSubmit={(e) => {
                    e.preventDefault();
                    run(async () =>
                      restoreTank(secret.trim(), await request<Mine>("mine", undefined, secret.trim())),
                    );
                  }}
                >
                  <input
                    type="password"
                    aria-label={t("单车密钥", "Tank key")}
                    value={secret}
                    placeholder="tkr_…"
                    autoComplete="off"
                    onChange={(e) => setSecret(e.target.value)}
                  />
                  <button disabled={pending || !secret.trim()} className="outline">
                    {t("连接坦克", "Connect tank")}
                  </button>
                  <label className="outline upload">
                    {t("从备份文件连接", "Restore backup")}
                    <input
                      type="file"
                      accept=".json,application/json"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file) return;
                        await run(async () => {
                          const invalid = t(
                            "请选择本网站的单车密钥备份文件。",
                            "Choose a tank backup from this site.",
                          );
                          if (file.size > 4096) throw new Error(invalid);
                          let backup;
                          try {
                            backup = JSON.parse(await file.text());
                          } catch {
                            throw new Error(invalid);
                          }
                          if (
                            backup?.server !== location.origin ||
                            typeof backup.key !== "string" ||
                            !/^tkr_[\w-]{43}$/.test(backup.key)
                          )
                            throw new Error(invalid);
                          const info = await request<Mine>("mine", undefined, backup.key);
                          if (
                            typeof backup.tank !== "string" ||
                            info.tank.name.toLowerCase() !==
                              backup.tank.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase()
                          )
                            throw new Error(invalid);
                          restoreTank(backup.key, info);
                        });
                      }}
                    />
                  </label>
                </form>
              )}
            </section>
          )}
          <section className="garageControls">
            <div className="garageFields">
              <div className="currentTactic">
                <PixelAvatar seed={my?.tank.id || activeTemplate?.tank.id || "guest"} size={44} />
                <div>
                  <small>{my && !draftChanged ? t("当前版本", "Current entry") : t("当前草稿", "Draft")}</small>
                  <h2>{activeTemplate?.tank.name || t("自定义策略", "Custom strategy")}</h2>
                </div>
              </div>
              <label>
                {t("坦克名", "Tank name")}
                <input disabled={!!my || pending} maxLength={24} placeholder={t("提交参赛时必填", "Required to enter")}
                  value={name} onChange={e => setName(e.target.value)} />
              </label>
              <label>
                {t("参赛车数", "Tank count")}
                <select value={count} aria-label={t("参赛车数", "Tank count")} onChange={e => setCount(Number(e.target.value))}>
                  {Array.from({ length: Math.min(bots.length, maxRivals) }, (_, i) => i + 2).map(n =>
                    <option key={n} value={n}>{n}{t(" 车", " tanks")}</option>)}
                </select>
              </label>
            </div>
            <GameModePicker en={en} value={practiceMode} onChange={setPracticeMode} count={count} />
            <button type="button" className="textBtn" onClick={() => setupGame({
              kind: "strategy", mode: practiceMode, ids: lineup.map(e => e.tank.id), map: seed || String(lastPracticeSeed ?? openingMap),
            })}>{t("自选对手和地图", "Choose opponents and map")} ↗</button>
            <div className="garageActions">
              <button type="button" className="outline" disabled={!strategy || pending} onClick={() => test()}>
                {t("试一场", "Try a match")}
              </button>
              <button type="button" className={my && draftChanged ? "outline" : "primary"} disabled={!strategy || pending} onClick={() => beginTraining(count)}>
                {t("AI 进化", "AI evolution")}
              </button>
              <button type="button" className={my && draftChanged ? "primary" : "outline"} disabled={!strategy || !name.trim() || pending || !restored || (!!my && !draftChanged)}
                onClick={() => run(submit)}>
                {my ? t("提交新版本", "Submit changes")
                  : previousGuest ? t("备份原车并提交", "Back up & enter")
                  : t("提交参赛", "Enter arena")}
              </button>
            </div>
            <p>{my
              ? draftChanged
                ? t(`当前为本地草稿（线上仍为 v${my.tank.version}）。点高亮的「提交新版本」后，下一场公开赛与好友赛才会使用新版。`, `You have an unsubmitted draft (live is v${my.tank.version}). Click "Submit changes" to publish it for future matches.`)
                : t(`线上 v${my.tank.version} 已生效（无需重复提交）。修改策略或「AI 进化」后可提交新版本；试赛不计分。`, `Live v${my.tank.version} is up to date. Edit your strategy or run AI evolution to submit a new version.`)
              : !name.trim()
                ? t("还差一步：在上方填写「坦克名」后，即可点「提交参赛」正式上榜（试赛和 AI 进化不需要填名）。", "Almost ready: enter a tank name above to unlock \"Enter arena\" (practice & AI evolution need no name).")
                : t("试赛不计战绩。点「提交参赛」后公开车名、版本、战绩和回放，策略保密。", "Practice is unranked. Entering makes your name, version, record and replays public. Your strategy stays private.")
                  + (session ? t("上榜会展示打码邮箱。", " The leaderboard shows your masked email.") : "")}</p>
          </section>
          <div className="seg templatePicker" role="group" aria-label={t("选择策略来源", "Strategy source")}>
            <button aria-pressed={!classic} onClick={() => setClassic(false)}>
              {t("模型策略", "Models")} · {contestantTanks.length}
            </button>
            <button aria-pressed={classic} onClick={() => setClassic(true)}>
              {t("经典预设", "Presets")} · {classicTanks.length}
            </button>
          </div>
          <p>{classic
            ? t("这 8 套是固定规则，未经模型训练。点车名套用，或挑战全部模型选手。", "These bots use fixed rules and have not been trained by a model. Pick a name to use its strategy or race it against all model contestants.")
            : t("包含 5 个往期复测模型策略，以及新增的 Gemini 4 Neon 参赛策略。点模型名即可套用或直接试赛。", "Includes the 5 benchmarked models plus Gemini 4 Neon. Select a model to use or test its strategy.")}</p>
          <div className={classic ? "examples" : "examples modelExamples"}>
            {(classic ? classicTanks : contestantTanks).map(entry => {
              const { tank, style } = entry;
              const picked = activeTemplate === entry;
              return (
                <div key={tank.id} data-wide={tank.name.length > 14 || undefined}
                  className={picked ? "example picked" : "example"}>
                  <button onClick={() => applyTemplate(entry)}
                    title={t("套用策略模板", "Apply template")} aria-pressed={picked}>
                    <strong>{tank.name}{picked && " ✓"}</strong>
                    <span>{en ? style.en : style.zh}</span>
                  </button>
                  <button className="textBtn"
                    aria-label={tank.name + " " + (classic ? trialLabel : t("六车试赛", "six-way trial"))}
                    onClick={() => {
                      applyTemplate(entry);
                      test(entry);
                    }}>
                    {trialLabel} →
                  </button>
                </div>
              );
            })}
          </div>
          <div className="garageGrid">
            <section className="card">
              <h2>{t("自定义策略", "Custom strategy")}</h2>
              <details className="setupOptions" open={editing || !!problem}
                onToggle={e => setEditing(e.currentTarget.open)}>
                <summary>{t("手动调策略 / 导入 JSON", "Edit strategy / import JSON")}</summary>
                <div className="between">
                  <b>{t("策略编辑器", "Strategy editor")}</b>
                  <div className="seg">
                    <button aria-pressed={!manual} disabled={!!problem} onClick={() => setManual(false)}>
                      {t("表单", "Form")}
                    </button>
                    <button aria-pressed={manual} onClick={() => setManual(true)}>
                      JSON
                    </button>
                  </div>
                </div>
                <div className="actions">
                  <label className="outline upload">
                    {t("导入 JSON", "Import JSON")}
                    <input
                      type="file"
                      accept=".json,application/json"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file) return;
                        await run(async () => {
                          if (file.name.endsWith(".private.json"))
                            throw new Error(
                              t(
                                "这是坦克凭证备份，请点顶部「找回游客坦克」导入连接。",
                                "Use the key menu to restore a private backup.",
                              ),
                            );
                          if (file.size > maxStrategyBytes) throw new Error(t("最大 16 KiB", "Max 16 KiB"));
                          const value = await file.text();
                          setManual(true);
                          setRaw(unwrap(value));
                        });
                      }}
                    />
                  </label>
                  <button
                    className="outline"
                    disabled={!strategy}
                    onClick={() => download("strategy.json", pretty(strategy!))}
                  >
                    {t("导出", "Export")}
                  </button>
                  <button className="outline" onClick={() => copy(agentPrompt(en))}>
                    {t("复制给 AI 的赛题", "Copy prompt for AI")}
                  </button>
                </div>
                <p>
                  {t(
                    "复制赛题给 AI，把回复粘贴到 JSON 栏或直接导入文件。",
                    "Send the prompt to an AI. Paste its response under JSON or upload the file.",
                  )}
                </p>
                {manual || !strategy ? (
                  <>
                    <textarea
                      spellCheck={false}
                      aria-label="Strategy JSON"
                      value={raw}
                      onChange={(e) => setRaw(unwrap(e.target.value))}
                      rows={10}
                      disabled={pending}
                    />
                    <p role="status" className={problem ? "problem" : "valid"}>
                      {problem || t("格式通过", "Valid strategy")}
                    </p>
                    <details>
                      <summary>{t("条件规则和示例", "Conditions and example")}</summary>
                      <pre className="wrapCode">{agentPrompt(en)}</pre>
                    </details>
                  </>
                ) : (
                  <>
                    <MovementEditor en={en} strategy={strategy} change={change} />
                    <label className="setting">
                      {t("路线偏好", "Route")}
                      <select
                        value={strategy.route}
                        onChange={(e) => change({ route: e.target.value as Strategy["route"] })}
                      >
                        <option value="shortest">{t("优先走短路线", "Shortest")}</option>
                        <option value="fewTurns">{t("优先少转弯", "Fewer turns")}</option>
                      </select>
                    </label>
                    <label className="setting">
                      {t("遇阻改道 · 毫秒", "Reroute after · ms")}
                      <select
                        value={strategy.rerouteMs}
                        onChange={(e) => change({ rerouteMs: +e.target.value })}
                      >
                        {[...new Set([250, 500, 1000, 1500, 2000, 3000, strategy.rerouteMs])]
                          .sort((a, b) => a - b)
                          .map((n) => (
                            <option key={n}>{n}</option>
                          ))}
                      </select>
                    </label>
                    <label className="setting">
                      {t("发射时机", "When to fire")}
                      <select
                        value={strategy.shoot}
                        onChange={(e) => change({ shoot: e.target.value as Strategy["shoot"] })}
                      >
                        <option value="onSight">{t("看到对手时", "On sight")}</option>
                        <option value="always">{t("持续请求", "Always request")}</option>
                      </select>
                    </label>
                    <label className="setting">
                      {t("移动速度", "Move speed")}
                      <select
                        value={strategy.speed || "normal"}
                        onChange={(e) => change({ speed: e.target.value as Strategy["speed"] })}
                      >
                        <option value="slow">0.8 ×</option>
                        <option value="normal">1.0 ×</option>
                        <option value="fast">1.2 ×</option>
                      </select>
                    </label>
                    <label className="setting">
                      {t("躲避子弹", "Dodge")}
                      <select
                        value={strategy.dodge || "off"}
                        onChange={(e) => change({ dodge: e.target.value as Strategy["dodge"] })}
                      >
                        <option value="off">{t("保持路线", "Off")}</option>
                        <option value="brake">{t("减速避让", "Brake")}</option>
                        <option value="sidestep">{t("侧移避让", "Sidestep")}</option>
                      </select>
                    </label>
                    <label className="setting">
                      {t("多人目标", "Target")}
                      <select
                        value={strategy.target || "nearest"}
                        onChange={(e) => change({ target: e.target.value as Strategy["target"] })}
                      >
                        <option value="nearest">{t("最近的车", "Nearest")}</option>
                        <option value="visible">{t("可见的车优先", "Visible first")}</option>
                        <option value="leader">{t("本局淘汰数领先的车", "Most eliminations")}</option>
                      </select>
                    </label>
                    <label className="setting">
                      {t("换目标", "Switch targets")}
                      <select
                        aria-describedby="switch-hint"
                        value={strategy.targetStability ?? "flexible"}
                        onChange={(e) => change({ targetStability: e.target.value === "focused" ? "focused" : undefined })}
                      >
                        <option value="flexible">{t("灵活（默认）", "Flexible (default)")}</option>
                        <option value="focused">{t("专注", "Focused")}</option>
                      </select>
                    </label>
                    <p className="settingHint" id="switch-hint">
                      {strategy.targetStability === "focused"
                        ? t("多人赛中，优先级相同时，新目标至少近 15% 才切换。", "In multiplayer, switch within a priority group only for a target at least 15% closer.")
                        : t("多人赛中随时重选。选「专注」可减少来回切换。", "Reconsider every turn. Focused reduces switching in multiplayer.")}
                    </p>
                    <label className="setting">
                      {t("发射间隔", "Interval")}
                      <select
                        value={strategy.fireIntervalMs ?? 900}
                        onChange={(e) => change({ fireIntervalMs: +e.target.value })}
                      >
                        {[...new Set([900, 1200, 1500, 3000, strategy.fireIntervalMs ?? 900])]
                          .sort((a, b) => a - b)
                          .map((n) => (
                            <option key={n} value={n}>
                              {n / 1000} s
                            </option>
                          ))}
                      </select>
                    </label>
                    <button className="textBtn" onClick={() => setManual(true)}>
                      {t("条件规则", "Conditional rules")} · {strategy.rules?.length || 0}/8 ↗
                    </button>
                  </>
                )}
              </details>
            </section>
            <section className="card">
              <h2>{t("试赛设置", "Practice settings")}</h2>
              <p>{t(`与陪练试赛打 ${count} 局，每辆车从每个起点各出发一次。`, `Practice with bots runs for ${count} games. Every tank plays each start once.`)}</p>
              <button type="button" className="outline" disabled={!strategy || !restored || pending}
                onClick={() => joinStyles(practiceMap(), practiceMode)}>
                {t("挑战赤狐、蓝猫、青龟 · 4 局", "Race Fox, Cat and Turtle · 4 games")} →
              </button>
              <details className="setupOptions">
                <summary>
                  {t("选陪练和地图", "Choose bots and map")} · {seed === ""
                    ? t("每场随机", "Random each match") : t("手动指定", "Manual seed")}
                </summary>
                <label className="setting">
                  {count === 2 ? t("陪练", "Opponent") : t("首位陪练", "First bot")}
                  <select value={opponent} onChange={(e) => setOpponent(e.target.value)}>
                    {bots.map(({ tank }) => (
                      <option key={tank.id} value={tank.id}>{tank.name}</option>
                    ))}
                  </select>
                </label>
                {count > 2 && (
                  <p className="practiceLineup">{t("本场陪练", "Opponents")} · {lineup.map((b) => b.tank.name).join(" / ")}</p>
                )}
                <div className="setting">
                  <label htmlFor="practice-seed">{t("地图种子", "Map seed")}</label>
                  <div className="seedPicker">
                    <input id="practice-seed" inputMode="numeric" placeholder={t("每场随机", "Random")}
                      value={seed} onChange={(e) => setSeed(e.target.value)} />
                    {seed !== "" ? (
                      <button type="button" className="textBtn" onClick={() => setSeed("")}>
                        {t("恢复随机", "Reset")}
                      </button>
                    ) : lastPracticeSeed !== null && (
                      <button type="button" className="textBtn" onClick={() => setSeed(String(lastPracticeSeed))}>
                        {t("沿用上场", "Use last")}
                      </button>
                    )}
                    <button type="button" className="textBtn"
                      onClick={() => setSeed(String(randomMapSeed(seed === "" ? lastPracticeSeed : Number(seed))))}>
                      {t("换张地图", "Shuffle")}
                    </button>
                  </div>
                </div>
                <p className="settingHint">{t("留空时每场随机。车数相同时，填入相同种子可复现地图。",
                  "Leave blank for a random map each match. Use the same seed and tank count to replay a map.")}</p>
                <p>{t("设置只用于试赛。AI 进化使用统一的地图和陪练。", "AI evolution uses its own fixed maps and opponents.")}</p>
                {strategy && <Measure key={pretty(strategy)} strategy={strategy} en={en} />}
              </details>
              <details className="setupOptions">
                <summary>{t("用自己的 AI 训练", "Train with your AI")}</summary>
                <TrainingKit en={en} strategy={strategy} compare={(proposal) => beginTraining(count, proposal)} />
              </details>
            </section>
          </div>
        </div>
      )}
      {pane === "lobby" && (
        <div className="desk">
          <div className="intro">
            <div>
              <h1>{t("挑战大厅", "Matches")}</h1>
              <p>
                {t(
                  `排位约战 · 计入排行榜。公开赛固定使用经典模式与随机地图，选 1 至 ${maxRivals} 个对手轮换起点；自由选图、狂暴模式或朋友试玩请点「新建比赛」。`,
                  `Ranked matches · counts toward the leaderboard. Uses Classic mode on a random map with 1–${maxRivals} opponents. Choose New match for unranked custom maps or Frenzy.`,
                )}
              </p>
            </div>
            <button className="outline" disabled={pending} onClick={() => navigate("lobby")}>
              {t("刷新", "Refresh")} ↻
            </button>
          </div>
          <div className="lobbyGrid">
            <section className="card">
              <div className="between">
                <h2>{t("选择对手", "Opponents")}</h2>
                <SelectionActions options={candidates.filter((car) => car.id !== my?.tank.id)}
                  selected={focus} choose={chooseOpponents} pending={pending} en={en} />
              </div>
              <div className="rivalSearch">
                <input
                  type="search"
                  value={filter}
                  placeholder={t("搜索车名或 ID", "Name or ID")}
                  aria-label={t("搜索车名或 ID", "Name or ID")}
                  onChange={(e) => setFilter(e.target.value)}
                />
              </div>
              <div className="lobbyChoices">
                {candidates.map((car) => (
                  <div className="rival" key={car.id}>
                    <div>
                      <strong>{car.name}</strong>{" "}
                      <small>
                        v{car.version}
                        {car.bot ? t(" · 陪练", " · Bot") : null}
                      </small>
                      <button className="copyID" title={t("复制 ID", "Copy ID")} onClick={() => copy(car.id)}>
                        {car.id} ⧉
                      </button>
                    </div>
                    <span className="stats">
                      {car.wins} / {car.draws} / {car.losses}
                    </span>
                    {my?.tank.id === car.id ? (
                      <small>{t("我的", "You")}</small>
                    ) : (
                      <button
                        className="outline"
                        aria-pressed={focus.some((x) => x.id === car.id)}
                        disabled={pending || (focus.length >= maxRivals && !focus.some((x) => x.id === car.id))}
                        onClick={() => toggleOpponent(car)}
                      >
                        {focus.some((x) => x.id === car.id) ? t("取消", "Undo") : t("挑战", "Select")}
                      </button>
                    )}
                  </div>
                ))}
                {!candidates.length && <p>{t("没有匹配的坦克。", "No matching tanks.")}</p>}
              </div>
            </section>
            <div>
              <section className="card" id="duel">
                <h2>{t("公开约战", "Public match")}</h2>
                {my ? (
                  <>
                    {focus.length <= 3 ? (
                      <p className="versus">
                        {my.tank.name} v{my.tank.version}　×　
                        {focus.length
                          ? focus.map((c) => c.name + " v" + c.version).join(" × ")
                          : t("待选对手", "Choose a tank")}
                      </p>
                    ) : (
                      <>
                        <p className="versus" style={{ color: colors[0] }}>{my.tank.name} v{my.tank.version}</p>
                        <div className="duelLineup">
                          {focus.map((car, i) => (
                            <button key={car.id} onClick={() => toggleOpponent(car)} disabled={pending}
                              aria-label={t("移除 ", "Remove ") + car.name} title={car.name + " v" + car.version}>
                              <i style={{ background: colors[i + 1] }} />
                              <span>{car.name}</span> ×
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                    {draftChanged && (
                      <p className="problem">
                        {t(
                          "草稿未提交，这场使用已提交版本。",
                          "Unsaved changes. This match uses the submitted version.",
                        )}
                      </p>
                    )}
                    <button
                      className="primary"
                      disabled={pending || !focus.length}
                      onClick={() => run(challenge)}
                    >
                      {t("开始公开约战", "Start public match")}
                      {focus.length > 0 ? " · " + (focus.length + 1) + t(" 局", " games") : ""} →
                    </button>
                  </>
                ) : (
                  <>
                    <p>{t("先提交一辆坦克，或用已有密钥连接。", "Enter a tank or connect with your key.")}</p>
                    <button className="primary" onClick={() => navigate("garage")}>
                      {t("去我的坦克", "Open garage")} →
                    </button>
                  </>
                )}
              </section>
              <section className="card">
                <div className="between">
                  <h2>{t("最近比赛", "Recent matches")}</h2>
                  {my && (
                    <div className="seg">
                      <button aria-pressed={!mineOnly} onClick={() => setMineOnly(false)}>
                        {t("全部", "All")}
                      </button>
                      <button aria-pressed={mineOnly} onClick={() => setMineOnly(true)}>
                        {t("我的", "Mine")}
                      </button>
                    </div>
                  )}
                </div>
                {matches.length === 0 && (
                  <p>{t("还没有比赛，发起第一场约战吧。", "No matches yet. Start the first one.")}</p>
                )}
                {matches.map((m) => (
                  <button
                    key={m.id}
                    className="record"
                    disabled={pending}
                    onClick={() => run(async () => play(await request<Match>("replay/" + m.id)))}
                  >
                    <span className={m.players.length > 4 ? "scoreList" : undefined}>
                      {m.players.map((v, i) => (
                        <span key={v.id} title={v.name + " v" + v.version}>
                          {m.players.length > 4 ? <i style={{ background: colors[i] }} /> : i ? " · " : ""}
                          <span>{v.name}</span>
                          <b>{m.results.filter((r) => r === i).length}</b>
                        </span>
                      ))}
                    </span>
                    <small>
                      {m.party ? t("朋友组局 · 不计分 · ", "Friends · Unranked · ") : m.friendly && t("友谊赛 · 不计分 · ", "Friendly · Unranked · ")}
                      {m.players.length > 4 && m.players.length + t(" 车 · ", " tanks · ")}
                      {new Date(m.createdAt).toLocaleString(en ? "en" : "zh-CN", {
                        month: "numeric",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                        hour12: false,
                      })}
                      　{t("看回放", "Replay")} ▷
                    </small>
                  </button>
                ))}
              </section>
            </div>
          </div>
        </div>
      )}
      {pane === "cli" && <Guide en={en} origin={origin} copy={copy} />}
    </main>
  );
}
