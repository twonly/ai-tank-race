// Layer a face over a little 18 × 18 chassis. Pixel runs of a single color
// share a path so a long leaderboard doesn't need one DOM node per pixel.
function pixels(rows: string) {
  const paths: Record<string, string> = {};
  rows.trim().split("\n").forEach((row, y) => {
    for (const run of row.matchAll(/([a-z])\1*/g)) {
      const color = run[1];
      paths[color] = (paths[color] ?? "") + `M${run.index} ${y}h${run[0].length}v1H${run.index}Z`;
    }
  });
  return Object.entries(paths);
}

const chassis = [
  // Robots
  `
.......kkkk.......
.......kwak.......
.......kaak.......
........kk........
....kkkkkkkkkk....
...kwwcccccccck...
..kwccccccccccsk..
..kckkkkkkkkkksk..
.kkckkkkkkkkkkskk.
.kwckkkkkkkkkksck.
.ksckkkkkkkkkkssk.
.kkcaaaccccaaaskk.
..kcsssccccssssk..
...kkkkkkkkkkkk...
....kttkkkkttk....
..kkkcckaakcckkk..
..kccsskaakssssk..
..kkkkkkkkkkkkkk..`,
  `
..kk..........kk..
..kck........kck..
..kwck......kcck..
..kcaakkkkkkaask..
..kckwwccccccksk..
..kwccccccccccsk..
.kccckkkkkkkkcssk.
.kcckkkkkkkkkkcsk.
.kckkkkkkkkkkkksk.
.kckkkkkkkkkkkksk.
.kckkkkkkkkkkkksk.
.kcaaccckkcccaask.
..kcccskwwkscssk..
...kkcssssssskk...
.....kkkkkkkk.....
....kcaakkaack....
...kccakswakcsk...
...kkkkkkkkkkkk...`,
  `
........kk........
.......kwak.......
........kk........
......kkkkkk......
....kkwwwwwckk....
...kwwwwwwwwcck...
..kwwwccccccwcck..
..kwckkkkkkkkcsk..
.kkwkkkkkkkkkkckk.
.kwckkkkkkkkkkcak.
.kcckkkkkkkkkksak.
.ksckkkkkkkkkkssk.
.kkwckkkkkkkkcskk.
..kcwwwccccccssk..
...kksssssssskk...
.....kkkkkkkk.....
....kcckaakcck....
....kkkkkkkkkk....`,
  `
...kkk......kkk...
..kwcck....kwcck..
..kcack....kcask..
..kcack....kcask..
..kcaskkkkkkcask..
...kskwwccccksk...
..kkcccaaaaccckk..
.kwwckkkkkkkkcwsk.
.kcckkkkkkkkkkcck.
.ksckkkkkkkkkkcsk.
.kkckkkkkkkkkkskk.
..kckkkkkkkkkksk..
..kcaackkkkcaask..
...kcskwkkwksck...
....kkkkkkkkkk....
..kkkcckaakcckkk..
..kcwsskaaksscck..
..kkkkkkkkkkkkkk..`,
  // Tanks
  `
....kk............
...kwak...........
...kaak...........
....kk............
..kkkkkkkkk.......
.kwcccccccsk..kkkk
.kcckkkkkkkckkcwck
.kckkkkkkkkcttsssk
.kckkkkkkkkckkkssk
.kckkkkkkkkck.kkkk
.kcsssssssssk.....
.kkkkkkkkkkkkkkk..
kwwcccccccccccaak.
kccsssssssssssssk.
.kkkkkkkkkkkkkkk..
.ktkttkttkttkttk..
.kttkttkttkttktk..
..kkkkkkkkkkkkk...`,
  `
...........kkkk...
...........kaaak..
...........kkkk...
...........kk.....
.....kkkkkkkk.....
....kwwcccccck....
...kwccccccccsk...
...kckkkkkkkksk...
.kkkckkkkkkkkskkk.
.kwkckkkkkkkkskwk.
.kckckkkkkkkkskck.
.kckcssssssssskck.
.ktkkkaakkkkaaksk.
.kckwccckttkcckck.
.ktkcssskttkssktk.
.kckkkkkkkkkkkkck.
.ktk..........ktk.
.kkk..........kkk.`,
  `
.......kkkk.......
......kwccsk......
......kkkkkk......
..kkkkkccssk......
.kwwcccsssskk.....
.kcckkkkkkkkkkkkk.
.kcskcwwwwwwwwcsk.
.kkkkscsssssssssk.
..kckkkkkkkkkkkk..
..kckkkkkkkksk....
..kckkkkkkkksk....
..kckkkkkkkksk....
.kkcssssssssskk...
kwcccaaccccaaccsk.
kkkkkkkkkkkkkkkkk.
.ktckktckktckktk..
.kttkkttkkttkktk..
..kkkkkkkkkkkkk...`,
  `
....kkkk..........
....kaaakk........
....kaaaak........
....kkkkkk........
...kkkkkkkkkkk....
..kwcccccccccck...
..kcaaaccccaaask..
..kckkkkkkkkkksk..
..kckkkkkkkkkksk..
..kckkkkkkkkkksk..
.kkckkkkkkkkkkskk.
kwckcccssssccckwck
kcckkkkkkkkkkkkcck
ktkkwaakttkaawkktk
kckkccccttcccckkck
ktkksssskksssskktk
kckkkkkkkkkkkkkkck
kkk............kkk`,
].map(pixels);

const eyes = [[5, 8], [5, 8], [5, 9], [5, 9], [3, 7], [5, 8], [4, 9], [5, 8]];
const faces = [
  ".ww..ww.\n.ww..ww.",
  ".ww.....\n.ww..ww.",
  ".a....a.\n..w..w..",
  "..w..w..\n.w....w.",
  ".w....w.\n.w....w.",
  "...ww...\n..waaw..",
].map(pixels);

// Background, paint, shade and contrasting trim.
const colors = [
  ["#c9eeff", "#4fa5ff", "#2865d4", "#ffd958"],
  ["#ffdfc9", "#ff864b", "#e24633", "#ffe47c"],
  ["#c0f6e1", "#34e5ae", "#159980", "#ffd551"],
  ["#e4dcff", "#ac8aff", "#7241d7", "#ffdf66"],
  ["#fff1b8", "#ffd843", "#f89225", "#fe545e"],
  ["#ffdae3", "#ff7c98", "#e44371", "#71f4e9"],
  ["#d1f6ff", "#31d8ed", "#1994cc", "#ff8f3d"],
  ["#e6f6b0", "#a2e934", "#66ad2c", "#ee7153"],
];

function hash(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  return (h ^ (h >>> 13)) >>> 0;
}

export default function PixelAvatar({ seed, size = 44 }: { seed: string; size?: number }) {
  const n = hash(seed);
  const shape = n % chassis.length;
  const tint = (n >>> 4) % colors.length;
  const expression = (n >>> 12) % faces.length;
  const flip = (n >>> 21) & 1;
  const [bg, c, s, a] = colors[tint];
  const palette: Record<string, string> = { c, s, a, k: "#151828", t: "#626680", w: "#fff" };
  const body = chassis[shape];
  const [x, y] = eyes[shape];
  const paint = ([key, d]: string[]) => <path key={key} fill={palette[key]} d={d} />;
  return (
    <svg aria-hidden="true" focusable="false" data-avatar={`${shape}-${tint}-${expression}-${flip}`}
      width={size} height={size} viewBox="0 0 22 22" style={{ display: "block", flexShrink: 0 }}>
      <rect width="22" height="22" rx="5" fill={bg} />
      <g shapeRendering="crispEdges" transform={flip ? "translate(20 2) scale(-1 1)" : "translate(2 2)"}>
        {body.map(paint)}
        <g transform={`translate(${x} ${y})`}>{faces[expression].map(paint)}</g>
      </g>
    </svg>
  );
}
