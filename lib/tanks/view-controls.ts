import { humanInputAt } from "./engine.ts";
import { shotEvents } from "./sound-events.ts";
import type { Game } from "./types.ts";

// A human round has actual local input samples. Bots have no keyboard, so
// visualize screen movement and observed events, including in saved replays.
export function viewControls(game: Game, frame: number, seat: number, portrait: boolean) {
  const [x, y, angle, alive] = game.frames[frame][0][seat];
  const [px, py, previous] = game.frames[Math.max(0, frame - 1)][0][seat];
  const input = seat === 0 ? humanInputAt(game, frame) : undefined;
  const dx = input?.x ?? x - px;
  const dy = input?.y ?? y - py;
  const screenX = portrait ? -dy : dx;
  const screenY = portrait ? dx : dy;
  const threshold = Math.max(0.025, Math.hypot(dx, dy) * 0.2);
  const turn = input?.turn ?? Math.atan2(Math.sin(angle - previous), Math.cos(angle - previous));
  // Keep an observed AI event lit for 100 ms. Never reveal a future event.
  const fire = input?.fire ?? shotEvents(game.frames, frame - 6, frame).some(event => event.seat === seat);
  const active = !!alive && frame > 0;
  return {
    up: active && screenY < -threshold,
    down: active && screenY > threshold,
    left: active && screenX < -threshold,
    right: active && screenX > threshold,
    ccw: active && turn < -0.001,
    cw: active && turn > 0.001,
    fire: active && fire,
  };
}
