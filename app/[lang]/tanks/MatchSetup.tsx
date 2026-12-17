import { useEffect, useRef, useState } from "react";
import { maxPlayers, type Game, type Tank, type Vehicle } from "@/lib/tanks/types";
import { renderer, tankColors } from "./draw";

export const maxRivals = maxPlayers - 1;

type SelectionProps = {
  selected: Tank[];
  choose: (cars: Tank[]) => void;
  pending: boolean;
  en: boolean;
};

export function SelectionActions({
  options, selected, choose, pending, en,
}: SelectionProps & { options: Tank[] }) {
  const remaining = options.filter((car) => !selected.some((chosen) => chosen.id === car.id));
  const space = maxRivals - selected.length;
  return (
    <div className="selectionActions">
      <button disabled={pending || !space || !remaining.length}
        onClick={() => choose([...selected, ...remaining.slice(0, space)])}>
        {options.length > maxRivals || remaining.length > space
          ? en ? `Fill ${maxRivals}` : `选满 ${maxRivals} 辆`
          : en ? "Select all" : "全选"}
      </button>
      <button disabled={pending || !selected.length} onClick={() => choose([])}>
        {en ? "Clear" : "重选"}
      </button>
      <small aria-live="polite">{selected.length}/{maxRivals}</small>
    </div>
  );
}

// A single waiting-room frame, not a simulation of other players' private strategies.
// The server generates the actual arena and starting positions on challenge.
const seats: Vehicle[] = [
  [300, 400, 0, 1], [980, 400, Math.PI, 1],
  [640, 170, Math.PI / 2, 1], [640, 630, -Math.PI / 2, 1],
];
const walls: Game["walls"] = [
  [0, 0, 1280, 10], [0, 790, 1280, 10], [0, 0, 10, 800], [1270, 0, 10, 800],
  [128, 0, 10, 204], [128, 194, 240, 10], [358, 96, 10, 108], [486, 96, 10, 200],
  [0, 306, 180, 10], [170, 306, 10, 196], [502, 400, 276, 10],
  [0, 594, 202, 10], [302, 530, 194, 10], [486, 530, 10, 174], [302, 636, 10, 164],
  [1142, 596, 10, 204], [912, 596, 240, 10], [912, 596, 10, 108], [784, 504, 10, 200],
  [1100, 484, 180, 10], [1100, 298, 10, 196],
  [1078, 196, 202, 10], [784, 260, 194, 10], [784, 96, 10, 174], [968, 0, 10, 164],
];

function preview(count: number): Pick<Game, "walls" | "frames"> {
  if (count <= seats.length) return { walls, frames: [[seats.slice(0, count), []]] };
  // Space larger lineups out in balanced rows. Keep all names and vehicles
  // in the arena, including the final row when the lineup is incomplete.
  const width = 1280, height = 800;
  const rows = Math.ceil(count / 4), step = height / rows;
  const grid = walls.slice(0, 4);
  const positions: Vehicle[] = [];
  for (let row = 0; row < rows; row++) {
    const columns = Math.ceil((count - positions.length) / (rows - row));
    const cell = width / columns;
    const y = step * (row + 0.5);
    for (let col = 0; col < columns; col++) {
      const x = cell * (col + 0.5);
      positions.push([x, y, Math.atan2(height / 2 - y, width / 2 - x), 1]);
      if (col) grid.push([col * cell - 5, y - step / 4, 10, step / 2]);
      if (row) grid.push([x - cell / 4, row * step - 5, cell / 2, 10]);
    }
  }
  return { walls: grid, frames: [[positions, []]] };
}

function Lineup({ own, rivals, light, en }: { own: Tank; rivals: Tank[]; light: boolean; en: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = canvas.current!;
    const names = [own, ...rivals].map((car) => car.name);
    const frame: Game = {
      ...preview(names.length),
      winner: null, reason: "timeout", shots: names.map(() => 0),
    };
    const scene = renderer(cv, frame, names, light, false);
    const redraw = () => {
      scene.resize();
      scene.draw(0, false);
    };
    redraw();
    const resize = new ResizeObserver(redraw);
    resize.observe(cv);
    return () => resize.disconnect();
  }, [light, own, rivals]);
  return (
    <canvas ref={canvas} width={1280} height={800}
      aria-label={(en ? "Lineup preview: " : "阵容预览，") + [own, ...rivals].map((car) => car.name).join(" · ")} />
  );
}

type Props = SelectionProps & {
  own: Tank;
  board: Tank[];
  light: boolean;
  draftChanged: boolean;
  status: "loading" | "ready" | "failed";
  toggle: (car: Tank) => void;
  start: () => void;
  retry: () => void;
  watchDemo: () => void;
  storageHint: string;
  invite: () => void;
  backup?: () => void;
};

export default function MatchSetup({
  own, board, selected, light, en, pending, draftChanged, status,
  toggle, choose, start, retry, watchDemo, storageHint, backup, invite,
}: Props) {
  const t = (zh: string, eng: string) => en ? eng : zh;
  const [search, setSearch] = useState("");
  const available = board.filter((car) => car.id !== own.id);
  const community = available.filter((car) => !car.bot);
  const practice = available.filter((car) => car.bot);
  const colors = tankColors(light);
  const query = community.length > 6 ? search.trim().toLowerCase() : "";
  const visible = community.filter((car) => (car.name + " " + car.id).toLowerCase().includes(query));
  function option(car: Tank) {
    const index = selected.findIndex((v) => v.id === car.id);
    return (
      <button key={car.id} aria-pressed={index >= 0} aria-label={car.name} title={car.name + " v" + car.version}
        disabled={pending || (index < 0 && selected.length >= maxRivals)} onClick={() => toggle(car)}>
        {index >= 0 && <b style={{ color: colors[index + 1] }} aria-hidden="true">✓</b>}
        <span>{car.name}</span>
      </button>
    );
  }
  return (
    <section className="matchSetup">
      <div className="lineup">
        <div className="lineupHeading">
          <h1 title={own.name}>{own.name}</h1>
          <small>v{own.version} · {t("已提交", "Submitted")}</small>
        </div>
        <Lineup own={own} rivals={selected} light={light} en={en} />
        <div className="lineupCaption">
          <span>{t("公开赛 · 经典模式 · 开赛时随机生成地图", "Ranked · Classic · Random map at start")}</span>
          <button onClick={watchDemo}>{t("看模型策略赛", "Watch models")} →</button>
        </div>
      </div>
      <section className="quickRivals" aria-label={t("选择对手", "Choose opponents")}>
        <div className="between">
          <h2>{t(`选对手 · 1–${maxRivals} 辆`, `Pick 1–${maxRivals}`)}</h2>
          <SelectionActions
            options={status !== "ready" ? practice : query ? visible : available}
            selected={selected} choose={choose} pending={pending || status === "loading"} en={en}
          />
        </div>
        <div className="rivalLabel">{t("内置陪练", "Bots")}</div>
        <div className="rivalChoices botChoices">{practice.map(option)}</div>
        <div className="rivalLabel">
          {t("公开坦克", "Community")}{status === "ready" && community.length > 0 && " · " + community.length}
          {community.length > 6 && (
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder={t("搜索车名或 ID", "Name or ID")} aria-label={t("搜索车名或 ID", "Name or ID")} />
          )}
        </div>
        {status === "failed" ? (
          <button className="textBtn" onClick={retry}>{t("列表暂不可用，点击重试", "List unavailable. Retry")}</button>
        ) : status === "loading" ? (
          <small>{t("加载中…", "Loading…")}</small>
        ) : !visible.length ? (
          <small>{community.length ? t("未找到匹配项", "No matches") : t("暂无其他坦克，可以先挑战陪练", "No other tanks yet. Try the bots.")}</small>
        ) : (
          <div className="rivalChoices publicChoices">{visible.map(option)}</div>
        )}
        {draftChanged && <small className="problem">{t("本场使用已提交版本。", "Using your submitted strategy.")}</small>}
        <button className="primary" disabled={pending || !selected.length} onClick={start}>
          {pending ? t("正在准备…", "Preparing…") : t("开始公开约战", "Start public match")}
          {!pending && selected.length > 0 && " · " + (selected.length + 1) + t(" 局", " games")} →
        </button>
        <small>{t("轮换起点，按局计入战绩。", "Tanks rotate starting positions. Every game counts.")}</small>
      </section>
      <div className="saveHint">
        <small>{storageHint}</small>
        <button className="outline" disabled={pending} onClick={invite}>{t("邀请好友", "Invite a friend")} ↗</button>
        {backup && <button className="outline" onClick={backup}>{t("备份到本机", "Save private key")}</button>}
      </div>
    </section>
  );
}
