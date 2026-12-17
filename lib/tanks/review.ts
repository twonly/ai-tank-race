import type { Game } from "./types.ts";

export type ReviewEvent = {
  kind: "firstShot" | "fullSlots" | "duel" | "eliminated" | "end";
  frame: number;
  sec: number;
};

export type GameReview = {
  players: number;
  result: "win" | "loss" | "draw";
  durationSec: number;
  survivalSec: number;
  shots: number;
  movingPct: number;
  fullSlotsSec: number;
  longestFullSec: number;
  rivalsLeft: number;
  events: ReviewEvent[];
};

const seconds = (ticks: number) => Math.round((ticks * 100) / 60) / 100;

// One seat in one rotation. Keep the model-facing report independent of
// identities, strategy revisions, and any extra fields in downloaded replays.
export function reviewGame({ frames, winner, shots }: Game, seat: number): GameReview {
  const players = frames[0]?.[0].length;
  if (!players || !Number.isInteger(seat) || seat < 0 || seat >= players) {
    throw new RangeError("Missing replay or invalid tank seat");
  }
  const last = frames.length - 1;
  let survival = last;
  let moving = 0;
  let full = 0;
  let streak = 0;
  let longest = 0;
  let longestStart = 0;
  let firstShot = -1;
  let duel = -1;
  const events: ReviewEvent[] = [];
  const mark = (kind: ReviewEvent["kind"], frame: number) => {
    events.push({ kind, frame, sec: seconds(frame) });
  };

  for (let f = 0; f <= last; f++) {
    const [cars, dots] = frames[f];
    const [x, y, , alive] = cars[seat];
    if (f > 0) {
      const prev = frames[f - 1][0][seat];
      if (prev[0] !== x || prev[1] !== y) moving++;
    }
    let active = 0;
    for (const dot of dots) if (dot[2] === seat) active++;
    if (firstShot < 0 && active) firstShot = f;
    // A game-level reason (e.g. another player's self-hit) cannot identify
    // this seat's cause of exit. Its dots can outlive it, so stop here.
    if (!alive) {
      survival = f;
      mark("eliminated", f);
      break;
    }
    // Tick f describes the interval [f, f+1). The last snapshot has no
    // following interval. A full rack may overlap with a private cooldown.
    if (f === last) break;
    if (active === 3) {
      full++;
      streak++;
      if (streak > longest) {
        longest = streak;
        longestStart = f - streak + 1;
      }
    } else streak = 0;
    if (players > 2 && duel < 0 && cars.reduce((n, car) => n + car[3], 0) === 2) duel = f;
  }

  if (firstShot >= 0) mark("firstShot", firstShot);
  if (longest) mark("fullSlots", longestStart);
  if (duel >= 0) mark("duel", duel);
  if (survival < last || frames[last][0][seat][3]) mark("end", last);
  events.sort((a, b) => a.frame - b.frame);

  return {
    players,
    result: winner === null ? "draw" : winner === seat ? "win" : "loss",
    durationSec: seconds(last),
    survivalSec: seconds(survival),
    shots: shots[seat],
    movingPct: survival ? Math.round((100 * moving) / survival) : 0,
    fullSlotsSec: seconds(full),
    longestFullSec: seconds(longest),
    rivalsLeft: frames[survival][0].filter((car, i) => i !== seat && car[3]).length,
    events,
  };
}
