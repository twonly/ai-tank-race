import type { GameMode } from "@/lib/tanks/types";
import { frenzyRules } from "@/lib/tanks/engine";
import styles from "./GameModePicker.module.css";

export function modeSummary(en: boolean, count: number) {
  const { lifeTicks, maxPerTank, intervalTicks } = frenzyRules(count);
  const interval = Number((intervalTicks / 60).toFixed(2));
  return en
    ? `Unlimited fire · every ${interval}s · ${maxPerTank} in play per tank · gone on hit or after ${lifeTicks / 60}s`
    : `无限连发 · 间隔 ${interval} 秒，每车同屏最多 ${maxPerTank} 颗，命中或 ${lifeTicks / 60} 秒后消失`;
}

export function GameModePicker({ en, value, count, onChange, replay = false, compact = false }: {
  en: boolean;
  value: GameMode;
  count: number;
  onChange: (value: GameMode) => void;
  replay?: boolean;
  compact?: boolean;
}) {
  const t = (zh: string, eng: string) => en ? eng : zh;
  const summary = modeSummary(en, count);
  return (
    <div className={styles.options} data-replay={replay || undefined} data-compact={compact || undefined}>
      <div className={styles.row}>
        <span>{replay ? t("同图重开", "Restart map") : compact ? t("对战模式", "Mode") : t("试赛模式", "Practice mode")}</span>
        <div className={"seg " + styles.modes} role="group" aria-label={t("比赛模式", "Game mode")}>
          {(["classic", "frenzy"] as const).map(mode => (
            <button key={mode} type="button" data-mode={mode} aria-pressed={mode === value}
              aria-label={mode === "classic" ? t("经典模式", "Classic mode") : t("狂暴模式", "Frenzy mode")}
              title={mode === "frenzy" ? summary : t("沿用标准规则", "Standard rules")}
              onClick={() => { if (value !== mode) onChange(mode); }}>
              {mode === "classic" ? t("经典", "Classic") : t("狂暴", "Frenzy")}
            </button>
          ))}
        </div>
      </div>
      {!compact && !replay && value === "frenzy" && <small>{summary}</small>}
    </div>
  );
}
