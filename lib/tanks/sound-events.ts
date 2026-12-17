import type { Frame } from "./types.ts";

export type ShotEvent = { frame: number; seat: number; x: number; y: number };

/** New dots in (from, to], for both recorded and append-only live games. */
export function shotEvents(frames: readonly Frame[], from: number, to: number): ShotEvent[] {
  const events: ShotEvent[] = [];
  const first = Math.max(0, Math.floor(from) + 1);
  const last = Math.min(frames.length - 1, Math.floor(to));
  if (!(first <= last)) return events;

  // Each ID is unique for a round and present continuously until its dot
  // leaves play. The preceding snapshot is sufficient even after a seek.
  const seen = new Set<number>();
  if (first > 0) for (const dot of frames[first - 1][1]) seen.add(dot[3]);
  for (let frame = first; frame <= last; frame++) {
    for (const [x, y, seat, id] of frames[frame][1]) {
      if (!Number.isInteger(id) || seen.has(id)) continue;
      seen.add(id);
      events.push({ frame, seat, x, y });
    }
  }
  return events;
}
