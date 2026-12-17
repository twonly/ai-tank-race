import type { Metadata } from "next";
import { DEFAULT_LOCALE, normalizeLocale } from "@/lib/i18n";
import { arenaPath, tankPageMetadata } from "./meta";
import Tanks from "./Tanks";

type Props = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = normalizeLocale((await params).lang) ?? DEFAULT_LOCALE;
  return tankPageMetadata(locale, arenaPath);
}

export default async function Page({ params }: Props) {
  return <Tanks locale={normalizeLocale((await params).lang) ?? DEFAULT_LOCALE} />;
}
