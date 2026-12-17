import type { Game, Vehicle } from "@/lib/tanks/types";

type View = [x: number, y: number, fraction: number];
const WIDTH = 1280,
  HEIGHT = 800;
const full: View = [WIDTH / 2, HEIGHT / 2, 1];
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// Keep seat colours stable across the lineup, score board and replay.
const lightColors = [
  "#ce420d",
  "#006dc1",
  "#077644",
  "#8840bc",
  "#966900",
  "#cc2569",
  "#007979",
  "#524ec8",
  "#b32c2c",
  "#507b02",
  "#81431c",
  "#007e9b",
  "#535f75",
  "#aa198e",
  "#17395f",
  "#752649",
];
const darkColors = [
  "#ff8758",
  "#58bdff",
  "#66e4a3",
  "#d69bff",
  "#ffdb5c",
  "#ff8cbd",
  "#47e7df",
  "#989eff",
  "#ff626f",
  "#b0ef50",
  "#ebbc93",
  "#a6edff",
  "#bec8dc",
  "#fd72f2",
  "#fff9e5",
  "#f6bfdb",
];

export function tankColors(light: boolean) {
  return light ? lightColors : darkColors;
}

export function blendVehicle(current: Vehicle, next: Vehicle, t: number): Vehicle {
  const [x, y, a, alive] = current;
  const delta = next[2] - a;
  return [
    lerp(x, next[0], t),
    lerp(y, next[1], t),
    a + t * Math.atan2(Math.sin(delta), Math.cos(delta)),
    alive,
  ];
}

function trackAngle(angle: number, [x, y]: Vehicle, [u, v]: Vehicle) {
  if (Math.hypot(u - x, v - y) < 1) return angle;
  const delta = Math.atan2(v - y, u - x) - angle;
  // Both ends of the tracks can lead. Reversing needs no half-turn.
  const turn = delta - Math.round(delta / Math.PI) * Math.PI;
  return angle + clamp(0.4 * turn, -0.14, 0.14);
}

// A replay records aim separately from movement. Derive the chassis angle
// once in simulation ticks so seeking and playback speed never change it.
export function chassisPath({ frames }: Game) {
  return frames[0][0].map((car, i) => {
    let angle = car[2];
    return Float64Array.from(frames, (_, f) => {
      if (!f || !frames[f][0][i][3]) return angle;
      // A short lookahead lets a turn ease in. Ignore subpixel movement at rest.
      angle = trackAngle(angle, frames[Math.max(0, f - 2)][0][i], frames[Math.min(frames.length - 1, f + 6)][0][i]);
      return angle;
    });
  });
}

// A stage has one zoom level. Choose it from the widest spread of its
// survivors, so driving together or apart never pumps the zoom. This is a
// replay: even a seek straight into the middle has exactly the same framing.
export function cameraPath(game: Game): View[] {
  const { frames } = game;
  const initial = frames[0][0].length;
  const target = Array.from({ length: initial + 1 }, (_, n) =>
    n === 2 ? 1 / 2.52 : n === 3 ? 1 / 1.46 : n > 3 ? 1 / (1 + 0.75 / n) : 1,
  );
  const bounds = frames.map(([cars], f) => {
    // An interpolated car stays visible until the exact tick of its exit.
    // Include both endpoints of that motion in the old stage. The last
    // elimination freezes the preceding view, so budget for it there too.
    const visible = cars.filter((car, i) => car[3] || frames[f - 1]?.[0][i][3]);
    const count = visible.length;
    if (f === frames.length - 2) {
      const last = frames[f + 1][0];
      cars.forEach((car, i) => {
        if (car[3]) visible.push(last[i]);
      });
    }
    const xs = visible.map((c) => c[0]),
      ys = visible.map((c) => c[1]);
    const left = Math.min(...xs),
      right = Math.max(...xs),
      top = Math.min(...ys),
      bottom = Math.max(...ys);
    if (count >= 2 && count < initial)
      target[count] = Math.min(
        1,
        Math.max(target[count], (right - left + 260) / WIDTH, (bottom - top + 186) / HEIGHT),
      );
    return { left, right, top, bottom, count };
  });
  // Leave room for later stages too. The camera may only tighten on exit.
  for (let n = 3; n < initial; n++) target[n] = Math.max(target[n], target[n - 1]);
  const path: View[] = [];
  let start = 0,
    from = 1;
  for (const [f, { left, right, top, bottom, count }] of bounds.entries()) {
    const previous = path[f - 1] ?? full;
    if (count < 2 || (f === frames.length - 1 && frames[f][0].filter((c) => c[3]).length < 2)) {
      path.push(previous);
      continue;
    }
    if (count >= initial || f === 0) {
      path.push(full);
      continue;
    }
    if (count !== bounds[f - 1].count) {
      start = f - 1;
      from = previous[2];
    }
    const t = Math.min(1, (f - start) / 48);
    const fraction = lerp(from, target[count], t * t * (3 - 2 * t));
    // Smooth only the centre, then constrain it to an interval containing
    // every sprite plus breathing room (limited by the actual map edge).
    // Linear interpolation of the crop edges and vehicles preserves this
    // containment at fractional ticks as well.
    const centre = (position: number, low: number, high: number, length: number) => {
      const half = (length * fraction) / 2;
      return clamp(
        lerp(position, (low + high) / 2, 0.08),
        Math.max(half, Math.min(length, high + 48) - half),
        Math.min(length - half, Math.max(0, low - 48) + half),
      );
    };
    path.push([centre(previous[0], left, right, WIDTH), centre(previous[1], top, bottom, HEIGHT), fraction]);
  }
  return path;
}

// The v2 snapshot records the live dots but not the private strategy. Count
// them by seat, even off camera. An id first appears on the tick it was
// fired. Index by simulation tick so reverse seeks and speed changes agree.
function ammoTracker({ frames }: Game, cooldownTicks: readonly (number | undefined)[], length: number) {
  const seats = frames[0][0].map((_, i) => ({
    free: new Uint8Array(length),
    remaining: cooldownTicks[i] === undefined ? null : new Uint8Array(length),
  }));
  const readyAt = seats.map(() => 35);
  const seen = new Set<number>();
  function record(f: number, slot: number) {
    for (const seat of seats) seat.free[slot] = 3;
    for (const [, , owner, id] of frames[f][1]) {
      seats[owner].free[slot]--;
      if (seen.has(id)) continue;
      seen.add(id);
      readyAt[owner] = f + (cooldownTicks[owner] ?? 0);
    }
    seats.forEach(({ remaining }, i) => {
      if (remaining) remaining[slot] = Math.max(0, readyAt[i] - f);
    });
  }
  return { seats, record };
}

export function ammoPath(game: Game, cooldownTicks: readonly (number | undefined)[]) {
  if (game.mode === "frenzy") return [];
  const tracker = ammoTracker(game, cooldownTicks, game.frames.length);
  for (let f = 0; f < game.frames.length; f++) tracker.record(f, f);
  return tracker.seats;
}

type Box = { x: number; y: number; w: number; h: number };

// Prefer just above or below the car. In a crowded column, also search
// along the sides of nearby boxes. Every gap begins at one of these edges.
function placeName(car: Box, w: number, h: number, occupied: Box[], W: number, H: number, below: boolean) {
  const left = 10 + w / 2,
    right = W - left,
    top = 10 + h / 2,
    bottom = H - top;
  let distance = Infinity;
  const label = { x: 0, y: 0, w, h };
  function tryColumn(x: number) {
    const dx = (x - car.x) ** 2;
    if (x < left || x > right || dx >= distance) return;
    const column = occupied.filter((p) => Math.abs(p.x - x) < (p.w + w) / 2);
    function tryRow(y: number) {
      const d = dx + (y - car.y) ** 2;
      if (y < top || y > bottom || d >= distance - 1e-6) return;
      if (column.some((p) => Math.abs(p.y - y) < (p.h + h) / 2)) return;
      label.x = x;
      label.y = y;
      distance = d;
    }
    tryRow(clamp(car.y, top, bottom));
    for (const p of column) {
      const gap = (p.h + h) / 2 + 1;
      tryRow(p.y + (below ? gap : -gap));
      tryRow(p.y + (below ? -gap : gap));
    }
  }
  tryColumn(clamp(car.x, left, right));
  if (distance > ((car.h + h) / 2 + 1) ** 2 + 1e-6) {
    for (const p of occupied) {
      const gap = (p.w + w) / 2 + 1;
      tryColumn(p.x - gap);
      tryColumn(p.x + gap);
    }
  }
  return Number.isFinite(distance) ? label : null;
}

export function renderer(
  canvas: HTMLCanvasElement,
  game: Game,
  names: string[],
  light: boolean,
  portrait: boolean,
  cooldownTicks?: readonly (number | undefined)[],
) {
  return canvasScene(canvas, game, names, light, portrait, cooldownTicks, false);
}

/** Draw the latest tick of an append-only game. Default to the full map. */
export function liveRenderer(
  canvas: HTMLCanvasElement,
  game: Game,
  names: string[],
  light: boolean,
  portrait: boolean,
  cooldowns: readonly number[],
) {
  const scene = canvasScene(canvas, game, names, light, portrait, cooldowns, true);
  return {
    resize: scene.resize,
    seatAt: scene.seatAt,
    draw: (seat?: number | null) => scene.draw(game.frames.length - 1, seat != null, seat),
  };
}

function canvasScene(
  canvas: HTMLCanvasElement,
  game: Game,
  names: string[],
  light: boolean,
  portrait: boolean,
  cooldownTicks: readonly (number | undefined)[] | undefined,
  live: boolean,
) {
  const W = portrait ? HEIGHT : WIDTH,
    H = portrait ? WIDTH : HEIGHT;
  const ctx = canvas.getContext("2d", { alpha: false })!;
  const bg = light ? "#fff" : "#000",
    wall = light ? "#46494f" : "#9b9fa8",
    ink = light ? "#13151a" : "#fdfdfd";
  const colors = tankColors(light);
  const frames = game.frames;
  const path = live ? null : cameraPath(game);
  const trailTicks = 30;
  const chassis = live ? names.map(() => new Float64Array(trailTicks + 1)) : chassisPath(game);
  const index = (tick: number) => live ? tick % (trailTicks + 1) : tick;
  const tracker = cooldownTicks && game.mode !== "frenzy"
    ? ammoTracker(game, cooldownTicks, live ? 1 : frames.length)
    : undefined;
  const ammo = tracker?.seats;
  const out = names.map(() => -1);
  const bounces = new Map<number, Game["frames"][number][1]>();

  // Replay builds the index once. In live mode, process every new simulation
  // tick once even when several pass between paints. No future poses exist.
  let indexed = 0;
  function record(f: number) {
    const [cars, dots] = frames[f];
    tracker?.record(f, live ? 0 : f);
    cars.forEach((car, i) => {
      if (!car[3] && out[i] < 0) out[i] = f;
      if (!live) return;
      const prev = f ? chassis[i][index(f - 1)] : car[2];
      chassis[i][index(f)] = car[3] ? trackAngle(prev, frames[Math.max(0, f - 2)][0][i], car) : prev;
    });
    if (f < 2) return;
    if (live) bounces.delete(f - 10);
    for (const dot of dots) {
      const a = frames[f - 1][1].find((p) => p[3] === dot[3]);
      const b = frames[f - 2][1].find((p) => p[3] === dot[3]);
      if (
        a &&
        b &&
        ((a[0] === dot[0] && Math.abs(a[0] - b[0]) > 0.4) || (a[1] === dot[1] && Math.abs(a[1] - b[1]) > 0.4))
      ) {
        if (!bounces.has(f)) bounces.set(f, []);
        bounces.get(f)!.push(a);
      }
    }
  }
  function dot(x: number, y: number, r: number, c: string) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = c;
    ctx.fill();
  }
  function ring(x: number, y: number, r: number, c: string, width: number) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.strokeStyle = c;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  function box(x: number, y: number, w: number, h: number, r: number, c: string) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = c;
    ctx.fill();
  }
  function vehicle(x: number, y: number, body: number, aim: number, col: string) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(body);
    box(-17, -16, 34, 32, 5, bg);
    for (const top of [-16, 10]) {
      box(-17, top, 34, 6, 2, col);
      ctx.globalAlpha = 0.55;
      for (let j = -10; j <= 10; j += 10) box(j, top, 1.5, 6, 0.5, bg);
      ctx.globalAlpha = 1;
    }
    box(-14, -9, 27, 18, 2, col);
    ctx.rotate(aim - body);
    dot(0, 0, 10, bg);
    box(3, -5, 20, 10, 1, bg);
    box(4, -3, 19, 6, 1, col);
    dot(0, 0, 8, col);
    dot(-1, 0, 4, bg);
    ctx.restore();
  }
  const measured: { lines: string[]; width: number }[] = [];
  function measure(name: string) {
    const width = ctx.measureText(name).width;
    if (width <= 320 && (name.length <= 14 || width <= W * 0.26)) return { lines: [name], width };
    const chars = Array.from(name);
    // Keep model versions intact when the label needs two lines on a phone.
    const half = Math.ceil(chars.length / 2);
    const separator = chars.findIndex((c, i) => c === "-" && Math.abs(i + 1 - half) <= 2);
    const mid = separator < 0 ? half : separator + 1;
    const lines = [chars.slice(0, mid).join(""), chars.slice(mid).join("")];
    return { lines, width: Math.max(...lines.map((line) => ctx.measureText(line).width)) };
  }
  let pixelRatio = 1.5,
    size = 20;
  let keyAreaWidth = 0, keyAreaHeight = 0;
  let targets: (Box & { i: number })[] = [];
  function seatAt(clientX: number, clientY: number): number | null {
    const bounds = canvas.getBoundingClientRect();
    const x = clientX - bounds.left, y = clientY - bounds.top;
    if (x < 0 || x >= bounds.width || y < 0 || y >= bounds.height) return null;
    let nearest: number | null = null;
    let distance = Infinity;
    for (const car of targets) {
      const d = Math.hypot(x - car.x * bounds.width / W, y - car.y * bounds.height / H);
      if (d < distance && d <= Math.max(8, car.w * bounds.width / W / 2)) {
        nearest = car.i;
        distance = d;
      }
    }
    return nearest;
  }
  const resize = () => {
    const width = Math.max(240, canvas.clientWidth);
    // Reserve the top-left corner for the key panel, including its minimum size on phones.
    keyAreaWidth = Math.max(W * 0.25, 145 * W / width);
    keyAreaHeight = Math.min(H / 2, Math.max(H * 0.25, 105 * W / width));
    pixelRatio = clamp(Math.ceil(((width * (window.devicePixelRatio || 1)) / W) * 4) / 4, 1, 2);
    canvas.width = W * pixelRatio;
    canvas.height = H * pixelRatio;
    size = clamp((portrait ? 9900 : 18400) / width, 17, names.length > 4 ? 32 : 37);
    measured.length = 0;
    targets = [];
  };
  const draw = (time: number, follow: boolean, seat?: number | null) => {
    while (indexed < frames.length) record(indexed++);
    time = clamp(time, 0, frames.length - 1);
    const f = Math.floor(time),
      frac = time - f,
      end = Math.min(f + 1, frames.length - 1);
    const [positions, dots] = frames[f],
      [next, more] = frames[end];
    const cars = positions.map((p, i) => blendVehicle(p, next[i], frac));
    const bodies = chassis.map((angles) => lerp(angles[index(f)], angles[index(end)], frac));
    const tracked = follow && seat != null && positions[seat]?.[3] ? seat : null;
    const marked = tracked ?? (live ? 0 : null);
    // Selecting a tank changes the highlight and controls, never the framing.
    const view = follow && path ? path[f] : full,
      later = follow && path ? path[end] : full;
    const scale = 1 / lerp(view[2], later[2], frac);
    const X = lerp(view[0], later[0], frac) - 640 / scale,
      Y = lerp(view[1], later[1], frac) - 400 / scale;
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    if (portrait) {
      ctx.translate(W, 0);
      ctx.rotate(Math.PI / 2);
    }
    ctx.scale(scale, scale);
    ctx.translate(-X, -Y);
    ctx.lineCap = ctx.lineJoin = "round";
    for (const [x, y, w, h] of game.walls)
      box(
        x + (w === 10 ? 1.9 : 0),
        y + (h === 10 ? 1.9 : 0),
        w === 10 ? 6.2 : w,
        h === 10 ? 6.2 : h,
        2,
        wall,
      );
    cars.forEach(([x, y, , alive], i) => {
      const col = colors[i];
      if (!alive) {
        const fade = (time - out[i]) / 30;
        if (fade < 1) {
          ctx.globalAlpha = 1 - fade;
          ring(x, y, 18 + fade * 36, col, 2.4);
          ctx.globalAlpha = 0.15 * (1 - fade);
          dot(x, y, 18 + fade * 36, col);
          ctx.globalAlpha = 1;
        }
        return;
      }
      if (i === marked) {
        // Four open arcs distinguish the selected seat independently of the
        // palette, leaving the other sprites and the map readable.
        for (let k = 0; k < 4; k++) {
          const angle = (k + 0.5) * Math.PI / 2;
          ctx.beginPath();
          ctx.arc(x, y, 27, angle - 0.36, angle + 0.36);
          ctx.strokeStyle = bg;
          ctx.lineWidth = 5;
          ctx.stroke();
          ctx.strokeStyle = ink;
          ctx.lineWidth = 2.4;
          ctx.stroke();
        }
      }
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.6;
      for (const offset of [-9, 9])
        for (let j = 0; j < trailTicks && f > j; j += 3) {
          ctx.globalAlpha = 0.26 * (1 - j / trailTicks);
          ctx.beginPath();
          for (let h = j; h <= Math.min(j + 3, f); h++) {
            const [u, v] = h ? frames[f - h][0][i] : cars[i];
            const r = h ? chassis[i][index(f - h)] : bodies[i];
            ctx.lineTo(u - offset * Math.sin(r), v + offset * Math.cos(r));
          }
          ctx.stroke();
        }
      ctx.globalAlpha = 1;
    });
    for (let k = f; k >= Math.max(2, f - 9); k--) {
      const v = (time - k) / 10;
      for (const [x, y, n] of bounces.get(k) ?? []) {
        ctx.globalAlpha = 0.52 * (1 - v);
        ring(x, y, 3 + 8 * v, colors[n], 1.5);
      }
    }
    for (const [x, y, n, id] of dots) {
      const m = more.find((a) => a[3] === id);
      const px = m ? lerp(x, m[0], frac) : x,
        py = m ? lerp(y, m[1], frac) : y;
      let tx = px,
        ty = py;
      for (let i = 1; i <= 4 && f >= i; i++) {
        const last = frames[f - i][1].find((a) => a[3] === id);
        if (!last) break;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(last[0], last[1]);
        ctx.lineWidth = 5 - i * 0.85;
        ctx.globalAlpha = 0.64 - i * 0.12;
        ctx.strokeStyle = colors[n];
        ctx.stroke();
        tx = last[0];
        ty = last[1];
      }
      ctx.globalAlpha = 1;
      dot(px, py, 6.5, bg);
      dot(px, py, 5.1, ink);
      dot(px, py, 2.7, colors[n]);
    }
    ctx.globalAlpha = 1;
    cars.forEach(([x, y, a, alive], i) => {
      if (alive) vehicle(x, y, bodies[i], a, colors[i]);
    });
    ctx.restore();
    // Labels stay upright at a constant screen size on rotating phones.
    const units = cars.flatMap(([x, y, , alive], i) => {
      if (!alive) return [];
      const u = (x - X) * scale,
        v = (y - Y) * scale;
      // Never pin an off-camera car's name and indicators to the crop edge.
      if (u < 0 || u > WIDTH || v < 0 || v > HEIGHT) return [];
      const extent = (i === marked ? 58 : 48) * scale;
      return [{ x: portrait ? W - v : u, y: portrait ? u : v, w: extent, h: extent, i }];
    });
    targets = units;
    // Test the highlighted tank after camera movement and portrait rotation.
    if (tracked !== null) {
      const car = units.find(unit => unit.i === tracked);
      canvas.toggleAttribute("data-keys-bottom", !!car && car.x - car.w / 2 < keyAreaWidth && car.y - car.h / 2 < keyAreaHeight);
    }
    ctx.font = "bold " + size + 'px "Helvetica Neue","PingFang SC",sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    const h = Math.ceil(size * 1.35);
    const hudHeight = ammo ? Math.ceil(size * 1.25) : 0;
    function arrange(maxWidth: number, wrap = true) {
      const occupied: Box[] = [...units];
      const labels: (Box & { lines: string[] })[] = [];
      for (const car of units) {
        const info = (measured[car.i] ??= measure(names[car.i]));
        const lines = wrap ? info.lines : [names[car.i]];
        const hudWidth = ammo ? size * (ammo[car.i].remaining ? 4.95 : 2.42) : 0;
        const width = Math.max(Math.min(info.width, maxWidth) + 14, hudWidth);
        const tag = placeName(car, width, h * lines.length + hudHeight, occupied, W, H, !!ammo);
        if (!tag) return null;
        occupied.push(tag);
        labels.push({ ...tag, lines });
      }
      return labels;
    }
    // Reserve all the space before drawing. If the entire field crowds
    // one edge with long names, tighten text only enough to fit all cars.
    const labels =
      arrange(units.length > 4 ? 320 : W * 0.55) ??
      arrange(240) ??
      arrange(210, false) ??
      arrange(124, false)!;
    labels.forEach(({ x, y, h }, k) => {
      const car = units[k];
      const dx = x - car.x,
        dy = y - car.y;
      const length = Math.hypot(dx, dy);
      if (length <= (car.h + h) / 2 + 8) return;
      ctx.beginPath();
      ctx.moveTo(car.x + ((dx / length) * car.w) / 2, car.y + ((dy / length) * car.h) / 2);
      ctx.lineTo(x, y);
      ctx.strokeStyle = colors[car.i];
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    });
    ctx.globalAlpha = 1;
    labels.forEach(({ x, y, w, lines }, k) => {
      const { i } = units[k];
      ctx.lineWidth = size * 0.29;
      ctx.strokeStyle = bg;
      ctx.fillStyle = colors[i];
      lines.forEach((line, row) => {
        const yy = y - hudHeight / 2 + (row - (lines.length - 1) / 2) * h;
        ctx.strokeText(line, x, yy, w - 14);
        ctx.fillText(line, x, yy, w - 14);
      });
    });
    if (!ammo) return;
    const slot = live ? 0 : f;
    // Keep the dots and clock together with their name when two cars pass
    // each other. Reserve a constant width even when the clock reaches zero.
    ctx.font = "bold " + size * 0.86 + 'px "SFMono-Regular",Consolas,monospace';
    labels.forEach(({ x, y, lines }, k) => {
      const { i } = units[k];
      const { free, remaining } = ammo[i];
      const cy = y + (lines.length * h) / 2;
      const cx = x - (remaining ? size * 1.27 : 0);
      const width = size * (remaining ? 4.7 : 2.2);
      box(x - width / 2, cy - size * 0.56, width, size * 1.12, size * 0.46, light ? "#edf0f4" : "#171a1f");
      for (let j = 0; j < 3; j++) {
        const px = cx + (j - 1) * size * 0.6;
        if (j < free[slot]) dot(px, cy, size * 0.22, colors[i]);
        else ring(px, cy, size * 0.18, colors[i], size * 0.08);
      }
      if (remaining) {
        // Round up so the last tick never reads as ready.
        const time = (Math.ceil(remaining[slot] / 6) / 10).toFixed(1) + "s";
        const tx = x + size * 1.04;
        ctx.fillStyle = ink;
        ctx.fillText(time, tx, cy, size * 2.08);
      }
    });
  };
  return { draw, resize, seatAt };
}
