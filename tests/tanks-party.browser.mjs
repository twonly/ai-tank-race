// After next build: node tests/tanks-party.browser.mjs
// The browser and fixtures use only this disposable server and its empty database.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "playwright";

const build = path.resolve(process.env.TANKS_TEST_BUILD || process.cwd());
assert(fs.existsSync(path.join(build, ".next/BUILD_ID")), "Run next build first");
const shots = process.env.TANKS_TEST_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const reserve = createServer().listen(0, "127.0.0.1");
await once(reserve, "listening");
const port = reserve.address().port;
await new Promise(resolve => reserve.close(resolve));
const origin = "http://127.0.0.1:" + port;
const api = origin + "/api/tanks/";
const home = fs.mkdtempSync(path.join(os.tmpdir(), "tanks-party-"));
const server = spawn(process.execPath, [
  path.resolve("node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", String(port),
], {
  cwd: build, stdio: "ignore",
  env: { PATH: process.env.PATH, HOME: home, TOKRACE_TANKS_DIR: home, NEXT_TELEMETRY_DISABLED: "1" },
});
let browser;
const errors = [];
const publicOnly = text => assert(!/tkr_|"strategy"|rerouteMs|key_hash|owner_hash|request_id|access_token/i.test(text),
  "Private data appeared in a public response or link");
async function read(endpoint) {
  const response = await fetch(api + endpoint, { redirect: "error" });
  assert(response.ok, endpoint + " " + response.status);
  const text = await response.text();
  publicOnly(text);
  return JSON.parse(text);
}
async function submit(name, rerouteMs) {
  const strategy = JSON.stringify({ format: "tokrace.tanks/2", route: "shortest", rerouteMs, shoot: "onSight" });
  const response = await fetch(api + "submit", {
    method: "POST", redirect: "error", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, strategy }),
  });
  assert(response.ok, "Fixture registration failed " + response.status);
  return response.json();
}

async function room(url, width, key) {
  const en = url.startsWith(origin + "/en/");
  const t = (zh, english) => en ? english : zh;
  const page = await browser.newPage({
    viewport: { width, height: width < 600 ? 812 : 940 }, hasTouch: width < 600, serviceWorkers: "block",
  });
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => errors.push(error.name));
  await page.addInitScript(credential => {
    if (credential) sessionStorage.setItem("tokrace.tanks.credential", credential);
    Object.defineProperty(navigator, "clipboard", { value: { async writeText(text) { window.lineupLink = text; } } });
  }, key);
  const writes = [];
  await page.route("**/*", route => {
    const req = route.request();
    if (new URL(req.url()).origin !== origin) return route.abort();
    if (req.url() === api + "auth-status") return route.fulfill({ json: { google: false, github: false } });
    if (req.method() !== "GET") {
      writes.push(req.url().slice(origin.length));
      if (![api + "challenge", api + "scrimmage", api + "submit"].includes(req.url())) return route.abort();
    }
    return route.continue();
  });
  await page.goto(url);
  const setup = page.locator("[data-match-start]");
  const button = name => setup.getByRole("button", { name, exact: true });
  const friends = t("朋友组局", "Friends"), enter = t("我也参赛", "Enter my tank");
  const start = button(t("开始比赛", "Start match"));
  const seed = setup.getByLabel(t("地图编号", "Map number"), { exact: true });
  const search = setup.getByLabel(t("搜索玩家坦克", "Search player tanks"), { exact: true });
  const pressed = async (name, active = true) => {
    assert.equal(await button(name).getAttribute("aria-pressed"), String(active), name);
  };
  const check = async name => {
    await page.evaluate(() => document.fonts.ready);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + " overflow");
    if (shots) await page.screenshot({ path: path.join(shots, "party-" + name + ".png"), fullPage: true });
  };
  if (!new URL(url).searchParams.has("kind")) await button(friends).click();
  await search.waitFor();
  await pressed(friends);
  if (key) await pressed(enter);
  else assert.equal(await button(enter).count(), 0);
  const pick = async (query, car) => {
    await search.fill(query);
    await button(car.name).click();
    await search.fill("");
    await pressed(car.name);
  };
  const verify = async (cars, map, mode) => {
    await setup.locator('canvas[data-map="' + map + '"][data-players="' + cars.length + '"]').waitFor();
    await pressed(friends);
    assert.equal(await seed.inputValue(), String(map));
    await pressed(mode === "classic" ? t("经典模式", "Classic mode") : t("狂暴模式", "Frenzy mode"));
    if (key) await pressed(enter);
    for (const car of key ? cars.slice(1) : cars) await pressed(car.name);
    assert(await start.isEnabled());
  };
  const race = async (cars, map, mode) => {
    const endpoint = key ? "challenge" : "scrimmage";
    assert.deepEqual(writes, [], "Opening or configuring a lineup must not create a match");
    const [response] = await Promise.all([page.waitForResponse(api + endpoint), start.click()]);
    assert(response.ok(), endpoint + " " + response.status());
    const ids = cars.map(car => car.id);
    const req = response.request();
    assert.equal(req.method(), "POST");
    publicOnly(req.postData());
    assert.deepEqual(req.postDataJSON(), key
      ? { opponentIds: ids.slice(1), friendly: true, seed: map, mode }
      : { tankIds: ids, seed: map, mode });
    if (!key) assert(!req.headers().authorization && !req.headers()["x-tank-session"]);
    const text = await response.text();
    publicOnly(text);
    const match = JSON.parse(text);
    assert.deepEqual(match.players.map(p => p.id), ids);
    assert.equal(match.seed, map);
    assert.equal(match.games.length, cars.length);
    assert(match.games.every(game => (game.mode ?? "classic") === mode));
    const replay = page.locator('.spectator[data-mode="' + mode + '"][data-players="' + cars.length + '"]');
    await replay.getByRole("button", { name: t("暂停", "Pause"), exact: true }).click();
    assert.equal(await replay.locator("canvas").getAttribute("aria-label"), cars.map(c => c.name).join(" vs "));
    if (key) {
      assert.equal(match.friendly, true);
      assert.match(match.id, /^m_[a-f0-9]{24}$/);
      assert.equal(new URL(page.url()).searchParams.get("match"), match.id);
      assert.deepEqual((await read("replay/" + match.id)).players, match.players);
    } else assert(!new URL(page.url()).searchParams.has("match"));
    await page.getByRole("button", { name: t(/^原阵容再开/, /^Rematch setup/) }).click();
    await verify(cars, map, mode);
    assert.deepEqual(writes, ["/api/tanks/" + endpoint]);
    return match;
  };
  return { page, writes, pick, start, button, verify, seed, pressed, race, check };
}

try {
  for (let i = 0; i < 120 && server.exitCode === null; i++) {
    if ((await fetch(api + "list", { redirect: "error" }).catch(() => null))?.ok) break;
    await wait(100);
  }
  assert.deepEqual((await read("list")).matches, []);
  const host = await submit("MoonPilot", 500);
  const a = await submit("SilverLake", 1000);
  const b = await submit("云梯", 1500);
  const rivals = [a.tank, b.tank], all = [host.tank, ...rivals];
  const baseline = await read("list");
  browser = await chromium.launch();

  const guest = await room(origin + "/en/tanks?tab=start&kind=friends", 320);
  await guest.pick(a.tank.name, a.tank);
  assert(await guest.start.isDisabled(), "A spectator must pick at least two tanks");
  await guest.pick(origin + "/tanks?invite=" + b.tank.id, b.tank);
  await guest.seed.fill("0");
  await guest.verify(rivals, 0, "classic");
  await guest.check("spectator-320");
  await guest.race(rivals, 0, "classic");
  assert.deepEqual(await read("list"), baseline);
  console.log("PASS 320 EN spectator, invitation search, unranked scrimmage and rematch");

  const owner = await room(origin + "/tanks?tab=start", 1366, host.key);
  await owner.pick(a.tank.id, a.tank);
  await owner.pick(b.tank.name, b.tank);
  await owner.button("开阔 #194").click();
  await owner.button("狂暴模式").click();
  await owner.button("我也参赛").click();
  await owner.pressed("我也参赛", false);
  await owner.button("我也参赛").click();
  await owner.verify(all, 194, "frenzy");
  await owner.check("host-1366");
  await owner.button("复制组局链接").click();
  await owner.page.waitForFunction(() => !!window.lineupLink);
  const link = new URL(await owner.page.evaluate(() => window.lineupLink));
  assert.equal(link.origin, origin);
  assert.equal(link.pathname, "/tanks");
  assert(!link.hash && !link.username && !link.password);
  const values = [...link.searchParams.values()];
  publicOnly(decodeURIComponent(link.search));
  assert.deepEqual(values.flatMap(value => value.match(/t_[a-f0-9]{24}/g) ?? []), all.map(c => c.id));
  assert(values.every(value => ["start", "friends", "194", "frenzy"].includes(value) ||
    /^(?:t_[a-f0-9]{24})(?:,t_[a-f0-9]{24})*$/.test(value)));
  const viewer = await room(link.href, 390);
  await viewer.verify(all, 194, "frenzy");
  await viewer.check("shared-390");
  assert.deepEqual(viewer.writes, [], "Opening the link must only preview the match");
  console.log("PASS anonymous 390 ZH receiver, public IDs only, lineup restored without a POST");

  const friendly = await owner.race(all, 194, "frenzy");
  assert.deepEqual(await read("list"), baseline);
  assert.deepEqual((await read("leaderboard")).entries, []);
  for (const player of [host, a, b]) {
    const mine = await fetch(api + "mine", { redirect: "error", headers: { Authorization: "Bearer " + player.key } });
    assert(mine.ok);
    assert.deepEqual((await mine.json()).matches.map(m => m.id), [friendly.id]);
  }
  await viewer.button("提交我的坦克参赛 ↗").click();
  await viewer.page.getByLabel("坦克名", { exact: true }).fill("NewFriend");
  await viewer.page.getByRole("button", { name: "提交参赛", exact: true }).click();
  await viewer.pressed("我也参赛");
  await viewer.page.locator('canvas[data-map="194"][data-players="4"]').waitFor();
  await viewer.pressed("狂暴模式");
  for (const car of all) await viewer.pressed(car.name);
  assert.deepEqual(viewer.writes, ["/api/tanks/submit"], "Registration returns to setup without starting a match");
  await viewer.check("new-player-390");
  console.log("PASS new friend submits, returns to the shared lineup and chooses when to start");
  assert.deepEqual(errors, []);
  console.log("PASS 1366 ZH three-player friendly, replay, rematch, private histories and unchanged leaderboard");
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) {
    const closed = once(server, "exit");
    server.kill("SIGTERM");
    await closed;
  }
  fs.rmSync(home, { recursive: true, force: true });
}
