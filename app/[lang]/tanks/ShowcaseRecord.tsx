import { movementTrials } from "@/lib/tanks/showcase-current";
import styles from "./ShowcaseRecord.module.css";

export default function ShowcaseRecord({ en }: { en: boolean }) {
  const t = (zh: string, english: string) => en ? english : zh;
  return (
    <details className={styles.record}>
      <summary>{t("训练记录", "Training log")}</summary>
      <div>
        <h2>{t("五个模型，谁换了打法？", "Which models switched styles?")}</h2>
        <p>{t(
          "每个模型从上次的参赛版出发，读战报、改三轮，试了六套新打法。模型先选参赛版，再换地图复测。选择保留旧版的模型，另挑一套新打法参加试验赛。",
          "Each model started from its previous entry, reviewed results and tried six new strategies in three rounds. Models picked before validation. Those keeping their entry separately chose a new style for the tryouts.",
        )}</p>
        <table>
          <caption>{t("五车复测 · 每次只换一辆车，各打 500 局", "500 five-way games each · one change at a time")}</caption>
          <thead><tr>
            <th>{t("模型与试验打法", "Model and trial style")}</th><th>{t("参赛版", "Live")}</th>
            <th>{t("旧版胜场", "Old wins")}</th><th>{t("试验胜场", "Trial wins")}</th>
          </tr></thead>
          <tbody>
            {movementTrials.map(r => (
              <tr key={r.code}>
                <th scope="row">{r.name.replace("DeepSeek-4.1-flash-1214", "DeepSeek Flash")}
                  <small>{en ? r.trialStyle.en : r.trialStyle.zh} · {r.exhibit}</small>
                </th>
                <td>{r.adopted ? <b>{t("更新", "New")}</b> : r.choice === "0" ? t("自选旧版", "Kept old") : t("未通过", "Held back")}</td>
                <td>{r.before5}</td><td>{r.after5}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>{t(
          "1A 表示第一轮的 A 方案。每个方案都练习了 128 局四车赛和 100 局五车赛。复测时使用新地图，五车赛固定其他四个模型的旧版，轮换全部起点。",
          "1A means the first proposal in round one. Each entry practiced in 128 four-way and 100 five-way games. Validation used fresh maps, rotating all starts against four unchanged previous entries.",
        )}</p>
        <p>{t(
          "采用条件是模型选了新版，五车复测多赢，且四车复测 128 局最多少赢 6 局。上表只比较单车换版，观战台统计另用 100 张地图。所有展示赛都不计分，观看时不调用模型。",
          "A new entry must be chosen by the model, win more five-way games and lose no more than six wins in 128 four-way games. The viewer uses 100 separate maps for lineup statistics. Viewing runs locally, with no model calls or ranking changes.",
        )}</p>
      </div>
    </details>
  );
}
