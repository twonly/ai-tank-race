// Twelve-pixel team portraits for the house exhibition. Drawn in the seat colour.
const sprites = [
  [
    "x..........x",
    "xx........xx",
    "xwx......xwx",
    "xwxxxxxxxxwx",
    "xxxxxxxxxxxx",
    "xx#xxxxxx#xx",
    "w##########w",
    "wwxx####xxww",
    ".wwwxxxxwww.",
    "..www##www..",
    "....wwww....",
  ],
  [
    ".x........x.",
    ".xx......xx.",
    ".xwx....xwx.",
    ".xxxxxxxxxx.",
    "xxxxxxxxxxxx",
    "xx##xxxx##xx",
    "xw##xxxx##wx",
    "xxxxxxxxxxxx",
    "xwwww##wwwwx",
    ".wwwwwwwwww.",
    "...xxxxxx...",
  ],
  [
    "....xxxx....",
    "...xxxxxx...",
    "...x#xx#x...",
    "xx..xxxx..xx",
    "xxxwwwwwwxxx",
    ".xwwxxxxwwx.",
    "..wxxwwxxw..",
    "..wxxwwxxw..",
    ".xxwxxxxwxx.",
    "xxxwwwwwwxxx",
    ".x..xxxx..x.",
  ],
];
export function Mascot({ index }: { index: number }) {
  return (
    <svg viewBox="0 0 12 11" width="23" height="21" shapeRendering="crispEdges" aria-hidden="true">
      {["x", "w", "#"].map((symbol, i) => (
        <path
          key={symbol}
          fill={["currentColor", "var(--fg)", "var(--bg)"][i]}
          d={sprites[index]
            .map((row, y) =>
              row
                .split("")
                .map((s, x) => (s === symbol ? "M" + x + " " + y + "h1v1h-1Z" : ""))
                .join(""),
            )
            .join("")}
        />
      ))}
    </svg>
  );
}
export const styleNames = (en: boolean) => (en ? ["Active", "Cautious", "Guard"] : ["主动", "保守", "守区"]);
