import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { initialStrategy, bots } from "../lib/tanks/strategy.ts";
import { submit } from "../lib/tanks/store.ts";

const strategy = JSON.stringify(initialStrategy);
const nextStrategy = JSON.stringify({ ...initialStrategy, rerouteMs: 675 });
const user = { name: "小彗星", strategy };
const root = "http://localhost/api/tanks/";

async function request({ GET, POST }, path, { body, key, headers = {}, raw, status = 200 } = {}) {
  const post = path === "bind" || body !== undefined || raw !== undefined;
  const req = new Request(root + path, {
    method: post ? "POST" : "GET",
    body: raw ?? JSON.stringify(body),
    headers: {
      "Content-Type": "application/json",
      ...(key ? { Authorization: "Bearer " + key } : {}),
      ...headers,
    },
  });
  const res = await (post ? POST : GET)(req, { params: Promise.resolve({ path: path.split("?")[0].split("/") }) });
  assert.match(res.headers.get("cache-control"), /no-store/);
  const gzip = res.headers.get("content-encoding") === "gzip";
  if (headers["Accept-Encoding"] && status === 200)
    assert.equal(gzip, headers["Accept-Encoding"] === "br, gzip");
  const data = gzip ? JSON.parse(gunzipSync(new Uint8Array(await res.arrayBuffer()))) : await res.json();
  assert.equal(res.status, status, path + (data.error ? " " + data.error : ""));
  if (status !== 200) assert.ok(data.error);
  if (status === 429) assert.ok(Number(res.headers.get("retry-after")) > 0);
  return data;
}

async function isolated(t) {
  const dir = mkdtempSync(join(tmpdir(), "tokrace-tank-test-"));
  const previous = process.env.TOKRACE_TANKS_DIR;
  process.env.TOKRACE_TANKS_DIR = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.TOKRACE_TANKS_DIR;
    else process.env.TOKRACE_TANKS_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  // Isolate the in-process quotas and provider cache as well as the on-disk database.
  const api = await import("../app/api/tanks/[[...path]]/route.ts?case=" + encodeURIComponent(t.name));
  return { dir, call: (path, options) => request(api, path, options) };
}

test("practice is seeded, private, stateless and accepts only built-ins", async (t) => {
  const { call, dir } = await isolated(t);
  const body = { strategy, opponentId: bots[0].tank.id, seed: 42 };
  const a = await call("simulate", { body });
  const b = await call("simulate", { body });
  assert.equal(a.id, "practice");
  assert.equal(a.seed, 42);
  assert.equal(a.games.length, 2);
  assert.deepEqual(a.games, b.games);
  assert.deepEqual(
    a.results,
    a.games.map((g) => g.winner),
  );
  assert.doesNotMatch(JSON.stringify(a), /"strategy"|rerouteMs/);
  await call("simulate", { body: { ...body, seed: 0.2 }, status: 400 });
  await call("simulate", { body: { ...body, opponentId: "t_" + "a".repeat(24) }, status: 400 });
  assert.deepEqual(readdirSync(dir), []);
});

test("two entrants: version ownership, immutable replays, aggregate totals and idempotent retries", async (t) => {
  const { call, dir } = await isolated(t);
  const a = await call("submit", { body: user });
  const b = await call("submit", { body: { name: "Nova 2", strategy: nextStrategy } });
  assert.match(a.key, /^tkr_[\w-]{43}$/);
  assert.equal(a.tank.version, 1);
  assert.notEqual(a.key, b.key);
  assert.ok(!readFileSync(join(dir, "tanks.sqlite")).includes(a.key));
  await call("submit", { body: { ...user, name: "ｎＯｖＡ  2" }, status: 409 });
  await call("submit", { body: { ...user, name: bots[0].tank.name }, status: 409 });
  await call("submit", { body: user, key: b.key, status: 409 });
  await call("mine", { key: "tkr_" + "x".repeat(43), status: 401 });
  await call("challenge", { body: { opponentId: a.tank.id }, key: a.key, status: 400 });
  const body = { opponentId: b.tank.id };
  const headers = { "Idempotency-Key": "challenge_001" };
  const match = await call("challenge", { body, headers, key: a.key });
  assert.deepEqual(match.players, [a.tank, b.tank]);
  assert.equal(match.games.length, 2);
  assert.deepEqual(
    match.results,
    match.games.map((g) => g.winner),
  );
  const update = await call("submit", { body: { ...user, strategy: nextStrategy }, key: a.key });
  assert.equal(update.tank.version, 2);
  assert.ok(!("key" in update));
  assert.deepEqual(await call("submit", { body: { ...user, strategy: nextStrategy }, key: a.key }), update);
  assert.deepEqual(await call("challenge", { body, headers, key: a.key }), match);
  await call("challenge", { body: { opponentId: bots[0].tank.id }, headers, key: a.key, status: 409 });
  const replay = await call("replay/" + match.id);
  assert.deepEqual(replay, match);
  assert.equal(replay.players[0].version, 1);
  const list = await call("list");
  assert.equal(list.matches.length, 1);
  assert.ok(!("games" in list.matches[0]));
  assert.equal(list.tanks.filter((tank) => !tank.bot).length, 2);
  assert.doesNotMatch(JSON.stringify([replay, list]), /key_hash|tkr_|"strategy"|rerouteMs|request_id/);
  const me = await call("mine", { key: a.key });
  const other = await call("mine", { key: b.key });
  assert.deepEqual(me.matches, list.matches);
  assert.deepEqual(other.matches, me.matches);
  assert.equal(me.tank.version, 2);
  assert.equal(other.tank.version, 1);
  assert.deepEqual(me.strategy, JSON.parse(nextStrategy));
  assert.equal(me.tank.wins + me.tank.losses + me.tank.draws, 2);
  assert.equal(me.tank.wins, other.tank.losses);
  assert.equal(me.tank.losses, other.tank.wins);
  assert.equal(me.tank.draws, other.tank.draws);
  assert.equal(me.tank.wins, match.results.filter((v) => v === 0).length);
  const vsBot = await call("challenge", { body: { opponentId: bots[1].tank.id }, key: a.key });
  assert.equal(vsBot.players[0].version, 2);
  assert.equal(vsBot.players[1].bot, true);
  assert.equal((await call("mine", { key: a.key })).matches.length, 2);
  assert.equal((await call("mine", { key: b.key })).matches.length, 1);
});

test("reject malformed requests, forged scores, executable input and invalid credentials", async (t) => {
  const { call } = await isolated(t);
  await call("submit", { body: user, headers: { "Content-Type": "text/plain" }, status: 415 });
  await call("submit", { raw: "{" + " ".repeat(40 * 1024), status: 413 });
  await call("submit", { raw: "{", status: 400 });
  await call("submit", { body: { ...user, strategy: "throw new Error()" }, status: 400 });
  await call("submit", { body: { ...user, strategy: initialStrategy }, status: 400 });
  await call("submit", { body: { ...user, name: "<script>" }, status: 400 });
  await call("submit", { body: { ...user, wins: 30 }, status: 400 });
  await call("submit", { body: user, key: "invalid", status: 401 });
  await call("mine", { status: 401 });
  await call("challenge", { body: { opponentId: bots[0].tank.id }, status: 401 });
  await call("challenge", {
    key: "tkr_" + "q".repeat(43),
    body: { opponentId: bots[0].tank.id, seed: 1 },
    status: 400,
  });
  await call("replay/practice", { status: 404 });
  await call("replay/m_" + "0".repeat(24), { status: 404 });
  const list = await call("list");
  assert.ok(list.tanks.every((tank) => tank.bot));
  assert.deepEqual(list.matches, []);
});

test("without an explicit directory production has only the built-in roster", async (t) => {
  const { call } = await isolated(t);
  const previous = process.env.NODE_ENV;
  const mount = process.env.RAILWAY_VOLUME_MOUNT_PATH;
  t.after(() => {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
    if (mount === undefined) delete process.env.RAILWAY_VOLUME_MOUNT_PATH;
    else process.env.RAILWAY_VOLUME_MOUNT_PATH = mount;
  });
  process.env.NODE_ENV = "production";
  delete process.env.TOKRACE_TANKS_DIR;
  process.env.RAILWAY_VOLUME_MOUNT_PATH = "/unrelated-volume";
  await call("submit", { body: user, status: 503 });
  assert.deepEqual(await call("list"), { tanks: bots.map((b) => b.tank), matches: [] });
  assert.deepEqual(await call("leaderboard"), { entries: [] });
  await call("players", { status: 503 });
  const ids = ["t_" + "1".repeat(24), "t_" + "2".repeat(24)];
  await call("players?ids=" + ids.join(","), { status: 503 });
  await call("scrimmage", { body: { tankIds: ids, seed: 0, mode: "classic" }, status: 503 });
  await call("challenge", { key: "tkr_" + "z".repeat(43), status: 503,
    body: { opponentIds: ids, seed: 0, mode: "classic", friendly: true } });
});

test("3/4 seats rotate through the same starts and every player gets one frozen history entry", async (t) => {
  const { call } = await isolated(t);
  const entrants = [];
  for (const name of ["A", "B", "C", "D"]) {
    entrants.push(await call("submit", { body: { name, strategy } }));
  }
  const key = entrants[0].key;
  const totals = entrants.map(() => ({ wins: 0, draws: 0, losses: 0 }));
  for (const n of [3, 4]) {
    const ids = entrants.slice(0, n).map((e) => e.tank.id);
    const body = { opponentIds: ids.slice(1) };
    const headers = { "Idempotency-Key": "rotation-" + n };
    const result = await call("challenge", { key, body, headers });
    assert.deepEqual(result.players.map((p) => p.id), ids);
    assert.equal(result.games.length, n);
    assert.deepEqual(result.results, result.games.map((g) => g.winner));
    const starts = result.games[0].frames[0][0];
    for (const [leg, game] of result.games.entries()) {
      assert.deepEqual(game.frames[0][0], starts.map((_, i) => starts[(i + leg) % n]));
      assert.equal(game.shots.length, n);
      for (const [i, stats] of totals.slice(0, n).entries()) {
        stats[game.winner === null ? "draws" : game.winner === i ? "wins" : "losses"]++;
      }
    }
    if (n === 4) {
      await call("submit", { key: entrants[3].key, body: { name: "D", strategy: nextStrategy } });
      assert.deepEqual(await call("challenge", { key, headers, body }), result);
      const reversed = { opponentIds: [...body.opponentIds].reverse() };
      await call("challenge", { key, headers, body: reversed, status: 409 });
    }
    assert.deepEqual(await call("replay/" + result.id), result);
    const list = await call("list");
    assert.equal(list.matches.length, n - 2);
    for (const [i, entrant] of entrants.entries()) {
      const mine = await call("mine", { key: entrant.key });
      assert.deepEqual(mine.matches, list.matches.filter((m) => m.players.some((p) => p.id === entrant.tank.id)));
      assert.deepEqual(mine.tank, { ...mine.tank, ...totals[i] });
    }
  }
});

test("reject ambiguous, duplicate, unknown and forged entries before settlement", async (t) => {
  const { call } = await isolated(t);
  const ids = bots.slice(0, 3).map((b) => b.tank.id);
  const { key, tank } = await call("submit", { body: user });
  for (const body of [
    {},
    { opponentId: ids[0], opponentIds: [ids[0]] },
    { opponentIds: ids[0] },
    { opponentIds: [] },
    { opponentIds: Array.from({length:16}, (_,i) => "t_" + i.toString(16).padStart(24,"0")) },
    { opponentIds: [ids[0], ids[0]] },
    { opponentIds: [ids[0], null] },
    { opponentIds: [["bot-orbit"]] },
    { opponentIds: ids, results: [0, 0, 0, 0] },
  ]) {
    await call("simulate", { body: { ...body, strategy }, status: 400 });
    await call("challenge", { key, body, status: 400 });
  }
  await call("challenge", { key, body: { opponentIds: ids, seed: 2 }, status: 400 });
  await call("challenge", { key, body: { opponentIds: [ids[1], tank.id] }, status: 400 });
  await call("challenge", { key, body: { opponentIds: [ids[1], "t_" + "b".repeat(24)] }, status: 404 });
  await call("simulate", { body: { opponentIds: [ids[0], tank.id], strategy }, status: 400 });
  for (const n of [3, 4]) {
    const practice = await call("simulate", { body: { strategy, opponentIds: ids.slice(0, n - 1), seed: 0 } });
    assert.equal(practice.games.length, n);
    assert.equal(practice.seed, 0);
  }
  assert.deepEqual((await call("mine", { key })).tank, tank);
  assert.deepEqual((await call("list")).matches, []);
});

test("migrate v1 pair data without replacing secrets, stats, replay bytes or retry IDs", async (t) => {
  const { call, dir } = await isolated(t);
  const { key } = await call("submit", { body: user });
  const opponentId = bots[0].tank.id;
  const headers = { "Idempotency-Key": "legacy-id" };
  const result = await call("challenge", { key, headers, body: { opponentId } });
  const original = await call("mine", { key });
  const db = new DatabaseSync(join(dir, "tanks.sqlite"));
  try {
    db.exec(`
      DROP INDEX by_owner; DROP INDEX by_third; DROP INDEX by_fourth;
      ALTER TABLE tanks DROP COLUMN owner_hash;
      ALTER TABLE matches DROP COLUMN c;
      ALTER TABLE matches DROP COLUMN d;
      PRAGMA user_version=1;
    `);
  } finally {
    db.close();
  }
  assert.deepEqual(await call("mine", { key }), original);
  assert.deepEqual(await call("replay/" + result.id), result);
  assert.deepEqual(await call("challenge", { key, headers, body: { opponentIds: [opponentId] } }), result);
  const next = await call("challenge", { key, body: { opponentIds: bots.slice(0, 3).map((b) => b.tank.id) } });
  assert.equal(next.games.length, 4);
  assert.deepEqual((await call("mine", { key })).matches.map((m) => m.id), [next.id, result.id]);
});

test("a burst of four-player practice cannot exhaust the challenge budget", async (t) => {
  const { call } = await isolated(t);
  const now = performance.now();
  t.mock.method(performance, "now", () => now);
  const opponentIds = bots.slice(0, 3).map(({ tank }) => tank.id);
  const body = { strategy, opponentIds, seed: 12 };
  for (let i = 0; i < 3; i++) await call("simulate", { body });
  await call("simulate", { body, status: 429 });
  const { key } = await call("submit", { body: user });
  const result = await call("challenge", { key, body: { opponentIds } });
  assert.equal(result.games.length, 4);
  assert.equal((await call("list")).matches.length, 1);
});

const urlVar = "NEXT_PUBLIC_TANKS_SUPABASE_URL";
const keyVar = "NEXT_PUBLIC_TANKS_SUPABASE_ANON_KEY";
const mainUrlVar = "NEXT_PUBLIC_SUPABASE_URL";
const mainKeyVar = "NEXT_PUBLIC_SUPABASE_ANON_KEY";
const alice = { "X-Tank-Session": "alice.token" };
const bob = { "X-Tank-Session": "bob.token" };
const aliceId = "12345678-1234-4321-8123-000000000001";

function authFixture(t, aliceInfo = {}, bobInfo = {}) {
  for (const name of [urlVar, keyVar, mainUrlVar, mainKeyVar]) {
    const previous = process.env[name];
    delete process.env[name];
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  process.env[mainUrlVar] = "https://unrelated.invalid";
  process.env[urlVar] = "https://main.invalid";
  process.env[keyVar] = "anon-main";
  process.env[mainKeyVar] = "anon-main";
  const calls = [];
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const req = new Request(input, init);
    const { hostname, pathname } = new URL(req.url);
    const token = req.headers.get("authorization");
    calls.push([hostname, pathname, req.headers.get("apikey")]);
    if (hostname === "blocked.invalid") return Response.json({ message: "unavailable" }, { status: 402 });
    if (pathname === "/auth/v1/settings") {
      return Response.json({ external: { google: true, github: hostname === "custom.invalid", email: true } });
    }
    assert.equal(pathname, "/auth/v1/user");
    assert.equal(req.method, "GET");
    if (token === "Bearer alice.token") return Response.json({ id: aliceId, ...aliceInfo });
    if (token === "Bearer bob.token") return Response.json({ id: "12345678-1234-4321-8123-000000000002", ...bobInfo });
    return Response.json({ message: "expired" }, { status: 401 });
  });
  return calls;
}

test("link several tanks, block takeover, namespace project users and revoke only the recovered key", async (t) => {
  const { call, dir } = await isolated(t);
  const calls = authFixture(t);
  const a = await call("submit", { body: user });
  const b = await call("submit", { body: { ...user, name: "B" }, headers: alice });
  const body = { tankId: a.tank.id };
  assert.deepEqual(await call("account", { headers: alice }), { tanks: [b.tank] });
  await call("bind", { key: a.key, status: 401 });
  await call("bind", { headers: alice, status: 401 });
  await call("recover", { headers: alice, body, status: 404 });
  assert.deepEqual(await call("bind", { key: a.key, headers: alice }), { tank: a.tank });
  await call("bind", { key: a.key, headers: { ...alice, "Content-Type": "text/plain" }, raw: "" });
  await call("bind", { key: a.key, headers: alice, body: { tankId: b.tank.id }, status: 400 });
  assert.deepEqual(await call("bind", { key: a.key, headers: alice, body: {} }), { tank: a.tank });
  assert.deepEqual(await call("account", { headers: alice }), { tanks: [b.tank, a.tank] });
  assert.deepEqual(await call("account", { headers: bob }), { tanks: [] });
  await call("bind", { key: a.key, headers: bob, status: 409 });
  await call("recover", { headers: bob, body, status: 404 });
  process.env[urlVar] = "https://custom.invalid";
  process.env[keyVar] = "anon-custom";
  assert.deepEqual(await call("account", { headers: alice }), { tanks: [] });
  assert.deepEqual(calls.at(-1), ["custom.invalid", "/auth/v1/user", "anon-custom"]);
  await call("recover", { headers: alice, body, status: 404 });
  process.env[urlVar] = "https://main.invalid";
  process.env[keyVar] = "anon-main";
  const changed = await call("recover", { headers: alice, body });
  assert.notEqual(changed.key, a.key);
  assert.deepEqual(changed.tank, a.tank);
  await call("mine", { key: a.key, status: 401 });
  assert.deepEqual((await call("mine", { key: changed.key })).strategy, initialStrategy);
  assert.deepEqual((await call("mine", { key: b.key })).tank, b.tank);
  const match = await call("challenge", { key: changed.key, body: { opponentId: b.tank.id } });
  assert.doesNotMatch(JSON.stringify([match, await call("list")]), /owner_hash|token|tkr_|12345678-1234/);
  const db = readFileSync(join(dir, "tanks.sqlite"));
  for (const secret of [a.key, changed.key, b.key, aliceId, "alice.token"]) assert.ok(!db.includes(secret));
});

test("check provider availability, cache results, and fail closed on incomplete or invalid account auth", async (t) => {
  const { call } = await isolated(t);
  const calls = authFixture(t);
  const disabled = { google: false, github: false };
  await call("account", { status: 401 });
  await call("submit", { body: user, headers: { "X-Tank-Session": "" }, status: 401 });
  await call("submit", { body: user, headers: { "X-Tank-Session": "expired" }, status: 401 });
  assert.deepEqual(calls, [["main.invalid", "/auth/v1/user", "anon-main"]]);
  const main = await Promise.all([call("auth-status"), call("auth-status")]);
  assert.deepEqual(main, [{ google: true, github: false }, { google: true, github: false }]);
  assert.equal(calls.length, 2);
  process.env[urlVar] = "https://custom.invalid";
  delete process.env[keyVar];
  assert.deepEqual(await call("auth-status"), disabled);
  await call("submit", { body: user, headers: alice, status: 503 });
  assert.equal(calls.length, 2);
  process.env[keyVar] = "anon-custom";
  assert.deepEqual(await call("auth-status"), { google: true, github: true });
  assert.deepEqual(calls.at(-1), ["custom.invalid", "/auth/v1/settings", "anon-custom"]);
  process.env[urlVar] = "https://blocked.invalid";
  assert.deepEqual(await call("auth-status"), disabled);
  await call("submit", { body: user, headers: alice, status: 503 });
  delete process.env[urlVar];
  delete process.env[keyVar];
  // Unrelated Supabase settings must never enable the tank API.
  assert.deepEqual(await call("auth-status"), disabled);
  assert.ok((await call("list")).tanks.every((tank) => tank.bot));
  assert.equal((await call("submit", { body: user })).tank.name, user.name);
});

test("signed-in devices switch, update and challenge without rotating the CLI key", async (t) => {
  const { call } = await isolated(t);
  authFixture(t);
  const a = await call("submit", { body: user, headers: alice });
  const b = await call("submit", { body: { name: "B", strategy }, headers: alice });
  const forTank = (id) => ({ ...alice, "X-Tank-Id": id });
  const headers = forTank(a.tank.id);
  const update = { ...user, strategy: nextStrategy };
  const challenge = { opponentId: b.tank.id };
  const requestId = { "Idempotency-Key": "other-device-1" };
  assert.deepEqual((await call("mine", { headers })).tank, a.tank);
  assert.deepEqual((await call("mine", { headers: forTank(b.tank.id) })).tank, b.tank);
  const changed = await call("submit", { body: update, headers });
  assert.deepEqual(changed, { tank: { ...a.tank, version: 2 } });
  const match = await call("challenge", { headers: { ...headers, ...requestId }, body: challenge });
  assert.deepEqual(match.players, [changed.tank, b.tank]);
  const byKey = await call("challenge", { key: a.key, headers: requestId, body: challenge });
  assert.deepEqual(byKey, match);
  const fromDevice = await call("mine", { headers });
  assert.deepEqual(fromDevice, await call("mine", { key: a.key }));
  assert.deepEqual(fromDevice.strategy, JSON.parse(nextStrategy));
  assert.equal(fromDevice.matches.length, 1);
  assert.equal((await call("mine", { key: b.key })).tank.version, 1);
  assert.doesNotMatch(JSON.stringify([changed, match, fromDevice]), /tkr_|owner_hash|alice.token/);
});

test("reject incomplete, conflicting, expired or unowned account selections without creating a tank", async (t) => {
  const { call } = await isolated(t);
  authFixture(t);
  const a = await call("submit", { body: user, headers: alice });
  const id = { "X-Tank-Id": a.tank.id };
  const body = { opponentId: bots[0].tank.id };
  for (const [path, payload] of [["mine"], ["submit", { name: "Unexpected", strategy }], ["challenge", body]]) {
    const denied = (headers, status, key) => call(path, { body: payload, headers, status, key });
    await denied(id, 401);
    await denied({ ...id, ...bob }, 404);
    await denied({ ...id, ...alice }, 400, a.key);
    await denied({ ...id, "X-Tank-Session": "expired" }, 401);
    await denied({ ...alice, "X-Tank-Id": "bot-comet" }, 400);
  }
  await call("mine", { headers: alice, status: 401 });
  await call("challenge", { headers: alice, body, status: 401 });
  await call("submit", { headers: { ...id, ...alice }, body: { name: "Wrong", strategy }, status: 409 });
  const lobby = await call("list");
  assert.deepEqual(lobby.tanks.filter((p) => !p.bot), [a.tank]);
  assert.deepEqual(lobby.matches, []);
});

test("all 16 seats rotate, persist, recover and retry in the original order", async (t) => {
  const { call, dir } = await isolated(t);
  const entrants = [];
  for (let i = 0; i < 8; i++) {
    entrants.push(await call("submit", {body:{name:"Pilot-" + i, strategy: JSON.stringify(bots[i].strategy)}}));
  }
  const key = entrants[0].key;
  const ids = [...bots.map(b => b.tank.id), ...entrants.slice(1).map(e => e.tank.id)];
  const headers = { "Idempotency-Key":"big-race-001", "Accept-Encoding":"br, gzip" };
  const body = { opponentIds: ids };
  const match = await call("challenge", { key, headers, body });
  assert.equal(match.games.length,16);
  assert.deepEqual(match.players.map(p=>p.id),[entrants[0].tank.id,...ids]);
  assert.equal(match.results.length,16);
  const {games,...summary}=match;
  for(const game of games){
    assert.equal(game.frames[0][0].length,16);
    assert.equal(game.shots.length,16);
    assert.ok(game.frames.length>1);
  }
  const replay=await call("replay/"+match.id,{headers:{"Accept-Encoding":"br, gzip"}});
  assert.deepEqual(match, replay);
  assert.equal((await call("challenge",{key,headers,body})).id,match.id);
  const chg=ids.slice();
  [chg[14],chg[13]]=[chg[13],chg[14]];
  await call("challenge",{key,headers,body:{opponentIds:chg},status:409});
  await call("challenge",{key,body:{opponentIds:ids.concat("t_"+"b".repeat(24))},status:400});
  const list=await call("list");
  assert.deepEqual(list.matches,[summary]);
  for (const entrant of entrants) {
    const info=await call("mine",{key:entrant.key});
    assert.deepEqual(info.matches,[summary]);
  }
  for(const car of list.tanks) {
    assert.equal(car.wins+car.draws+car.losses,16);
    assert.equal(car.wins,match.results.filter(x=>x===match.players.findIndex(t=>t.id===car.id)).length);
  }
  const db=new DatabaseSync(join(dir,"tanks.sqlite"));
  try {
    assert.equal(db.prepare("SELECT count(*) AS n FROM match_guests").get().n,12);
    assert.equal(db.prepare("pragma integrity_check").get().integrity_check,"ok");
    assert.deepEqual(db.prepare("pragma foreign_key_check").all(),[]);
  } finally {db.close()}
});

test("a v2 garage retains its history, totals, credentials and user-owned names when new bots join", async (t) => {
  const {call, dir}=await isolated(t);
  const {key,tank}=await call("submit",{body:user});
  const headers={"Idempotency-Key":"original-race"};
  const body={opponentIds:bots.slice(0,3).map(b=>b.tank.id)};
  const before=await call("challenge",{key,headers,body});
  const me=await call("mine",{key});
  const db=new DatabaseSync(join(dir,"tanks.sqlite"));
  try {
    db.exec("DROP TABLE match_guests; DELETE FROM tanks WHERE id IN ('bot-flux','bot-drift','bot-echo','bot-kite','bot-vela');");
    db.prepare("update tanks set name=?, name_key=? where id=?").run("Flux","flux",tank.id);
  } finally {db.close()}
  const restored=await call("mine",{key});
  assert.deepEqual(restored,{...me,tank:{...me.tank,name:"Flux"}});
  assert.deepEqual(await call("challenge",{key,headers,body}),before);
  const board=await call("list");
  assert.equal(board.tanks.filter(v=>v.bot).length,8);
  assert.equal(board.tanks.find(t=>t.name==="Flux").id,tank.id);
  const match=await call("challenge",{key,body:{opponentIds:bots.map(b=>b.tank.id)}});
  assert.equal(match.games.length,9);
  assert.equal(new Set(match.players.map(p=>p.name)).size,9);
  assert.deepEqual(await call("replay/"+before.id),before);
  assert.deepEqual((await call("mine",{key})).matches.map(m=>m.id),[match.id,before.id]);
});

test("practice supports all eight bots with opt-in gzip, and never records a series",async t=>{
  const {call}=await isolated(t);
  const ids=bots.map(b=>b.tank.id);
  const practice=await call("simulate",{body:{strategy,opponentIds:ids,seed:42},headers:{"Accept-Encoding":"br, gzip"}});
  assert.equal(practice.games.length,9);
  assert.equal((await call("list")).matches.length,0);
  await call("replay/practice",{status:404});
});

test("a training upgrade is conditional on the owner's current version, with safe retries", async (t) => {
  const { call } = await isolated(t);
  await call("submit", { body: { ...user, expectedVersion: 1 }, status: 400 });
  const { key, tank } = await call("submit", { body: user });
  const candidate = { name: tank.name, expectedVersion: 1, strategy: nextStrategy };
  for (const invalid of [0, null, "1", 1.1])
    await call("submit", { key, body: { ...candidate, expectedVersion: invalid }, status: 400 });
  const update = await call("submit", { key, body: candidate });
  assert.equal(update.tank.version, 2);
  assert.deepEqual(await call("submit", { key, body: candidate }), update);
  await call("submit", { key, body: { ...user, expectedVersion: 1 }, status: 409 });
  const latest = await call("mine", { key });
  assert.equal(latest.tank.version, 2);
  assert.deepEqual(latest.strategy, JSON.parse(nextStrategy));
  assert.deepEqual(latest.matches, []);
  const restore = await call("submit", { key, body: { ...user, expectedVersion: 2 } });
  assert.equal(restore.tank.version, 3);
});

test("author hints are verified, masked before storage and assigned per account across tanks", async t => {
  const { call, dir } = await isolated(t);
  const aliceInfo = {
    email: "Alice+private@Guests.sub.example.com",
    email_confirmed_at: "2026-01-03T10:00:00Z",
    user_metadata: { email: "forged@usermetadata.com" },
  };
  const bobInfo = { email: "bob@private.org", user_metadata: { email_verified: true } };
  authFixture(t, aliceInfo, bobInfo);
  assert.deepEqual(await call("leaderboard"), { entries: [] });
  const a = await call("submit", { body: user, headers: alice });
  const b = await call("submit", { body: { name: "B", strategy }, headers: bob });
  const guest = await call("submit", { body: { name: "Guest", strategy } });
  const path = "profile/" + a.tank.id;
  const first = await call(path);
  assert.equal(first.author, "a***@g***.com");
  assert.equal(first.linked, true);
  assert.match(first.avatar, /^[a-f0-9]{16}$/);
  const unverified = await call("profile/" + b.tank.id);
  assert.equal(unverified.author, null);
  assert.equal(unverified.linked, true);
  const anon = await call("profile/" + guest.tank.id);
  assert.equal(anon.author, null);
  assert.equal(anon.linked, false);
  assert.equal(new Set([first.avatar, unverified.avatar, anon.avatar]).size, 3);
  await call("bind", { key: guest.key, headers: alice });
  const sameAccount = await call("profile/" + guest.tank.id);
  assert.equal(first.avatar, sameAccount.avatar);
  assert.equal(first.author, sameAccount.author);
  await call("submit", { body: { ...user, strategy: nextStrategy }, key: a.key });
  assert.deepEqual(await call(path), { ...first, version: 2 });
  assert.deepEqual(await call("leaderboard"), { entries: [] });
  await call("challenge", { key: a.key, body: { opponentIds: [b.tank.id, guest.tank.id] } });
  const current = await call("leaderboard");
  const scored = await call(path);
  assert.equal(scored.author, first.author);
  assert.equal(current.entries.length, 3);
  assert.deepEqual(current.entries.find(e => e.id === a.tank.id), scored);
  assert(current.entries.every(e => !e.bot));
  assert.doesNotMatch(JSON.stringify([first, current, await call("list")]),
    /owner_hash|key_hash|masked_email|private|\.example|usermetadata|tkr_|strategy|alice\.token|12345678-1234/i);
  assert.doesNotMatch(JSON.stringify(await call("list")), /"author"|"avatar"|"linked"/);
  for (const file of readdirSync(dir)) {
    const contents = readFileSync(join(dir, file));
    for (const secret of [aliceInfo.email, bobInfo.email, aliceId, "alice.token", "Alice+private", "Guests.sub"])
      assert(!contents.includes(secret));
  }

  // A pre-profile v2 database only has the owner hash. Backfill upon verified sign-in.
  const db = new DatabaseSync(join(dir, "tanks.sqlite"));
  try { db.exec("DROP TABLE tank_authors"); } finally { db.close(); }
  assert.deepEqual(await call(path), { ...scored, author: null });
  await call("account", { headers: alice });
  assert.deepEqual(await call(path), scored);
  aliceInfo.email = "a@b.io";
  await call("account", { headers: alice });
  assert.equal((await call(path)).author, "***@***.io");
  aliceInfo.email = "zhang@domain.technology";
  await call("account", { headers: alice });
  assert.equal((await call(path)).author, "z***@d***.***");
  aliceInfo.is_anonymous = true;
  await call("account", { headers: alice });
  assert.equal((await call(path)).author, null);
  delete aliceInfo.is_anonymous;
  delete aliceInfo.email_confirmed_at;
  await call("account", { headers: alice });
  assert.equal((await call(path)).author, null);
  await call("submit", { body: { ...user, author: "fake", avatar: "fake" }, status: 400 });
  await call("profile/bot-orbit", { status: 400 });
  await call("profile/" + "t_" + "0".repeat(24), { status: 404 });
});

test("public games rank both guest participants; a verified claim retains the original record and history", async t => {
  const { call } = await isolated(t);
  authFixture(t, { email: "alice@example.org", email_confirmed_at: "2026-01-03T10:00:00Z" });
  const { key, tank } = await call("submit", { body: user });
  const other = await call("submit", { body: { name: "Rival", strategy: nextStrategy } });
  const path = "profile/" + tank.id;
  const before = await call(path);
  const body = { opponentIds: [other.tank.id] };
  assert.deepEqual(await call("leaderboard"), { entries: [] });
  const publicMatch = await call("challenge", { key, body });
  const publicBoard = await call("leaderboard");
  const guest = await call(path);
  assert.equal(guest.wins + guest.draws + guest.losses, 2);
  assert.equal(guest.avatar, before.avatar);
  assert.match(guest.avatar, /^[a-f0-9]{16}$/);
  assert.equal(publicBoard.entries.length, 2);
  assert(publicBoard.entries.every(p => !p.linked && p.author === null && !p.bot));
  assert.deepEqual(publicBoard.entries.find(p => p.id === tank.id), guest);
  assert.deepEqual(publicBoard.entries.find(p => p.id === other.tank.id), await call("profile/" + other.tank.id));
  assert.doesNotMatch(JSON.stringify(publicBoard), /owner_hash|key_hash|masked_email|tkr_|strategy|token/);
  const friendly = await call("challenge", { key, body: { ...body, friendly: true } });
  assert(friendly.friendly);
  assert.deepEqual(await call("leaderboard"), publicBoard);
  await call("submit", { key, body: { ...user, strategy: nextStrategy } });
  const history = await call("mine", { key });
  assert.deepEqual(history.matches.map(m => m.id), [friendly.id, publicMatch.id]);
  assert.deepEqual((await call("list")).tanks.find(p => p.id === tank.id), history.tank);
  const ranked = await call("leaderboard");
  assert.deepEqual(ranked.entries.find(p => p.id === tank.id), { ...guest, version: 2 });

  // A public ID or account alone cannot prove ownership of a guest tank.
  const accountSeat = { ...alice, "X-Tank-Id": tank.id };
  await call("bind", { headers: accountSeat, status: 401 });
  await call("bind", { key, status: 401 });
  await call("bind", { key, headers: { "X-Tank-Session": "expired" }, status: 401 });
  await call("bind", { key: "tkr_" + "q".repeat(43), headers: alice, status: 401 });
  await call("bind", { key: other.key, headers: alice, body: { tankId: tank.id }, status: 400 });
  assert.deepEqual(await call("account", { headers: alice }), { tanks: [] });
  assert.deepEqual(await call("leaderboard"), ranked);

  assert.deepEqual(await call("bind", { key, headers: alice }), { tank: history.tank });
  await call("bind", { key, headers: bob, status: 409 });
  assert.deepEqual(await call("account", { headers: bob }), { tanks: [] });
  assert.deepEqual(await call("account", { headers: alice }), { tanks: [history.tank] });
  assert.deepEqual(await call("mine", { headers: accountSeat }), history);
  assert.deepEqual(await call("mine", { key }), history);
  const claimed = await call(path);
  assert.equal(claimed.linked, true);
  assert.equal(claimed.author, "a***@e***.org");
  assert.deepEqual([claimed.wins, claimed.draws, claimed.losses], [guest.wins, guest.draws, guest.losses]);
  assert.deepEqual((await call("leaderboard")).entries, ranked.entries.map(p => p.id === tank.id ? claimed : p));
});

test("anonymous Supabase sessions cannot claim guest tanks or create account-owned entries", async t => {
  const { call } = await isolated(t);
  authFixture(t, { is_anonymous: true });
  await call("submit", { headers: alice, body: user, status: 401 });
  const { tank, key } = await call("submit", { body: user });
  await call("challenge", { key, body: { opponentId: bots[0].tank.id } });
  const record = await call("profile/" + tank.id);
  assert.equal(record.linked, false);
  assert.equal(record.wins + record.draws + record.losses, 2);
  await call("bind", { headers: alice, key, status: 401 });
  assert.deepEqual(await call("account", { headers: alice }), { tanks: [] });
  assert.deepEqual(await call("leaderboard"), { entries: [record] });
  await call("bind", { headers: bob, key });
  assert.equal((await call("profile/" + tank.id)).linked, true);
});

test("public scores qualify guests and accounts even without wins, but never qualify built-in tanks", async t => {
  const { call, dir } = await isolated(t);
  authFixture(t);
  const guest = await call("submit", { body: user });
  const member = await call("submit", { body: { name: "Member", strategy }, headers: alice });
  const unplayed = await call("submit", { body: { name: "No games", strategy }, headers: alice });
  const db = new DatabaseSync(join(dir, "tanks.sqlite"));
  try {
    db.prepare("UPDATE tanks SET draws=2 WHERE id=?").run(guest.tank.id);
    db.prepare("UPDATE tanks SET losses=2 WHERE id=?").run(member.tank.id);
    db.prepare("UPDATE tanks SET wins=10 WHERE id=?").run(bots[0].tank.id);
  } finally { db.close(); }
  const { entries } = await call("leaderboard");
  assert.deepEqual(entries.map(p => p.id).sort(), [guest.tank.id, member.tank.id].sort());
  assert.equal((await call("profile/" + unplayed.tank.id)).linked, true);
});

test("leaderboard orders all eligible players by public wins then win rate before limiting to 200", async t => {
  const { call, dir } = await isolated(t);
  const guest = await call("submit", { body: user });
  const db = new DatabaseSync(join(dir, "tanks.sqlite"));
  try {
    db.exec("BEGIN");
    db.prepare("UPDATE tanks SET wins=1000 WHERE id=?").run(guest.tank.id);
    const add = db.prepare("INSERT INTO tanks(id,name,name_key,key_hash,owner_hash,version,wins,draws,losses) VALUES (?,?,?,?,?,1,?,?,?)");
    for (let n = 1; n <= 201; n++) {
      const id = "t_" + n.toString(16).padStart(24, "0");
      add.run(id, "T" + n, "t" + n, "key-" + n, n % 2 ? "owner-" + n : null,
        n === 1 ? 9 : 8, n === 2 ? 1 : 0, n === 1 ? 91 : 0);
    }
    db.exec("COMMIT");
  } finally { db.close(); }
  const { entries } = await call("leaderboard");
  assert.equal(entries.length, 200);
  assert(entries.every(e => !e.bot));
  assert.deepEqual(entries.slice(0, 5).map(e => e.name), [user.name, "T1", "T3", "T4", "T5"]);
  assert.equal(entries.at(-1).name, "T200");
  assert.equal((await call("profile/t_" + "2".padStart(24, "0"))).name, "T2");
  assert.deepEqual(entries[0], await call("profile/" + guest.tank.id));
});

test("friendly duels keep a replay in both private histories and leave public stats and recent games intact", async t => {
  const { call } = await isolated(t);
  authFixture(t);
  const a = await call("submit", { body: user, headers: alice });
  const b = await call("submit", { body: { name: "B", strategy: nextStrategy }, headers: bob });
  const c = await call("submit", { body: { name: "C", strategy } });
  const lineup = { opponentIds: [b.tank.id] };
  const body = { ...lineup, friendly: true };
  const headers = { "Idempotency-Key": "friendly-first" };
  const key = a.key;
  const regular = await call("challenge", { body: lineup, key, headers: { "Idempotency-Key": "public-first" } });
  assert(!("friendly" in regular));
  const listBefore = await call("list");
  const boardBefore = await call("leaderboard");
  const match = await call("challenge", { body, headers: { ...headers, ...alice, "X-Tank-Id": a.tank.id } });
  const { games, ...summary } = match;
  assert.equal(match.friendly, true);
  assert.deepEqual(match.players.map(p => p.id), [a.tank.id, b.tank.id]);
  assert.equal(games.length, 2);
  assert.deepEqual(match.results, games.map(g => g.winner));
  assert.deepEqual(await call("list"), listBefore);
  assert.deepEqual(await call("leaderboard"), boardBefore);
  assert.deepEqual(await call("challenge", { body, headers, key }), match);
  assert.deepEqual(await call("replay/" + match.id), match);
  await call("challenge", { body: lineup, headers, key, status: 409 });
  await call("challenge", { body, key, headers: { "Idempotency-Key": "public-first" }, status: 409 });
  await call("challenge", { body: { ...body, opponentIds: [c.tank.id] }, headers, key, status: 409 });
  for (const player of [a, b]) {
    const personal = await call("mine", { key: player.key });
    assert.deepEqual(personal.matches, [summary, ...listBefore.matches]);
    assert.deepEqual(personal.tank, listBefore.tanks.find(tank => tank.id === player.tank.id));
  }
  assert.deepEqual((await call("mine", { key: c.key })).matches, []);
  assert.equal((await call("challenge", { body, key: c.key })).friendly, true);
  assert.deepEqual(await call("list"), listBefore);
  assert.deepEqual(await call("leaderboard"), boardBefore);
});

test("friendly requires another player's single tank, a valid seat, and an explicit mode", async t => {
  const { call } = await isolated(t);
  authFixture(t);
  const a = await call("submit", { body: user, headers: alice });
  const alias = await call("submit", { body: { name: "Alias", strategy }, headers: alice });
  const b = await call("submit", { body: { name: "Guest", strategy } });
  const c = await call("submit", { body: { name: "Other", strategy } });
  const body = { friendly: true, opponentIds: [b.tank.id] };
  await call("challenge", { body, status: 401 });
  await call("simulate", { body: { ...body, strategy }, status: 400 });
  for (const invalid of [
    ...[false, 1, null, "true"].map(friendly => ({ ...body, friendly })),
    { ...body, wins: 1 }, { ...body, seed: 42 }, { ...body, opponentIds: [a.tank.id] },
    { ...body, opponentIds: [alias.tank.id] }, { ...body, opponentIds: [b.tank.id, c.tank.id] },
    { ...body, opponentIds: [bots[0].tank.id] },
  ]) await call("challenge", { key: a.key, body: invalid, status: 400 });
  await call("challenge", { key: a.key, body: { ...body, opponentIds: ["t_" + "a".repeat(24)] }, status: 404 });
  assert.deepEqual((await call("mine", { key: a.key })).matches, []);
  // Two independent guest keys with no owner hashes are still distinct players.
  const guests = await call("challenge", { key: c.key, body });
  assert.equal(guests.friendly, true);
  assert.deepEqual((await call("list")).matches, []);
  await call("challenge", { key: a.key, body });
  assert.deepEqual(await call("leaderboard"), { entries: [] });
});

test("player search covers submissions outside the top 200 and restores ordered public seats", async t => {
  const { call } = await isolated(t);
  assert.deepEqual(await call("players"), { tanks: [] });
  const early = await call("submit", { body: { name: "小_Fox", strategy } });
  // Seed the rest of the isolated roster directly to avoid the HTTP write quota.
  const players = Array.from({ length: 201 }, (_, i) => submit("Pilot " + i, initialStrategy).tank);
  assert(!(await call("list")).tanks.some(t => t.id === early.tank.id));
  assert.deepEqual(await call("players?q="), { tanks: players.slice(-50).reverse() });
  assert.deepEqual(await call("players?q=" + early.tank.id), { tanks: [early.tank] });
  assert.deepEqual(await call("players?q=" + early.tank.id.slice(0, -1)), { tanks: [] });
  assert.deepEqual(await call("players?q=" + encodeURIComponent(" _ＦＯx ")), { tanks: [early.tank] });
  assert.deepEqual(await call("players?q=_"), { tanks: [early.tank] });
  assert.deepEqual(await call("players?q=%25"), { tanks: [] });
  const missing = "t_" + "0".repeat(24);
  const chosen = [players[15], early.tank, players[165]];
  assert.deepEqual(await call("players?ids=" + [chosen[0].id, missing, chosen[1].id, chosen[2].id].join("%2C")), { tanks: chosen });
  assert.deepEqual(await call("players?ids=" + missing), { tanks: [] });
  const update = await call("submit", { key: early.key, body: { name: early.tank.name, strategy: nextStrategy } });
  assert.deepEqual((await call("players")).tanks[0], update.tank);
  for (const query of [
    "ids=", "ids=" + bots[0].tank.id, "ids=t_bad", "ids=" + [missing, missing], "ids=" + missing + ",",
    "ids=" + players.slice(0, 17).map(t => t.id), "ids=" + missing + "&q=Pilot", "q=a&q=b",
    "ids=" + missing + "&ids=" + players[0].id, "q=" + "x".repeat(101), "q=%00", "strategy=yes",
  ]) await call("players?" + query, { status: 400 });
});

test("party replays freeze all 16 seats without exposing strategies or affecting public games", async t => {
  const { call } = await isolated(t);
  const players = Array.from({ length: 16 }, (_, i) => submit("Driver " + i, bots[i % bots.length].strategy));
  const key = players[0].key;
  const tankIds = players.map(p => p.tank.id);
  const opponentIds = tankIds.slice(1);
  const settings = { seed: 30, mode: "frenzy" };
  const headers = { "Accept-Encoding": "br, gzip" };
  const list = await call("list");
  const board = await call("leaderboard");
  const roster = players.map(p => p.tank);
  assert.deepEqual(await call("players?ids=" + tankIds), { tanks: roster });
  const watch = await call("scrimmage", { body: { tankIds, ...settings }, headers });
  assert.equal(watch.id, "scrimmage");
  assert(watch.friendly && watch.party);
  assert.deepEqual(watch.players, roster);
  assert.equal(watch.games.length, 16);
  assert(watch.games.every(game => game.mode === "frenzy"));
  assert.doesNotMatch(JSON.stringify(watch), /"strategy"|tkr_|key_hash|owner_hash|rerouteMs/);
  await call("replay/scrimmage", { status: 404 });
  for (const p of players) assert.deepEqual((await call("mine", { key: p.key })).matches, []);
  const body = { opponentIds, ...settings, friendly: true };
  const requestHeaders = { ...headers, "Idempotency-Key": "party-many" };
  const match = await call("challenge", { body, key, headers: requestHeaders });
  const { games, ...summary } = match;
  assert.match(match.id, /^m_[0-9a-f]{24}$/);
  assert(match.friendly && match.party);
  assert.equal(match.seed, settings.seed);
  assert.deepEqual(match.players, roster);
  assert.deepEqual(games, watch.games);
  assert.deepEqual(match.results, games.map(g => g.winner));
  assert.deepEqual(await call("replay/" + match.id, { headers }), match);
  assert.deepEqual(await call("list"), list);
  assert.deepEqual(await call("leaderboard"), board);
  const other = players.at(-1);
  await call("submit", { key: other.key, body: { name: other.tank.name, strategy: nextStrategy } });
  assert.deepEqual(await call("challenge", { body, key, headers: requestHeaders }), match);
  for (const p of players) assert.deepEqual((await call("mine", { key: p.key })).matches, [summary]);
});

test("a saved party is keyed by lineup, mode, seed and kind, distinct from older friendly duels", async t => {
  const { call } = await isolated(t);
  authFixture(t);
  const a = await call("submit", { body: user, headers: alice });
  const b = await call("submit", { body: { name: "B", strategy }, headers: bob });
  const key = a.key;
  const headers = { "Idempotency-Key": "party-retry" };
  const lineup = { opponentIds: [b.tank.id] };
  const duel = { ...lineup, friendly: true };
  const body = { ...duel, seed: 0, mode: "classic" };
  const match = await call("challenge", { body, headers: { ...headers, ...alice, "X-Tank-Id": a.tank.id } });
  assert(match.party && match.friendly);
  assert.equal(match.seed, 0);
  assert(match.games.every(game => !game.mode));
  assert.deepEqual(await call("challenge", { body, key, headers }), match);
  for (const other of [lineup, duel, { ...body, seed: 1 }, { ...body, mode: "frenzy" }])
    await call("challenge", { body: other, key, headers, status: 409 });
  const legacy = { "Idempotency-Key": "old-friendly" };
  const old = await call("challenge", { body: duel, key, headers: legacy });
  assert(old.friendly && !old.party);
  await call("challenge", { body, key, headers: legacy, status: 409 });
  assert.deepEqual((await call("list")).matches, []);
  assert.deepEqual(await call("leaderboard"), { entries: [] });
});

test("party and spectator requests reject malformed settings, duplicates, bots and missing seats", async t => {
  const { call } = await isolated(t);
  authFixture(t);
  const a = await call("submit", { body: user, headers: alice });
  const alias = await call("submit", { body: { name: "Also mine", strategy }, headers: alice });
  const b = await call("submit", { body: { name: "B", strategy } });
  const key = a.key;
  const settings = { seed: 2147483647, mode: "classic" };
  const party = { opponentIds: [b.tank.id], friendly: true, ...settings };
  const watch = { tankIds: [a.tank.id, b.tank.id], ...settings };
  await call("challenge", { body: party, status: 401 });
  for (const bad of [{ mode: undefined }, { seed: undefined }, { seed: null }, { seed: "1" }, { seed: 0.1 },
    { seed: -1 }, { seed: 2147483648 }, { mode: "free" }, { strategy }, { results: [] }]) {
    await call("scrimmage", { body: { ...watch, ...bad }, status: 400 });
    await call("challenge", { body: { ...party, ...bad }, key, status: 400 });
  }
  for (const opponentIds of [[], [b.tank.id, b.tank.id], [b.tank.id, bots[1].tank.id], [a.tank.id], [null],
    Array.from({ length: 16 }, (_, i) => "t_" + i.toString(16).repeat(24))]) {
    await call("challenge", { body: { ...party, opponentIds }, key, status: 400 });
    await call("scrimmage", { body: { ...watch, tankIds: [a.tank.id, ...opponentIds] }, status: 400 });
  }
  for (const bad of [{ friendly: undefined }, { friendly: false }, { opponentIds: [b.tank.id, alias.tank.id] }])
    await call("challenge", { body: { ...party, ...bad }, key, status: 400 });
  const missing = "t_" + "a".repeat(24);
  await call("challenge", { body: { ...party, opponentIds: [missing] }, key, status: 404 });
  await call("scrimmage", { body: { ...watch, tankIds: [b.tank.id, missing] }, status: 404 });
  assert.deepEqual((await call("mine", { key })).matches, []);
  const classic = await call("scrimmage", { body: watch });
  assert.equal(classic.seed, settings.seed);
  assert(classic.games.every(g => !g.mode));
});

test("spectator simulations have a separate per-seat budget from saved parties", async t => {
  const { call } = await isolated(t);
  const players = Array.from({ length: 7 }, (_, i) => submit("Viewer " + i, bots[i].strategy));
  const tankIds = players.map(p => p.tank.id);
  const settings = { seed: 42, mode: "classic" };
  const body = { ...settings, tankIds };
  for (let i = 0; i < 4; i++) await call("scrimmage", { body });
  await call("scrimmage", { body, status: 429 });
  assert.deepEqual((await call("mine", { key: players[0].key })).matches, []);
  const party = await call("challenge", {
    key: players[0].key, body: { ...settings, opponentIds: tankIds.slice(1), friendly: true },
  });
  assert(party.party && party.friendly);
  assert.equal(party.games.length, 7);
});
