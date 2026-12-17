import { useState } from "react";
import { movementPresets } from "@/lib/tanks/movement";
import { conditions, preferredGaps } from "@/lib/tanks/strategy";
import type { Rule, Strategy } from "@/lib/tanks/types";
import styles from "./MovementEditor.module.css";

const keys = ["preferredGap", "pursuitMs", "roamRadius"] as const;
type Movement = Pick<Strategy, (typeof keys)[number]>;
type When = Rule["when"];
const classic: Movement = { preferredGap: undefined, pursuitMs: undefined, roamRadius: undefined };
const hasMovement = (settings: Movement) => keys.some((key) => settings[key] !== undefined);

export function MovementGuide({ en }: { en: boolean }) {
  const t = (zh: string, eng: string) => (en ? eng : zh);
  return (
    <dl className={styles.guide}>
      <dt>{t("期望间距", "Gap")}</dt>
      <dd>{t("看见对手时想隔几格。数值越小，越愿意靠近。", "Desired distance to a visible rival. A smaller gap brings you closer.")}</dd>
      <dt>{t("跟随时间", "Pursuit")}</dt>
      <dd>{t("跟丢后再追多久。选 0 秒就直接在附近巡游。", "How long to keep chasing after losing sight. At 0 s, patrol nearby instead.")}</dd>
      <dt>{t("活动范围", "Radius")}</dt>
      <dd>{t("开局能离起点多远，按最短通路算。第 16 秒起逐渐扩大，36 秒后开放全图。", "Initial range from the start along open paths. It grows from 16 s and covers the map by 36 s.")}</dd>
    </dl>
  );
}

// A condition can already change other settings. Remove it only when no overrides remain.
function editRule(rules: Rule[], when: When, patch: Movement) {
  const next = [...rules];
  const index = rules.findIndex((rule) => rule.when === when);
  const rule: Rule = { ...rules[index], when, ...patch };
  for (const key of keys) if (rule[key] === undefined) delete rule[key];
  if (Object.keys(rule).length > 1) next[index < 0 ? next.length : index] = rule;
  else if (index >= 0) next.splice(index, 1);
  return next.length ? next : undefined;
}

function MovementFields({
  value,
  en,
  conditional,
  change,
}: {
  value: Movement;
  en: boolean;
  conditional?: boolean;
  change: (patch: Movement) => void;
}) {
  const t = (zh: string, eng: string) => (en ? eng : zh);
  const prefix = conditional ? t("条件 · ", "Override · ") : "";
  const labels = [
    t("主动", "Active"),
    t("保守", "Cautious"),
    t("守区", "Guard"),
    conditional ? t("清空", "Clear") : t("经典", "Classic"),
  ];
  const presets = [...movementPresets, classic];
  const selected = presets.findIndex((preset) => keys.every((key) => preset[key] === value[key]));
  // Keep arbitrary valid millisecond values from pasted or imported JSON selectable.
  const times = new Set(Array.from({ length: 13 }, (_, i) => i * 250));
  if (value.pursuitMs !== undefined) times.add(value.pursuitMs);
  const fields = {
    preferredGap: { label: t("期望间距", "Gap"), fallback: t("自动", "Auto"), values: preferredGaps },
    pursuitMs: {
      label: t("跟随时间", "Pursuit"),
      fallback: t("默认", "Default"),
      values: [...times].sort((a, b) => a - b),
    },
    roamRadius: {
      label: t("活动范围", "Radius"),
      fallback: t("不限", "Unlimited"),
      values: [1, 2, 3, 4, 5, 6, 7, 8],
    },
  };
  return (
    <>
      {!conditional && (
        <b>
          {t("移动偏好", "Movement preferences")}
          {selected < 0 && t(" · 自定义", " · Custom")}
        </b>
      )}
      <div className={styles.presets} role="group" aria-label={prefix + t("移动风格", "Movement style")}>
        {presets.map((preset, i) => (
          <button
            key={i}
            type="button"
            aria-label={prefix + labels[i]}
            aria-pressed={conditional && preset === classic ? undefined : i === selected}
            disabled={conditional && preset === classic && selected === i}
            onClick={() => {
              if (selected !== i) change(preset);
            }}
          >
            <svg
              viewBox="0 0 30 16"
              width="30"
              height="16"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {i === 0 && <path d="M3 8h20m-5-5 5 5-5 5m6-10 5 5-5 5" />}
              {i === 1 && <path d="M4 3v10m22-10v10M12 5 9 8l3 3m6-6 3 3-3 3M9 8h12" />}
              {i === 2 && (
                <>
                  <rect x="7" y="1.5" width="16" height="13" rx="3" />
                  <circle cx="15" cy="8" r="2" fill="currentColor" />
                </>
              )}
              {i === 3 && <path d="M9 7a6 6 0 1 1 1 5M9 2v5h5" />}
            </svg>
            {labels[i]}
          </button>
        ))}
      </div>
      <div className={styles.fields}>
        {keys.map((key) => (
          <label key={key}>
            {fields[key].label}
            <select
              aria-label={prefix + fields[key].label}
              value={value[key] ?? ""}
              onChange={(e) => change({ [key]: e.target.value === "" ? undefined : Number(e.target.value) })}
            >
              <option value="">{conditional ? t("沿用", "Inherit") : fields[key].fallback}</option>
              {fields[key].values.map((n) => (
                <option key={n} value={n}>
                  {key === "pursuitMs"
                    ? n / 1000 + t(" 秒", " s")
                    : n + t(" 格", n === 1 ? " cell" : " cells")}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
    </>
  );
}

export default function MovementEditor({
  strategy,
  en,
  change,
}: {
  strategy: Strategy;
  en: boolean;
  change: (patch: Partial<Strategy>) => void;
}) {
  const t = (zh: string, eng: string) => (en ? eng : zh);
  const names = {
    danger: t("遇到危险", "Danger"),
    crowded: t("三车以上", "3+ active"),
    duel: t("只剩两车", "Last two"),
    blocked: t("前方受阻", "Blocked"),
    stuck: t("受阻超时", "Stuck"),
    moving: t("正在移动", "Moving"),
    visible: t("对手可见", "In sight"),
    hidden: t("对手不可见", "Out of sight"),
  };
  const rules = strategy.rules ?? [];
  const overrides = rules.filter(hasMovement);
  const [chosen, setChosen] = useState<When>();
  const when = chosen ?? overrides[0]?.when ?? "duel";
  const index = rules.findIndex((rule) => rule.when === when);
  function move(by: number) {
    const next = [...rules];
    next.splice(index + by, 0, ...next.splice(index, 1));
    change({ rules: next });
  }
  return (
    <div
      className={styles.editor}
      id="movement-editor"
      role="group"
      aria-label={t("移动偏好", "Movement preferences")}
    >
      <MovementFields value={strategy} en={en} change={change} />
      <MovementGuide en={en} />
      <details>
        <summary>
          {t("按条件调整移动", "Movement overrides")} · {overrides.length}
        </summary>
        <div className={styles.order}>
          <select
            aria-label={t("触发条件", "Condition")}
            value={when}
            onChange={(e) => setChosen(e.target.value as When)}
          >
            {rules.map((rule, i) => (
              <option key={rule.when} value={rule.when}>
                {i + 1} · {names[rule.when]}
                {hasMovement(rule) ? " ✓" : ""}
              </option>
            ))}
            {conditions
              .filter((key) => !rules.some((rule) => rule.when === key))
              .map((key) => (
                <option key={key} value={key}>
                  + {names[key]}
                </option>
              ))}
          </select>
          <button
            type="button"
            aria-label={t("规则上移", "Move rule up")}
            disabled={index <= 0}
            onClick={() => move(-1)}
          >
            ↑
          </button>
          <button
            type="button"
            aria-label={t("规则下移", "Move rule down")}
            disabled={index < 0 || index === rules.length - 1}
            onClick={() => move(1)}
          >
            ↓
          </button>
        </div>
        <p>
          {t(
            "只执行第一条匹配的规则。新增规则排在最后，箭头会移动整条规则。清空只重置该条件的移动偏好。",
            "First match wins. New rules go last. Arrows move the whole rule. Clear resets only its movement overrides.",
          )}
        </p>
        <MovementFields
          conditional
          en={en}
          value={rules[index] ?? {}}
          change={(patch) => {
            setChosen(when);
            change({ rules: editRule(rules, when, patch) });
          }}
        />
      </details>
    </div>
  );
}
