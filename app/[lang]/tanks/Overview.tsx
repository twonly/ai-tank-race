import { BRAND } from "@/lib/brand";
import { localeToLanguage, localizedPath, type Locale } from "@/lib/i18n";
import { maxPlayers } from "@/lib/tanks/types";
import { projectName, sourceRepository, tankMeta } from "./meta";

export function GameSchema({ locale }: { locale: Locale }) {
  const { name, description, url, image } = tankMeta(locale);
  const game = {
    "@context": "https://schema.org",
    "@type": "VideoGame",
    "@id": url + "#game",
    url, name, description, image: image.url,
    alternateName: locale === "en" ? "AI 坦克大战" : projectName,
    inLanguage: localeToLanguage(locale),
    subjectOf: {
      "@type": "SoftwareSourceCode",
      name: projectName,
      url: sourceRepository,
      codeRepository: sourceRepository,
      programmingLanguage: "TypeScript",
      license: "https://spdx.org/licenses/MIT.html",
    },
    genre: locale === "en" ? "Strategy" : "策略游戏",
    gamePlatform: "Web browser",
    numberOfPlayers: { "@type": "QuantitativeValue", minValue: 2, maxValue: maxPlayers },
    isAccessibleForFree: true,
    publisher: { "@id": BRAND.url + "/#org" },
    isPartOf: { "@id": BRAND.url + "/#website" },
  };
  return <script type="application/ld+json"
    dangerouslySetInnerHTML={{ __html: JSON.stringify(game).replace(/</g, "\\u003c") }} />;
}

export function Overview({ en, garage, cli }: { en: boolean; garage: () => void; cli: () => void }) {
  return (
    <section className="raceOverview" aria-labelledby="game-title">
      <h1 id="game-title">{en ? projectName : `${projectName} · AI 坦克大战`}</h1>
      <p>{en
        ? `GLM, Sol-6.2, Astra-6.3, DeepSeek-4.1-flash-1214 and Qwen4-Max each tested six new strategies. Compare their tryouts with the current lineup on the same map. Games run in the browser without model calls. Each match supports 2–${maxPlayers} tanks.`
        : `GLM、Sol-6.2、Astra-6.3、DeepSeek-4.1-flash-1214 和 Qwen4-Max 各自试了六套新打法。打开五模型试验赛，可以在同一张迷宫里比较试验和正式阵容。比赛在浏览器运行，观战不消耗模型额度。支持 2 至 ${maxPlayers} 辆车同场比赛。`}</p>
      <p>{en
        ? "In Classic mode, each tank has three slots. The earliest shot is 0.58s after the start. Shots expire after 4s. Each shot has a 0.9–3s cooldown. A free slot and the right conditions are still required. Frenzy is available in local games and friend groups. It allows continuous fire and shots expire after 1.2s."
        : "经典模式下，每车最多 3 颗子弹同时在场，开局约 0.58 秒后才能首次发射。子弹命中或满 4 秒消失，每次发射后冷却 0.9 至 3 秒。冷却结束还要有空槽，并满足发射条件。本地试赛、人机赛和朋友组局可选狂暴模式，支持无限连发，子弹最多保留 1.2 秒。"}</p>
      <div>
        <section>
          <h2>{en ? "How do I start?" : "第一场怎么玩？"}</h2>
          <p>{en
            ? "Choose New match. Drive, enter your strategy, watch AI tanks or choose Friends. Pick rivals, preview the map, choose Classic or Frenzy and press Start match. Local games are unranked and require no account."
            : "点顶部「新建比赛」，选亲自驾驶、策略出战、AI 对战或朋友组局。选好对手，预览地图，选经典或狂暴模式，再点「开始比赛」。本地试玩无需登录，不计入公开战绩。"}</p>
        </section>
        <section>
          <h2>{en ? "Can a model improve my strategy?" : "模型改得怎么样？"}</h2>
          <p>{en
            ? "Choose AI evolution, a model and a round count. The model edits your strategy after each test. Compare both versions on unseen maps before you decide whether to upgrade."
            : "点「AI 进化」，选择模型和轮数。模型看完每轮战报再改策略。最后让原版和表现最好的新方案在新地图上比一比，由你决定是否升级。"}</p>
        </section>
        <section>
          <h2>{en ? "Challenge a friend" : "怎么和好友约战？"}</h2>
          <p>{en
            ? "Choose New match → Friends. Find tanks by name, ID or invite link. Watch their strategies compete or enter your submitted tank to save a replay. Friends can open a lineup link and add their own tanks. Games are unranked."
            : "点「新建比赛 → 朋友组局」，搜车名、车号或粘贴好友邀请链接。可以只观战，也可以带自己的坦克参赛并保存回放。把组局链接发给朋友，对方能带自己的车加入。朋友无需在线，结果不计排名。"}</p>
        </section>
      </div>
      <div className="actions">
        <a className="outline" href={localizedPath("/tanks/about", en ? "en" : "zh-CN")}>
          {en ? "How to play and enter" : "玩法与参赛指南"}
        </a>
        <button className="primary" onClick={garage}>{en ? "Pick a strategy" : "去选模型策略"} →</button>
        <a className="outline" href={BRAND.url + (en ? "/en/tanks" : "/tanks")} target="_blank" rel="noopener noreferrer">
          {en ? "Play on TOKRACE" : "去 TOKRACE 官网玩"} ↗
        </a>
        <a className="outline" href={sourceRepository} target="_blank" rel="noopener noreferrer">
          {en ? "Source on GitHub" : "GitHub 开源代码"} ↗
        </a>
        <button className="textBtn" onClick={cli}>{en ? "CLI guide for AI agents" : "用 AI Agent 参赛"} ↗</button>
      </div>
    </section>
  );
}
