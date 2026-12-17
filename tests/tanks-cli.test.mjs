import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { simulateSeries } from "../lib/tanks/engine.ts";
import { bots, initialStrategy, parseStrategy, presets } from "../lib/tanks/strategy.ts";

const run = promisify(execFile);
const cli = fileURLToPath(new URL("../public/tanks-cli.mjs", import.meta.url));

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), "tokrace-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function invoke(cwd, args, { env = {}, error = false, text = false } = {}) {
  const opts = { cwd, env: { HOME: cwd, USERPROFILE: cwd, ...env }, timeout: 15_000 };
  const result = await run(process.execPath, [cli, ...args, ...(text ? [] : ["--json"])], opts).catch(
    (e) => e,
  );
  assert.ok(!/tkr_[\w-]{43}/.test(result.stderr + result.stdout), "CLI printed a secret");
  assert.equal(result.code ?? 0, error ? 1 : 0, result.stderr || result.stdout);
  assert.equal(error ? result.stdout : result.stderr, "");
  const message = error ? result.stderr : result.stdout;
  return text ? message : JSON.parse(message);
}

async function server(t, handler) {
  const instance = createServer(handler);
  await new Promise((resolve) => instance.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => instance.close(resolve)));
  return "http://127.0.0.1:" + instance.address().port;
}

test("standalone init and validation agree with the web strategy parser", async (t) => {
  const dir = workspace(t);
  const init = await invoke(dir, ["init"]);
  assert.equal(init.file, "strategy.json");
  assert.deepEqual(parseStrategy(JSON.stringify(init.strategy)), init.strategy);
  assert.ok(!("targetStability" in init.strategy), "the v2 starter works with pre-stability clients");
  assert.ok(init.strategy.rules.some((rule) => rule.when === "crowded"));
  for (const path of ["../public/tanks-agent.md", "../docs/tanks-cli.md"]) {
    const guide = readFileSync(new URL(path, import.meta.url), "utf8");
    const sample = guide.split("```json")[1].split("```")[0];
    assert.deepEqual(parseStrategy(sample), init.strategy);
    assert.match(guide, /"targetStability": "focused"/);
    for (const key of ["preferredGap", "pursuitMs", "roamRadius"]) assert.ok(guide.includes(key));
  }
  const { help } = await invoke(dir, ["--help"]);
  assert.ok(help.includes("http://127.0.0.1:3000"));
  assert.match(help, /targetStability.*flexible.*focused/);
  assert.match(help, /preferredGap.*pursuitMs.*roamRadius/);
  assert.match((await invoke(dir, ["init"], { error: true })).error, /已存在/);
  assert.deepEqual((await invoke(dir, ["validate"])).strategy, init.strategy);
  const legacy = { format: "tokrace.tanks/2", route: "shortest", rerouteMs: 1000, shoot: "onSight" };
  const base = JSON.stringify(legacy);
  const rules = [
    { when: "danger", dodge: "brake" },
    { when: "crowded", target: "leader" },
    { when: "duel", speed: "fast" },
    { when: "blocked", route: "fewTurns" },
    { when: "moving", shoot: "always" },
    { when: "hidden", speed: "normal" },
    { when: "visible", target: "visible" },
    { when: "stuck", route: "shortest", speed: "slow", dodge: "off", shoot: "onSight", target: "nearest" },
  ];
  const withFields = (fields) => JSON.stringify({ ...legacy, ...fields });
  const cases = [
    base,
    ...presets.map((p) => JSON.stringify(p)),
    withFields({ speed: "slow", dodge: "brake", target: "visible", fireIntervalMs: 3000, rules }),
    withFields({ speed: "fast", dodge: "sidestep", target: "leader", fireIntervalMs: 900 }),
    withFields({ rules: [...rules, rules[0]] }),
    withFields({ rules: [rules[1], rules[1]] }),
    withFields({ rules: [{ when: "danger", dodge: "brake", fireIntervalMs: 900 }] }),
    withFields({ rules: [{ when: "crowded", speed: "slow", rerouteMs: 250 }] }),
    withFields({ rules: [{ when: "duel", target: "bad" }] }),
    withFields({ speed: "bad" }),
    withFields({ dodge: true }),
    withFields({ target: null }),
    withFields({ targetStability: "flexible" }),
    withFields({ targetStability: "focused", target: "visible", rules }),
    withFields({ preferredGap: 2.5, pursuitMs: 3000, roamRadius: 8, rules: [
      { when: "visible", preferredGap: 1.5 }, { when: "hidden", pursuitMs: 0 }, { when: "crowded", roamRadius: 1 },
    ] }),
    ...[{ preferredGap: 1.2 }, { preferredGap: "1" }, { pursuitMs: -1 }, { pursuitMs: 3001 },
      { pursuitMs: 1.5 }, { roamRadius: 0 }, { roamRadius: 9 }, { roamRadius: null }].flatMap(fields =>
        [withFields(fields), withFields({ rules: [{ when: "duel", ...fields }] })]),
    base.replace("{", '{"pursuitMs":0,"pursuitM\\u0073":10,'),
    ...["", "Focused", "sticky", 1, null, true, ["focused"]].map((targetStability) => withFields({ targetStability })),
    withFields({ rules: [{ when: "crowded", target: "leader", targetStability: "focused" }] }),
    base.replace("{", '{"targetStability":"flexible","targetStabilit\\u0079":"focused",'),
    ...[899, 3001, 900.5, "900", null].map((fireIntervalMs) => withFields({ fireIntervalMs })),
    base.replace("1000", "250"),
    base.replace("1000", "3000"),
    JSON.stringify({ ...initialStrategy, rules: [] }),
    JSON.stringify({ ...initialStrategy, rules: [{ when: "hidden", shoot: "always" }] }),
    "{",
    "[]",
    base + " ".repeat(16384),
    base.replace("1000", "249"),
    base.replace("1000", "3001"),
    base.replace("1000", "255.5"),
    base.replace("1000", '0,"reroute\\u004ds":1000'),
    base.replace("shortest", "unknown"),
    base.replace("onSight", "true"),
    base.replace("{", '{"unknown":true,'),
    JSON.stringify({ ...initialStrategy, rules: [{ when: "moving" }] }),
    JSON.stringify({ ...initialStrategy, rules: [{ when: "unknown", route: "shortest" }] }),
    JSON.stringify({
      ...initialStrategy,
      rules: [
        { when: "stuck", route: "shortest" },
        { when: "stuck", shoot: "always" },
      ],
    }),
  ];
  for (const text of cases) {
    writeFileSync(join(dir, "in.json"), text);
    let expected;
    try {
      expected = parseStrategy(text);
    } catch {
      /* Expect the CLI to reject it too. */
    }
    const data = await invoke(dir, ["validate", "in.json"], { error: !expected });
    if (expected) assert.deepEqual(data.strategy, expected);
    else assert.ok(data.error);
  }
});

test("reject missing, repeated, excessive or invalid opponents before sending anything", async (t) => {
  const dir = workspace(t);
  let sent = false;
  const url = await server(t, (_req, res) => {
    sent = true;
    res.writeHead(400).end();
  });
  await invoke(dir, ["init"]);
  const env = { TOKRACE_TANKS_URL: url, TOKRACE_TANK_KEY: "tkr_" + "a".repeat(43) };
  const bad = (args) => invoke(dir, args, { env, error: true });
  for (const value of [
    "bot-orbit,",
    "bot-rover,bot-rover",
    "bogus",
    Array.from({ length: 16 }, (_, i) => "t_" + i.toString(16).padStart(24, "0")).join(","),
  ]) {
    await bad(["simulate", "--opponent", value]);
    await bad(["challenge", value]);
  }
  await bad(["simulate", "--opponent", "bot-rover,t_" + "b".repeat(24)]);
  assert.match((await bad(["challenge", "bot-rover", "--seed", "42"])).error, /不支持 --seed/);
  await bad(["challenge"]);
  assert.equal(sent, false);
});

test("refuse nonlocal HTTP, unbound environment keys and redirects", async (t) => {
  const dir = workspace(t);
  let redirected = false;
  const base = await server(t, (req, res) => {
    if (req.url === "/moved") redirected = true;
    res.writeHead(307, { Location: "/moved" }).end();
  });
  const bad = (args, env) => invoke(dir, args, { error: true, env });
  assert.match((await bad(["list", "--server", "http://example.invalid"])).error, /HTTPS/);
  const env = { TOKRACE_TANK_KEY: "tkr_" + "x".repeat(43) };
  assert.match((await bad(["me"], env)).error, /TOKRACE_TANKS_URL/);
  assert.match((await bad(["me", "--server", base], env)).error, /TOKRACE_TANKS_URL/);
  assert.match((await bad(["me", "--server", base], {
    ...env, TOKRACE_TANKS_URL: "http://127.0.0.1:3000",
  })).error, /TOKRACE_TANKS_URL/);
  assert.match((await bad(["me"], { ...env, TOKRACE_TANKS_URL: base })).error, /重定向/);
  assert.equal(redirected, false);
});

async function appServer(t, observe = () => {}) {
  // Each ephemeral site gets independent request quotas as well as its own database.
  const { GET, POST } = await import(
    "../app/api/tanks/[[...path]]/route.ts?site=" + encodeURIComponent(t.name)
  );
  const previous = process.env.TOKRACE_TANKS_DIR;
  process.env.TOKRACE_TANKS_DIR = join(workspace(t), "store");
  t.after(() => {
    if (previous === undefined) delete process.env.TOKRACE_TANKS_DIR;
    else process.env.TOKRACE_TANKS_DIR = previous;
  });
  return server(t, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = new Request("http://127.0.0.1" + req.url, {
      method: req.method,
      headers: req.headers,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    });
    const path = req.url.split("/").slice(3);
    if (["simulate", "challenge"].includes(path[0])) observe(JSON.parse(Buffer.concat(chunks).toString()));
    const result = await (req.method === "GET" ? GET : POST)(request, { params: Promise.resolve({ path }) });
    res.writeHead(result.status, Object.fromEntries(result.headers)).end(Buffer.from(await result.arrayBuffer()));
  });
}

test("legacy and explicit flexible share a version; focused survives CLI save, export and seeded trials", async (t) => {
  const dir = workspace(t);
  const env = { TOKRACE_TANKS_URL: await appServer(t) };
  const call = (...args) => invoke(dir, args, { env });
  const { strategy } = await call("init");
  const submit = async (file) => (await call("submit", file, "--name", "Nova")).tank.version;
  const trial = (file) => call("simulate", file, "--opponent", "bot-orbit,bot-comet", "--seed", "42");
  const write = (mode) => writeFileSync(join(dir, mode + ".json"), JSON.stringify({ ...strategy, targetStability: mode }));
  write("flexible");
  write("focused");
  assert.match(await invoke(dir, ["validate"], { text: true }), /灵活/);
  assert.match(await invoke(dir, ["validate", "focused.json"], { text: true }), /专注/);
  assert.deepEqual((await call("validate", "flexible.json")).strategy, strategy);
  assert.equal(await submit("strategy.json"), 1);
  assert.equal(await submit("flexible.json"), 1);
  assert.deepEqual((await trial("flexible.json")).games, (await trial("strategy.json")).games);
  assert.equal(await submit("focused.json"), 2);
  const mine = await call("me", "--name", "Nova", "--out", "export.json");
  assert.deepEqual(mine.strategy, { ...strategy, targetStability: "focused" });
  assert.deepEqual((await call("validate", "export.json")).strategy, mine.strategy);
  assert.deepEqual((await trial("export.json")).games, (await trial("focused.json")).games);
  assert.equal(await submit("export.json"), 2);
});

test("backup-key and connect bind to the site, verify ownership and never overwrite", async (t) => {
  const source = workspace(t),
    dest = workspace(t);
  const url = await appServer(t);
  const env = { TOKRACE_TANKS_URL: url };
  const file = join(source, "Nova.private.json");
  const backup = ["backup-key", "--name", "Nova", "--out", file];
  const connect = ["connect", file];
  const call = (dir, args, error = false) => invoke(dir, args, { env, error });
  await call(source, ["init"]);
  const { tank } = await call(source, ["submit", "--name", "Nova"]);
  await call(source, ["backup-key", "--name", "Nova"], true);
  assert.deepEqual(await call(source, backup), { server: url, tank: "Nova", file });
  if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
  const data = readFileSync(file, "utf8");
  const parsed = JSON.parse(data);
  assert.deepEqual(Object.keys(parsed).sort(), ["key", "server", "tank"]);
  assert.ok(parsed.server === url && parsed.tank === "Nova" && /^tkr_[\w-]{43}$/.test(parsed.key));
  assert.match((await call(source, backup, true)).error, /已存在/);
  assert.ok(readFileSync(file, "utf8") === data);
  const blocked = { env: { ...env, TOKRACE_TANK_KEY: parsed.key }, error: true };
  for (const args of [connect, [...backup.slice(0, -1), "other.json"]]) {
    assert.match((await invoke(dest, args, blocked)).error, /TOKRACE_TANK_KEY/);
  }
  let sent = false;
  const wrong = await server(t, (_req, res) => {
    sent = true;
    res.writeHead(403).end();
  });
  assert.match((await call(dest, [...connect, "--server", wrong], true)).error, /站点不符/);
  assert.equal(sent, false);
  const other = "tkr_" + "x".repeat(43);
  for (const invalid of [
    data.replace("{", '{"server":"https://example.invalid",'),
    JSON.stringify({ ...parsed, server: undefined }),
    JSON.stringify({ ...parsed, key: other }),
    JSON.stringify({ ...parsed, tank: "Other" }),
  ]) {
    writeFileSync(join(dest, "bad.json"), invalid);
    await call(dest, ["connect", "bad.json"], true);
  }
  assert.deepEqual(readdirSync(dest), ["bad.json"]);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await call(dest, connect), { server: url, tank: "Nova" });
  }
  assert.equal((await call(dest, ["me", "--name", "nova"])).tank.id, tank.id);
  const dir = join(dest, ".tokrace-tanks");
  const privateFile = join(dir, readdirSync(dir)[0]);
  if (process.platform !== "win32") assert.equal(statSync(privateFile).mode & 0o777, 0o600);
  writeFileSync(privateFile, other);
  assert.match((await call(dest, connect, true)).error, /未覆盖/);
  assert.ok(readFileSync(privateFile, "utf8") === other);
});

for (const n of [3, 4]) {
  test(n + " tanks play rotating rounds across CLI, API, history and anonymous replay", async (t) => {
    const dir = workspace(t);
    const calls = [];
    const env = { TOKRACE_TANKS_URL: await appServer(t, (body) => calls.push(body)) };
    const call = (...args) => invoke(dir, args, { env });
    const botIds = ["bot-orbit", "bot-comet", "bot-rover"];
    const start = await call("init");
    const { tank } = await call("submit", "--name", "Nova");
    assert.deepEqual((await call("me", "--name", "Nova")).strategy, start.strategy);
    const rival = (await call("submit", "--name", "Rival")).tank;
    const training = botIds.slice(0, n - 1);
    const trial = await call(
      "simulate",
      "--opponent",
      training.join(","),
      "--seed",
      "42",
      "--out",
      "practice.json",
    );
    const browser = simulateSeries(
      [start.strategy, ...training.map((id) => bots.find((b) => b.tank.id === id).strategy)],
      42,
    );
    const saved = JSON.parse(readFileSync(join(dir, trial.file), "utf8"));
    assert.ok(
      JSON.stringify(saved.games) === JSON.stringify(browser),
      "trial frames differ from browser engine",
    );
    assert.deepEqual(
      trial.players.slice(1).map((p) => p.id),
      training,
    );
    assert.equal(trial.games.length, n);
    assert.equal(trial.url, null);
    assert.deepEqual(calls.at(-1).opponentIds, training);
    assert.ok(!("opponentId" in calls.at(-1)));
    const opponents = [rival.id, ...botIds.slice(0, n - 2)];
    const args = ["challenge", opponents.join(","), "--name", "Nova", "--request-id", "rotation-" + n];
    const match = await call(...args);
    assert.deepEqual(calls.at(-1), { opponentIds: opponents });
    assert.deepEqual(
      match.players.map((p) => p.id),
      [tank.id, ...opponents],
    );
    assert.equal(match.games.length, n);
    assert.deepEqual(
      match.results,
      match.games.map((game) => game.winner),
    );
    assert.ok(match.games.every((game) => game.shots.length === n));
    assert.equal((await call(...args)).id, match.id);
    const replay = await call("replay", match.id, "--out", "replay" + n + ".json");
    assert.deepEqual(replay.games, match.games);
    const { games } = JSON.parse(readFileSync(join(dir, replay.file), "utf8"));
    assert.ok(games.every((g) => g.frames[0][0].length === n));
    const printed = await invoke(dir, ["replay", match.id], { env, text: true });
    for (const [i, player] of match.players.entries()) {
      const score = match.results.filter((winner) => winner === i).length;
      assert.ok(printed.includes(player.name + " " + score + "胜"));
    }
    assert.ok(printed.includes("第 " + n + " 局"));
    assert.ok(printed.includes(match.url));
    const lobby = await call("list");
    const mine = await call("me", "--name", "Rival");
    assert.equal(lobby.matches.length, 1);
    assert.deepEqual(mine.matches, lobby.matches);
    assert.equal(mine.tank.wins + mine.tank.draws + mine.tank.losses, n);
  });
}

test("two CLI players submit, update, play and replay via the actual route handlers", async (t) => {
  const alice = workspace(t),
    bob = workspace(t);
  const calls = [];
  const url = await appServer(t, (body) => calls.push(body));
  const runAs = (dir, args, error = false) => invoke(dir, args, { env: { TOKRACE_TANKS_URL: url }, error });
  for (const dir of [alice, bob]) await runAs(dir, ["init"]);
  const practice = await runAs(alice, ["simulate", "--seed", "0"]);
  assert.equal(calls.at(-1).opponentId, "bot-comet");
  assert.ok(!("opponentIds" in calls.at(-1)));
  assert.equal(practice.url, null);
  assert.equal(practice.seed, 0);
  assert.equal(practice.games.length, 2);
  assert.equal((await runAs(alice, ["list"])).matches.length, 0);
  const a = await runAs(alice, ["submit", "--name", "小彗星"]);
  assert.ok(a.created);
  assert.equal(a.tank.version, 1);
  const keyDir = join(alice, ".tokrace-tanks");
  const keyPath = join(keyDir, readdirSync(keyDir)[0]);
  if (process.platform !== "win32") {
    assert.equal(statSync(keyDir).mode & 0o777, 0o700);
    assert.equal(statSync(keyPath).mode & 0o777, 0o600);
  }
  const key = readFileSync(keyPath, "utf8").trim();
  const env = { TOKRACE_TANK_KEY: key, TOKRACE_TANKS_URL: url };
  assert.equal((await invoke(bob, ["me"], { env })).tank.id, a.tank.id);
  await invoke(bob, ["challenge", "bot-orbit", "--name", "乙"], { env, error: true });
  await runAs(bob, ["submit", "--name", "小彗星"], true);
  assert.deepEqual(readdirSync(join(bob, ".tokrace-tanks")), []);
  const b = await runAs(bob, ["submit", "--name", "乙"]);
  writeFileSync(join(alice, "strategy.json"), JSON.stringify({ ...initialStrategy, rerouteMs: 750 }));
  const changed = await runAs(alice, ["submit", "--name", "小彗星"]);
  assert.equal(changed.created, false);
  assert.equal(changed.tank.version, 2);
  const challenge = ["challenge", b.tank.id, "--name", "小彗星", "--request-id", "match001"];
  const match = await runAs(alice, challenge);
  assert.deepEqual(calls.at(-1), { opponentId: b.tank.id });
  assert.equal(match.games.length, 2);
  assert.equal(match.players[0].version, 2);
  assert.equal(match.url, url + "/tanks?match=" + match.id);
  assert.equal((await runAs(alice, challenge)).id, match.id);
  const list = await runAs(bob, ["list"]);
  assert.equal(list.matches.length, 1);
  assert.ok(!("strategy" in list.tanks[0]));
  const mine = await runAs(bob, ["me", "--name", "乙", "--out", "export.json"]);
  assert.deepEqual(mine.strategy, JSON.parse(readFileSync(join(bob, "export.json"), "utf8")));
  assert.equal(mine.matches[0].id, match.id);
  const replay = await runAs(bob, ["replay", match.id, "--out", "replay.json"]);
  assert.deepEqual(replay.games, match.games);
  assert.ok(JSON.parse(readFileSync(join(bob, "replay.json"), "utf8")).games[0].frames.length);
  await runAs(bob, ["replay", match.id, "--out", "replay.json"], true);
  const extra = await runAs(alice, ["submit", "--name", "第三辆车"]);
  assert.notEqual(extra.tank.id, a.tank.id);
  assert.equal((await runAs(alice, ["me", "--name", "小彗星"])).tank.id, a.tank.id);
});

test("CLI retries a gateway error with the original challenge ID even without --request-id", async (t) => {
  const dir = workspace(t);
  const ids = [];
  const url = await server(t, (req, res) => {
    ids.push(req.headers["idempotency-key"]);
    req.resume();
    if (ids.length === 1) return res.writeHead(502).end("Bad Gateway");
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
      id: "m_retry", players: [{name:"Nova"},{name:"Orbit"}], results: [null],
      games:[{winner:null,reason:"timeout",shots:[1,1],frames:[[],[]]}],
    }));
  });
  const env = { TOKRACE_TANK_KEY: "tkr_" + "x".repeat(43), TOKRACE_TANKS_URL: url };
  const match = await invoke(dir, ["challenge","bot-orbit"], {env});
  assert.equal(match.id,"m_retry");
  assert.equal(ids.length,2);
  assert.match(ids[0],/^[a-f0-9-]{36}$/);
  assert.equal(ids[1],ids[0]);
});

test("standalone CLI runs nine-way practice and public challenge; all bot IDs are supported",async t=>{
  const dir=workspace(t);
  const env={TOKRACE_TANKS_URL:await appServer(t)};
  const ids=bots.map(b=>b.tank.id);
  const call=(...args)=>invoke(dir,args,{env});
  await call("init");
  await call("submit","--name","BigRace");
  const practice=await call("simulate","--opponent",ids.join(","),"--seed","42");
  assert.equal(practice.games.length,9);
  const race=await call("challenge",ids.join(","),"--name","BigRace");
  assert.equal(race.games.length,9);
  assert.deepEqual(race.players.slice(1).map(v=>v.id),ids);
  const check=await call("replay",race.id);
  assert.deepEqual(check.results,race.results);
});
