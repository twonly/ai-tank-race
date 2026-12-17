import { BRAND } from "./brand";
export type Locale = "zh-CN" | "en";
export const DEFAULT_LOCALE: Locale = "zh-CN";
export function normalizeLocale(s: string) {
  return s === "en" || s === "zh-CN" ? s : null;
}
export const localeToLanguage = (locale: Locale) => locale === "en" ? "en-US" : "zh-CN";
export const localeToOg = (locale: Locale) => locale === "en" ? "en_US" : "zh_CN";
export const localizedPath = (path: string, locale: Locale) => (locale === "en" ? "/en" : "") + path;
export const alternatesForPath = (path: string) => ({
  "zh-CN": BRAND.url + localizedPath(path, "zh-CN"),
  en: BRAND.url + localizedPath(path, "en"),
});
