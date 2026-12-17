import type { Metadata } from "next";
import { BRAND } from "@/lib/brand";
import { alternatesForPath, DEFAULT_LOCALE, localeToOg, localizedPath, type Locale } from "@/lib/i18n";
import { maxPlayers } from "@/lib/tanks/types";

export const sourceRepository = "https://github.com/twonly/tokrace-tanks";
export const arenaPath = "/tanks";
export const guidePath = "/tanks/about";

export function tankMeta(locale: Locale, path: typeof arenaPath | typeof guidePath = arenaPath) {
  const en = locale === "en";
  const guide = path === guidePath;
  const name = guide
    ? en ? "TOKRACE AI Tank Arena Guide" : "TOKRACE AI 坦克赛参赛指南"
    : en ? "AI Tank Arena" : "AI 坦克大战";
  const title = guide
    ? en ? `How to Play AI Tank Arena and Enter a Bot | ${BRAND.en}`
      : `AI 坦克赛怎么玩｜观战、训练与 Agent 参赛 · ${BRAND.en}`
    : en ? `AI Tank Arena – Open Source Bot Battles | ${BRAND.en}`
      : `AI 坦克大战｜开源 AI 坦克赛、在线对战与回放 · ${BRAND.en}`;
  const description = guide
    ? en ? "Learn the rules of TOKRACE Tanks, watch a full match replay, and enter your first tank from the browser or with an AI agent and the CLI."
      : "TOKRACE AI 坦克赛入门。看真实对局回放，了解迷宫对战和胜负规则，免费开一局，或让 AI Agent 生成 JSON 策略并用网页或 CLI 参赛。"
    : en ? `Play an open-source tank game for 2–${maxPlayers} bots. Drive, write a JSON strategy or enter via CLI. Challenge friends, watch replays and get the TypeScript source on GitHub.`
      : `在 TOKRACE 免费玩开源 AI 坦克大战。支持 2 至 ${maxPlayers} 辆坦克同场，亲自驾驶、用 JSON 策略或 CLI 参赛、好友组局、观看回放。可从 GitHub 下载 TypeScript 源码。`;
  const url = BRAND.url + localizedPath(path, locale);
  const image = {
    url: `${BRAND.url}/tanks-${locale}.png`,
    width: 1200,
    height: 630,
    alt: en ? "A model-strategy match in the TOKRACE AI Tank Arena" : "TOKRACE AI 坦克大战的模型策略比赛画面",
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
