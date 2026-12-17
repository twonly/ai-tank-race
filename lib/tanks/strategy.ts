import type { Rule, Strategy, Tank } from "./types.ts";

export const strategyFormat = "tokrace.tanks/2";
export const maxStrategyBytes = 16 * 1024;
export const initialStrategy: Strategy = {
  format: strategyFormat,
  route: "shortest",
  rerouteMs: 1000,
  shoot: "onSight",
};
export const conditions = ["danger", "crowded", "duel", "blocked", "visible", "hidden", "moving", "stuck"] as const;
export const preferredGaps = [1, 1.5, 2, 2.5, 3] as const;

function invalid(detail: string): never {
  throw new Error(detail);
}

// Called after JSON.parse: quoted braces are skipped and escaped keys are decoded.
// Reject duplicate keys before signing or publishing a normalized strategy.
export function rejectDuplicates(raw: string) {
  const objects: Set<string>[] = [];
  const tokens = /"(?:[^"\\]|\\.)*"|[{}]/g;
  for (let match; (match = tokens.exec(raw));) {
    const token = match[0];
    if (token === "{") objects.push(new Set());
    else if (token === "}") objects.pop();
    else if (/^\s*:/.test(raw.slice(tokens.lastIndex))) {
      const key: string = JSON.parse(token);
      const fields = objects.at(-1)!;
      if (fields.has(key)) invalid("Duplicate JSON key / 字段重复 " + key.slice(0, 48));
      fields.add(key);
    }
  }
}
function record(value: unknown, allowed: string[], at: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    invalid(at + " must be an object / 需要对象");
  for (const key of Object.keys(value))
    if (!allowed.includes(key)) invalid(at + "." + key.slice(0, 48) + " unknown field / 未知字段");
  return value as Record<string, unknown>;
}
function choice<T extends string>(value: unknown, options: readonly T[], at: string): T {
  if (typeof value === "string" && options.includes(value as T)) return value as T;
  return invalid(at + " must be / 可选 " + options.join(" | "));
}
function integer(value: unknown, min: number, max: number, at: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max)
    invalid(at + " must be an integer / 请输入整数 " + min + "–" + max);
  return value;
}

export function parseStrategy(raw: string): Strategy {
  if (typeof raw !== "string" || new TextEncoder().encode(raw).length > maxStrategyBytes)
    invalid("Expected JSON text up to 16 KiB / 请输入 16 KiB 以内的 JSON 文本");
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    invalid("Invalid JSON / JSON 格式错误");
  }
  rejectDuplicates(raw);
  const settings = ["route", "shoot", "speed", "dodge", "target", "preferredGap", "pursuitMs", "roamRadius"];
  const data = record(value, ["format", "rerouteMs", "targetStability", "fireIntervalMs", "rules", ...settings], "strategy");
  if (data.format !== strategyFormat) invalid("format must be / 版本应为 " + strategyFormat);
  const rerouteMs = integer(data.rerouteMs, 250, 3000, "rerouteMs");
  const routes = ["shortest", "fewTurns"] as const;
  const shots = ["onSight", "always"] as const;
  const strategy: Strategy = {
    format: strategyFormat,
    route: choice(data.route, routes, "route"),
    rerouteMs,
    shoot: choice(data.shoot, shots, "shoot"),
  };
  function addOptions(item: Strategy | Rule, fields: Record<string, unknown>, at: string) {
    if (fields.speed !== undefined) item.speed = choice(fields.speed, ["slow", "normal", "fast"] as const, at + "speed");
    if (fields.dodge !== undefined) item.dodge = choice(fields.dodge, ["off", "brake", "sidestep"] as const, at + "dodge");
    if (fields.target !== undefined) item.target = choice(fields.target, ["nearest", "visible", "leader"] as const, at + "target");
    if (fields.preferredGap !== undefined) {
      const gap = preferredGaps.find(value => value === fields.preferredGap);
      if (gap === undefined) invalid(at + "preferredGap must be / 可选 " + preferredGaps.join(" | "));
      item.preferredGap = gap;
    }
    if (fields.pursuitMs !== undefined) item.pursuitMs = integer(fields.pursuitMs, 0, 3000, at + "pursuitMs");
    if (fields.roamRadius !== undefined) item.roamRadius = integer(fields.roamRadius, 1, 8, at + "roamRadius");
  }
  addOptions(strategy, data, "");
  if (data.targetStability !== undefined) {
    const mode = choice(data.targetStability, ["flexible", "focused"] as const, "targetStability");
    // Keep the default byte-compatible with older v2 strategies and their version checks.
    if (mode === "focused") strategy.targetStability = mode;
  }
  if (data.fireIntervalMs !== undefined) strategy.fireIntervalMs = integer(data.fireIntervalMs, 900, 3000, "fireIntervalMs");
  if (data.rules !== undefined) {
    if (!Array.isArray(data.rules) || data.rules.length > conditions.length)
      invalid("rules must be an array of up to 8 rules / 最多 8 条条件规则");
    const used = new Set<string>();
    const rules = data.rules.map((rawRule, index): Rule => {
      const at = "rules[" + index + "]";
      const r = record(rawRule, ["when", ...settings], at);
      const when = choice(r.when, conditions, at + ".when");
      if (used.has(when)) invalid(at + " duplicate condition / 条件重复");
      used.add(when);
      const rule: Rule = { when };
      if (r.route !== undefined) rule.route = choice(r.route, routes, at + ".route");
      if (r.shoot !== undefined) rule.shoot = choice(r.shoot, shots, at + ".shoot");
      addOptions(rule, r, at + ".");
      if (Object.keys(rule).length<2) invalid(at+" needs a setting / 请至少写一项策略变更");
      return rule;
    });
    if (rules.length) strategy.rules = rules;
  }
  return strategy;
}

// Normalize omitted defaults for deduplication without changing the player's JSON.
export function strategyFingerprint(plan: Strategy) {
  return JSON.stringify({
    route: plan.route, shoot: plan.shoot, rerouteMs: plan.rerouteMs,
    speed: plan.speed ?? "normal", dodge: plan.dodge ?? "off",
    target: plan.target ?? "nearest", targetStability: plan.targetStability ?? "flexible",
    fireIntervalMs: plan.fireIntervalMs ?? 900,
    preferredGap: plan.preferredGap, pursuitMs: plan.pursuitMs, roamRadius: plan.roamRadius,
    // Rule order matters, but key order in the bundled presets does not.
    rules: (plan.rules ?? []).map(({ when, route, shoot, speed, dodge, target, preferredGap, pursuitMs, roamRadius }) => {
      // Unlike object properties, missing array entries serialize as null. Keep old six-slot signatures.
      const base = [when, route, shoot, speed, dodge, target];
      return preferredGap === undefined && pursuitMs === undefined && roamRadius === undefined
        ? base : [...base, preferredGap, pursuitMs, roamRadius];
    }),
  });
}

function bot(id: string, name: string, strategy: Strategy) {
  const tank: Tank = { id, name, version: 1, bot: true, wins: 0, losses: 0, draws: 0 };
  return { tank, strategy };
}

// Stable practice opponents. The model showcase has separate locally scored entries.
export const presets: Strategy[] = [
 { ...initialStrategy, speed:"fast",dodge:"brake",target:"nearest",shoot:"always",rerouteMs:500,fireIntervalMs:900 },
 { ...initialStrategy, route:"fewTurns",speed:"normal",dodge:"sidestep",target:"visible",rerouteMs:1500,fireIntervalMs:1200 },
 { ...initialStrategy, speed:"slow",dodge:"brake",target:"leader",fireIntervalMs:1500,rules:[
   {when:"danger",dodge:"sidestep"},
   {when:"duel",speed:"fast",route:"shortest",shoot:"always"},
   {when:"crowded",route:"fewTurns",target:"leader"},
 ]},
 { ...initialStrategy, speed:"normal",dodge:"sidestep",target:"visible",fireIntervalMs:900,rules:[
   {when:"danger",speed:"fast",dodge:"sidestep"},
   {when:"crowded",target:"visible",route:"fewTurns"},
   {when:"duel",speed:"fast",target:"nearest"}
 ]}
]
export const bots = [
  bot("bot-comet", "Comet", presets[0]),
  bot("bot-orbit", "Orbit", presets[1]),
  bot("bot-rover", "Rover", presets[2]),
  bot("bot-flux", "Flux", presets[3]),
  bot("bot-drift", "Drift", {
    ...initialStrategy, route: "fewTurns", speed: "fast", dodge: "sidestep", target: "nearest",
    rerouteMs: 700, fireIntervalMs: 1100, rules: [{ when: "crowded", target: "leader" }],
  }),
  bot("bot-echo", "Echo", {
    ...initialStrategy, speed: "normal", dodge: "brake", target: "leader", fireIntervalMs: 1350,
    rules: [{ when: "danger", dodge: "sidestep" }, { when: "duel", target: "visible", speed: "fast" }],
  }),
  bot("bot-kite", "Kite", {
    ...initialStrategy, route: "fewTurns", speed: "slow", dodge: "sidestep", target: "visible",
    rerouteMs: 800, fireIntervalMs: 950, rules: [{ when: "danger", speed: "fast" }, { when: "hidden", speed: "normal" }],
  }),
  bot("bot-vela", "Vela", {
    ...initialStrategy, speed: "fast", dodge: "sidestep", target: "leader", fireIntervalMs: 1050,
    rules: [{ when: "crowded", speed: "normal", target: "nearest" }, { when: "duel", shoot: "always" }],
  }),
];
