"use client";
import { createContext, useContext, type ReactNode } from "react";
import { DEFAULT_LOCALE, localeToLanguage, type Locale } from "@/lib/i18n";

const LanguageContext = createContext<Locale>(DEFAULT_LOCALE);
export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <LanguageContext.Provider value={locale}>{children}</LanguageContext.Provider>;
}
export function useI18n() {
  const locale = useContext(LanguageContext);
  function setLocalePreference(next: Locale) {
    document.documentElement.lang = localeToLanguage(next);
  }
  return { locale, setLocalePreference };
}
