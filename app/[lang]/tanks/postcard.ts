import type { Match } from "@/lib/tanks/types";
import type { Story } from "@/lib/tanks/story";
import { tankColors } from "./draw";

// The print layout uses the complete public leg, independent of the playback cursor.
export async function savePostcard(
  match: Match,
  leg: number,
  story: Story,
  en: boolean,
  light: boolean,
  headline: string,
): Promise<void> {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1350;
  const context = canvas.getContext("2d");
  if (!context) throw new Error(en ? "Canvas unavailable" : "浏览器无法绘制战报");
  const c = context;
  const t = (zh: string, english: string) => (en ? english : zh);
  const game = match.games[leg];
  const winner = game.winner;
  const final = game.frames.at(-1)![0];
  const stats = story.samples.at(-1)!.cars;
  const colors = tankColors(light);
  const paper = light ? "#fafaf8" : "#0b0c0e";
  const ink = light ? "#141519" : "#f7f7f6";
  const muted = light ? "#5b6169" : "#a6acb5";
  const rule = light ? "#d5d8d9" : "#313439";
  const wall = light ? "#aeb5bb" : "#565e68";
  const field = light ? "#eef0f1" : "#14171b";
  const accent = winner === null ? ink : colors[winner];
  const font = 'Arial, "PingFang SC", "Microsoft YaHei", sans-serif';
  const mono = '"SFMono-Regular", Menlo, Consolas, monospace';
  const pad = (n: number) => String(n).padStart(2, "0");
  const order = stats
    .map((_, i) => i)
    .sort(
      (a, b) =>
        Number(b === winner) - Number(a === winner) ||
        final[b][3] - final[a][3] ||
        stats[b].seconds - stats[a].seconds ||
        stats[b].travel - stats[a].travel,
    );
  const featured = order.slice(0, 4);
  const duration = ((game.frames.length - 1) / 60).toFixed(1);
  c.textBaseline = "middle";
  c.lineJoin = c.lineCap = "round";

  function rect(x: number, y: number, w: number, h: number, color: string) {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  }
  function text(
    value: string,
    x: number,
    y: number,
    width: number,
    size: number,
    color = ink,
    weight = 600,
    align: "left" | "right" = "left",
    digits = false,
  ) {
    c.fillStyle = color;
    c.textAlign = align;
    c.font = weight + " " + size + "px " + (digits ? mono : font);
    const clean = value
      .replace(/[\u202a-\u202e\u2066-\u2069]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    let line = clean;
    if (c.measureText(line).width > width) {
      const chars = Array.from(clean);
      while (chars.length && c.measureText(chars.join("") + "…").width > width) chars.pop();
      line = chars.join("") + "…";
    }
    c.fillText(line, x, y, width);
  }
  function marker(kind: "start" | "out" | "end" | "winner", x: number, y: number, color: string, bg: string) {
    c.save();
    c.translate(x, y);
    c.beginPath();
    if (kind === "out") {
      c.moveTo(-7, -7);
      c.lineTo(7, 7);
      c.moveTo(-7, 7);
      c.lineTo(7, -7);
    } else if (kind === "winner") {
      c.moveTo(0, -13);
      c.lineTo(13, 0);
      c.lineTo(0, 13);
      c.lineTo(-13, 0);
      c.closePath();
    } else {
      c.arc(0, 0, kind === "start" ? 11 : 8, 0, 2 * Math.PI);
    }
    c.strokeStyle = bg;
    c.lineWidth = 10;
    c.stroke();
    if (kind === "out" || kind === "start") {
      c.strokeStyle = color;
      c.lineWidth = 4;
      c.stroke();
    } else {
      c.fillStyle = color;
      c.fill();
    }
    c.restore();
  }

  rect(0, 0, 1080, 1350, paper);
  // Two slanted bars echo the site's wordmark.
  c.save();
  c.transform(1, 0, -0.28, 1, 68, 48);
  rect(0, 0, 12, 30, ink);
  rect(18, 0, 12, 30, ink);
  c.restore();
  text("TOKRACE", 108, 65, 226, 36, ink, 900);
  text(
    (game.mode === "frenzy" ? t("狂暴模式战报", "FRENZY REPORT") : t("迷宫战报", "MAZE REPORT")) + "   /   " + pad(stats.length) + t(" 车", " TANKS"),
    1020,
    65,
    600,
    25,
    muted,
    600,
    "right",
    true,
  );
  rect(60, 101, 960, 2, rule);
  rect(60, 101, 86, 4, accent);

  const title = headline.trim() || t("这一局的走位", "Paths through the maze");
  c.font = "800 68px " + font;
  const titleSize = Math.max(42, Math.min(68, Math.floor((68 * 956) / c.measureText(title).width)));
  text(title, 58, 169, 964, titleSize, ink, 800);
  const result =
    winner === null
      ? game.reason === "timeout"
        ? t("平局 · 时间到", "Draw · Time limit")
        : t("平局 · 全部出局", "Draw · All out")
      : t("胜者  ", "Winner  ") + match.players[winner].name;
  text(result, 60, 244, 505, 31, accent, 700);
  const legend = [
    ["start", t("起点", "Start")],
    ["out", t("出局", "Out")],
    [winner === null ? "end" : "winner", winner === null ? t("终点", "Finish") : t("胜者", "Winner")],
  ] as const;
  legend.forEach(([kind, label], i) => {
    const x = 622 + 138 * i;
    marker(kind, x, 243, kind === "winner" ? accent : muted, paper);
    text(label, x + 24, 244, 100, 23, muted, 500);
  });

  // Exact 3:4 reduction of the 1280 × 800 board. The edges and all tracks
  // share a transform so the print never depends on viewport size or camera zoom.
  c.save();
  c.translate(60, 286);
  rect(0, 0, 960, 600, field);
  for (let x = 48; x < 960; x += 96) {
    for (let y = 37.5; y < 600; y += 75) rect(x - 2, y - 2, 4, 4, rule);
  }
  const paint = [...order].reverse();
  for (const i of paint) {
    const track = story.tracks[i];
    const strong = i === winner;
    c.beginPath();
    track.forEach(([x, y], index) => {
      if (index === 0) c.moveTo(x * 0.75, y * 0.75);
      else c.lineTo(x * 0.75, y * 0.75);
    });
    c.strokeStyle = field;
    c.lineWidth = strong ? 12 : 7;
    c.stroke();
    c.globalAlpha = strong ? 1 : featured.includes(i) ? 0.82 : 0.5;
    c.strokeStyle = colors[i];
    c.lineWidth = strong ? 8 : featured.includes(i) ? 5 : 3;
    c.stroke();
    c.globalAlpha = 1;
  }
  for (const [x, y, w, h] of game.walls) rect(0.75 * x, 0.75 * y, 0.75 * w, 0.75 * h, wall);
  game.frames[0][0].forEach(([x, y], i) => marker("start", x * 0.75, y * 0.75, colors[i], field));
  for (const i of paint) {
    const [x, y, , alive] = final[i];
    marker(i === winner ? "winner" : alive ? "end" : "out", x * 0.75, y * 0.75, colors[i], field);
  }
  c.restore();

  text(
    stats.length > featured.length ? t("留场最久的四辆车", "Longest on the map") : t("参赛车", "Lineup"),
    60,
    941,
    355,
    25,
    muted,
  );
  text(t("走过格数", "Cells visited"), 600, 941, 180, 24, muted, 500, "right");
  text(t("路程（格）", "Path (cells)"), 805, 941, 180, 24, muted, 500, "right");
  text(t("留场时间", "Time in play"), 1020, 941, 195, 24, muted, 500, "right");
  const rowHeight = 264 / featured.length;
  featured.forEach((seat, row) => {
    const top = 972 + rowHeight * row;
    const y = top + rowHeight / 2 + 2;
    const data = stats[seat],
      color = colors[seat];
    const size = featured.length === 2 ? 39 : 32;
    rect(60, top, 960, 1, rule);
    rect(60, y - 15, 8, 28, color);
    text(match.players[seat].name, 86, y, 352, size, color, 700);
    text(String(data.cells), 600, y, 140, size, ink, 700, "right", true);
    text(data.travel.toFixed(1), 805, y, 185, size, ink, 700, "right", true);
    text(data.seconds.toFixed(1) + "s", 1020, y, 195, size, ink, 700, "right", true);
  });
  rect(60, 1236, 960, 2, ink);
  text("tokrace.com/tanks", 60, 1292, 340, 29, ink, 700);
  const info =
    t("地图 ", "MAP ") +
    match.seed +
    "   /   " +
    t("第 ", "GAME ") +
    pad(leg + 1) +
    t(" 局", "") +
    "   /   " +
    duration +
    "s";
  text(info, 1020, 1292, 630, 24, muted, 600, "right", true);

  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!png) throw new Error(t("生成战报失败", "Could not create the postcard"));
  const link = document.createElement("a");
  link.download = "tokrace-" + match.seed + "-" + pad(leg + 1) + ".png";
  link.href = URL.createObjectURL(png);
  try {
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
  }
}
