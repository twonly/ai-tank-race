"use client";

import { useEffect, useState } from "react";
import styles from "./Coach.module.css";

type Coach = { model: string; token: string };

export async function askCoach({ model, token }: Coach, prompt: string, signal: AbortSignal): Promise<string> {
  const response = await fetch("/api/coach", {
    method: "POST", signal, redirect: "error",
    headers: { "Content-Type": "application/json", "X-Coach-Token": token },
    body: JSON.stringify({ model, prompt }),
  });
  if (!response.ok) throw new Error("Coach request failed");
  return (await response.json()).text;
}

// The provider key stays on the server. Keep the local unlock token only while
// this review or training screen is mounted, never in a replay or exported plan.
export function useCoach() {
  const [name, setName] = useState<string | null>();
  const [token, setToken] = useState("");
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/coach", { signal: ctrl.signal, cache: "no-store" })
      .then(res => res.json())
      .then(data => setName(typeof data.model === "string" ? data.model : null))
      .catch(() => { if (!ctrl.signal.aborted) setName(null); });
    return () => ctrl.abort();
  }, []);
  const model = name && /^[!-~]{24,256}$/.test(token) ? { model: name, token } : undefined;
  return { name, token, setToken, model };
}

export function CoachSettings({ en, coach, disabled, review }: {
  en: boolean;
  coach: ReturnType<typeof useCoach>;
  disabled?: boolean;
  review?: "own" | "public";
}) {
  const t = (zh: string, eng: string) => en ? eng : zh;
  return (
    <div className={styles.coach}>
      {coach.name ? <>
        <strong>{coach.name}</strong>
        <label>{t("本机教练解锁码", "Local coach token")}
          <input type="password" autoComplete="off" disabled={disabled} value={coach.token}
            maxLength={256} placeholder="TANKS_COACH_TOKEN" onChange={e => coach.setToken(e.target.value.trim())} />
        </label>
        <small className={styles.note}>
          {t("请输入本机解锁码，勿粘贴 API Key。服务商可能计费。", "Use your local unlock token. Never paste an API key. Charges may apply. ")}
          {review === "public" ? t("只发送匿名的单局摘要。", "Only an anonymous game summary is sent.")
            : t("会发送你的策略和战报摘要。", "Your strategy and game summaries are sent to the model.")}
        </small>
      </> : <small className={styles.note}>
        {coach.name === undefined ? t("正在检查本机配置…", "Checking local settings…")
          : review ? t("本机教练未启用，仍可查看关键时刻和战报。", "Coach disabled. You can still inspect events and stats.")
          : t("本机教练未启用。展开下方「用自己的 AI 训练」，导出策略并导入候选方案复测。", "Coach disabled. Open the External agent kit below to export a strategy and test a candidate.")}
      </small>}
    </div>
  );
}
