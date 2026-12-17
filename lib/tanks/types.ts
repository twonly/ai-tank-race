export const maxPlayers = 16;

/** JSON-compatible exchange types. The player's index never changes when spawns swap. */
export type RouteStyle = "shortest" | "fewTurns";
export type ShootStyle = "onSight" | "always";
export type SpeedStyle = "slow" | "normal" | "fast";
export type DodgeStyle = "off" | "brake" | "sidestep";
export type TargetStyle = "nearest" | "visible" | "leader";
export type TargetStability = "flexible" | "focused";
type MovementPreferences = {
  preferredGap?: number;
  pursuitMs?: number;
  roamRadius?: number;
};
export type Rule = MovementPreferences & {
  when: "blocked" | "visible" | "hidden" | "moving" | "stuck" | "danger" | "crowded" | "duel";
  route?: RouteStyle;
  shoot?: ShootStyle;
  speed?: SpeedStyle;
  dodge?: DodgeStyle;
  target?: TargetStyle;
};
export type Strategy = MovementPreferences & {
  format: "tokrace.tanks/2";
  route: RouteStyle;
  rerouteMs: number;
  shoot: ShootStyle;
  speed?: SpeedStyle;
  dodge?: DodgeStyle;
  target?: TargetStyle;
  targetStability?: TargetStability;
  fireIntervalMs?: number;
  rules?: Rule[];
};
export type Vehicle = [x: number, y: number, angle: number, alive: 0 | 1];
export type Dot = [x: number, y: number, owner: number, id: number];
export type Frame = [Vehicle[], Dot[]];
export type GameMode = "classic" | "frenzy";
export type Game = {
  /** Omitted on classic games and older replays. */
  mode?: GameMode;
  walls: [number, number, number, number][];
  frames: Frame[];
  winner: number | null;
  reason: "hit" | "self" | "double" | "timeout";
  shots: number[];
};
export type Tank = {
  id: string;
  name: string;
  version: number;
  bot: boolean;
  wins: number;
  draws: number;
  losses: number;
};
/** Public profile data is separate from the frozen participants in old replays. */
export type Profile = Tank & { author: string | null; avatar: string; linked?: boolean };
export type MatchSummary = {
  id: string;
  friendly?: true;
  party?: true;
  players: Tank[];
  seed: number;
  createdAt: string;
  results: (number | null)[];
};
export type Match = MatchSummary & { games: Game[] };
export type Mine = { tank: Tank; strategy: Strategy; matches: MatchSummary[] };
