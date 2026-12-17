import test from "node:test";
import assert from "node:assert/strict";
import {
  agentPrompt,
  coachBrief,
  evolutionBudget,
  evolutionPrompt,
  parseEvolutionReply,
  promptBudget,
  reviewPrompt,
  summarizeRace,
} from "../lib/tanks/coach.ts";
import { simulateSeries } from "../lib/tanks/engine.ts";
import { presets } from "../lib/tanks/strategy.ts";
import { evaluateStrategies, strategyFingerprint, trainStrategy } from "../lib/tanks/training.ts";

const owner = { id: "private-owner", version: 3, bot: false, name: "Don't send" };
const players = [owner, { ...owner, id: "opponent" }, { ...owner, id: "other" }];
const frame = (...status) => [status.map(alive => [11, 13, 0, alive]), []];
const start = frame(1, 1, 1);
const early = { frames: [...Array(300).fill(start), frame(0, 1, 1), frame(0, 0, 1)], winner: 2, reason: "self" };
const late = { frames: [...Array(301).fill(start), frame(1, 1, 0), frame(1, 0, 0)], winner: 0 };
const match = { id: "public", players, games: [early, late] };

test("only summarize the current entry, never the watched tank or a stale practice draft", () => {
  assert.equal(summarizeRace(match), undefined);
  assert.equal(summarizeRace(match, { ...owner, version: 4 }), undefined);
  assert.equal(summarizeRace(match, { ...owner, id: "unrelated" }), undefined);
  assert.deepEqual(summarizeRace(match, owner), { games: 2, wins: 1, exits: 1, earlyExits: 1, duels: 1 });
  assert.deepEqual(summarizeRace(match, players[1]), { games: 2, wins: 0, exits: 2, earlyExits: 0, duels: 2 });
  const practice = { ...match, id: "practice", players: [{ id: "guest" }, ...players.slice(1)] };
  assert.equal(summarizeRace(practice, owner), undefined);
  assert.deepEqual(summarizeRace(practice, undefined, true), summarizeRace(match, owner));
  assert.equal(summarizeRace({ ...match, id: "demo" }, undefined, true), undefined);
});

test("one bounded text review includes the correct validation evidence and no private fields", () => {
  const strategy = presets[2];
  const candidate = presets[3];
  const result = trainStrategy({ players: 4, strategy, candidate, seed: 911000 });
  const replay = { players, id: "public", games: simulateSeries(presets.slice(0, 3), 42) };
  const race = summarizeRace(replay, owner);
  const sentinel = "tkr_DO_NOT_SEND";
  const extra = { token: sentinel, private: replay };
  const dirty = { ...result, ...extra };
  Object.assign(dirty.review.before, extra);
  Object.assign(dirty.review.before.rules[0], extra);
  Object.assign(dirty.comparison.after, extra);
  assert(result.review.examples.length);
  const sample = dirty.review.examples[0];
  Object.assign(sample.before, extra);
  dirty.review.examples.push(sample, sample, sample);
  for (const en of [true, false]) {
    const { prompt, bytes } = coachBrief(dirty, en, { ...race, ...extra });
    const report = JSON.parse(prompt.split("\n").at(-1));
    assert.equal(bytes, Buffer.byteLength(prompt));
    assert(bytes <= promptBudget);
    assert.deepEqual(report.lastRace, race);
    assert.equal(report.before.games, 128);
    assert.equal(report.after.wins, result.comparison.after.wins);
    assert.equal(report.before.rules[0].selected, result.review.before.rules[0].selected);
    assert.equal(report.batches.length, 2);
    assert.equal(report.examples.length, 3);
    assert(!/tkr_|private-owner|"frames"|Don't send|apiKey|token|"walls"/.test(prompt));
  }
  const plain = JSON.parse(coachBrief(result, false).prompt.split("\n").at(-1));
  assert.equal("lastRace" in plain, false);
  assert.throws(() => coachBrief({ ...result, strategy: { ...strategy, secret: sentinel } }, false));
});

test("the complete text request fits the ceiling even with eight maximal rules on both plans", () => {
  const whens = ["crowded","blocked","hidden","visible","stuck","moving","danger","duel"];
  const settings = { dodge: "sidestep", speed: "normal", target: "visible", route: "shortest", shoot: "onSight",
    preferredGap: 2.5, pursuitMs: 3000, roamRadius: 8 };
  const plan = { ...presets[3], ...settings, targetStability: "focused", rules: whens.map(when => ({ when, ...settings })) };
  const result = trainStrategy({ players: 2, strategy: plan, candidate: { ...plan, speed: "fast", rules: [...plan.rules].reverse() }, seed: 2 });
  for (const m of [result.review.before,result.review.after]) {
    for (const row of m.rules) row.available = row.selected = 540000;
  }
  for (const en of [true, false]) {
    const { prompt, bytes } = coachBrief(result, en, summarizeRace(match, owner));
    assert(bytes <= 8192);
    const json = JSON.parse(prompt.split("\n").at(-1));
    assert.equal(json.before.rules.length, 8);
    assert.equal(json.previousCandidate.rules.length, 8);
    const review = reviewPrompt({ game: 1, report: { events: [] } }, en);
    for (const text of [agentPrompt(en), prompt, review]) {
      for (const key of ["preferredGap", "pursuitMs", "roamRadius"]) assert.ok(text.includes(key));
      assert.ok(Buffer.byteLength(text) <= promptBudget);
    }
  }
});

test("evolutionPrompt carries champion diagnostics, opponent matchups and history within budget without leaking secrets", () => {
  const { reports } = evaluateStrategies({
    strategies: [presets[1], presets[3]],
    players: 4,
    seed: 911000,
    exclude: [presets[1]],
  });
  const [baseline, champion] = reports;
  const history = Array.from({ length: 12 }, (_, i) => ({
    round: i + 1,
    reason: `Try speed adjustment #${i + 1}`,
    strategy: { ...presets[3], rerouteMs: 500 + i * 50 },
    wins: 10 + (i % 5),
    games: champion.games,
    winRate: 35,
    earlyExits: 3,
    selfExits: 2,
    adopted: i === 2,
  }));
  for (const en of [true, false]) {
    const { prompt, bytes } = evolutionPrompt(
      { players: 4, round: 4, totalRounds: 5, baseline, champion, history, race: summarizeRace(match, owner) },
      en,
    );
    assert.equal(bytes, Buffer.byteLength(prompt));
    assert(bytes <= evolutionBudget);
    const payload = JSON.parse(prompt.split("\n").at(-1));
    assert.equal(payload.round, 4);
    assert.equal(payload.champion.vsOpponents.length > 0, true);
    assert.equal(payload.history.length > 0, true);
    assert(!/tkr_|private-owner|Don't send|apiKey/.test(prompt));
  }
});

test("parseEvolutionReply handles multi-candidate JSON, fenced prose, raw strategy fallback and deduplication", () => {
  const baseFp = new Set([strategyFingerprint(presets[1])]);
  const variants = [{ ...presets[1], pursuitMs: 0 }, { ...presets[1], rules: [{ when: "hidden", pursuitMs: 0 }] }];
  const reply = JSON.stringify({ candidates: [presets[1], variants[0], variants[0], variants[1]] });
  assert.deepEqual(parseEvolutionReply(reply, baseFp).candidates.map(c => c.strategy), variants);
  const multi = JSON.stringify({
    analysis: "Too many early exits",
    candidates: [
      { reason: "Enable sidestep", strategy: { ...presets[1], dodge: "sidestep", speed: "fast" } },
      { reason: "Duplicate of baseline", strategy: presets[1] },
      { reason: "Invalid extra field", strategy: { ...presets[1], hack: true } },
      { reason: "Faster fire", strategy: { ...presets[1], fireIntervalMs: 900, route: "shortest" } },
    ],
  });
  const parsed = parseEvolutionReply("Here is my plan:\n```json\n" + multi + "\n```", baseFp);
  assert.equal(parsed.analysis, "Too many early exits");
  assert.equal(parsed.candidates.length, 2);
  assert.equal(parsed.candidates[0].reason, "Enable sidestep");
  assert.equal(parsed.candidates[1].strategy.fireIntervalMs, 900);

  // Fallback for a model that returns a bare Strategy JSON.
  const rawFallback = parseEvolutionReply(JSON.stringify(presets[0]), baseFp);
  assert.equal(rawFallback.candidates.length, 1);
  assert.equal(rawFallback.candidates[0].strategy.speed, "fast");

  // Rejects pure duplicate or garbage.
  assert.throws(() => parseEvolutionReply(JSON.stringify(presets[1]), baseFp));
  assert.throws(() => parseEvolutionReply("not json at all", baseFp));
});
