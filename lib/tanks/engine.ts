import type { Dot, Frame, Game, GameMode, Rule, Strategy, TargetStyle, Vehicle } from "./types.ts";
import { maxPlayers } from "./types.ts";
import type { BehaviorSample } from "./objective.ts";

type Point = { x: number; y: number };
type Pose = Point & { angle: number };
type Focus = { seat: number; style: TargetStyle; pending?: number; frames?: number };
type Driver = Pose & {
  // Last selected rival. Unlike intent, this persists while taking a detour.
  focus?: Focus;
  // Angular velocity and short-lived path memory for close encounters.
  yaw: number;
  intent: number;
  winding: number;
  peel: number;
  lane: number;
  // Last accepted displacement and a short commitment to a chosen sidestep.
  vx: number;
  vy: number;
  side: number;
  coast: number;
  arc: number;
  seat: number;
  score: number;
  goal: number;
  lastRoute: Strategy["route"];
  moved: boolean;
  stalled: number;
  recovering: boolean;
  ready: number;
  alive: boolean;
};
type Ball = {
  x: Float64Array;
  y: Float64Array;
  age: number;
  firstBounce: number;
  owner: number;
  id: number;
};
type Maze = {
  walls: Game["walls"];
  exits: number[][];
  goals: Point[];
  starts: Pose[];
};

const WIDTH = 1280,
  HEIGHT = 800,
  COLS = 10,
  ROWS = 8;
const CW = WIDTH / COLS,
  CH = HEIGHT / ROWS,
  CELLS = COLS * ROWS;
const FPS = 60,
  LIMIT = 60 * FPS;
// Leave enough time for cars guarding opposite ends to meet and play out
// the finale under the original movement rules.
const OPEN_MAP = 36 * FPS;
const R = 17,
  DOT_R = 5;
const speeds = { slow: 1.56, normal: 1.95, fast: 2.34 };
const LIFE = 4 * FPS,
  LOOKAHEAD = 24,
  DOT_SPEED = 5.5,
  CONTACT = (R + DOT_R) ** 2;

// Share a fixed screen budget equally. A full set expires in time for the
// next shot, so holding the button never incurs a separate reload pause.
export function frenzyRules(count: number) {
  const maxPerTank = Math.min(6, Math.floor(36 / count));
  const lifeTicks = 72;
  return { maxPerTank, lifeTicks, intervalTicks: Math.ceil(lifeTicks / maxPerTank) };
}

function centre(i: number): Point {
  return { x: ((i % COLS) + 0.5) * CW, y: (Math.floor(i / COLS) + 0.5) * CH };
}
function cell(p: Point) {
  return Math.floor(p.y / CH) * COLS + Math.floor(p.x / CW);
}

// Carve a connected maze first, then open some loops. Randomness belongs to
// the layout, never to the order in which players submit their decisions.
function makeMaze(seed: number, count: number): Maze {
  let state = seed >>> 0;
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  }
  const walls: Game["walls"] = [
    [0, 0, WIDTH, 10],
    [0, HEIGHT - 10, WIDTH, 10],
    [0, 0, 10, HEIGHT],
    [WIDTH - 10, 0, 10, HEIGHT],
  ];
  const exits = Array.from({ length: CELLS }, (): number[] => []);
  const components = exits.map((_, i) => i);
  const edges: [number, number][] = [];
  for (let i = 0; i < CELLS; i++) {
    if (i % COLS < COLS - 1) edges.push([i, i + 1]);
    if (i < CELLS - COLS) edges.push([i, i + COLS]);
  }
  for (let n = edges.length; n > 1; n--) {
    const j = Math.floor(random() * n);
    [edges[j], edges[n - 1]] = [edges[n - 1], edges[j]];
  }
  for (const [i, j] of edges) {
    const a = components[i],
      b = components[j];
    if (a !== b || random() < 0.34) {
      exits[i].push(j);
      exits[j].push(i);
      if (a !== b) {
        for (let k = 0; k < CELLS; k++) if (components[k] === b) components[k] = a;
      }
    } else {
      const { x, y } = centre(i);
      walls.push(j === i + 1 ? [x + CW / 2 - 5, y - CH / 2, 10, CH] : [x - CW / 2, y + CH / 2 - 5, CW, 10]);
    }
  }
  function spawn(col: number, row = 0, rows = ROWS): Pose {
    const here = col + COLS * (row + Math.floor(random() * rows));
    const p = centre(here);
    const next = centre(exits[here][0]);
    return {
      x: p.x + Math.floor(random() * 37) - 18,
      y: p.y + Math.floor(random() * 37) - 18,
      angle: Math.atan2(next.y - p.y, next.x - p.x),
    };
  }
  // Give each junction its own waypoint so both routes don't reduce to
  // perfectly synchronized motion down the centre line of every corridor.
  const goals = exits.map((_, i) => {
    const p = centre(i);
    return {
      x: p.x + Math.floor(random() * 51) - 25,
      y: p.y + Math.floor(random() * 39) - 19,
    };
  });
  // Larger fields share the whole board. Space the rows and the rooms in
  // each row at least two cells apart, even with 16 entrants. The shared
  // phase keeps spacing uniform while varying room choices between maps.
  function spread() {
    const rows = Math.max(Math.ceil(count / (COLS / 2)), Math.round(Math.sqrt(count * HEIGHT / WIDTH)));
    const phase = () => 0.35 + random() * 0.3;
    const v = phase();
    const starts: Pose[] = [];
    for (let i = 0; i < rows; i++) {
      const row = Math.floor(((i + v) * ROWS) / rows);
      const columns = Math.round(((i + 1) * count) / rows) - starts.length;
      const u = phase();
      for (let j = 0; j < columns; j++) {
        starts.push(spawn(Math.floor(((j + u) * COLS) / columns), row, 1));
      }
    }
    // Avoid keeping the same neighbours across seeds. All legs use this
    // same permutation, with every player visiting each start exactly once.
    for (let i = starts.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [starts[i], starts[j]] = [starts[j], starts[i]];
    }
    return starts;
  }
  // Preserve every random draw for the original two- through four-car maps.
  const edge = (col: number) => col + Math.floor(random() * 2);
  const starts =
    count === 2
      ? [spawn(edge(0)), spawn(edge(8))]
      : count === 3
        ? [spawn(edge(0), 0, 2), spawn(edge(8), 3, 2), spawn(edge(0), 6, 2)]
        : count === 4
          ? [spawn(edge(0), 0, 2), spawn(edge(8), 0, 2), spawn(edge(8), 6, 2), spawn(edge(0), 6, 2)]
          : spread();
  return { walls, exits, goals, starts };
}

// A node records both room and entering axis. This lets the two route styles
// score turns differently without enumerating paths through an entire maze.
function nextRoom(maze: Maze, from: number, end: number, route: Strategy["route"], angle: number) {
  if (from === end) return end;
  const start = 2 * from + (Math.abs(Math.sin(angle)) > 0.707 ? 1 : 0);
  const cost = new Int32Array(CELLS * 2).fill(1e8);
  const first = new Int16Array(CELLS * 2);
  const queue = [start];
  cost[start] = 0;
  for (let k = 0; k < queue.length; k++) {
    const at = queue[k],
      room = at >> 1;
    for (const to of maze.exits[room]) {
      const axis = Math.abs(room - to) === 1 ? 0 : 1;
      const key = 2 * to + axis;
      const turn = route === "fewTurns" && (at & 1) !== axis ? 200 : 0;
      const score = cost[at] + (axis ? CH : CW) + turn;
      if (score < cost[key]) {
        cost[key] = score;
        first[key] = at === start ? to : first[at];
        queue.push(key);
      }
    }
  }
  return first[2 * end + (cost[2 * end] <= cost[2 * end + 1] ? 0 : 1)];
}

function clearPath(maze: Maze, p: Point, q: Point, margin: number): boolean {
  const dx = q.x - p.x,
    dy = q.y - p.y;
  const minX = Math.min(p.x, q.x),
    maxX = Math.max(p.x, q.x);
  const minY = Math.min(p.y, q.y),
    maxY = Math.max(p.y, q.y);
  // This loop is especially hot in a crowd. Avoid a nested tuple iterator
  // for every wall of every visibility check.
  for (let i = 0; i < maze.walls.length; i++) {
    const wall = maze.walls[i];
    const l = wall[0] - margin,
      r = wall[0] + wall[2] + margin,
      t = wall[1] - margin,
      b = wall[1] + wall[3] + margin;
    if (maxX < l || minX > r || maxY < t || minY > b) continue;
    if (dx === 0 || dy === 0) return false;
    const x1 = (l - p.x) / dx,
      x2 = (r - p.x) / dx;
    const y1 = (t - p.y) / dy,
      y2 = (b - p.y) / dy;
    if (Math.max(Math.min(x1, x2), Math.min(y1, y2)) <= Math.min(Math.max(x1, x2), Math.max(y1, y2)))
      return false;
  }
  return true;
}

function free(maze: Maze, x: number, y: number, margin: number) {
  for (const w of maze.walls) {
    if (x >= w[0] - margin && x <= w[0] + w[2] + margin && y >= w[1] - margin && y <= w[1] + w[3] + margin)
      return false;
  }
  return true;
}

// A dot only changes direction at a wall. Compute that path once, then
// share its samples between the game and every driver's short preview.
function newBall(maze: Maze, p: Driver, id: number, life: number): Ball {
  const x = new Float64Array(life + 1);
  const y = new Float64Array(life + 1);
  x[0] = p.x;
  y[0] = p.y;
  let dx = DOT_SPEED * Math.cos(p.angle),
    dy = DOT_SPEED * Math.sin(p.angle);
  let firstBounce = life + 1;
  for (let t = 1; t <= life; t++) {
    x[t] = x[t - 1];
    y[t] = y[t - 1];
    if (free(maze, x[t] + dx, y[t], DOT_R)) x[t] += dx;
    else {
      dx = -dx;
      firstBounce = Math.min(firstBounce, t);
    }
    if (free(maze, x[t], y[t] + dy, DOT_R)) y[t] += dy;
    else {
      dy = -dy;
      firstBounce = Math.min(firstBounce, t);
    }
  }
  return { x, y, firstBounce, age: 0, owner: p.seat, id };
}

function safeFrames(p: Driver, balls: Ball[], dx: number, dy: number) {
  let safe = LOOKAHEAD;
  for (const b of balls) {
    const start = b.owner === p.seat ? Math.max(1, b.firstBounce - b.age) : 1;
    const end = Math.min(safe, b.x.length - 1 - b.age);
    if (start > end) continue;
    const reach = (DOT_SPEED + speeds.fast) * end + R + DOT_R;
    if ((b.x[b.age] - p.x) ** 2 + (b.y[b.age] - p.y) ** 2 > reach ** 2) continue;
    for (let n = start; n <= end; n++) {
      const x = b.x[b.age + n] - (p.x + dx * n);
      const y = b.y[b.age + n] - (p.y + dy * n);
      if (x * x + y * y <= CONTACT) {
        safe = n - 1;
        break;
      }
    }
  }
  return safe;
}

function choose(maze: Maze, p: Driver, living: Driver[], style: Strategy["target"]) {
  let best = p,
    rank = -1,
    distance = Infinity;
  for (const car of living) {
    if (car === p) continue;
    const d = (p.x - car.x) ** 2 + (p.y - car.y) ** 2;
    // A strictly farther visible rival can no longer improve the choice.
    if (style === "visible" && rank === 1 && d > distance) continue;
    const priority =
      style === "leader" ? car.score : style === "visible" ? Number(clearPath(maze, p, car, 0)) : 0;
    // Resolve exact ties by position, independent of the submission order.
    if (
      priority > rank ||
      (priority === rank &&
        (d < distance || (d === distance && (car.x < best.x || (car.x === best.x && car.y < best.y)))))
    ) {
      best = car;
      rank = priority;
      distance = d;
    }
  }
  return best;
}

// The normal picker has already ranked all active rivals, including any
// first-matching rule override. Only a tie in rank uses distance hysteresis.
export function resolveFocus(
  maze: Maze, p: Driver, living: Driver[], style: TargetStyle, best: Driver, visible: boolean,
): { other: Driver; visible: boolean; focus: Focus } {
  const fresh = { other: best, visible, focus: { seat: best.seat, style } };
  const previous = p.focus;
  if (!previous || previous.style !== style || previous.seat === best.seat) return fresh;
  const old = living.find(car => car.seat === previous.seat);
  if (!old || (style === "leader" && best.score > old.score)) return fresh;
  const oldVisible = clearPath(maze, p, old, 0);
  if (style === "visible" && visible && !oldVisible) {
    // A single position at a corner can alternate between visible and hidden.
    // Confirm six consecutive decisions (100 ms at 60 Hz) for the same rival.
    const frames = previous.pending === best.seat ? (previous.frames ?? 0) + 1 : 1;
    if (frames >= 6) return fresh;
    return { other: old, visible: false, focus: { seat: old.seat, style, pending: best.seat, frames } };
  }
  const distance = (car: Driver) => Math.hypot(car.x - p.x, car.y - p.y);
  if (distance(best) <= 0.85 * distance(old)) return fresh;
  return { other: old, visible: oldVisible, focus: { seat: old.seat, style } };
}

function rotate(p: Driver, turn: number) {
  const request = Math.max(-0.092, Math.min(0.092, 0.245 * turn));
  const yaw = p.yaw + Math.max(-0.014, Math.min(0.014, 0.55 * (request - p.yaw)));
  const angle = (p.angle + yaw) % (2 * Math.PI);
  return { yaw, angle };
}

function slide(maze: Maze, p: Driver, dx: number, dy: number) {
  // Slide along a free axis instead of losing both coordinates at a wall.
  if (!free(maze, p.x + dx, p.y + dy, R)) {
    if (free(maze, p.x + dx, p.y, R) && Math.abs(dx) > 0.06) dy = 0;
    else if (free(maze, p.x, p.y + dy, R) && Math.abs(dy) > 0.06) dx = 0;
    else dx = dy = 0;
  }
  const x = p.x + dx,
    y = p.y + dy;
  const moved = dx !== 0 || dy !== 0;
  return { x: moved ? x : p.x, y: moved ? y : p.y, vx: dx, vy: dy, moved };
}

/** One tick of player controls in map coordinates. Positive turn is clockwise. */
export type HumanInput = { x: number; y: number; turn: number; autoAim: boolean; fire: boolean };
const idle: HumanInput = { x: 0, y: 0, turn: 0, autoAim: false, fire: false };

// Only live local rounds retain controls. No inputs are sent to the server
// or added to the JSON replay, and the trace dies with the game.
const humanInputs = new WeakMap<Game, HumanInput[]>();
export function humanInputAt(game: Game, frame: number): Readonly<HumanInput> | undefined {
  return humanInputs.get(game)?.[frame];
}

function control(maze: Maze, p: Driver, living: Driver[], input: HumanInput) {
  const { x, y } = input;
  const pace = speeds.normal / Math.max(1, Math.hypot(x, y));
  const motion = slide(maze, p, x * pace, y * pace);
  // Manual steering always wins. Auto mode uses the same visibility test
  // as the bots and never follows a hidden opponent through a wall.
  let turn = input.turn;
  if (!turn && input.autoAim) {
    const other = choose(maze, p, living, "visible");
    const heading = clearPath(maze, p, other, 0)
      ? Math.atan2(other.y - p.y, other.x - p.x)
      : motion.moved ? Math.atan2(motion.vy, motion.vx) : p.angle;
    const delta = heading - p.angle;
    turn = Math.atan2(Math.sin(delta), Math.cos(delta));
  }
  const next = { ...p, ...motion, ...rotate(p, turn), ready: Math.max(0, p.ready - 1) };
  return { next, fire: input.fire && !next.ready };
}

export type RuleUsage = { when: Rule["when"]; available: number; selected: number };

// Private to one driver and one starting rotation, even for shared strategies.
type Navigation = {
  home?: Int16Array;
  lastSeen: number;
  rival: number;
  patrolling: boolean;
  travel: number;
  visited: Int16Array;
};

function navigation(maze: Maze, p: Driver, plan: Strategy | null): Navigation | undefined {
  if (!plan) return;
  const settings = [plan, ...(plan.rules ?? [])];
  const guard = settings.some(s => s.roamRadius !== undefined);
  if (!guard && !settings.some(s => s.pursuitMs !== undefined)) return;
  const nav: Navigation = { lastSeen: 0, rival: -1, patrolling: false, travel: 0, visited: new Int16Array(CELLS) };
  if (guard) {
    // Count connected rooms, not straight-line distance through walls.
    const home = new Int16Array(CELLS).fill(-1);
    const queue = [cell(p)];
    home[queue[0]] = 0;
    for (const from of queue) {
      for (const to of maze.exits[from]) {
        if (home[to] !== -1) continue;
        home[to] = home[from] + 1;
        queue.push(to);
      }
    }
    nav.home = home;
  }
  return nav;
}

function patrol(nav: Navigation, rival: number, visible: boolean, ms: number | undefined, frame: number, pace: number) {
  if (visible || nav.rival !== rival) {
    nav.rival = visible ? rival : -1;
    nav.lastSeen = frame;
    nav.travel = 0;
    return false;
  }
  // Allow exactly ceil(ms * FPS / 1000) hidden pursuit decisions. Budget
  // two rooms at the selected speed, counting even time spent at a wall.
  if (ms === undefined || (frame - nav.lastSeen - 1) * 1000 < ms * FPS || nav.travel >= CW + CH) return false;
  nav.travel += pace;
  return true;
}

function decide(
  maze: Maze, p: Driver, living: Driver[], balls: Ball[], plan: Strategy,
  frame: number, autoFire: boolean, nav?: Navigation, trace?: RuleUsage[],
) {
  let other = choose(maze, p, living, plan.target);
  let visible = clearPath(maze, p, other, 0);
  const blocked = !free(maze, p.x + 26 * Math.cos(p.angle), p.y + 26 * Math.sin(p.angle), R);
  const stuck = p.stalled * 1000 >= plan.rerouteMs * FPS;
  // Check last tick’s actual motion, including any slide along a wall.
  const danger = safeFrames(p, balls, p.vx, p.vy) < LOOKAHEAD;
  const flags = {
    visible,
    hidden: !visible,
    moving: p.moved,
    blocked,
    stuck: stuck || p.recovering,
    danger,
    crowded: living.length > 2,
    duel: living.length === 2,
  };
  const rule = plan.rules?.find(({ when }) => flags[when]);
  // Count decisions before any override. Only the trainee's own rules are traced.
  if (trace && p.seat === 0) {
    for (const item of trace) {
      if (flags[item.when]) item.available++;
      if (rule?.when === item.when) item.selected++;
    }
  }
  if (rule?.target && rule.target !== plan.target) {
    other = choose(maze, p, living, rule.target);
    visible = clearPath(maze, p, other, 0);
  }
  // Resolve once per decision, after the unmodified base rule conditions.
  let focus: Focus | undefined;
  if (plan.targetStability === "focused" && living.length > 2) {
    ({ other, visible, focus } = resolveFocus(maze, p, living, rule?.target ?? plan.target ?? "nearest", other, visible));
  }
  const route = rule?.route ?? plan.route;
  const shoot = rule?.shoot ?? plan.shoot;
  const pace = speeds[rule?.speed ?? plan.speed ?? "normal"];
  const dodge = rule?.dodge ?? plan.dodge ?? "off";
  const here = cell(p);
  let goal = p.goal;
  const gap = frame > OPEN_MAP ? undefined : rule?.preferredGap ?? plan.preferredGap;
  const limit = rule?.roamRadius ?? plan.roamRadius;
  const radius = limit === undefined || frame > OPEN_MAP
    ? Infinity
    : limit + Math.ceil(Math.max(0, frame - 16 * FPS) / (2 * FPS));
  const home = nav?.home;
  const outside = home && home[here] > radius;
  const guarded = home && home[cell(other)] > radius;
  let exploring = false;
  if (nav) {
    nav.visited[here] = frame;
    exploring = frame <= OPEN_MAP && patrol(nav, other.seat, visible, rule?.pursuitMs ?? plan.pursuitMs, frame, pace);
    if (exploring !== nav.patrolling || (home && goal >= 0 && home[goal] > radius && home[goal] > home[here])) goal = -1;
    nav.patrolling = exploring;
  }
  // Commit to one exit at a time. If a shortcut clips a corner, finish
  // recentering before picking the next exit under the "stuck" rule.
  const centrePoint = centre(here);
  const recovering = stuck || (p.recovering && Math.hypot(centrePoint.x - p.x, centrePoint.y - p.y) > 7);
  const distance = Math.hypot(other.x - p.x, other.y - p.y);
  // A rectangular map cell is 128 px across but only 100 px tall.
  const usual = route === "fewTurns" ? 106 : 78;
  let room = usual;
  if (gap !== undefined && visible) {
    const desired = gap * distance / Math.hypot((other.x - p.x) / CW, (other.y - p.y) / CH);
    // Ease back to the original spacing over the final six seconds of guarding.
    room += (desired - usual) * Math.min(1, (OPEN_MAP - frame) / (6 * FPS));
  }
  const direct = visible && !outside && !guarded && (distance < 44 || clearPath(maze, p, other, R));
  const tracked = p.intent === other.seat;
  const close = visible && !outside && (direct || distance < (gap === undefined ? (tracked ? 180 : 144) : room + 36));
  // When leaving a shortcut don't turn around to visit an obsolete waypoint.
  if (recovering || direct) goal = -1;
  else if (
    goal < 0 ||
    !clearPath(maze, p, maze.goals[goal], R) ||
    (here === goal &&
      (route !== p.lastRoute || Math.hypot(maze.goals[goal].x - p.x, maze.goals[goal].y - p.y) < 35))
  ) {
    goal = nextRoom(maze, here, cell(other), route, p.angle);
    if (nav && (exploring || outside || (home && home[goal] > radius))) {
      // Prefer the least recently visited legal exit. At a dead end the
      // only exit may be the one we came through. If pushed out, return.
      let best = Infinity;
      const chase = goal;
      for (const to of maze.exits[here]) {
        if (home && (outside ? home[to] >= home[here] : home[to] > radius)) continue;
        const score = nav.visited[to] + (exploring && to === chase ? LIMIT + 1 : 0);
        if (score < best) {
          best = score;
          goal = to;
        }
      }
    }
  }
  const waypoint = recovering
    ? centrePoint
    : close
      ? other
      : clearPath(maze, p, maze.goals[goal], R)
        ? maze.goals[goal]
        : centrePoint;
  const dir = Math.atan2(waypoint.y - p.y, waypoint.x - p.x);
  const delta = dir - p.angle;
  const turn = Math.atan2(Math.sin(delta), Math.cos(delta));
  const { yaw, angle } = rotate(p, turn);
  const ahead = Math.cos(turn);
  // Steering uses arcs and a short reverse when facing away. Preserve the speed class.
  const forward = pace * (ahead < -0.5 ? -0.42 : Math.max(0.16, ahead));
  let dx = Math.cos(angle) * forward,
    dy = Math.sin(angle) * forward;
  let arc = p.arc;
  // Both drivers keep to their local right by default, independent of player order.
  // Measure rotation around the same sprite. Before a chase becomes a
  // repeated orbit, head down an open lane, then choose a new line.
  let winding = close && tracked && distance < 155 ? p.winding + yaw : 0;
  let peel = Math.max(0, p.peel - 1),
    lane = p.lane;
  if (Math.abs(winding) > 2.35 && !peel && close) {
    let high = -Infinity;
    for (const step of [0, 1, -1, 2, -2, 3, -3, 4]) {
      const a = dir + Math.PI + (step * Math.PI) / 6;
      const cx = Math.cos(a),
        cy = Math.sin(a);
      let depth = 0;
      for (let n = 12; n <= 156; n += 12) {
        if (!free(maze, p.x + n * cx, p.y + n * cy, R)) break;
        depth = n;
      }
      const score = depth - 11 * Math.abs(step) + 6 * (cx * p.vx + cy * p.vy);
      if (score > high) {
        lane = a;
        high = score;
      }
    }
    peel = route === "fewTurns" ? 36 : 27;
    arc = -arc;
    winding = 0;
  }
  if (peel && !recovering) {
    dx = Math.cos(lane) * pace;
    dy = Math.sin(lane) * pace;
    if (!free(maze, p.x + dx * 4, p.y + dy * 4, R)) peel = 0;
    winding = 0;
  } else if (close && !recovering && distance < room + 54) {
    const mix = Math.min(1, (room + 54 - distance) / 54);
    const drive = Math.max(-0.86, Math.min(1, (distance - room) * 0.023));
    const cross = Math.sqrt(1 - drive * drive) * 0.63;
    const ux = Math.cos(dir),
      uy = Math.sin(dir);
    const wayOpen = (d: number) =>
      free(maze, p.x + 18 * (drive * ux - d * cross * uy), p.y + 18 * (drive * uy + d * cross * ux), R);
    if (!wayOpen(arc) && wayOpen(-arc)) arc = -arc;
    dx = dx * (1 - mix) + pace * mix * (drive * ux - arc * cross * uy);
    dy = dy * (1 - mix) + pace * mix * (drive * uy + arc * cross * ux);
  }
  // Keep personal space from every other live sprite, including non-selected cars.
  for (const q of living) {
    if (q === p) continue;
    const gap = Math.hypot(p.x - q.x, p.y - q.y);
    if (gap >= 73) continue;
    const ux = (q.x - p.x) / gap,
      uy = (q.y - p.y) / gap;
    const a = Math.min(1, (73 - gap) / 25);
    const toward = Math.max(0, ux * dx + uy * dy);
    dx -= a * (ux * (toward + pace * 0.73) + uy * pace * 0.47);
    dy -= a * (uy * (toward + pace * 0.73) - ux * pace * 0.47);
  }
  const k = Math.max(1, Math.hypot(dx, dy) / pace);
  dx /= k;
  dy /= k;
  // A little inertia on the cruise direction. Brakes remain immediate.
  const m = p.coast > 0 ? 0.65 : 0.38;
  const cap = Math.max(1, Math.hypot(p.vx, p.vy) / pace);
  dx = m * dx + ((1 - m) * p.vx) / cap;
  dy = m * dy + ((1 - m) * p.vy) / cap;
  let side = p.side,
    coast = Math.max(0, p.coast - 1);
  if (
    dodge !== "off" &&
    (danger || safeFrames(p, balls, dx, dy) < LOOKAHEAD || (coast > 0 && dodge === "sidestep"))
  ) {
    // Rank viable arcade moves together, keeping a direction for a few ticks.
    // Only award clearance if the entire short move fits the corridor.
    let high = -Infinity,
      xx = dx,
      yy = dy,
      selected = 0;
    const option = (x: number, y: number, d: number) => {
      if (!free(maze, p.x + x, p.y + y, R)) return;
      let usable = LOOKAHEAD;
      if ((x || y) && !clearPath(maze, p, { x: p.x + x * LOOKAHEAD, y: p.y + y * LOOKAHEAD }, R)) {
        for (let t = 1; t <= LOOKAHEAD; t++)
          if (!free(maze, p.x + x * t, p.y + y * t, R)) {
            usable = t - 1;
            break;
          }
      }
      const safe = Math.min(usable, safeFrames(p, balls, x, y));
      const bonus = d === 0 ? 0.26 : d === 2 ? 0 : coast && side === d ? 0.75 : 0.18;
      const score = safe + bonus;
      if (score > high) {
        high = score;
        xx = x;
        yy = y;
        selected = d;
      }
    };
    option(dx, dy, 0);
    if (dodge === "sidestep") {
      for (const d of [1, -1]) option(-Math.sin(angle) * pace * d, Math.cos(angle) * pace * d, d);
    }
    option(0, 0, 2);
    if (Math.abs(selected) === 1) {
      if (!coast || side !== selected) coast = 8;
      side = selected;
    } else coast = 0;
    dx = xx;
    dy = yy;
  }
  const moving = dx !== 0 || dy !== 0;
  const motion = slide(maze, p, dx, dy);
  const next: Driver = {
    seat: p.seat,
    yaw,
    intent: close ? other.seat : -1,
    focus,
    winding,
    peel,
    lane,
    vx: motion.vx,
    vy: motion.vy,
    side,
    coast,
    arc,
    score: p.score,
    x: motion.x,
    y: motion.y,
    angle,
    goal,
    lastRoute: route,
    moved: motion.moved,
    recovering,
    stalled: motion.moved || stuck || !moving ? 0 : p.stalled + 1,
    ready: Math.max(0, p.ready - 1),
    alive: true,
  };
  // A request is distinct from a dot actually appearing. Both strategies
  // share the same arcade animation cycle and corridor clearance check.
  const requested = autoFire || shoot === "always" || visible;
  const fire =
    !next.ready &&
    requested &&
    ((visible && Math.cos(Math.atan2(other.y - p.y, other.x - p.x) - angle) > 0.994) ||
      clearPath(maze, p, { x: p.x + Math.cos(angle) * 320, y: p.y + Math.sin(angle) * 320 }, DOT_R));
  return { next, fire };
}

// If one car has to stop, another car behind it may also have to stop.
// Reject every conflict in each pass together, never in player-index order.
function separate(cars: Driver[], next: Driver[]) {
  let stopped: number;
  do {
    stopped = 0;
    for (const a of next) {
      if (!a.alive) continue;
      for (const b of next) {
        if (a.seat >= b.seat || !b.alive || (!a.moved && !b.moved)) continue;
        if ((a.x - b.x) ** 2 + (a.y - b.y) ** 2 < (2 * R) ** 2) {
          stopped |= (1 << a.seat) | (1 << b.seat);
        }
      }
    }
    for (const car of next) {
      if ((stopped & (1 << car.seat)) === 0) continue;
      car.x = cars[car.seat].x;
      car.y = cars[car.seat].y;
      car.moved = false;
      car.vx = car.vy = 0;
      car.stalled = cars[car.seat].stalled + 1;
      car.goal = -1;
    }
  } while (stopped);
}

type SnapshotCar = Pose & Pick<Driver, "seat" | "alive">;

function snapshot(cars: SnapshotCar[], balls: Ball[], previous?: Frame): Frame {
  const round = (n: number) => Math.round(n * 10) / 10;
  const vehicle = (p: SnapshotCar): Vehicle => {
    // After elimination this pose never changes. Record the elimination
    // frame first, then reuse its tuple without dropping any replay frames.
    if (!p.alive && previous && !previous[0][p.seat][3]) return previous[0][p.seat];
    // Normalize negative zero, which would otherwise change in a JSON round trip.
    const angle = Math.round(p.angle * 1000) / 1000 || 0;
    return [round(p.x), round(p.y), angle, p.alive ? 1 : 0];
  };
  return [cars.map(vehicle), balls.map((b): Dot => [round(b.x[b.age]), round(b.y[b.age]), b.owner, b.id])];
}

/** Use the first game's starting order and replay precision without running a round. */
export function previewMap(seed: number, count: number): Pick<Game, "walls" | "frames"> {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0x7fffffff) throw new RangeError("Invalid map seed");
  if (!Number.isInteger(count) || count < 2 || count > maxPlayers) throw new RangeError(`Expected 2–${maxPlayers} players`);
  const { walls, starts } = makeMaze(seed, count);
  const cars = starts.map((pose, seat) => ({ ...pose, seat, alive: true }));
  return { walls, frames: [snapshot(cars, [])] };
}

/** One outcome per rotation, always from the trainee's perspective (seat 0).
 * A contact can end our run long before the rest of the match finishes. */
export type TrainingEvent = {
  end: "win" | "timeout" | "self" | "opponent" | "mixed";
  sec: number;
  duel: boolean;
};
type ScoreOnly = { trace?: RuleUsage[]; events?: TrainingEvent[]; behavior?: BehaviorSample[] };
type RoundOptions = { mode?: GameMode; scoreOnly?: ScoreOnly };

function traineeEnd(hits: number, surviving: number): TrainingEvent["end"] {
  if (hits === 0) return surviving === 1 ? "win" : "timeout";
  // Bit 0 marks our own dot, which can only hit us after it rebounds.
  if (hits === 1) return "self";
  return hits & 1 ? "mixed" : "opponent";
}

// A null seat is controlled by the browser. Bot-only simulations use the
// same clock, collision resolution, cooldowns and snapshots with no input.
function createRound(maze: Maze, plans: (Strategy | null)[], leg: number, { mode, scoreOnly }: RoundOptions) {
  const count = plans.length;
  const frenzy = mode === "frenzy" ? frenzyRules(count) : undefined;
  const life = frenzy?.lifeTicks ?? LIFE;
  const capacity = frenzy?.maxPerTank ?? 3;
  let cars = plans.map((plan, seat): Driver => ({
    ...maze.starts[(seat + leg) % count],
    seat,
    score: 0,
    yaw: 0,
    intent: -1,
    winding: 0,
    peel: 0,
    lane: 0,
    vx: 0,
    vy: 0,
    side: 0,
    coast: 0,
    arc: 1,
    alive: true,
    goal: -1,
    lastRoute: plan?.route ?? "shortest",
    moved: false,
    stalled: 0,
    ready: 35,
    recovering: false,
  }));
  let living = cars.slice();
  const navigators = cars.map((p) => navigation(maze, p, plans[p.seat]));
  let balls: Ball[] = [];
  const cooldowns = plans.map((plan) =>
    frenzy?.intervalTicks ?? Math.max(54, Math.ceil(((plan?.fireIntervalMs ?? 900) * FPS) / 1000)),
  );
  const active = plans.map(() => 0);
  const shots = plans.map(() => 0);
  const frames: Frame[] = scoreOnly ? [] : [snapshot(cars, balls)];
  const game: Game = { walls: maze.walls, frames, winner: null, reason: "timeout", shots };
  if (frenzy) game.mode = "frenzy";
  const inputs: HumanInput[] | undefined = plans[0] === null ? [] : undefined;
  if (inputs) humanInputs.set(game, inputs);
  let duel = false;
  let frame = 0;
  let done = false;
  // Optional lightweight seat-0 behavior tracking matching story.ts semantics (no replay frames needed).
  const trackBehavior = !!scoreOnly?.behavior;
  const start0 = { x: cars[0].x, y: cars[0].y };
  const visitedCells = trackBehavior ? new Uint8Array(CELLS) : undefined;
  let cellCount = 1;
  if (visitedCells) visitedCells[cell(start0)] = 1;
  let nearHomeFrames = 0;
  let movingFrames = 0;
  let aliveFrames = 0;
  let closingSec = 0;
  let chaseRival = -1;
  let chaseRunFrames = 0;
  let chased = false;
  let prevSampleFrame = 0;
  let prevPos = trackBehavior ? cars.map((c) => ({ x: c.x, y: c.y, alive: c.alive })) : undefined;
  let prevX0 = cars[0].x;
  let prevY0 = cars[0].y;
  let behaviorRecorded = false;
  const cellDist = (ax: number, ay: number, bx: number, by: number) => Math.hypot((ax - bx) / CW, (ay - by) / CH);

  function step(input: HumanInput = idle) {
    if (done) return;
    frame++;
    if (inputs && cars[0].alive) inputs[frame] = { ...input };
    // Count a duel only if the trainee actually got a decision with two alive.
    if (scoreOnly?.events && living.length === 2 && cars[0].alive) duel = true;
    const alive0Before = cars[0].alive;
    // When multiple neighbours share a gap, always combine their steering
    // adjustments in positional order, independent of the submitted roster.
    if (living.length > 2) living.sort((a, b) => a.x - b.x || a.y - b.y);
    const actions = cars.map((p) => {
      if (!p.alive) return { next: p, fire: false };
      const plan = plans[p.seat];
      return plan
        ? decide(maze, p, living, balls, plan, frame, !!frenzy, navigators[p.seat], scoreOnly?.trace)
        : control(maze, p, living, input);
    });
    const next = actions.map((a) => a.next);
    separate(cars, next);
    cars = next;
    for (const { next: p, fire } of actions) {
      const i = p.seat;
      if (!fire || active[i] >= capacity) continue;
      const candidate = newBall(maze, p, shots[i] * count + i, life);
      // Use only the driver’s own next sprite and the same in-game wall
      // bounces. Don't place a dot straight into a corner that sends it back.
      if (candidate.firstBounce <= LOOKAHEAD && safeFrames(p, [candidate], p.vx, p.vy) < LOOKAHEAD) continue;
      p.ready = cooldowns[i];
      shots[i]++;
      balls.push(candidate);
      active[i]++;
    }

    // One bit per owner. Resolve all contacts before eliminating anyone.
    // Two simultaneous hits by the same owner count once per opponent.
    const hits = plans.map(() => 0);
    balls = balls.filter((b) => {
      b.age++;
      let hit = false;
      for (const p of cars) {
        if (!p.alive || (b.owner === p.seat && b.age < b.firstBounce)) continue;
        if ((b.x[b.age] - p.x) ** 2 + (b.y[b.age] - p.y) ** 2 <= CONTACT) {
          hit = true;
          hits[p.seat] |= 1 << b.owner;
        }
      }
      if (!hit && b.age < life) return true;
      active[b.owner]--;
      return false;
    });
    let self = false;
    for (const p of cars) {
      if (!hits[p.seat]) continue;
      p.alive = false;
      if (hits[p.seat] === 1 << p.seat) self = true;
      for (const owner of cars) {
        if (owner !== p && hits[p.seat] & (1 << owner.seat)) owner.score++;
      }
    }
    if (!scoreOnly) frames.push(snapshot(cars, balls, frames[frames.length - 1]));
    living = cars.filter((p) => p.alive);
    const ending = living.length <= 1 || frame === LIMIT;
    if (trackBehavior && alive0Before && !behaviorRecorded) {
      const c0 = cars[0];
      aliveFrames++;
      if (cellDist(prevX0, prevY0, c0.x, c0.y) > 0.0001) movingFrames++;
      if (cellDist(c0.x, c0.y, start0.x, start0.y) <= 1.5) nearHomeFrames++;
      const idx = cell(c0);
      if (visitedCells && !visitedCells[idx]) {
        visitedCells[idx] = 1;
        cellCount++;
      }
      prevX0 = c0.x;
      prevY0 = c0.y;
      if (prevPos && (frame % 12 === 0 || ending || !c0.alive)) {
        const ticks = frame - prevSampleFrame;
        if (ticks > 0 && prevPos[0].alive) {
          let rival = -1;
          let gap = 4;
          for (let j = 1; j < cars.length; j++) {
            if (!cars[j].alive || !c0.alive) continue;
            const d = cellDist(c0.x, c0.y, cars[j].x, cars[j].y);
            if (d < gap && clearPath(maze, c0, cars[j], 0)) {
              gap = d;
              rival = j;
            }
          }
          let isChasing = false;
          if (rival >= 0) {
            const p0 = prevPos[0];
            const q = prevPos[rival];
            const b = cars[rival];
            const dPrev = cellDist(p0.x, p0.y, q.x, q.y);
            const gain = dPrev - cellDist(c0.x, c0.y, q.x, q.y);
            const dt = ticks / FPS;
            if (gain > 0.32 * dt && clearPath(maze, p0, q, 0)) {
              closingSec += dt;
              isChasing = gain > 0.44 * dt && cellDist(p0.x, p0.y, b.x, b.y) - dPrev > 0.3 * dt;
            }
          }
          chaseRunFrames = isChasing ? (rival === chaseRival ? chaseRunFrames : 0) + ticks : 0;
          chaseRival = rival;
          if (chaseRunFrames >= 48) chased = true;
        }
        prevSampleFrame = frame;
        for (let j = 0; j < cars.length; j++) {
          prevPos[j].x = cars[j].x;
          prevPos[j].y = cars[j].y;
          prevPos[j].alive = cars[j].alive;
        }
      }
      if (hits[0] || ending) {
        behaviorRecorded = true;
        scoreOnly!.behavior!.push({
          chased,
          closingSec,
          nearHomeFrames,
          movingFrames,
          aliveFrames,
          cells: cellCount,
          timeout: hits[0] === 0 && living.length > 1 && frame === LIMIT,
        });
      }
    }
    if (scoreOnly?.events && (hits[0] || (cars[0].alive && (living.length === 1 || frame === LIMIT)))) {
      scoreOnly.events.push({ end: traineeEnd(hits[0], living.length), sec: Math.round(frame * 100 / FPS) / 100, duel });
    }
    if (living.length <= 1) {
      game.winner = living[0]?.seat ?? null;
      game.reason = game.winner === null ? "double" : self ? "self" : "hit";
    }
    done = ending;
  }
  return { game, step, cooldowns, get done() { return done; } };
}

function play(maze: Maze, plans: Strategy[], leg: number, options: RoundOptions): Game {
  const round = createRound(maze, plans, leg, options);
  while (!round.done) round.step();
  return round.game;
}

/** Seat zero is always the human. The game reference stays live, with one
 * new snapshot per 1/60 s step until the entire round finishes. */
export function createHumanGame(opponents: Strategy[], seed: number, leg = 0, mode: GameMode = "classic"): {
  game: Game;
  step(input: HumanInput): void;
  readonly done: boolean;
  readonly cooldowns: number[];
} {
  const count = opponents.length + 1;
  if (count < 2 || count > maxPlayers) throw new RangeError(`Expected 1–${maxPlayers - 1} opponents`);
  if (!Number.isInteger(leg) || leg < 0 || leg >= count) throw new RangeError("Invalid starting rotation");
  return createRound(makeMaze(seed, count), [null, ...opponents], leg, { mode });
}

/** Run the same rotations without allocating or retaining any replay frames. */
export function simulateScores(
  plans: Strategy[],
  seed: number,
  trace?: RuleUsage[],
  events?: TrainingEvent[],
  mode: GameMode = "classic",
  behavior?: BehaviorSample[],
) {
  if (plans.length < 2 || plans.length > maxPlayers) throw new RangeError(`Expected 2–${maxPlayers} players`);
  const maze = makeMaze(seed, plans.length);
  return plans.map((_, leg) => play(maze, plans, leg, { mode, scoreOnly: { trace, events, behavior } }).winner);
}

/** Keep player indices fixed while rotating every player through every start. */
export function simulateSeries(plans: Strategy[], seed: number, mode: GameMode = "classic"): Game[] {
  if (plans.length < 2 || plans.length > maxPlayers) throw new RangeError(`Expected 2–${maxPlayers} players`);
  const maze = makeMaze(seed, plans.length);
  return plans.map((_, leg) => play(maze, plans, leg, { mode }));
}

export function simulatePair(a: Strategy, b: Strategy, seed: number): Game[] {
  return simulateSeries([a, b], seed);
}
