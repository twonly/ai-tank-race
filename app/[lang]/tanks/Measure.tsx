import { useState, useRef, useEffect } from "react";
import { simulateSeries } from "@/lib/tanks/engine";
import { bots } from "@/lib/tanks/strategy";
import type { Strategy } from "@/lib/tanks/types";

const seeds = [42, 111, 205, 309, 507];
export default function Measure({ strategy, en }: { strategy: Strategy; en: boolean }) {
  const t = (cn: string, eg: string) => (en ? eg : cn);
  const [runs, setRuns] = useState<number[][]>([]);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function measure() {
    if (busy) return;
    setBusy(true);
    const results = [
      [0, 0, 0],
      [0, 0, 0],
    ];
    try {
      for (const seed of seeds) {
        for (const [i, group] of [[bots[1]], bots.slice(0, 3)].entries()) {
          await new Promise((r) => setTimeout(r, 8));
          if (!alive.current) return;
          for (const game of simulateSeries([strategy, ...group.map((b) => b.strategy)], seed)) {
            results[i][game.winner === 0 ? 0 : game.winner === null ? 1 : 2]++;
          }
        }
      }
      setRuns(results);
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  return (
    <div className="measure">
      <button className="textBtn" disabled={busy} onClick={measure}>
        {busy ? t("正在测试…", "Running…") : t("用 5 张地图测 30 局", "Test 30 games on 5 maps")} ↗
      </button>
      {runs.length > 0 && (
        <div aria-live="polite">
          {runs.map(([win, draw, loss], i) => (
            <div className="between" key={i}>
              <strong>{i ? t("四车混战", "Four tanks") : t("单挑 Orbit", "Duel Orbit")}</strong>
              <span>
                {en
                  ? win + " W · " + draw + " D · " + loss + " L"
                  : win + " 胜 · " + draw + " 平 · " + loss + " 负"}
              </span>
            </div>
          ))}
          <p>
            {t(
              "固定种子 42、111、205、309、507。每张图轮换所有起点。仅反映当前策略对这些陪练的表现。",
              "Seeds 42, 111, 205, 309 and 507. Each strategy rotates through every start. These results apply to this set of opponents only.",
            )}
          </p>
        </div>
      )}
    </div>
  );
}
