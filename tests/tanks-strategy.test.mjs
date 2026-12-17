import { test } from "node:test";
import assert from "node:assert/strict";
import { bots, initialStrategy, parseStrategy, presets } from "../lib/tanks/strategy.ts";
import { strategyFingerprint } from "../lib/tanks/training.ts";

test("movement preferences round-trip at both levels and keep old v2 bytes and fingerprints", () => {
  const parse = fields => parseStrategy(JSON.stringify({ ...initialStrategy, ...fields }));
  const old = parseStrategy(JSON.stringify(presets[2]));
  assert.equal(JSON.stringify(old), '{"format":"tokrace.tanks/2","route":"shortest","rerouteMs":1000,"shoot":"onSight","speed":"slow","dodge":"brake","target":"leader","fireIntervalMs":1500,"rules":[{"when":"danger","dodge":"sidestep"},{"when":"duel","route":"shortest","shoot":"always","speed":"fast"},{"when":"crowded","route":"fewTurns","target":"leader"}]}');
  assert.equal(strategyFingerprint(old), '{"route":"shortest","shoot":"onSight","rerouteMs":1000,"speed":"slow","dodge":"brake","target":"leader","targetStability":"flexible","fireIntervalMs":1500,"rules":[["danger",null,null,null,"sidestep",null],["duel","shortest","always","fast",null,null],["crowded","fewTurns",null,null,null,"leader"]]}');
  for (const [key, valid, invalid] of [
    ["preferredGap", [1, 1.5, 2, 2.5, 3], [0, 1.01, 3.5]],
    ["pursuitMs", [0, 1, 3000], [-1, 1.5, 3001]],
    ["roamRadius", [1, 4, 8], [0, 1.5, 9]],
  ]) {
    for (const make of [v => ({ [key]: v }), v => ({ rules: [{ when: "hidden", [key]: v }] })]) {
      const fingerprints = new Set([strategyFingerprint(initialStrategy)]);
      for (const v of valid) {
        const plan = parse(make(v));
        assert.deepEqual(plan, { ...initialStrategy, ...make(v) });
        fingerprints.add(strategyFingerprint(plan));
      }
      assert.equal(fingerprints.size, valid.length + 1);
      for (const v of [...invalid, "1", true, null, [], {}]) assert.throws(() => parse(make(v)), new RegExp(key));
    }
  }
  const movement = { preferredGap: 1.5, pursuitMs: 0, roamRadius: 3 };
  const reversed = { roamRadius: 3, pursuitMs: 0, preferredGap: 1.5 };
  const both = opts => ({ ...initialStrategy, ...opts, rules: [{ when: "duel", ...opts }] });
  assert.equal(JSON.stringify(parse(both(movement))), JSON.stringify(parse(both(reversed))));
  assert.equal(strategyFingerprint(both(movement)), strategyFingerprint(both(reversed)));
});

test("arena strategies round-trip, normalize optional empty lists and reject weird shapes", () => {
  for (const { strategy } of bots) assert.deepEqual(parseStrategy(JSON.stringify(strategy)), strategy);
  const parse = (fields) => parseStrategy(JSON.stringify({ ...initialStrategy, ...fields }));
  assert.deepEqual(parse({ rules: [] }), initialStrategy);
  for (const bad of [
    { rerouteMs: 250.5 },
    { rerouteMs: 249 },
    { shoot: "" },
    { code: "test" },
    { rules: [{ when: "moving" }] },
    {
      rules: [
        { when: "blocked", shoot: "always" },
        { when: "blocked", route: "fewTurns" },
      ],
    },
    { rules: [{ when: "visible", route: "off" }] },
    { rules: [[]] },
    { rules: false },
  ])
    assert.throws(() => parse(bad));
  for (const raw of [
    "{}",
    "[]",
    "null",
    "true",
    "not json",
    " ".repeat(16385),
    '{"sh\\u006fot":"onSight","shoot":"always"}',
    '{"a":{"x":1,"x":2}}',
    '{"__proto__":{"test":true}}',
  ])
    assert.throws(() => parseStrategy(raw));
});

test("multi-tank settings are bounded and old files stay valid", () => {
  const parse = (fields) => parseStrategy(JSON.stringify({ ...initialStrategy, ...fields }));
  assert.deepEqual(parse({}), initialStrategy);
  const fields = {
    fireIntervalMs: 900,
    target: "visible",
    speed: "normal",
    dodge: "sidestep",
    rules: [
      { when: "danger", speed: "fast" },
      { when: "crowded", target: "leader" },
      { when: "duel", dodge: "brake" },
    ],
  };
  assert.deepEqual(parse(fields), { ...initialStrategy, ...fields });
  for (const bad of [
    { speed: "super" },
    { target: "all" },
    { dodge: 3 },
    { fireIntervalMs: 899 },
    { fireIntervalMs: 3001 },
    { fireIntervalMs: 900.2 },
    { rules: [{ when: "danger", fireIntervalMs: 900 }] },
    { rules: [{ when: "duel", speed: "faster" }] },
  ])
    assert.throws(() => parse(bad));
});
