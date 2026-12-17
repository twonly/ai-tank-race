import type { Game, Vehicle } from "./types.ts";

// Interpret only public positions. Never infer the private target, inputs or rule list.
// Coordinates are in the unrotated 10 × 8 maze, independent of the spectator camera.
export type Beat = {
  kind: "meet" | "chase" | "hold" | "roam" | "exit" | "duel" | "win" | "draw";
  frame: number;
  seats: number[];
  start: number;
};
export type Motion = {
  cells: number;
  travel: number;
  nearHome: number;
  seconds: number;
  closing: number;
  following: number;
  longest: number;
  moving: number;
};
type Snapshot = { frame: number; cars: Motion[] };
export type Story = { beats: Beat[]; samples: Snapshot[]; tracks: [number, number][][] };

const stride = 12; // 5 observations per second plus eliminations and the last frame
const distance = (a: Vehicle, b: Vehicle) => Math.hypot((a[0] - b[0]) / 128, (a[1] - b[1]) / 100);
const tile = (a: Vehicle) => Math.floor(a[0] / 128) + 10 * Math.floor(a[1] / 100);
function visible(a: Vehicle, b: Vehicle, walls: Game["walls"]) {
  // Segment against wall rectangles. A neighbour across a wall is not a pursuit.
  for (const [x, y, w, h] of walls) {
    if (
      Math.min(a[0], b[0]) > x + w ||
      Math.max(a[0], b[0]) < x ||
      Math.min(a[1], b[1]) > y + h ||
      Math.max(a[1], b[1]) < y
    )
      continue;
    const dx = b[0] - a[0],
      dy = b[1] - a[1];
    if (!dx || !dy) return false;
    const l = (x - a[0]) / dx,
      r = (x + w - a[0]) / dx,
      t = (y - a[1]) / dy,
      d = (y + h - a[1]) / dy;
    if (Math.max(0, Math.min(l, r), Math.min(t, d)) <= Math.min(1, Math.max(l, r), Math.max(t, d)))
      return false;
  }
  return true;
}

export function movementStory(game: Game): Story {
  const { frames, walls } = game;
  const start = frames[0][0];
  const last = frames.length - 1;
  const beats: Beat[] = [],
    samples: Snapshot[] = [];
  const tracks: Story["tracks"] = start.map(() => []);
  const visits = start.map((v) => new Set([tile(v)]));
  const stats = start.map(() => ({
    cells: 1,
    travel: 0,
    nearHome: 0,
    seconds: 0,
    closing: 0,
    following: 0,
    longest: 0,
    moving: 0,
  }));
  const run = start.map(() => ({ rival: -1, frames: 0 }));
  const met = new Set<number>();
  const milestones = new Set<Beat["kind"]>();
  let previous = 0;
  function beat(kind: Beat["kind"], frame: number, seats: number[], duration = 72) {
    beats.push({ kind, frame, seats, start: Math.max(0, frame - duration) });
  }
  for (let f = 0; f <= last; f++) {
    const now = frames[f][0];
    const out: number[] = [];
    if (f) {
      for (let i = 0; i < now.length; i++) {
        const a = frames[f - 1][0][i],
          b = now[i];
        if (!a[3]) continue;
        if (!b[3]) out.push(i);
        const s = stats[i],
          moved = distance(a, b);
        s.travel += moved;
        if (moved > 0.0001) s.moving++;
        if (distance(b, start[i]) <= 1.5) s.nearHome++;
        s.seconds = f / 60;
        visits[i].add(tile(b));
        s.cells = visits[i].size;
      }
    }
    if (f % stride && f !== last && !out.length) continue;
    const was = frames[previous][0],
      ticks = f - previous;
    for (let i = 0; i < now.length; i++) {
      const a = now[i],
        p = was[i],
        s = stats[i];
      if (!p[3]) continue;
      tracks[i].push([Math.round(a[0]), Math.round(a[1])]);
      if (!ticks) continue;
      let rival = -1,
        gap = 4;
      for (let j = 0; j < now.length; j++) {
        if (i === j || !now[j][3] || !a[3]) continue;
        const d = distance(a, now[j]);
        if (d < gap && visible(a, now[j], walls)) {
          gap = d;
          rival = j;
        }
      }
      let chasing = false;
      if (rival >= 0) {
        const b = now[rival],
          q = was[rival],
          d = distance(p, q);
        const encounter = Math.min(i, rival) * 16 + Math.max(i, rival);
        if (gap <= 2.2 && !met.has(encounter)) {
          met.add(encounter);
          if (!milestones.has("meet")) {
            beat("meet", f, [i, rival]);
            milestones.add("meet");
          }
        }
        // Freeze the other vehicle to separate my contribution from theirs.
        const gain = d - distance(a, q);
        const threshold = ticks / 60;
        if (gain > 0.32 * threshold && visible(p, q, walls)) {
          s.closing += threshold;
          chasing = gain > 0.44 * threshold && distance(p, b) - d > 0.3 * threshold;
        }
      }
      const r = run[i];
      r.frames = chasing ? (rival === r.rival ? r.frames : 0) + ticks : 0;
      r.rival = rival;
      if (chasing) {
        s.following += ticks / 60;
        s.longest = Math.max(s.longest, r.frames / 60);
        if (
          r.frames >= 48 &&
          r.frames - ticks < 48 &&
          !beats.some((b) => b.kind === "chase" && f - b.frame < 180)
        ) {
          beat("chase", f, [i, rival], r.frames + 36);
        }
      }
      if (!milestones.has("roam") && s.cells >= 8 && a[3]) {
        milestones.add("roam");
        beat("roam", f, [i], 132);
      }
      if (!milestones.has("hold") && f === 300 && s.nearHome / f >= 0.92 && s.travel >= 2 && a[3]) {
        milestones.add("hold");
        beat("hold", f, [i], 150);
      }
    }
    if (out.length) {
      const alive = now.flatMap((v, i) => (v[3] ? [i] : []));
      if (alive.length === 2) beat("duel", f, alive);
      else if (alive.length > 2) beat("exit", f, out);
    }
    if (f === last) {
      if (game.winner === null) beat("draw", f, []);
      else beat("win", f, [game.winner]);
    }
    samples.push({ frame: f, cars: stats.map((s) => ({ ...s })) });
    previous = f;
  }
  return { beats, samples, tracks };
}

// A label describes this leg only. Never call a stationary car a deliberate guard.
export function observedStyle(s: Motion) {
  if (s.seconds < 1.8) return "short";
  if (s.longest >= 0.8) return "chase";
  if (s.seconds >= 4 && s.nearHome / (s.seconds * 60) >= 0.84 && s.travel > 1.6) return "local";
  if (s.closing >= Math.max(0.8, s.seconds * 0.22)) return "close";
  if (s.cells >= 7 && s.cells / s.seconds > 0.43) return "roam";
  if (s.moving / (s.seconds * 60) < 0.35) return "still";
  if (s.cells >= 4) return "range";
  return "small";
}

export function sampleAt(story: Story, frame: number) {
  const list = story.samples;
  let lo = 0,
    hi = list.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].frame <= frame) lo = mid;
    else hi = mid;
  }
  return lo;
}
