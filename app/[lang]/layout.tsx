import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { localeToLanguage, normalizeLocale } from "@/lib/i18n";
import "../globals.css";

export const dynamicParams = false;
export const generateStaticParams = () => [{ lang: "zh-CN" }, { lang: "en" }];

export default async function Layout({ children, params }: {
  children: ReactNode; params: Promise<{ lang: string }>;
}) {
  const locale = normalizeLocale((await params).lang);
  if (!locale) notFound();
  return <html lang={localeToLanguage(locale)}><body>{children}</body></html>;
}
