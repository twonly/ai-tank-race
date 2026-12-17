import { maxPlayers, type Match } from "../../../../lib/tanks/types.ts";
import { gzipSync } from "node:zlib";
import {
  accountTanks,
  bind,
  challenge,
  leaderboard,
  listPlayers,
  listTanks,
  mine,
  recover,
  replay,
  scrimmage,
  simulate,
  submit,
  TankError,
  tankProfile,
  type PartySettings,
  type VerifiedAccount,
} from "../../../../lib/tanks/store.ts";
import { parseStrategy } from "../../../../lib/tanks/strategy.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ path?: string[] }> };
const responseHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
};

// Full rotations can be tens of MB. Keep the JSON format for downloads and
// clients, but compress large series when the client advertises gzip.
function matchResponse(req: Request, match: Match) {
  const headers = { ...responseHeaders, Vary: "Accept-Encoding" };
  const accepts = req.headers.get("accept-encoding")?.split(",").some((part) => {
    const [coding, weight] = part.toLowerCase().trim().split(/\s*;\s*q=/);
    return coding === "gzip" && (weight === undefined || Number(weight) > 0);
  });
  if (match.players.length <= 4 || !accepts) return Response.json(match, { headers });
  const compressed = gzipSync(JSON.stringify(match), { level: 1 });
  return new Response(new Uint8Array(compressed), {
    headers: { ...headers, "Content-Type": "application/json", "Content-Encoding": "gzip" },
  });
}

function fail(error: unknown) {
  const known = error instanceof TankError;
  const status = known ? error.status : 503;
  return Response.json(
    {
      error: known ? error.message : "Tank service unavailable. / 坦克服务暂不可用",
    },
    {
      status,
      headers: { ...responseHeaders, ...(status === 429 ? { "Retry-After": "6" } : {}) },
    },
  );
}

// This single-process guard also bounds total CPU work with an untrusted proxy.
// It doesn't derive the caller's identity from client-controlled headers.
function bucket(capacity: number, perMinute: number) {
  let tokens = capacity;
  let updated = performance.now();
  return (cost = 1) => {
    const now = performance.now();
    tokens = Math.min(capacity, tokens + ((now - updated) * perMinute) / 60_000);
    updated = now;
    if (tokens < cost) throw new TankError(429, "Please wait a few seconds. / 操作频繁，请稍后再试");
    tokens -= cost;
  };
}
// Charge by opponent count. Anonymous practice cannot exhaust the challenge budget.
const limitPractice = bucket(10, 30);
const limitScrimmages = bucket(2 * maxPlayers, 32);
const limitPlayerSearches = bucket(48, 180);
const limitChallenges = bucket(2 * (maxPlayers - 1), 60);
const limitChallengeRequests = bucket(20, 60);
const limitWrites = bucket(12, 12);
const limitSessions = bucket(24, 60);
const limitReplays = bucket(30, 120);

// A self-hosted game opts into its own authentication project explicitly.
function authProject() {
  const url = process.env.NEXT_PUBLIC_TANKS_SUPABASE_URL?.trim();
  const key = process.env.NEXT_PUBLIC_TANKS_SUPABASE_ANON_KEY?.trim();
  if (!url || !key || !URL.canParse(url)) return null;
  const project = new URL(url);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(project.hostname);
  if (project.protocol !== "https:" && !(project.protocol === "http:" && local)) return null;
  return { url: project.origin, host: project.host, key };
}

const noProviders = { google: false, github: false };
type AuthStatus = typeof noProviders;
let providers: { url: string; key: string; expires: number; result: Promise<AuthStatus> } | undefined;

async function readProviders(url: string, key: string): Promise<AuthStatus> {
  try {
    const res = await fetch(url + "/auth/v1/settings", {
      headers: { apikey: key },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return noProviders;
    const { external } = await res.json();
    return { google: external?.google === true, github: external?.github === true };
  } catch {
    return noProviders;
  }
}

function authStatus() {
  const project = authProject();
  if (!project) return noProviders;
  const { url, key } = project;
  if (!providers || providers.url !== url || providers.key !== key || providers.expires <= Date.now()) {
    providers = { url, key, expires: Date.now() + 60_000, result: readProviders(url, key) };
  }
  return providers.result;
}

// Never pass the full address into the tank store. Hide short labels entirely
// and avoid copying subdomains, arbitrary punctuation or user metadata.
function maskedEmail(email?: string): string | null {
  if (!email || email.length > 254) return null;
  const match = /^([^@\s]+)@([a-z0-9-]+)(?:\.[a-z0-9-]+)*\.([a-z0-9-]{2,63})$/i.exec(email);
  if (!match) return null;
  const hint = (s: string) => (s.length > 1 && /^[a-z0-9]/i.test(s) ? s[0].toLowerCase() : "") + "***";
  const suffix = /^[a-z]{2,6}$/i.test(match[3]) ? match[3].toLowerCase() : "***";
  return hint(match[1]) + "@" + hint(match[2]) + "." + suffix;
}

async function session(req: Request, purpose: "access" | "claim" = "access"): Promise<VerifiedAccount> {
  const token = req.headers.get("x-tank-session");
  const invalid = new TankError(401, "Invalid account session. / 请重新登录账号");
  if (!token || !/^[\w.~-]{1,8192}$/.test(token)) throw invalid;
  const project = authProject();
  const unavailable = new TankError(503, "Account login unavailable. / 账号登录暂不可用");
  if (!project) throw unavailable;
  limitSessions();
  // Authenticate against Supabase on every request, with no shared session or service-role key.
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient(project.url, project.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: (input, init) =>
        fetch(input, {
          ...init,
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(3000),
        }),
    },
  });
  const { data, error } = await client.auth.getUser(token);
  if (error) {
    if (error.status && [400, 401, 403].includes(error.status)) throw invalid;
    throw unavailable;
  }
  // An anonymous session cannot be used as a permanent recovery account.
  if (purpose === "claim" && data.user?.is_anonymous) throw invalid;
  const uid = data.user?.id;
  if (!uid || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(uid)) throw invalid;
  return {
    id: project.host + ":" + uid.toLowerCase(),
    maskedEmail: data.user.email_confirmed_at && !data.user.is_anonymous ? maskedEmail(data.user.email) : null,
  };
}

function rejectConflictingAccess(req: Request) {
  if (req.headers.has("authorization") && req.headers.has("x-tank-id"))
    throw new TankError(400, "Choose a tank key or X-Tank-Id. / 单车密钥与 X-Tank-Id 不能同时使用");
}

function tankKey(req: Request) {
  const value = req.headers.get("authorization");
  const parsed = value?.match(/^Bearer (tkr_[\w-]{43})$/i);
  if (!parsed) throw new TankError(401, "Expected a Bearer tank key. / 请提供坦克密钥");
  return parsed[1];
}

function validateTankId(id: unknown): string {
  if (typeof id !== "string" || !/^t_[0-9a-f]{24}$/.test(id))
    throw new TankError(400, "Invalid tank ID. / 坦克编号无效");
  return id;
}

function playerIds(value: unknown, min: number) {
  if (!Array.isArray(value) || value.length < min || value.length > maxPlayers || new Set(value).size !== value.length)
    throw new TankError(400, `Choose ${min}–${maxPlayers} different tanks. / 请选择 ${min}–${maxPlayers} 辆不同的坦克`);
  return value.map(validateTankId);
}

function playerQuery(req: Request) {
  const params = new URL(req.url).searchParams;
  const fields = [...params.keys()];
  if (fields.length > 1 || fields.some(key => key !== "ids" && key !== "q"))
    throw new TankError(400, "Search by name or by a list of IDs. / 请按名称搜索或指定一组车号");
  const ids = params.get("ids");
  if (ids !== null) return playerIds(ids.split(","), 1);
  const q = params.get("q") ?? "";
  if (q.length > 100 || q.includes("\0")) throw new TankError(400, "Invalid search. / 搜索内容无效");
  return q;
}

async function tankAccess(req: Request) {
  const id = req.headers.get("x-tank-id");
  if (id !== null) {
    const tankId = validateTankId(id);
    return { tankId, account: await session(req) };
  }
  const key = tankKey(req);
  if (req.headers.has("x-tank-session")) await session(req);
  return key;
}

export async function GET(req: Request, ctx: Context) {
  try {
    rejectConflictingAccess(req);
    const { path = [] } = await ctx.params;
    const headers = responseHeaders;
    if (!path.length || (path.length === 1 && path[0] === "list")) {
      return Response.json(listTanks(), { headers });
    }
    if (path.length === 1 && path[0] === "players") {
      const query = playerQuery(req);
      limitPlayerSearches();
      return Response.json(listPlayers(query), { headers });
    }
    if (path.length === 1 && path[0] === "leaderboard") {
      return Response.json(leaderboard(), { headers });
    }
    if (path.length === 2 && path[0] === "profile") {
      return Response.json(tankProfile(validateTankId(path[1])), { headers });
    }
    if (path.length === 1 && path[0] === "auth-status") {
      return Response.json(await authStatus(), { headers });
    }
    if (path.length === 1 && path[0] === "account") {
      return Response.json(accountTanks(await session(req)), { headers });
    }
    if (path.length === 1 && path[0] === "mine") {
      return Response.json(mine(await tankAccess(req)), { headers });
    }
    if (path.length === 2 && path[0] === "replay" && /^m_[0-9a-f]{24}$/.test(path[1])) {
      limitReplays();
      return matchResponse(req, replay(path[1]));
    }
    throw new TankError(404, "Not found. / 未找到");
  } catch (error) {
    return fail(error);
  }
}

const MAX_BYTES = 36 * 1024; // Allows a 16 KiB strategy encoded as a JSON string.
async function readBody(req: Request, fields: string[], optional = false): Promise<Record<string, unknown>> {
  const reader = req.body?.getReader();
  if (!reader && optional) return {};
  if (!reader) throw new TankError(400, "Missing request body. / 未提交内容");
  let bytes = 0;
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_BYTES) {
      void reader.cancel().catch(() => {});
      throw new TankError(413, "Request too large. / 请求过大");
    }
    chunks.push(value);
  }
  // Some HTTP adapters expose an empty POST as a stream, others return null.
  if (optional && bytes === 0) return {};
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get("content-type") ?? "")) {
    throw new TankError(415, "Use application/json. / 请发送 JSON");
  }
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new TankError(400, "Invalid JSON. / JSON 格式错误");
  }
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some((key) => !fields.includes(key))
  ) {
    throw new TankError(400, "Unexpected fields. / 请求字段不正确");
  }
  return body as Record<string, unknown>;
}

function strategy(raw: unknown) {
  if (typeof raw !== "string")
    throw new TankError(400, "Expected strategy as JSON text. / 策略应为 JSON 字符串");
  try {
    return parseStrategy(raw);
  } catch (e) {
    throw new TankError(400, e instanceof Error ? e.message : "Invalid strategy. / 策略无效");
  }
}

function opponents(body: Record<string, unknown>): string[] {
  const { opponentId, opponentIds } = body;
  const ids = opponentId === undefined ? opponentIds : [opponentId];
  if (
    (opponentId !== undefined && opponentIds !== undefined) ||
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length >= maxPlayers ||
    ids.some((id) => typeof id !== "string" || !/^(?:bot-[a-z]+|t_[0-9a-f]{24})$/.test(id)) ||
    new Set(ids).size !== ids.length
  ) {
    throw new TankError(400, `Choose 1–${maxPlayers - 1} unique opponents. / 请选择 1–${maxPlayers - 1} 个不同对手`);
  }
  return ids;
}

function mapSeed(seed: unknown) {
  if (typeof seed !== "number" || !Number.isInteger(seed) || seed < 0 || seed > 2147483647)
    throw new TankError(400, "Expected integer seed 0–2147483647. / 种子应为范围内整数");
  return seed;
}

function partySettings({ seed, mode }: Record<string, unknown>): PartySettings {
  if (mode !== "classic" && mode !== "frenzy")
    throw new TankError(400, "Choose Classic or Frenzy. / 请选择经典或狂暴模式");
  return { seed: mapSeed(seed), mode };
}

export async function POST(req: Request, ctx: Context) {
  try {
    rejectConflictingAccess(req);
    const { path = [] } = await ctx.params;
    const action = path.length === 1 ? path[0] : "";
    const headers = responseHeaders;
    if (action === "bind") {
      const key = tankKey(req);
      await readBody(req, [], true);
      const owner = await session(req, "claim");
      limitWrites();
      return Response.json(bind(owner, key), { headers });
    }
    if (action === "recover") {
      const tankId = validateTankId((await readBody(req, ["tankId"])).tankId);
      const owner = await session(req);
      limitWrites();
      return Response.json(recover(owner, tankId), { headers });
    }
    if (action === "submit") {
      const update = req.headers.has("authorization") || req.headers.has("x-tank-id");
      const body = await readBody(req, ["name", "strategy", "expectedVersion"]);
      const { expectedVersion } = body;
      if (expectedVersion !== undefined && (!update || typeof expectedVersion !== "number" ||
          !Number.isSafeInteger(expectedVersion) || expectedVersion < 1))
        throw new TankError(400, "Invalid base version. / 原版本号无效");
      if (typeof body.name !== "string") throw new TankError(400, "Missing tank name. / 请输入坦克名");
      const config = strategy(body.strategy);
      const access = update ? await tankAccess(req) : undefined;
      const owner = !update && req.headers.has("x-tank-session") ? await session(req, "claim") : undefined;
      limitWrites();
      return Response.json(submit(body.name, config, access, owner, expectedVersion), { headers });
    }
    if (action === "scrimmage") {
      const body = await readBody(req, ["tankIds", "seed", "mode"]);
      const ids = playerIds(body.tankIds, 2);
      const settings = partySettings(body);
      limitScrimmages(ids.length);
      return matchResponse(req, scrimmage(ids, settings));
    }
    if (action === "challenge" || action === "simulate") {
      const access = action === "challenge" ? await tankAccess(req) : undefined;
      const fields = ["opponentId", "opponentIds"];
      const body = await readBody(req, access ? [...fields, "friendly", "seed", "mode"] : [...fields, "strategy", "seed"]);
      const ids = opponents(body);
      const { seed } = body;
      if (access) {
        if (body.friendly !== undefined && body.friendly !== true)
          throw new TankError(400, "Use friendly: true for a friendly. / 友谊赛请传 friendly: true");
        const custom = seed !== undefined || body.mode !== undefined;
        if (custom && (body.friendly !== true || !Array.isArray(body.opponentIds)))
          throw new TankError(400, "Custom games require friendly and opponentIds. / 自选比赛仅限指定对手的好友组局");
        const friendly = custom ? partySettings(body) : body.friendly === true;
        const id = req.headers.get("idempotency-key") ?? undefined;
        if (id !== undefined && !/^[\w-]{8,100}$/.test(id)) {
          throw new TankError(400, "Invalid Idempotency-Key. / 请求编号格式无效");
        }
        limitChallengeRequests();
        return matchResponse(req, challenge(access, ids, id, () => limitChallenges(ids.length), friendly));
      }
      const map = seed === undefined ? undefined : mapSeed(seed);
      const config = strategy(body.strategy);
      limitPractice(ids.length);
      return matchResponse(req, simulate(config, ids, map));
    }
    throw new TankError(404, "Not found. / 未找到");
  } catch (error) {
    return fail(error);
  }
}
