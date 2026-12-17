import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { simulatePair, simulateSeries } from "../lib/tanks/engine.ts";
import { maxPlayers } from "../lib/tanks/types.ts";

const base = Object.freeze({
  format: "tokrace.tanks/2",
  route: "shortest",
  rerouteMs: 1000,
  shoot: "onSight",
});
const other = Object.freeze({ ...base, route: "fewTurns", shoot: "always" });

test("one seed reproduces both replays and swaps starting positions on the same map", () => {
  const pair = simulatePair(base, other, 42);
  assert.equal(pair.length, 2);
  assert.deepEqual(pair, simulatePair(base, other, 42));
  assert.deepEqual(pair[0].walls, pair[1].walls);
  assert.deepEqual(pair[0].frames[0][0], [...pair[1].frames[0][0]].reverse());
  assert.notDeepEqual(pair[0].walls, simulatePair(base, other, 43)[0].walls);
  const replay = simulatePair(base, base, 104);
  assert.deepEqual(JSON.parse(JSON.stringify(replay)), replay);
});

test("the order of the two submissions confers no first-move advantage", () => {
  const pair = simulatePair(base, other, 10);
  const reversed = simulatePair(other, base, 10).reverse();
  pair.forEach((game, i) => {
    const mirror = reversed[i];
    assert.equal(game.reason, mirror.reason);
    assert.equal(game.winner, mirror.winner === null ? null : 1 - mirror.winner);
    assert.deepEqual(game.shots, [...mirror.shots].reverse());
    assert.deepEqual(
      game.frames.map(([cars]) => cars),
      mirror.frames.map(([cars]) => [cars[1], cars[0]]),
    );
  });
});

test("replay objects stay in the maze and each game ends on the first elimination or time limit", () => {
  const reasons = new Set();
  for (const [a, seed] of [
    [base, 33], // Both sprites leave on the same tick.
    [base, 5],
    [base, 10],
    [{ ...base, shoot: "always" }, 0],
  ]) {
    for (const { walls, frames, winner, shots, reason } of simulatePair(a, base, seed)) {
      assert.ok(frames.length > 1 && frames.length <= 3601);
      const seen = [new Set(), new Set()];
      for (const [tick, [cars, dots]] of frames.entries()) {
        if (tick < frames.length - 1) assert.ok(cars.every((car) => car[3] === 1));
        for (const [x, y] of [...cars, ...dots]) {
          assert.ok(x > 0 && x < 1280 && y > 0 && y < 800);
          assert.ok(!walls.some(([u, v, w, h]) => x >= u && x <= u + w && y >= v && y <= v + h));
        }
        assert.equal(new Set(dots.map((dot) => dot[3])).size, dots.length);
        for (const [, , owner, id] of dots) seen[owner].add(id);
      }
      assert.deepEqual(
        seen.map((ids) => ids.size),
        shots,
      );
      const alive = frames.at(-1)[0].map((car) => car[3]);
      if (reason === "timeout") assert.equal(frames.length, 3601);
      if (winner === null) assert.deepEqual(alive, reason === "timeout" ? [1, 1] : [0, 0]);
      else assert.deepEqual(alive, winner === 0 ? [1, 0] : [0, 1]);
      reasons.add(reason);
    }
  }
  assert.deepEqual(reasons, new Set(["hit", "self", "double"]));
});

test("route, recovery delay and shooting mode each affect the simulation", () => {
  // With corner sliding, use a map where the fast driver actually stalls.
  const lengths = (patch) =>
    simulatePair(
      { ...base, speed: "fast", dodge: "sidestep", ...patch },
      { ...other, dodge: "sidestep" },
      13,
    ).map((g) => g.frames.length);
  for (const patch of [{ route: "fewTurns" }, { rerouteMs: 250 }, { shoot: "always" }]) {
    assert.notDeepEqual(lengths(patch), lengths({}));
  }
});

test("only the first applicable rule overrides the base strategy", () => {
  const moving = { when: "moving", shoot: "always" };
  const guards = [
    { when: "hidden", shoot: "onSight" },
    { when: "visible", shoot: "onSight" },
  ];
  const run = (rules) => simulatePair({ ...base, rules }, base, 554);
  assert.deepEqual(run([...guards, moving]), run([]));
  const shots = (rules) => run(rules).map((game) => game.shots);
  assert.notDeepEqual(shots([moving, ...guards]), shots([]));
  assert.notDeepEqual(shots([{ when: "blocked", shoot: "always" }]), shots([]));
  const quick = { ...base, rerouteMs: 250, speed: "fast", dodge: "sidestep" };
  const stuck = { when: "stuck", shoot: "always", route: "fewTurns", speed: "slow" };
  const recovery = (rules) =>
    simulatePair({ ...quick, rules }, { ...other, dodge: "sidestep" }, 13).map((game) => game.shots);
  assert.notDeepEqual(recovery([stuck]), recovery([]));
});

test("legacy JSON uses the default movement, dodge, targeting and cooldown settings", () => {
  const defaults = { speed: "normal", dodge: "off", target: "nearest", fireIntervalMs: 900 };
  const plans = [base, other].map((p) => ({ ...p, ...defaults }));
  assert.deepEqual(simulateSeries(plans, 0), simulatePair(base, other, 0));
  assert.throws(() => simulateSeries([base], 0), RangeError);
  assert.throws(() => simulateSeries(Array(maxPlayers + 1).fill(base), 0), RangeError);
});

test("two-, three- and four-player replays retain their pre-expansion bytes", () => {
  // Frozen on the previous engine, before the larger spawn layout was added.
  const expected = [
    "4fe5008bac5f5fb00a877126d6a0faf02d5078e9c5fe1accaf0cfae86d0a8414",
    "ad40f7ed27160545f363f5338206588b096968df756ba4dfae3eda54f53d4db3",
    "ebfd89efc72586ec1f31e0c1f3da88427912af854353424283d4996fcf4644d9",
  ];
  for (const [i, hash] of expected.entries()) {
    const games = simulateSeries([base, other, base, other].slice(0, i + 2), 42);
    assert.equal(createHash("sha256").update(JSON.stringify(games)).digest("hex"), hash);
  }
});

test("5–16 entrants rotate once through every well-spaced, unobstructed spawn", () => {
  assert.equal(maxPlayers, 16);
  for (let count = 5; count <= maxPlayers; count++) {
    const plans = Array.from({ length: count }, (_, i) => (i % 2 ? base : other));
    const games = simulateSeries(plans, 73 * count);
    assert.equal(games.length, count);
    const starts = games[0].frames[0][0];
    assert.equal(starts.length, count);
    for (const [seat, [x, y, , alive]] of starts.entries()) {
      assert.equal(alive, 1);
      assert.ok(x >= 27 && x <= 1280 - 27 && y >= 27 && y <= 800 - 27);
      for (const [u, v, w, h] of games[0].walls)
        assert.ok(x < u - 17 || x > u + w + 17 || y < v - 17 || y > v + h + 17);
      // The shortest possible gap is two rows minus both 18px offsets.
      for (const [u, v] of starts.slice(0, seat)) assert.ok(Math.hypot(x - u, y - v) >= 164);
    }
    for (const [leg, game] of games.entries()) {
      assert.deepEqual(game.walls, games[0].walls);
      assert.deepEqual(game.frames[0][0], starts.map((_, i) => starts[(i + leg) % count]));
      assert.equal(game.shots.length, count);
      const final = game.frames.at(-1)[0];
      assert.equal(final.length, count);
      if (game.winner !== null) {
        assert.equal(final[game.winner][3], 1);
        assert.equal(final.filter((car) => car[3]).length, 1);
      } else if (game.reason === "timeout") assert.equal(game.frames.length, 3601);
      else assert.ok(final.every((car) => !car[3]));
    }
  }
});

test("sixteen identical plans keep distinct seats, scores and dot owners on every rotation", () => {
  const games = simulateSeries(Array(maxPlayers).fill(base), 42);
  assert.equal(new Set(games.map((game) => game.winner)).size, maxPlayers);
  const first = games[0];
  for (const [leg, game] of games.entries()) {
    assert.equal(game.frames.length, first.frames.length);
    assert.equal(game.winner, (first.winner + maxPlayers - leg) % maxPlayers);
    assert.deepEqual(game.shots, first.shots.map((_, i) => first.shots[(i + leg) % maxPlayers]));
    const seen = new Set();
    for (const [cars, dots] of game.frames) {
      assert.equal(cars.length, maxPlayers);
      assert.equal(new Set(dots.map((dot) => dot[3])).size, dots.length);
      const active = Array(maxPlayers).fill(0);
      for (const [, , owner, id] of dots) {
        assert.equal(id % maxPlayers, owner);
        assert.ok(++active[owner] <= 3);
        seen.add(id);
      }
    }
    assert.equal(seen.size, game.shots.reduce((sum, count) => sum + count, 0));
  }
});

test("each driver gets every start and eliminated cars remain out while others continue", () => {
  const roster = [base, other, { ...base, target: "leader", dodge: "sidestep" }, { ...other, speed: "slow" }];
  for (const count of [3, 4]) {
    const plans = roster.slice(0, count);
    const games = simulateSeries(plans, 194);
    assert.equal(games.length, count);
    const starts = games[0].frames[0][0];
    assert.equal(new Set(starts.map((car) => car.join())).size, count);
    for (const [leg, game] of games.entries()) {
      assert.deepEqual(game.walls, games[0].walls);
      assert.deepEqual(
        game.frames[0][0],
        starts.map((_, i) => starts[(i + leg) % count]),
      );
      const out = new Set();
      for (const [t, [cars]] of game.frames.entries()) {
        assert.equal(cars.length, count);
        for (const [i, car] of cars.entries()) {
          if (out.has(i)) assert.deepEqual(car, game.frames[t - 1][0][i]);
          if (!car[3]) out.add(i);
        }
        const living = cars.filter((car) => car[3]);
        if (t < game.frames.length - 1) assert.ok(living.length >= 2);
        for (const [i, a] of living.entries()) {
          for (const b of living.slice(i + 1)) {
            assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) >= 33.85);
          }
        }
      }
      assert.notEqual(game.reason, "timeout");
      assert.equal(out.size, count - (game.winner === null ? 0 : 1));
      if (game.winner !== null) assert.ok(!out.has(game.winner));
    }
  }
});

test("two surviving neighbors at a corner do not keep pushing against one another", () => {
  const fast = { ...other, speed: "fast" };
  const evade = { speed: "fast", dodge: "sidestep" };
  const plans = [
    { ...fast, ...evade },
    {
      ...other,
      fireIntervalMs: 1751,
      rules: [
        { when: "duel", target: "leader", ...evade },
        { when: "visible", ...evade },
      ],
    },
    { ...fast, fireIntervalMs: 1888 },
  ];
  const [, game] = simulateSeries(plans, 194);
  assert.notEqual(game.reason, "timeout");
});

test("the engine enforces the 54-frame floor, requested delay, three-dot cap and dot expiry", () => {
  for (const [fireIntervalMs, minimum] of [
    [1, 54],
    [900, 54],
    [901, 55],
    [3000, 180],
  ]) {
    const plan = { ...other, dodge: "sidestep", fireIntervalMs };
    const [game] = simulateSeries(Array(4).fill(plan), 4);
    const seen = new Map();
    const last = Array(4).fill(-Infinity);
    let peak = 0,
      smallestGap = Infinity;
    for (const [t, [, dots]] of game.frames.entries()) {
      const live = [0, 0, 0, 0];
      for (const [, , i, id] of dots) {
        if (!seen.has(id)) {
          smallestGap = Math.min(smallestGap, t - last[i]);
          last[i] = t;
          seen.set(id, t);
        }
        assert.ok(t - seen.get(id) < 240);
        peak = Math.max(peak, ++live[i]);
      }
    }
    assert.equal(smallestGap, minimum);
    assert.ok(peak <= 3);
    if (minimum === 54) assert.equal(peak, 3);
  }
});

test("danger spots a driver's own returning dot, allowing a stop or sidestep", () => {
  const run = (patch) => simulatePair({ ...base, shoot: "always", ...patch }, base, 0)[0];
  const plain = run({});
  const brake = run({ dodge: "brake" });
  const side = run({ dodge: "sidestep" });
  assert.equal(plain.reason, "self");
  assert.equal(plain.shots[1], 0);
  assert.ok(brake.frames.length > plain.frames.length);
  assert.equal(side.winner, 0);
  const conditional = run({ rules: [{ when: "danger", dodge: "sidestep" }] });
  assert.equal(conditional.winner, 0);
  // The first evasive move must be identical. After the danger flag clears
  // only the unconditional driver can continue the same sidestep.
  const first = side.frames.findIndex(([[car]], i) => {
    const old = plain.frames[i]?.[0][0];
    return old && (old[0] !== car[0] || old[1] !== car[1]);
  });
  assert.ok(first > 0 && first < plain.frames.length - 1);
  assert.deepEqual(side.frames.slice(0, first + 1), conditional.frames.slice(0, first + 1));
  assert.notDeepEqual(side.frames, conditional.frames);
  assert.deepEqual(side, run({ rules: [{ when: "duel", dodge: "sidestep" }] }));
});

test("movement is capped and only the applicable player-count rule changes the pace", () => {
  for (const [speed, step] of [
    ["slow", 1.56],
    ["normal", 1.95],
    ["fast", 2.34],
  ]) {
    const rules = [
      { when: "crowded", speed: "slow" },
      { when: "duel", speed },
    ];
    const games = simulatePair({ ...base, rules }, other, 10);
    assert.deepEqual(games, simulatePair({ ...base, speed }, other, 10));
    const frames = games[0].frames;
    let peak = 0;
    for (let t = 1; t < frames.length; t++) {
      const [x, y] = frames[t][0][0],
        [u, v] = frames[t - 1][0][0];
      peak = Math.max(peak, Math.hypot(x - u, y - v));
    }
    // Replay coordinates are rounded to a tenth of a pixel.
    assert.ok(Math.abs(peak - step) < 0.15);
  }
});

test("targeting can prioritize visible drivers or the current leader in a crowd", () => {
  for (const [target, seed] of [
    ["leader", 0],
    ["visible", 1],
  ]) {
    const run = (patch) => simulateSeries([{ ...base, ...patch }, other, base, other], seed);
    const selected = run({ target });
    const conditional = run({ rules: [{ when: "crowded", target }] });
    assert.deepEqual(selected, conditional);
    assert.notDeepEqual(
      selected.map((g) => g.frames.length),
      run({}).map((g) => g.frames.length),
    );
  }
});

test("the camera follows the whole group and preserves the final elimination while scrubbing", async () => {
  const { cameraPath, blendVehicle } = await import("../app/[lang]/tanks/draw.ts");
  const [x, y, a, active] = blendVehicle([10, 20, 3.14, 1], [30, 10, -3.14, 0], 0.5);
  assert.deepEqual([x, y, active], [20, 15, 1]);
  assert.ok(Math.abs(a - Math.PI) < 1e-6);
  const plan = { ...base, dodge: "sidestep", target: "visible" };
  const games = simulateSeries(
    [plan, { ...plan, speed: "fast" }, { ...plan, route: "fewTurns" }, plan],
    1675698176,
  );
  let zoom = false;
  for (const game of games) {
    const original = JSON.stringify(game);
    const path = cameraPath(game);
    assert.deepEqual(path, cameraPath(game));
    assert.equal(JSON.stringify(game), original);
    assert.equal(path.length, game.frames.length);
    for (const [i, [cx, cy, scale]] of path.entries()) {
      if (scale < 0.6) zoom = true;
      assert.ok(scale >= 1 / 2.52 && scale <= 1);
      for (const [vx, vy, , alive] of game.frames[i][0]) {
        if (!alive) continue;
        assert.ok(Math.abs(vx - cx) + 23 <= scale * 640);
        assert.ok(Math.abs(vy - cy) + 23 <= scale * 400);
      }
    }
    if (game.reason !== "timeout") assert.deepEqual(path.at(-1), path.at(-2));
  }
  assert.ok(zoom);
});

test("same tick layout rotation preserves the arcade simulation for all four drivers", () => {
  const plans = [
    { ...base, dodge: "sidestep", speed: "fast" },
    { ...other, dodge: "brake" },
    base,
    { ...other, dodge: "sidestep" },
  ];
  const first = simulateSeries(plans, 42);
  const shift = ([a, ...rest]) => [...rest, a];
  const shifted = simulateSeries(shift(plans), 42);
  for (const [index, game] of shifted.entries()) {
    const same = first[(index + plans.length - 1) % plans.length];
    assert.deepEqual(
      game.frames.map(([cars]) => cars),
      same.frames.map(([cars]) => shift(cars)),
    );
    assert.deepEqual(game.shots, shift(same.shots));
    assert.equal(game.reason, same.reason);
  }
});
