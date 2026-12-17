import { useI18n } from "@/components/I18nProvider";
import { localizedPath, type Locale } from "@/lib/i18n";
import { tankMeta } from "./meta";

// Native history keeps an active match, an unsaved strategy and the training worker alive.
// A newly opened link also works without JavaScript. Next renders its own localized head.
function updateTankHead(locale: Locale) {
  const { title, description, url, image, ogLocale } = tankMeta(locale);
  document.title = title;
  document.head.querySelector('link[rel="canonical"]')?.setAttribute("href", url);
  const fields = {
    description, "og:title": title, "og:description": description, "og:url": url,
    "og:locale": ogLocale, "og:image": image.url, "og:image:alt": image.alt,
    "twitter:title": title, "twitter:description": description,
    "twitter:image": image.url, "twitter:image:alt": image.alt,
  };
  for (const [key, value] of Object.entries(fields)) {
    document.head.querySelector(`meta[name="${key}"], meta[property="${key}"]`)?.setAttribute("content", value);
  }
}

export function Language({ suffix }: { suffix: string }) {
  const { locale, setLocalePreference } = useI18n();
  const next = locale === "en" ? "zh-CN" : "en";
  const path = localizedPath("/tanks", next);
  return (
    <a className="raceLanguage" href={path + suffix} hrefLang={next} lang={next}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        window.history.replaceState(null, "", path + location.search + location.hash);
        updateTankHead(next);
        setLocalePreference(next);
      }}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <circle cx="12" cy="12" r="9.5" />
        <ellipse cx="12" cy="12" rx="4.4" ry="9.5" />
        <path d="M2.5 12h19" />
      </svg>
      {next === "en" ? "English" : "中文"}
    </a>
  );
}
