import type { CSSProperties } from "react";
import type { Game } from "@/lib/tanks/types";
import { viewControls } from "@/lib/tanks/view-controls";
import styles from "./FollowKeys.module.css";

export function FollowKeys({ game, frame, seat, portrait, name, color, human, en, close }: {
  game: Game; frame: number; seat: number; portrait: boolean; name: string; color: string;
  human: boolean; en: boolean; close: () => void;
}) {
  const t = (zh: string, eng: string) => en ? eng : zh;
  const state = viewControls(game, frame, seat, portrait);
  const label = human ? t("操作输入", "Input") : t("动作示意", "Motion");
  const keys = [
    ["up", "↑", t("向上", "Up")], ["left", "←", t("向左", "Left")],
    ["down", "↓", t("向下", "Down")], ["right", "→", t("向右", "Right")],
    ["ccw", "↶", t("左转", "Turn left")], ["cw", "↷", t("右转", "Turn right")],
    ["fire", t("发射", "Fire"), t("发射", "Fire")],
  ] as const;
  return (
    <div className={styles.overlay} data-follow-seat={seat}
      style={{ "--seat": color } as CSSProperties} role="group" aria-label={name + " · " + label}>
      <div className={styles.head}>
        <strong>{name}</strong>
        <button type="button" aria-label={t("退出单车跟拍", "Stop following tank")} onClick={close}>×</button>
      </div>
      <div className={styles.keys}>
        <small>{label}</small>
        {keys.map(([id, text, title]) => (
          <kbd key={id} data-key={id} data-on={state[id]} aria-label={title}>
            {id === "ccw" || id === "cw" ? (
              <svg width="1em" height="1em" viewBox="0 0 20 20" fill="none" aria-hidden="true"
                stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path transform={id === "cw" ? "translate(20 0) scale(-1 1)" : undefined}
                  d="M3 4v5h5M3.5 9a6.5 6.5 0 1 1 1 6" />
              </svg>
            ) : text}
          </kbd>
        ))}
      </div>
    </div>
  );
}
