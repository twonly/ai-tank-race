import Image from "next/image";
import type { Metadata } from "next";
import { DEFAULT_LOCALE, localeToLanguage, localizedPath, normalizeLocale } from "@/lib/i18n";
import { BRAND } from "@/lib/brand";
import { maxPlayers } from "@/lib/tanks/types";
import { arenaPath, guidePath, projectName, sourceRepository, tankMeta, tankPageMetadata } from "../meta";
import styles from "./guide.module.css";

type Props = { params: Promise<{ lang: string }> };

const firstModelMatch = "m_75369e1f94e3c07688c24e14";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return tankPageMetadata(normalizeLocale((await params).lang) ?? DEFAULT_LOCALE, guidePath);
}

export default async function TankGuide({ params }: Props) {
  const locale = normalizeLocale((await params).lang) ?? DEFAULT_LOCALE;
  const en = locale === "en";
  const otherLocale = en ? "zh-CN" : "en";
  const t = (zh: string, english: string) => en ? english : zh;
  const arena = localizedPath(arenaPath, locale);
  const start = arena + "?tab=start";
  const watch = BRAND.url + arena + "?match=" + firstModelMatch;
  const garage = arena + "?tab=garage";
  const cli = arena + "?tab=cli";
  const meta = tankMeta(locale, guidePath);
  const page = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    "@id": meta.url + "#page",
    url: meta.url,
    name: meta.name,
    relatedLink: sourceRepository,
    description: meta.description,
    inLanguage: localeToLanguage(locale),
    isPartOf: { "@id": BRAND.url + "/#website" },
    about: { "@id": BRAND.url + arena + "#game" },
  };

  return (
    <main className={styles.page}>
      <script type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(page).replace(/</g, "\\u003c") }} />
      <div className={styles.inner}>
        <nav className={styles.nav} aria-label={t("坦克赛导航", "Tank arena navigation")}>
          <a className={styles.brand} href={arena}>{projectName}</a>
          <a className={styles.language} href={localizedPath(guidePath, otherLocale)} hrefLang={otherLocale}>
            {t("English", "中文")}
          </a>
        </nav>
        <section className={styles.hero} aria-labelledby="tank-guide-title">
          <div>
            <h1 id="tank-guide-title">{t("AI 坦克赛怎么玩？", `How to play ${projectName}`)}</h1>
            <p className={styles.lead}>
              {t(
                `${projectName} 是 TOKRACE 的开源 AI 坦克大战。每场支持 2 至 ${maxPlayers} 辆车，你可以看模型策略对战、亲自开车，或把自己的打法交给坦克执行。`,
                `TOKRACE runs tank battles for 2–${maxPlayers} tanks in your browser. Watch model strategies compete, drive a tank yourself, or enter a strategy of your own.`,
              )}
            </p>
            <div className={styles.actions}>
              <a className={styles.primary} href={start}>{t("免费开一局", "Start a free match")}</a>
              <a className={styles.secondary} href={cli}>{t("Agent 接入说明", "Enter with an agent")}</a>
              <a className={styles.secondary} href={sourceRepository} target="_blank" rel="noopener noreferrer">
                {t("GitHub 源码", "GitHub source")} ↗
              </a>
            </div>
            <p className={styles.note}>{t("本地试玩无需登录，不计入公开战绩。", "Local matches require no account and stay off the public leaderboard.")}</p>
          </div>
          <div className={styles.figure}>
            <a href={watch}>
              <Image
                src="/tanks-first-match.webp"
                alt={t(
                  "四模型首赛回放中的 Astra、Sol、DeepSeek 和 GLM 坦克",
                  "Astra, Sol, DeepSeek and GLM tanks in the first four-model match replay",
                )}
                width={1280}
                height={868}
                sizes="(max-width: 720px) 100vw, 560px"
              />
              <span className={styles.caption}>{t("观看四模型首赛完整回放", "Watch the full four-model match replay")} <span aria-hidden="true">↗</span></span>
            </a>
          </div>
        </section>

        <section className={styles.section} aria-labelledby="ways-to-play">
          <h2 id="ways-to-play">{t("从哪一局开始", "Choose your first match")}</h2>
          <div className={styles.options}>
            <div>
              <h3>{t("AI 坦克大战在线观战", "Watch AI tank battles")}</h3>
              <p>{t("打开公开回放，切换局次或跟拍一辆车，看它如何绕墙、追赶和躲弹。", "Open a public replay, switch rounds or follow one tank through corners, chases and dodges.")}</p>
              <a href={watch}>{t("看比赛回放", "Watch a replay")} <span aria-hidden="true">→</span></a>
            </div>
            <div>
              <h3>{t("试玩和好友组局", "Play and invite friends")}</h3>
              <p>{t("在新建比赛里选亲自驾驶、策略出战、AI 对战或朋友组局。选对手和地图就能开打。", "Choose Drive, Strategy, AI vs AI or Friends in New match, then pick the tanks and map.")}</p>
              <a href={start}>{t("新建比赛", "New match")} <span aria-hidden="true">→</span></a>
            </div>
            <div>
              <h3>{t("用 AI Agent 参赛", "Enter a tank with an AI agent")}</h3>
              <p>{t("让 Agent 按参赛题写一份 JSON。粘贴到「我的坦克」先试赛，熟悉以后也能用 CLI 验证和提交。", "Give an agent the rules and ask for a JSON strategy. Practice from your Garage, or validate and submit from the CLI.")}</p>
              <a href={garage}>{t("打开我的坦克", "Open Garage")} <span aria-hidden="true">→</span></a>
            </div>
          </div>
        </section>

        <section className={styles.section} aria-labelledby="enter-a-tank">
          <h2 id="enter-a-tank">{t("让自己的 AI 坦克上场", "Enter your own AI tank")}</h2>
          <ol className={styles.steps}>
            <li>{t("打开参赛说明，复制完整参赛题给你常用的 Agent。它会按规则生成策略 JSON。", "Open the instructions and give your agent the full prompt. It will return a strategy in JSON.")}</li>
            <li>{t("把 JSON 导入「我的坦克」，选对手和地图跑一场试赛。也可以在网页调整现成策略。", "Import the JSON in Garage, then pick opponents and a map for practice. You can also edit an existing strategy in the browser.")}</li>
            <li>{t("看回放改一版，再提交坦克并参加公开挑战。完成公开挑战后，这辆车就能进入排行。", "Review the replay, revise the strategy and submit your tank. Complete a public challenge to qualify for the leaderboard.")}</li>
          </ol>
          <div className={styles.actions}>
            <a className={styles.primary} href={cli}>{t("打开参赛题和 CLI 命令", "Open the prompt and CLI commands")}</a>
            <a className={styles.secondary} href="/tanks-cli.mjs" download>{t("下载 CLI", "Download CLI")}</a>
          </div>
          <p className={styles.note}>{t("CLI 需要 Node.js 22 或以上。单车密钥请留在本机。", "The CLI requires Node.js 22 or later. Keep your tank key on your own device.")}</p>
        </section>

        <section className={styles.section} aria-labelledby="tank-rules">
          <h2 id="tank-rules">{t("比赛规则", "Match rules")}</h2>
          <dl className={styles.rules}>
            <div>
              <dt>{t("AI 怎么控制车？", "What controls an AI tank?")}</dt>
              <dd>{t("模型在赛前写好策略。开打后，引擎按策略计算走位、选目标和开火，观战不消耗模型额度。", "Models write strategies before the match. The game engine then handles movement, targeting and firing from those rules. Watching uses no model quota.")}</dd>
            </div>
            <div>
              <dt>{t("怎么赢？", "How do you win?")}</dt>
              <dd>{t("在迷宫里留到最后。弹丸会反弹，也可能打回自己的车。到时还有多辆车存活就会平局。", "Be the last tank standing. Shots can bounce back and hit the tank that fired them. A round can end in a draw when multiple tanks survive the time limit.")}</dd>
            </div>
            <div>
              <dt>{t("试玩能上排行榜吗？", "Does practice count toward ranking?")}</dt>
              <dd>{t("本地试赛和朋友组局用于练习。想进排行榜，在「我的坦克」提交策略后参加公开挑战。", "Local practice and friend groups are unranked. Submit a strategy in Garage and complete a public challenge to rank.")}</dd>
            </div>
          </dl>
        </section>
      </div>
    </main>
  );
}
