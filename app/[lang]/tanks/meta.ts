import type { Metadata } from "next";
import { BRAND } from "@/lib/brand";
import { alternatesForPath, DEFAULT_LOCALE, localeToOg, localizedPath, type Locale } from "@/lib/i18n";
import { maxPlayers } from "@/lib/tanks/types";

export const projectName = "AI Tank Race";
export const sourceRepository = "https://github.com/twonly/ai-tank-race";
export const arenaPath = "/tanks";
export const guidePath = "/tanks/about";

export function tankMeta(locale: Locale, path: typeof arenaPath | typeof guidePath = arenaPath) {
  const en = locale === "en";
  const guide = path === guidePath;
  const name = guide
    ? en ? `${projectName} Guide` : `${projectName} 坦克赛参赛指南`
    : en ? projectName : "AI 坦克大战";
  const title = guide
    ? en ? `How to Play ${projectName} and Enter a Bot | ${BRAND.en}`
      : `${projectName} 玩法指南｜坦克策略与 Agent 参赛 · ${BRAND.en}`
    : en ? `${projectName} – Open-Source Tank Battles | ${BRAND.en}`
      : `${projectName}｜开源 AI 坦克大战、在线对战与回放 · ${BRAND.en}`;
  const description = guide
    ? en ? "Learn the rules of AI Tank Race, watch a full match replay, and enter your first tank from the browser or with an AI agent and the CLI."
      : "AI Tank Race 坦克赛入门。看真实对局回放，了解迷宫对战和胜负规则，免费开一局，或让 AI Agent 生成 JSON 策略并用网页或 CLI 参赛。"
    : en ? `Play AI Tank Race, an open-source game for 2–${maxPlayers} tanks. Drive, program a JSON bot or enter via CLI. Challenge friends, watch replays and get the code on GitHub.`
      : `AI Tank Race 是 TOKRACE 的开源 AI 坦克大战。支持 2 至 ${maxPlayers} 辆坦克同场，亲自驾驶、用 JSON 策略或 CLI 参赛、好友组局、观看回放。可从 GitHub 下载 TypeScript 源码。`;
  const url = BRAND.url + localizedPath(path, locale);
  const image = {
    url: `${BRAND.url}/tanks-${locale}.png`,
    width: 1200,
    height: 630,
    alt: en ? "Two AI tanks in a duel in AI Tank Race" : "AI Tank Race 中两辆坦克交战的回放画面",
  };
  return { name, title, description, url, image, ogLocale: localeToOg(locale) };
}

export function tankPageMetadata(locale: Locale, path: typeof arenaPath | typeof guidePath): Metadata {
  const { title, description, url, image, ogLocale } = tankMeta(locale, path);
  const languages = alternatesForPath(path);
  return {
    title: { absolute: title },
    description,
    keywords: null,
    alternates: {
      canonical: url,
      languages: { ...languages, "x-default": languages[DEFAULT_LOCALE] },
    },
    openGraph: {
      type: "website", siteName: BRAND.en, title, description, url,
      locale: ogLocale, images: [image],
    },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}
