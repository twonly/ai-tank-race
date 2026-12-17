import { useState } from "react";
import { liveTanks as demoTanks, movementTrials } from "@/lib/tanks/showcase-current";
import { styleSample } from "./styleSample";
import styles from "./RaceStory.module.css";

const shortName = (name: string) => name.replace("DeepSeek-4.1-flash-1214", "DeepSeek Flash");

// Historical context is kept separate from the labels computed from this replay.
export function ModelNote({ id, en, color, experiment }: {
  id: string; en: boolean; color: string; experiment: boolean;
}) {
  const { count, rows } = experiment ? styleSample.experiment : styleSample.models;
  const m = rows.find((row) => row.id === id);
  const i = demoTanks.findIndex((d) => d.tank.id === id);
  if (!m || i < 0) return null;
  const entry = demoTanks[i];
  const result = movementTrials[i];
  const label = experiment ? result.trialStyle : entry.style;
  const t = (zh: string, enText: string) => en ? enText : zh;
  const leads = (key: "nearHome" | "approach") => rows.every((r) => r[key] <= m[key]);
  const facts = {
    "demo-glm": t(
      `${m.finalTwo} 次进入最后两强，赢下其中 ${m.wonFinalTwo} 局。`,
      `Reached the final two ${m.finalTwo} times and won ${m.wonFinalTwo} of them.`,
    ),
    "demo-sol": t(
      `赢下的 ${m.wins} 局里，有 ${m.wonLongestPath} 局跑得比所有对手都远。`,
      `Traveled farther than every rival in ${m.wonLongestPath} of its ${m.wins} wins.`,
    ),
    "demo-astra": t(
      `拿下 ${m.wins} 局，其中 ${m.wonWithoutPursuit} 局没有连续追赶过对手。`,
      `Made no sustained pursuit in ${m.wonWithoutPursuit} of its ${m.wins} wins.`,
    ),
    "demo-ds": t(
      `有 ${m.nearHome}% 的存活时间在起点附近${leads("nearHome") ? "，五车中占比最高" : ""}。`,
      `Spent ${m.nearHome}% of its time alive near the start${leads("nearHome") ? ", the most of the five" : ""}.`,
    ),
    "demo-qwen": t(
      `有 ${m.approach}% 的存活时间在主动靠近对手${leads("approach") ? "，五车中占比最高" : ""}。`,
      `Spent ${m.approach}% of its time alive closing in${leads("approach") ? ", the most of the five" : ""}.`,
    ),
  };
  // Describe preferences from the frozen trial files. A higher-priority condition can take over.
  const movement = {
    "demo-glm": t("通常跟随 0.8 秒，遇险时希望拉开到 3 格。", "Follows for 0.8s and prefers a 3-cell gap in danger."),
    "demo-sol": t("单挑时想贴到 1 格，失去视野后再跟 2.4 秒。", "Prefers a 1-cell gap and 2.4s of pursuit in a duel."),
    "demo-astra": t("三项新偏好里，只在单挑时启用跟随 1.45 秒。", "Only uses a new movement preference in duels, following for 1.45s."),
    "demo-ds": t("遇险时想间隔 3 格，单挑时改为 2.5 格。", "Prefers 3 cells in danger and 2.5 in a duel."),
    "demo-qwen": t("平时间隔 2 格，单挑时想靠到 1 格，再跟 3 秒。", "Prefers 2 cells normally, 1 cell and 3s of pursuit in a duel."),
  };
  const labelName = en ? label.en : label.zh;
  return (
    <div>
      <strong style={{ color }}>{shortName(entry.tank.name)} · {labelName}</strong>
      {(experiment || result.adopted) && <div>{movement[m.id]}</div>}
      <div>{t(`${experiment ? "试验" : "正式"}阵容 ${count} 局`, `${count} ${experiment ? "tryout" : "lineup"} games`)} · {facts[m.id]}</div>
      {experiment && <div>{t("单车换版复测", "One change at a time")} · {result.before5} → {result.after5} {t("胜", "wins")} / 500</div>}
    </div>
  );
}

export function StyleReport({
  en,
  featured,
  experiment,
  colors,
  names,
  ids,
}: {
  en: boolean;
  featured: boolean;
  experiment: boolean;
  colors: string[];
  names: string[];
  ids: string[];
}) {
  const [metric, setMetric] = useState<"chase" | "approach" | "nearHome">("chase");
  const t = (z: string, e: string) => (en ? e : z);
  const { count, rows } = featured ? styleSample.styles : experiment ? styleSample.experiment : styleSample.models;
  // The live showcase rotates its lineup. Use the seat order of the archived series.
  const entrants = featured
    ? names
    : styleSample.models.rows.map((r) => shortName(demoTanks.find((d) => d.tank.id === r.id)!.tank.name));
  const palette = featured
    ? colors
    : styleSample.models.rows.map((r) => colors[ids.indexOf(r.id)] ?? "var(--mute)");
  const labels = {
    chase: t("紧追", "Pursuit"),
    approach: t("靠近", "Approach"),
    nearHome: t("留守", "Near home"),
  };
  const explanation = {
    chase: t(
      "有过连续 0.8 秒以上追赶的对局占比。",
      "Share of games with a pursuit lasting at least 0.8 seconds.",
    ),
    approach: t(
      "存活期间，自己向附近可见对手靠近的时间占比。",
      "Share of time alive moving toward a nearby visible rival.",
    ),
    nearHome: t(
      "存活期间，停留在起点 1.5 格以内的时间占比。",
      "Share of time alive within 1.5 cells of the start.",
    ),
  };
  const leader = rows.reduce((best, r, i) => (r[metric] > rows[best][metric] ? i : best), 0);
  return (
    <details className={styles.report}>
      <summary>{t(count + " 局对照 · 谁更爱追？", "Who gives chase? · " + count + " games")}</summary>
      <div className={styles.toggle}>
        {(["chase", "approach", "nearHome"] as const).map((k) => (
          <button key={k} onClick={() => setMetric(k)} aria-pressed={metric === k}>
            {labels[k]}
          </button>
        ))}
      </div>
      <p>{explanation[metric]}</p>
      {rows.map((row, i) => (
        <div key={i} className={styles.bar}>
          <span>{entrants[i]}</span>
          <div>
            <div style={{ width: row[metric] + "%", backgroundColor: palette[i] }} />
          </div>
          <strong style={{ color: leader === i ? palette[i] : undefined }}>{row[metric]}%</strong>
        </div>
      ))}
      <p>
        {t(
          "100 张地图，每张轮换全部起点。只代表这批固定策略。",
          "100 maps, every start rotated. Results apply to these entries only.",
        )}
      </p>
    </details>
  );
}
