import { createHash, randomBytes, randomInt } from "node:crypto";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gzipSync, gunzipSync } from "node:zlib";
import { simulateSeries } from "./engine.ts";
import { bots } from "./strategy.ts";
import { maxPlayers, type GameMode, type Match, type MatchSummary, type Mine, type Profile, type Strategy, type Tank } from "./types.ts";

// The app currently has @types/node 20. Only the single-host tank API needs
// node:sqlite (Node >=22.13). Resolve it at request time, never in the client.
type Bind = string | number | Uint8Array | null;
interface DB {
  exec(sql: string): void;
  prepare(sql: string): {
    get(...args: Bind[]): Record<string, Bind> | undefined;
    all(...args: Bind[]): Record<string, Bind>[];
    run(...args: Bind[]): void;
  };
  close(): void;
}

export class TankError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function directory() {
  const configured = process.env.TOKRACE_TANKS_DIR?.trim();
  if (configured) return configured;
  if (process.env.RAILWAY_VOLUME_MOUNT_PATH === "/tanks-data") return "/tanks-data";
  return process.env.NODE_ENV === "production" ? null : join(homedir(), ".tokrace-tanks", "data");
}

const schema = `
  CREATE TABLE IF NOT EXISTS tanks (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE,
    key_hash TEXT UNIQUE, version INTEGER NOT NULL,
    wins INTEGER NOT NULL DEFAULT 0, draws INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS versions (
    tank_id TEXT NOT NULL REFERENCES tanks(id), version INTEGER NOT NULL,
    strategy TEXT NOT NULL, PRIMARY KEY (tank_id, version)
  );
  CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY, a TEXT NOT NULL REFERENCES tanks(id), b TEXT NOT NULL REFERENCES tanks(id),
    summary TEXT NOT NULL, games BLOB NOT NULL, request_id TEXT, UNIQUE (a, request_id)
  );
  CREATE INDEX IF NOT EXISTS by_challenger ON matches(a);
  CREATE INDEX IF NOT EXISTS by_defender ON matches(b);
`;

function withDB<T>(fn: (db: DB) => T): T {
  const dir = directory();
  if (!dir)
    throw new TankError(503, "Submission storage is not configured. / 请先设置持久目录 TOKRACE_TANKS_DIR");
  const sqlite = process.getBuiltinModule("node:sqlite") as
    { DatabaseSync: new (path: string) => DB } | undefined;
  if (!sqlite)
    throw new TankError(503, "Server needs Node.js 22.13+ with SQLite. / 请启用 Node.js 内置 SQLite");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new sqlite.DatabaseSync(join(dir, "tanks.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");
    // Additive tables keep the v2 roster and replay format readable during rollout.
    if (db.prepare("PRAGMA user_version").get()?.user_version !== 2 ||
        db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('match_guests','tank_authors')").get()?.n !== 2) {
      transaction(db, () => {
        // A concurrent opener may already have migrated while we waited for the lock.
        const version = Number(db.prepare("PRAGMA user_version").get()?.user_version);
        if (version > 2) throw new TankError(503, "Newer database schema. / 需要更新坦克服务");
        if (version === 0) db.exec(schema);
        // Leave existing replay blobs, participant order, keys and aggregate scores untouched.
        if (version < 2) db.exec(`
          ALTER TABLE tanks ADD COLUMN owner_hash TEXT;
          CREATE INDEX by_owner ON tanks(owner_hash) WHERE owner_hash IS NOT NULL;
          ALTER TABLE matches ADD COLUMN c TEXT REFERENCES tanks(id);
          ALTER TABLE matches ADD COLUMN d TEXT REFERENCES tanks(id);
          CREATE INDEX by_third ON matches(c) WHERE c IS NOT NULL;
          CREATE INDEX by_fourth ON matches(d) WHERE d IS NOT NULL;
          PRAGMA user_version=2;
        `);
        db.exec(`
          CREATE TABLE IF NOT EXISTS match_guests (
            tank_id TEXT NOT NULL REFERENCES tanks(id),
            match_id TEXT NOT NULL REFERENCES matches(id),
            PRIMARY KEY (tank_id,match_id)
          ) WITHOUT ROWID;
          CREATE TABLE IF NOT EXISTS tank_authors (
            owner_hash TEXT PRIMARY KEY,
            masked_email TEXT NOT NULL
          ) WITHOUT ROWID;
        `);
        const insert = db.prepare("INSERT INTO tanks(id,name,name_key,version) VALUES (?,?,?,?)");
        const exists = db.prepare("SELECT 1 FROM tanks WHERE id=?");
        const taken = db.prepare("SELECT 1 FROM tanks WHERE name_key=?");
        for (const { tank } of bots) {
          if (exists.get(tank.id)) continue;
          // Never overwrite or take over a human entry with a newly added bot name.
          let name = tank.name;
          for (let n = 1; taken.get(canonical(name)); n++) name = tank.name + " AI " + n;
          insert.run(tank.id, name, canonical(name), tank.version);
        }
      });
    }
    return fn(db);
  } finally {
    db.close();
  }
}

function transaction<T>(db: DB, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const value = fn();
    db.exec("COMMIT");
    return value;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const digest = (str: string) => createHash("sha256").update(str).digest("hex");
const makeId = (prefix: string) => prefix + randomBytes(12).toString("hex");
const issueKey = () => "tkr_" + randomBytes(32).toString("base64url");
const normalize = (name: string) => name.normalize("NFKC").trim().replace(/\s+/gu, " ");
const canonical = (name: string) => normalize(name).toLowerCase();
const publicFields = "id, name, version, wins, draws, losses";

function tank(row: Record<string, Bind>): Tank {
  return {
    id: String(row.id),
    name: String(row.name),
    version: Number(row.version),
    bot: String(row.id).startsWith("bot-"),
    wins: Number(row.wins),
    draws: Number(row.draws),
    losses: Number(row.losses),
  };
}

export type VerifiedAccount = { id: string; maskedEmail: string | null };
type TankAccess = string | { account: VerifiedAccount; tankId: string };

// Only persist a public label for a verified participant. A missing verified
// address clears a previous label instead of exposing stale account details.
function syncAuthor(db: DB, account: VerifiedAccount) {
  const hash = digest(account.id);
  const current = db.prepare("SELECT masked_email FROM tank_authors WHERE owner_hash=?").get(hash);
  if ((current?.masked_email ?? null) === account.maskedEmail) return;
  if (account.maskedEmail === null) {
    db.prepare("DELETE FROM tank_authors WHERE owner_hash=?").run(hash);
  } else {
    db.prepare(`INSERT INTO tank_authors(owner_hash,masked_email) VALUES (?,?)
      ON CONFLICT(owner_hash) DO UPDATE SET masked_email=excluded.masked_email`).run(hash, account.maskedEmail);
  }
}

function own(db: DB, access: TankAccess): Tank {
  if (typeof access !== "string") {
    const row = db
      .prepare(`SELECT ${publicFields} FROM tanks WHERE id=? AND owner_hash=?`)
      .get(access.tankId, digest(access.account.id));
    if (!row) throw new TankError(404, "Tank not linked to your account. / 当前账号下没有该坦克");
    syncAuthor(db, access.account);
    return tank(row);
  }
  const row = db.prepare(`SELECT ${publicFields} FROM tanks WHERE key_hash=?`).get(digest(access));
  if (!row) throw new TankError(401, "Invalid tank key. / 坦克密钥无效");
  return tank(row);
}

function strategyOf(db: DB, t: Tank): Strategy {
  const bot = bots.find(({ tank }) => tank.id === t.id);
  if (bot) return bot.strategy;
  const row = db.prepare("SELECT strategy FROM versions WHERE tank_id=? AND version=?").get(t.id, t.version);
  if (!row) throw new TankError(503, "Missing strategy version. / 暂时无法读取策略版本");
  return JSON.parse(String(row.strategy));
}

function recent(db: DB, owner?: string): MatchSummary[] {
  const rows = owner
    ? db
        .prepare(`SELECT summary FROM matches
          WHERE a=? OR b=? OR c=? OR d=? OR id IN (SELECT match_id FROM match_guests WHERE tank_id=?)
          ORDER BY rowid DESC LIMIT 20`)
        .all(owner, owner, owner, owner, owner)
    : db.prepare(`SELECT summary FROM matches
        WHERE json_extract(summary, '$.friendly') IS NOT 1
        ORDER BY rowid DESC LIMIT 20`).all();
  return rows.map((row) => JSON.parse(String(row.summary)));
}

export function listTanks(): { tanks: Tank[]; matches: MatchSummary[] } {
  if (!directory()) return { tanks: bots.map((b) => b.tank), matches: [] };
  return withDB((db) => {
    const players = db
      .prepare(
        `SELECT ${publicFields} FROM tanks WHERE key_hash IS NOT NULL
      ORDER BY wins DESC, rowid DESC LIMIT 200`,
      )
      .all();
    const practice = db
      .prepare(`SELECT ${publicFields} FROM tanks WHERE key_hash IS NULL ORDER BY rowid`)
      .all();
    return { tanks: [...players, ...practice].map(tank), matches: recent(db) };
  });
}

// Keep the caller's seat order, even when a link refers to a missing tank.
function playerTanks(db: DB, ids: string[]): Tank[] {
  const rows = db.prepare(`SELECT ${publicFields} FROM tanks WHERE key_hash IS NOT NULL
    AND id IN (${ids.map(() => "?").join(",")})`).all(...ids);
  const found = new Map(rows.map(row => [row.id, tank(row)]));
  return ids.flatMap(id => found.get(id) ?? []);
}

export function listPlayers(query: string | string[]): { tanks: Tank[] } {
  return withDB(db => {
    if (Array.isArray(query)) return { tanks: playerTanks(db, query) };
    const term = canonical(query);
    // instr is literal, so '%' and '_' never act as wildcards. Each new
    // submission appends a version, even for tanks created a long time ago.
    const rows = db.prepare(`SELECT ${publicFields} FROM tanks WHERE key_hash IS NOT NULL
      AND (id = ? OR instr(name_key, ?) > 0)
      ORDER BY (SELECT v.rowid FROM versions v WHERE v.tank_id=tanks.id AND v.version=tanks.version) DESC
      LIMIT 50`).all(term, term);
    return { tanks: rows.map(tank) };
  });
}

const profiles = `SELECT ${publicFields}, t.owner_hash, a.masked_email
  FROM tanks t LEFT JOIN tank_authors a ON a.owner_hash=t.owner_hash
  WHERE t.key_hash IS NOT NULL`;

function profile(row: Record<string, Bind>): Profile {
  const car = tank(row);
  return {
    ...car,
    author: typeof row.masked_email === "string" ? row.masked_email : null,
    linked: row.owner_hash !== null,
    // Random per account or guest, stable across devices, retries and versions.
    avatar: digest("tokrace:tanks:avatar:" + (row.owner_hash ?? car.id)).slice(0, 16),
  };
}

export function leaderboard(): { entries: Profile[] } {
  if (!directory()) return { entries: [] };
  // Both sides of a public match earn a record, including guests with zero wins.
  // Friendlies never increment these counters. Claiming only changes attribution.
  return withDB((db) => ({
    entries: db.prepare(`${profiles} AND (t.wins + t.draws + t.losses) > 0 ORDER BY wins DESC,
      1.0 * wins / nullif(wins + draws + losses, 0) DESC, id LIMIT 200`).all().map(profile),
  }));
}

export function tankProfile(id: string): Profile {
  return withDB((db) => {
    const row = db.prepare(`${profiles} AND t.id=?`).get(id);
    if (!row) throw new TankError(404, "Tank not found. / 找不到这辆坦克");
    return profile(row);
  });
}

export function mine(access: TankAccess): Mine {
  return withDB((db) => {
    const self = own(db, access);
    return { tank: self, strategy: strategyOf(db, self), matches: recent(db, self.id) };
  });
}

// The API supplies the verified project host + user UUID. A tank key remains
// sufficient for CLI play, but cannot replace an existing recovery account.
export function accountTanks(account: VerifiedAccount): { tanks: Tank[] } {
  return withDB((db) => {
    const tanks = db
      .prepare(`SELECT ${publicFields} FROM tanks WHERE owner_hash=? ORDER BY rowid DESC`)
      .all(digest(account.id))
      .map(tank);
    if (tanks.length) syncAuthor(db, account);
    return { tanks };
  });
}

export function bind(account: VerifiedAccount, key: string): { tank: Tank } {
  return withDB((db) =>
    transaction(db, () => {
      const self = own(db, key);
      const owner = digest(account.id);
      const row = db.prepare("SELECT owner_hash FROM tanks WHERE id=?").get(self.id);
      if (row?.owner_hash && row.owner_hash !== owner)
        throw new TankError(409, "Already linked to another account. / 坦克已绑定其他账号");
      db.prepare("UPDATE tanks SET owner_hash=? WHERE id=?").run(owner, self.id);
      syncAuthor(db, account);
      return { tank: self };
    }),
  );
}

export function recover(account: VerifiedAccount, tankId: string): { tank: Tank; key: string } {
  return withDB((db) =>
    transaction(db, () => {
      const self = own(db, { account, tankId });
      const key = issueKey();
      db.prepare("UPDATE tanks SET key_hash=? WHERE id=?").run(digest(key), tankId);
      return { tank: self, key };
    }),
  );
}

export function submit(
  rawName: string,
  strategy: Strategy,
  access?: TankAccess,
  account?: VerifiedAccount,
  expectedVersion?: number,
): { tank: Tank; key?: string } {
  const name = normalize(rawName);
  if (!/^[\p{L}\p{N} ._-]{1,24}$/u.test(name) || !/[\p{L}\p{N}]/u.test(name)) {
    throw new TankError(
      400,
      "Use 1–24 characters including a letter or digit. / 车名限 1–24 个字，允许文字、数字、空格、点、横线和下划线，至少含文字或数字",
    );
  }
  return withDB((db) =>
    transaction(db, () => {
      const value = JSON.stringify(strategy);
      let self: Tank;
      let issued: string | undefined;
      if (access !== undefined) {
        self = own(db, access);
        if (canonical(name) !== canonical(self.name)) {
          throw new TankError(409, "Name does not match the selected tank. / 车名与当前坦克不符");
        }
        // Retrying an unchanged upload does not mint a duplicate version.
        if (JSON.stringify(strategyOf(db, self)) === value) return { tank: self };
        // Compare inside the same write transaction. Training may span another
        // device's update, and an identical retry after a lost reply is safe.
        if (expectedVersion !== undefined && self.version !== expectedVersion)
          throw new TankError(409, "Tank updated elsewhere. Save the candidate and reload. / 参赛版本已变，请先下载候选，再刷新页面重新比较。");
        self.version++;
        db.prepare("UPDATE tanks SET version=? WHERE id=?").run(self.version, self.id);
      } else {
        if (db.prepare("SELECT 1 FROM tanks WHERE name_key=?").get(canonical(name))) {
          throw new TankError(
            409,
            "Tank name taken. Use its key to update. / 车名已被使用，可换名或用单车密钥更新",
          );
        }
        self = { id: makeId("t_"), name, version: 1, bot: false, wins: 0, draws: 0, losses: 0 };
        issued = issueKey();
        db.prepare("INSERT INTO tanks(id,name,name_key,key_hash,owner_hash,version) VALUES (?,?,?,?,?,1)").run(
          self.id,
          name,
          canonical(name),
          digest(issued),
          account ? digest(account.id) : null,
        );
        if (account) syncAuthor(db, account);
      }
      db.prepare("INSERT INTO versions(tank_id,version,strategy) VALUES (?,?,?)").run(
        self.id,
        self.version,
        value,
      );
      return issued ? { tank: self, key: issued } : { tank: self };
    }),
  );
}

type Entry = { tank: Tank; strategy: Strategy };
export type PartySettings = { seed: number; mode: GameMode };
// Up to 16 rotating games, each with 3,601 frames, 16 cars and up to 48 dots.
const maxReplayBytes = 128 * 1024 * 1024;
function play(id: string, entries: Entry[], seed = randomInt(0x80000000), mode: GameMode = "classic"): Match {
  const players = entries.map((entry) => entry.tank);
  const n = players.length;
  if (n < 2 || n > maxPlayers) throw new TankError(400, "Invalid match size. / 参赛数量不正确");
  const games = simulateSeries(entries.map((entry) => entry.strategy), seed, mode);
  if (
    games.length !== n ||
    games.some(
      ({ winner, frames, shots }) =>
        frames.length < 2 ||
        frames.length > 3601 ||
        shots.length !== n ||
        (winner !== null && (!Number.isInteger(winner) || winner < 0 || winner >= n)),
    )
  ) {
    throw new TankError(503, "Incomplete series. / 换位比赛未完成");
  }
  return {
    id,
    players,
    createdAt: new Date().toISOString(),
    seed,
    games,
    results: games.map((game) => game.winner),
  };
}

export function simulate(strategy: Strategy, opponentIds: string[], seed?: number): Match {
  const opponents = opponentIds.map((id) => {
    const bot = bots.find((b) => b.tank.id === id);
    if (!bot) throw new TankError(400, "Choose built-in opponents. / 试赛仅限内置陪练");
    return bot;
  });
  const guest: Tank = { id: "guest", name: "Guest", bot: false, version: 0, wins: 0, draws: 0, losses: 0 };
  return play("practice", [{ tank: guest, strategy }, ...opponents], seed);
}

// A spectator can watch the current lineup without claiming a seat or adding
// anything to the players' histories. Only the resulting frames leave the server.
export function scrimmage(ids: string[], settings: PartySettings): Match {
  const entries = withDB(db => {
    const players = playerTanks(db, ids);
    if (players.length !== ids.length) throw new TankError(404, "Tank not found. / 找不到参赛坦克");
    return players.map(t => ({ tank: t, strategy: strategyOf(db, t) }));
  });
  return { ...play("scrimmage", entries, settings.seed, settings.mode), friendly: true, party: true };
}

function readMatch(row: Record<string, Bind>): Match {
  return {
    ...JSON.parse(String(row.summary)),
    games: JSON.parse(gunzipSync(row.games as Uint8Array, { maxOutputLength: maxReplayBytes }).toString("utf8")),
  };
}

export function replay(id: string): Match {
  return withDB((db) => {
    const row = db.prepare("SELECT summary,games FROM matches WHERE id=?").get(id);
    if (!row) throw new TankError(404, "Replay not found. / 找不到这场回放");
    return readMatch(row);
  });
}

// The read of every active version, the full replay, and all totals
// form one transaction. A retry never settles a partially recorded series.
export function challenge(
  access: TankAccess, opponentIds: string[], requestId?: string, admit?: () => void, friendly: boolean | PartySettings = false,
): Match {
  const party = typeof friendly === "object" ? friendly : undefined;
  return withDB((db) =>
    transaction(db, () => {
      const a = own(db, access);
      if (opponentIds.includes(a.id)) throw new TankError(400, "Choose another tank. / 不能挑战自己");
      if (friendly && !party && opponentIds.length !== 1)
        throw new TankError(400, "Choose one player tank for a friendly. / 友谊赛仅限两辆玩家坦克");
      if (friendly && opponentIds.some(id => !id.startsWith("t_")))
        throw new TankError(400, "Choose player tanks only. / 请选择玩家提交的坦克");
      if (requestId) {
        const prior = db
          .prepare("SELECT summary,games FROM matches WHERE a=? AND request_id=?")
          .get(a.id, digest(requestId));
        if (prior) {
          const summary = JSON.parse(String(prior.summary)) as MatchSummary;
          if (Boolean(summary.friendly) !== Boolean(friendly) || Boolean(summary.party) !== Boolean(party))
            throw new TankError(409, "Request ID used for another mode. / 请求编号与原比赛类型不符");
          const previous = summary.players.slice(1).map((p) => p.id);
          if (previous.length !== opponentIds.length || previous.some((id, i) => id !== opponentIds[i]))
            throw new TankError(409, "Request ID used with different opponents. / 请求编号与原参赛顺序不符");
          const saved = readMatch(prior);
          if (party && (saved.seed !== party.seed || (saved.games[0].mode ?? "classic") !== party.mode))
            throw new TankError(409, "Request ID used for another map or mode. / 请求编号与原地图或模式不符");
          return saved;
        }
      }
      const lookup = db.prepare(`SELECT ${publicFields} FROM tanks WHERE id=?`);
      const others = opponentIds.map((id) => {
        const row = lookup.get(id);
        if (!row) throw new TankError(404, "Opponent not found. / 对手不存在");
        return tank(row);
      });
      if (friendly && db.prepare(`SELECT 1 FROM tanks a JOIN tanks b ON a.owner_hash=b.owner_hash
          WHERE a.id=? AND b.id IN (${opponentIds.map(() => "?").join(",")})`).get(a.id, ...opponentIds)) {
        throw new TankError(400, "Choose another player's tank. / 请选择其他玩家的坦克");
      }
      const entries = [a, ...others].map((t) => ({ tank: t, strategy: strategyOf(db, t) }));
      // A previously committed retry is a read, not another series to simulate.
      admit?.();
      const match = play(makeId("m_"), entries, party?.seed, party?.mode);
      if (friendly) match.friendly = true;
      if (party) match.party = true;
      const { games, ...summary } = match;
      const payload = JSON.stringify(games);
      if (Buffer.byteLength(payload) > maxReplayBytes)
        throw new TankError(503, "Replay too large. / 回放过大，未计入战绩");
      db.prepare("INSERT INTO matches(id,a,b,c,d,summary,games,request_id) VALUES (?,?,?,?,?,?,?,?)").run(
        match.id,
        a.id,
        opponentIds[0],
        opponentIds[1] ?? null,
        opponentIds[2] ?? null,
        JSON.stringify(summary),
        gzipSync(payload, { level: 1 }),
        requestId ? digest(requestId) : null,
      );
      if (entries.length > 4) {
        const add = db.prepare("INSERT INTO match_guests(tank_id,match_id) VALUES (?,?)");
        for (const t of others.slice(3)) add.run(t.id, match.id);
      }
      // All participants can revisit a friendly, but it never affects public totals.
      if (friendly) return match;
      const update = db.prepare("UPDATE tanks SET wins=wins+?, draws=draws+?, losses=losses+? WHERE id=?");
      const draws = match.results.filter((r) => r === null).length;
      summary.players.forEach((player, i) => {
        const wins = match.results.filter((r) => r === i).length;
        update.run(wins, draws, games.length - wins - draws, player.id);
      });
      return match;
    }),
  );
}
