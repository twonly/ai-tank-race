import { useState } from "react";
import { parseStrategy, maxStrategyBytes } from "@/lib/tanks/strategy";
import type { Strategy } from "@/lib/tanks/types";
import { download } from "./util";
import styles from "./Coach.module.css";

type Props = { en: boolean; strategy?: Strategy; compare?: (candidate: Strategy) => void };

export default function TrainingKit({ en, strategy, compare }: Props) {
  const [error, setError] = useState("");
  const t = (zh: string, eng: string) => en ? eng : zh;
  return (
    <section className={compare ? styles.kit : "card"} aria-label={t("Agent 训练包", "Agent kit")}>
      {!compare && <h2>{t("用自己的 AI 训练", "Train with your AI")}</h2>}
      <p>
        {t("解压训练包，放入策略 JSON，让能运行命令的 AI 按 AGENTS.md 试赛。",
           "Unzip the kit and add your strategy JSON. Ask a coding agent to follow AGENTS.md.")}
        {strategy && compare && t("拿到新策略后，在这里导入复测。", " Import its JSON here to test it.")}
      </p>
      <div className={styles.tools}>
        <a className="outline" href="/tanks-agent-kit.zip" download="tanks-agent-kit.zip">
          {t("下载 Agent 训练包", "Download agent kit")} ↓
        </a>
        {strategy && (
          <button type="button" className="textBtn" onClick={() => download("my-tank.json", JSON.stringify(strategy, null, 2))}>
            {t("导出当前策略", "Export strategy")} ↓
          </button>
        )}
        {strategy && compare && (
          <label className="outline upload">
            {t("复测 AI 候选", "Test agent JSON")}
            <input type="file" accept=".json,application/json" onChange={async (e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (!file) return;
              setError("");
              try {
                if (file.size > maxStrategyBytes || /private\.json$/i.test(file.name)) throw new Error();
                const candidate = parseStrategy(await file.text());
                if (JSON.stringify(candidate) === JSON.stringify(strategy)) {
                  setError(t("策略与原版相同。", "This strategy matches the original."));
                  return;
                }
                compare(candidate);
              } catch {
                setError(t("请选择 16 KiB 以内的策略 JSON，不要上传复盘或密钥。", "Select a strategy JSON up to 16 KiB. Keep reports and keys private."));
              }
            }} />
          </label>
        )}
      </div>
      {error && <small className={styles.alert} role="alert">{error}</small>}
      <small className={styles.note}>{t("本机试赛无需密钥。请勿分享坦克密钥、登录令牌或 API Key。",
                "Local trials need no keys. Keep tank keys, login tokens and API keys private.")}</small>
    </section>
  );
}
