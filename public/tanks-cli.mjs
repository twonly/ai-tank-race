#!/usr/bin/env node
// AI Tank Race by TOKRACE. A single-file client for Node.js 22+. Never evaluates submissions.
import { createHash, randomUUID } from "node:crypto";
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const DEFAULT_URL = "http://127.0.0.1:3000";
const HELP = [
  "AI Tank Race · TOKRACE · Node.js 22+",
  "node tanks-cli.mjs init [文件]                         新建策略，默认 strategy.json",
  "node tanks-cli.mjs validate [文件]                     离线校验",
  "node tanks-cli.mjs simulate [文件] [--opponent bot-orbit,bot-comet,bot-rover] [--seed 42]",
  "node tanks-cli.mjs submit [文件] --name 小彗星          首次注册，再次提交更新版本",
  "node tanks-cli.mjs list                                查看对手 ID 和最近比赛",
  "node tanks-cli.mjs challenge ID1,ID2,ID3 --name 小彗星  公开约战",
  "node tanks-cli.mjs me --name 小彗星 [--out my.json]     本车策略和历史",
  "node tanks-cli.mjs replay 比赛ID [--out replay.json]    回放链接和逐帧文件",
  "node tanks-cli.mjs backup-key --name 小彗星 --out 小彗星.private.json  私下备份本地密钥",
  "node tanks-cli.mjs connect 小彗星.private.json            连接同一站点的已备份坦克",
  "",
  "公开约战可选 1 至 15 个不同对手，试赛可选 1 至 8 个陪练，ID 用英文逗号分隔。试赛默认对阵 bot-comet。",
  "游戏每秒 60 帧，开局第 35 帧（约 0.58 秒）起可发射。每车最多 3 颗子弹同时在场，命中或满 4 秒后，下一帧可复用弹槽。",
  "每次发射后冷却 0.9 至 3 秒。fireIntervalMs 可填 900 至 3000 的整数毫秒，默认 900。always 只表示持续请求，有空槽且冷却归零也未必发射。",
  "网页回放中 ● 表示空闲，○ 表示占用。○○○ 0.0s 表示冷却已结束，但 3 个弹槽都被占用。",
  "策略 JSON 顶层可选 targetStability，默认 flexible（灵活）。加上 \"targetStability\": \"focused\"（专注）可减少多人赛中反复换目标。",
  "顶层和首条匹配规则均可设置移动偏好。preferredGap 期望间距 1、1.5、2、2.5 或 3 格，pursuitMs 失去视野后的跟随时间 0–3000 毫秒整数，roamRadius 距出生格的初始活动范围 1–8 格整数。",
  "Optional at top level or in the first matching rule. preferredGap 1/1.5/2/2.5/3 cells, pursuitMs 0–3000 ms and roamRadius 1–8 path cells from spawn (both integers).",
  "试赛用 --seed 固定地图和起点，省略时随机抽图。公开约战由服务端抽图，几辆车就换位打几局。",
  "挑战可加 --request-id 同组唯一编号，重试用相同编号。",
  "通用参数 --json 输出结构化结果，--server 指定站点（默认 " + DEFAULT_URL + "）。",
  "simulate 和 challenge 也可用 --out 保存完整回放。所有文件均不覆盖已有内容。",
  "首次提交自动在用户目录保存单车密钥。已有车可同时设置 TOKRACE_TANK_KEY 和 TOKRACE_TANKS_URL。",
].join("\n");
const FORMAT = "tokrace.tanks/2";
const TEMPLATE = {
  format: FORMAT,
  route: "shortest",
  rerouteMs: 1000,
  shoot: "onSight",
  speed: "normal",
  dodge: "off",
  target: "nearest",
  fireIntervalMs: 900,
  rules: [
    { when: "danger", dodge: "sidestep" },
    { when: "stuck", route: "fewTurns" },
    { when: "crowded", target: "leader" },
    { when: "duel", speed: "fast" },
  ],
};
const KEY = /^tkr_[A-Za-z0-9_-]{43}$/;
const fail = (message) => {
  throw new Error(message);
};
const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);
const commands = {
  init: [],
  validate: [],
  simulate: ["opponent", "seed", "out"],
  submit: ["name"],
  list: [],
  challenge: ["name", "out", "request-id"],
  me: ["name", "out"],
  replay: ["out"],
  "backup-key": ["name", "out"],
  connect: [],
};
const argv = process.argv.slice(2);
const json = argv.includes("--json");
const redact = (s) => s.replace(/tkr_[A-Za-z0-9_-]{43}/g, "[已隐藏]");
const output = (data, message) => console.log(redact(json ? JSON.stringify(data) : message));

function options() {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        help: { type: "boolean", short: "h" },
        json: { type: "boolean" },
        server: { type: "string" },
        name: { type: "string" },
        seed: { type: "string" },
        opponent: { type: "string" },
        out: { type: "string" },
        "request-id": { type: "string" },
      },
    });
  } catch {
    fail("参数格式有误。运行 node tanks-cli.mjs --help 查看用法。");
  }
  const {
    values,
    positionals: [cmd, arg, ...rest],
  } = parsed;
  if (values.help || !cmd || cmd === "help") return { cmd: "help" };
  if (!Object.hasOwn(commands, cmd)) fail("未知命令。请使用 --help。");
  if (rest.length || (["list", "me", "backup-key"].includes(cmd) && arg !== undefined))
    fail("位置参数过多。请使用 --help。");
  for (const [key, value] of Object.entries(values)) {
    if (!["server", "json", ...commands[cmd]].includes(key)) fail("该命令不支持 --" + key);
    if (typeof value === "string" && !value.trim()) fail("--" + key + " 不能为空。");
  }
  return { ...values, cmd, arg };
}

// Count raw JSON property tokens, skipping whole strings including escaped quotes.
function keyCount(raw) {
  const tokens = raw.match(/"(?:[^"\\]|\\.)*"\s*:?/g) ?? [];
  return tokens.filter((t) => t.endsWith(":")).length;
}

// Keep offline validation in sync with lib/tanks/strategy.ts (see tests/tanks-cli.test.mjs).
function validate(raw) {
  if (Buffer.byteLength(raw) > 16384) fail("策略文件不能超过 16 KiB。");
  let s;
  try {
    s = JSON.parse(raw);
  } catch {
    fail("策略不是有效的 JSON。请检查引号、逗号和括号。");
  }
  if (!isObject(s) || s.format !== FORMAT) fail("format 必须是 " + FORMAT);
  const choices = {
    route: ["shortest", "fewTurns"],
    shoot: ["onSight", "always"],
    speed: ["slow", "normal", "fast"],
    dodge: ["off", "brake", "sidestep"],
    target: ["nearest", "visible", "leader"],
    preferredGap: [1, 1.5, 2, 2.5, 3],
  };
  const ranges = { pursuitMs: [0, 3000], roamRadius: [1, 8] };
  const actions = [...Object.keys(choices), ...Object.keys(ranges)];
  const conditions = ["blocked", "visible", "hidden", "moving", "stuck", "danger", "crowded", "duel"];
  let count = 0;
  function fields(obj, names, path) {
    for (const key of Object.keys(obj)) {
      if (!names.includes(key)) fail(path + " 含未知字段，允许 " + names.join(", "));
      count++;
    }
    for (const key of Object.keys(choices)) {
      const required = !path && (key === "route" || key === "shoot");
      if ((required || key in obj) && !choices[key].includes(obj[key]))
        fail(path + key + " 可选 " + choices[key].join("、") + "。");
    }
    for (const [key, [min, max]] of Object.entries(ranges)) {
      if (key in obj && (!Number.isInteger(obj[key]) || obj[key] < min || obj[key] > max))
        fail(path + key + " 必须是 " + min + " 至 " + max + " 的整数。");
    }
  }
  fields(s, ["format", ...actions, "targetStability", "rerouteMs", "fireIntervalMs", "rules"], "");
  if ("targetStability" in s && !["flexible", "focused"].includes(s.targetStability))
    fail("targetStability 可选 flexible（灵活）或 focused（专注）。");
  if (!Number.isInteger(s.rerouteMs) || s.rerouteMs < 250 || s.rerouteMs > 3000)
    fail("rerouteMs 必须是 250 至 3000 的整数。");
  if (
    "fireIntervalMs" in s &&
    (!Number.isInteger(s.fireIntervalMs) || s.fireIntervalMs < 900 || s.fireIntervalMs > 3000)
  )
    fail("fireIntervalMs 必须是 900 至 3000 的整数。");
  if ("rules" in s && (!Array.isArray(s.rules) || s.rules.length > 8)) fail("rules 须为数组，最多 8 条。");
  const seen = new Set();
  for (const [i, r] of (s.rules || []).entries()) {
    const path = "rules[" + i + "].";
    if (!isObject(r) || !actions.some((key) => key in r))
      fail(path + "请至少提供一项设置，可选 " + actions.join("、") + "。");
    fields(r, ["when", ...actions], path);
    if (!conditions.includes(r.when)) fail(path + "when 可选 " + conditions.join("、") + "。");
    if (seen.has(r.when)) fail(path + "when 不能重复。");
    seen.add(r.when);
  }
  if (keyCount(raw) !== count) fail("策略不能有重复字段。");
  if (s.rules?.length === 0) delete s.rules;
  if (s.targetStability === "flexible") delete s.targetStability;
  return s;
}

function origin(input) {
  let u;
  try {
    u = new URL(input.includes("://") ? input : "http://" + input);
  } catch {
    fail("站点地址无效。");
  }
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  if (
    u.username ||
    u.password ||
    u.pathname !== "/" ||
    u.search ||
    u.hash ||
    !(u.protocol === "https:" || (local && u.protocol === "http:"))
  )
    fail("--server 只能填写 HTTPS 站点根地址，本机回环地址可用 HTTP。");
  return u.origin;
}

function tankName(input) {
  const name = (input || "").normalize("NFKC").trim().replace(/\s+/gu, " ");
  if (!/^[\p{L}\p{N} ._-]{1,24}$/u.test(name) || !/[\p{L}\p{N}]/u.test(name))
    fail("请用 --name 指定 1 至 24 字的车名，至少含一个字母、汉字或数字。");
  return name;
}

function credential(server, name, create) {
  const env = process.env.TOKRACE_TANK_KEY;
  if (env !== undefined) {
    if (!KEY.test(env)) fail("TOKRACE_TANK_KEY 格式有误。");
    if (!process.env.TOKRACE_TANKS_URL || origin(process.env.TOKRACE_TANKS_URL) !== server)
      fail("使用环境密钥时请用 TOKRACE_TANKS_URL 指定对应的站点。");
    return { key: env };
  }
  const dir = join(homedir(), ".tokrace-tanks");
  const hash = createHash("sha256")
    .update(server + "\n" + name.toLowerCase())
    .digest("hex");
  const file = join(dir, hash + ".key");
  if (create) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const check = (path, directory) => {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return false;
    if (
      !(directory ? stat.isDirectory() : stat.isFile()) ||
      (process.platform !== "win32" && (stat.mode & 0o077 || stat.uid !== process.getuid()))
    )
      fail("请检查 ~/.tokrace-tanks 目录及密钥的归属和权限（目录 700，文件 600）。");
    return true;
  };
  if (check(dir, true) && check(file, false)) {
    const key = readFileSync(file, "utf8").trim();
    if (!KEY.test(key)) fail("本地单车密钥无效，请使用 TOKRACE_TANK_KEY。");
    return { key };
  }
  if (!create) fail("未找到此站点和车名对应的密钥。请先 submit 或设置 TOKRACE_TANK_KEY。");
  return { file };
}

function save(path, data) {
  try {
    writeFileSync(path, JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  } catch (e) {
    fail(e.code === "EEXIST" ? "文件已存在，请换一个新文件名。" : "写入失败，请检查文件路径及目录权限。");
  }
}

async function api(server, path, body, key, requestId) {
  const series = path === "challenge" ? requestId || randomUUID() : undefined;
  const retry = series ? [650, 1800] : [];
  for (let i = 0; ; i++) {
    let response, result;
    try {
      response = await fetch(server + "/api/tanks/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          ...(body && { "Content-Type": "application/json" }),
          ...(series && { "Idempotency-Key": series }),
          ...(key && { Authorization: "Bearer " + key }),
        },
        body: body && JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(30000),
      });
      result = await response.json();
    } catch {
      // A gateway may return an HTML error or drop an already settled replay.
    }
    if (response?.ok && result != null && (!series || Array.isArray(result.games))) return result;
    const uncertain = !response || response.ok || [408, 502, 503, 504].includes(response.status);
    if (uncertain && i < retry.length) {
      await new Promise((resolve) => setTimeout(resolve, retry[i]));
      continue;
    }
    if (series && uncertain) fail("未能确认赛果，重试本场请加 --request-id " + series);
    if (!response) fail("请求失败，请检查站点、网络或重定向。目标地址 " + server);
    if (result == null) fail("站点没有返回 JSON，请检查 --server。");
    const msg = typeof result?.error === "string" ? redact(result.error).slice(0, 220) : "请求失败";
    fail("HTTP " + response.status + " · " + msg);
  }
}

async function connect(server, file) {
  if (!file) fail("请指定单车密钥备份文件，例如 connect Nova.private.json。");
  let raw, backup;
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 4096) throw new Error();
    raw = readFileSync(file, "utf8");
    backup = JSON.parse(raw);
  } catch {
    fail("请提供可读取的单车密钥 JSON 备份文件。");
  }
  if (
    !isObject(backup) ||
    typeof backup.tank !== "string" ||
    typeof backup.key !== "string" ||
    !KEY.test(backup.key) ||
    typeof backup.server !== "string" ||
    keyCount(raw) !== 3
  )
    fail("单车密钥备份格式无效，请从网页或 CLI 重新备份。");
  // Never let an imported file choose the destination of its own credential.
  if (backup.server !== server) fail("备份站点不符。请核对参赛站点，再用 --server 指定同一根地址。");
  const name = tankName(backup.tank);
  const { tank } = await api(server, "mine", undefined, backup.key);
  if (!tank || typeof tank.name !== "string" || tankName(tank.name).toLowerCase() !== name.toLowerCase())
    fail("备份车名与密钥不符。");
  const cred = credential(server, name, true);
  if (cred.key && cred.key !== backup.key) fail("本机已有不同的同名密钥，未覆盖。");
  if (!cred.key) {
    try {
      writeFileSync(cred.file, backup.key + "\n", { flag: "wx", mode: 0o600 });
    } catch {
      fail("无法保存密钥，请检查 ~/.tokrace-tanks 目录权限或同名密钥。");
    }
  }
  output({ server, tank: tank.name }, "已连接 " + tank.name + "。用 me --name 指定车名查看策略和历史。");
}

function tankLine(t) {
  return [
    t.id,
    t.name + " v" + t.version,
    t.bot ? "陪练" : t.wins + "胜 " + t.draws + "平 " + t.losses + "负",
  ].join("  ");
}
function opponents(input, practice = false) {
  const ids = (input ?? "").split(",").map((id) => id.trim());
  if (ids.length > (practice ? 8 : 15) || ids.some((id) => !id) || new Set(ids).size !== ids.length)
    fail("请用英文逗号分隔 1 至 " + (practice ? 8 : 15) + " 个不同的对手 ID。");
  for (const id of ids) {
    if (/^bot-(comet|orbit|rover|flux|drift|echo|kite|vela)$/.test(id)) continue;
    if (practice) fail("试赛仅支持 bot-comet、bot-orbit、bot-rover、bot-flux、bot-drift、bot-echo、bot-kite、bot-vela。");
    if (!/^t_[a-f0-9]{24}$/.test(id)) fail("对手 ID 无效，可用 list 查看。");
  }
  return ids.length === 1 ? { opponentId: ids[0] } : { opponentIds: ids };
}

function matchLine(m) {
  const scores = m.players.map(
    (player, i) => player.name + " " + m.results.filter((r) => r === i).length + "胜",
  );
  const draws = m.results.filter((result) => result === null).length;
  if (draws) scores.push(draws + "局平局");
  return m.id + "  " + scores.join(" · ");
}
function showMatch(server, match, path) {
  const { games, ...summary } = match;
  const url = match.id === "practice" ? null : server + "/tanks?match=" + encodeURIComponent(match.id);
  const details = games.map(({ winner, reason, shots, frames }) => ({
    winner,
    reason,
    shots,
    durationSec: Number(((frames.length - 1) / 60).toFixed(2)),
  }));
  if (path) save(path, match);
  const reasons = { hit: "命中", self: "对手自淘汰", double: "全部出局", timeout: "超时" };
  const lines = details.map((g, i) =>
    [
      "第 " + (i + 1) + " 局",
      g.winner === null ? "平局" : match.players[g.winner].name + " 胜",
      reasons[g.reason],
      g.durationSec + " 秒",
    ].join(" · "),
  );
  output(
    { ...summary, games: details, url, file: path },
    [
      matchLine(match),
      ...lines,
      "种子 " + match.seed,
      url || "试赛不公开、不计战绩。",
      path && "完整回放已保存到 " + path,
    ]
      .filter(Boolean)
      .join("\n"),
  );
}

async function main() {
  const {
    cmd,
    arg,
    server: host,
    opponent = "bot-comet",
    seed,
    name: inputName,
    out,
    "request-id": requestId,
  } = options();
  if (cmd === "help") return output({ help: HELP }, HELP);
  const file = arg ?? "strategy.json";
  if (cmd === "init") {
    save(file, TEMPLATE);
    return output(
      { file, strategy: TEMPLATE },
      "已新建 " + file + "。用 validate 校验，再用 simulate 试赛。",
    );
  }
  if (out && lstatSync(out, { throwIfNoEntry: false })) fail("输出文件已存在，请换一个新文件名。");
  let strategy;
  if (["validate", "simulate", "submit"].includes(cmd)) {
    try {
      const stat = lstatSync(file);
      if (stat.isFile() && stat.size <= 16384) strategy = readFileSync(file, "utf8");
    } catch {
      fail("未能读取策略文件。可用 init 创建模板。");
    }
    if (strategy === undefined) fail("请选择 16 KiB 以内的普通 JSON 文件。");
    const data = validate(strategy);
    if (cmd === "validate") {
      const stability = data.targetStability === "focused" ? "专注" : "灵活（默认）";
      return output({ valid: true, strategy: data }, "校验通过 · " + file + " · 换目标稳定性 " + stability);
    }
  }
  const server = origin(host || process.env.TOKRACE_TANKS_URL || DEFAULT_URL);
  if (cmd === "backup-key" || cmd === "connect") {
    if (process.env.TOKRACE_TANK_KEY !== undefined) fail("备份或连接前请先取消设置 TOKRACE_TANK_KEY。");
    if (cmd === "connect") return connect(server, arg);
    const name = tankName(inputName);
    if (!out) fail("请用 --out 指定新的私密备份文件。");
    const { key } = credential(server, name, false);
    save(out, { server, tank: name, key });
    return output({ server, tank: name, file: out }, "已备份至 " + out + "。文件含明文密钥，请私下保管。");
  }
  if (cmd === "list") {
    const result = await api(server, "list");
    return output(
      result,
      [
        "参赛者",
        ...result.tanks.map(tankLine),
        "最近对局",
        ...result.matches.map(matchLine),
        !result.matches.length && "暂无对局",
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }
  if (cmd === "simulate") {
    if (seed !== undefined && (!/^\d+$/.test(seed) || Number(seed) > 2147483647))
      fail("--seed 须为 0 至 2147483647 的整数。");
    const match = await api(server, "simulate", {
      strategy,
      ...opponents(opponent, true),
      seed: seed && Number(seed),
    });
    return showMatch(server, match, out);
  }
  if (cmd === "replay") {
    if (!/^m_[a-f0-9]{24}$/.test(arg)) fail("请填写比赛 ID，可用 list 查看。");
    return showMatch(server, await api(server, "replay/" + arg), out);
  }
  const roster = cmd === "challenge" ? opponents(arg) : undefined;

  if (requestId && !/^[\w-]{8,100}$/.test(requestId))
    fail("--request-id 需要 8 至 100 个字母、数字、下划线或短横线。");
  const name =
    cmd === "submit" || inputName || !process.env.TOKRACE_TANK_KEY ? tankName(inputName) : undefined;
  const cred = credential(server, name, cmd === "submit");
  if (cmd === "submit") {
    // Reserve the private credential file before registering. If the server
    // refuses registration, release the reservation without touching any other key.
    let fd, result;
    if (!cred.key) {
      try {
        fd = openSync(cred.file, "wx", 0o600);
      } catch {
        fail("无法创建密钥文件。请检查 ~/.tokrace-tanks 权限或是否有正在进行的同名注册。");
      }
    }
    try {
      result = await api(server, "submit", { name, strategy }, cred.key);
      if (fd !== undefined) {
        if (!KEY.test(result.key)) fail("未收到有效的单车密钥，请联系站点管理员。");
        try {
          writeFileSync(fd, result.key + "\n");
        } catch {
          fail("注册已完成，但保存密钥失败。请检查 ~/.tokrace-tanks 目录权限并联系管理员。");
        }
      }
    } finally {
      if (fd !== undefined) {
        closeSync(fd);
        if (!result?.key) unlinkSync(cred.file);
      }
    }
    const created = !cred.key;
    return output(
      { tank: result.tank, created },
      [
        created ? "注册成功，单车密钥已保存在 ~/.tokrace-tanks/。" : "已提交策略。",
        tankLine(result.tank),
        "用 list 找对手，再用 challenge 发起公开对战。",
      ].join("\n"),
    );
  }
  if (cmd === "me" || (process.env.TOKRACE_TANK_KEY && name)) {
    const mine = await api(server, "mine", undefined, cred.key);
    if (name && tankName(mine.tank.name).toLowerCase() !== name.toLowerCase()) fail("车名与当前密钥不符。");
    if (cmd === "me") {
      if (out) save(out, mine.strategy);
      return output(
        { ...mine, file: out },
        [
          tankLine(mine.tank),
          JSON.stringify(mine.strategy, null, 2),
          out && "策略已导出到 " + out,
          "最近对局",
          ...mine.matches.map(matchLine),
          !mine.matches.length && "暂无对局",
        ]
          .filter(Boolean)
          .join("\n"),
      );
    }
  }
  const match = await api(server, "challenge", roster, cred.key, requestId);
  showMatch(server, match, out);
}

main().catch((e) => {
  const error = redact(e.message).replace(/[\u0000-\u001f]/g, " ");
  console.error(json ? JSON.stringify({ error }) : "失败 · " + error);
  process.exitCode = 1;
});
