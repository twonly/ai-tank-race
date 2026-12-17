import { movementPresets } from "./movement.ts";
import { demoTanks } from "./showcase.ts";
import type { Strategy, Tank } from "./types.ts";

// The exhibition and both challenges use the same three first-season Sol variants.
export function styleLineup(en: boolean): { tank: Tank; strategy: Strategy }[] {
  const sol = demoTanks[1];
  const names = en ? ["Fox", "Cat", "Turtle"] : ["赤狐", "蓝猫", "青龟"];
  return movementPresets.map((preset, i) => ({
    tank: { ...sol.tank, name: names[i], id: "style-" + i },
    strategy: { ...sol.strategy, ...preset },
  }));
}
