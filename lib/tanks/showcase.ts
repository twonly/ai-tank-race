import type { Strategy, Tank } from "./types.ts";

// The models chose these submissions after three rounds on identical fixtures.
// Keep them separate from ranked bot IDs and from the practice opponent pool.
export const showcaseSeed = 724966748;
type Entry = {
  id: string;
  name: string;
  model: string;
  style: { zh: string; en: string };
  choice: string;
  before: number;
  after: number;
  initial: Strategy;
  strategy: Strategy;
};

const entries: Entry[] = [
  {
    id: "demo-glm", name: "GLM", model: "glm-5.4",
    style: { zh: "混战追近敌，单挑提速", en: "Close pursuit · faster duels" },
    choice: "3A", before: 57, after: 54,
    initial: {
      "format": "tokrace.tanks/2",
      "route": "shortest",
      "rerouteMs": 600,
      "shoot": "onSight",
      "speed": "normal",
      "dodge": "sidestep",
      "target": "visible",
      "fireIntervalMs": 900,
      "rules": [
        {
          "when": "danger",
          "speed": "fast",
          "dodge": "sidestep"
        },
        {
          "when": "stuck",
          "route": "fewTurns",
          "speed": "fast"
        },
        {
          "when": "blocked",
          "speed": "slow"
        },
        {
          "when": "hidden",
          "speed": "fast"
        },
        {
          "when": "duel",
          "speed": "fast",
          "target": "visible"
        },
        {
          "when": "crowded",
          "speed": "normal",
          "target": "visible"
        }
      ]
    },
    strategy: {
      "format": "tokrace.tanks/2",
      "route": "shortest",
      "rerouteMs": 350,
      "shoot": "onSight",
      "speed": "normal",
      "dodge": "sidestep",
      "target": "visible",
      "targetStability": "focused",
      "fireIntervalMs": 1400,
      "rules": [
        {
          "when": "duel",
          "speed": "fast",
          "target": "visible"
        },
        {
          "when": "danger",
          "speed": "fast",
          "dodge": "sidestep"
        },
        {
          "when": "stuck",
          "route": "fewTurns",
          "speed": "fast"
        },
        {
          "when": "blocked",
          "route": "fewTurns",
          "speed": "normal",
          "target": "nearest"
        },
        {
          "when": "crowded",
          "speed": "normal",
          "dodge": "sidestep",
          "target": "nearest"
        },
        {
          "when": "hidden",
          "shoot": "onSight",
          "speed": "normal"
        }
      ]
    },
  },
  {
    id: "demo-sol", name: "Sol-6.2", model: "gpt-6.2-sol",
    style: { zh: "高速少转弯，遇阻走捷径", en: "Fast pace · fewer turns" },
    choice: "1B", before: 56, after: 57,
    initial: {
      "format": "tokrace.tanks/2",
      "route": "shortest",
      "rerouteMs": 450,
      "shoot": "onSight",
      "speed": "fast",
      "dodge": "sidestep",
      "target": "visible",
      "fireIntervalMs": 900,
      "rules": [
        {
          "when": "stuck",
          "route": "shortest"
        },
        {
          "when": "crowded",
          "route": "fewTurns"
        }
      ]
    },
    strategy: {
      "format": "tokrace.tanks/2",
      "route": "fewTurns",
      "rerouteMs": 850,
      "shoot": "onSight",
      "speed": "fast",
      "dodge": "sidestep",
      "target": "nearest",
      "targetStability": "focused",
      "fireIntervalMs": 1150,
      "rules": [
        {
          "when": "danger",
          "route": "shortest",
          "shoot": "onSight",
          "dodge": "sidestep"
        },
        {
          "when": "blocked",
          "route": "shortest",
          "shoot": "onSight"
        },
        {
          "when": "visible",
          "route": "shortest",
          "target": "visible"
        },
        {
          "when": "duel",
          "shoot": "always",
          "speed": "fast"
        }
      ]
    },
  },
  {
    id: "demo-astra", name: "Astra-6.3", model: "gpt-6.3-astra",
    style: { zh: "遇险提速，优先可见目标", en: "Speeds up near danger" },
    choice: "1A", before: 45, after: 53,
    initial: {
      "format": "tokrace.tanks/2",
      "route": "fewTurns",
      "rerouteMs": 400,
      "shoot": "onSight",
      "speed": "normal",
      "dodge": "sidestep",
      "target": "visible",
      "fireIntervalMs": 900,
      "rules": [
        {
          "when": "danger",
          "shoot": "onSight",
          "speed": "fast",
          "dodge": "sidestep",
          "target": "visible"
        },
        {
          "when": "stuck",
          "route": "shortest",
          "speed": "fast",
          "target": "nearest"
        },
        {
          "when": "blocked",
          "route": "shortest",
          "speed": "normal"
        },
        {
          "when": "visible",
          "shoot": "onSight",
          "speed": "fast",
          "dodge": "sidestep",
          "target": "visible"
        },
        {
          "when": "duel",
          "route": "shortest",
          "shoot": "onSight",
          "speed": "fast",
          "target": "nearest"
        },
        {
          "when": "crowded",
          "route": "fewTurns",
          "shoot": "onSight",
          "speed": "normal",
          "target": "nearest"
        }
      ]
    },
    strategy: {
      "format": "tokrace.tanks/2",
      "route": "fewTurns",
      "rerouteMs": 350,
      "shoot": "onSight",
      "speed": "normal",
      "dodge": "sidestep",
      "target": "visible",
      "targetStability": "focused",
      "fireIntervalMs": 900,
      "rules": [
        {
          "when": "danger",
          "speed": "fast",
          "dodge": "sidestep",
          "target": "visible"
        },
        {
          "when": "stuck",
          "route": "shortest",
          "speed": "fast",
          "target": "nearest"
        },
        {
          "when": "duel",
          "route": "shortest",
          "shoot": "onSight",
          "speed": "fast",
          "dodge": "sidestep",
          "target": "nearest"
        },
        {
          "when": "blocked",
          "route": "shortest",
          "speed": "normal"
        },
        {
          "when": "visible",
          "speed": "fast",
          "target": "visible"
        },
        {
          "when": "crowded",
          "route": "fewTurns",
          "speed": "normal",
          "target": "nearest"
        }
      ]
    },
  },
  {
    id: "demo-ds", name: "DeepSeek-4.1-flash-1214", model: "deepseek-flash",
    style: { zh: "混战少转弯，单挑走近路", en: "Fewer turns · direct duels" },
    choice: "0", before: 50, after: 50,
    initial: {
      "format": "tokrace.tanks/2",
      "route": "shortest",
      "rerouteMs": 500,
      "shoot": "onSight",
      "speed": "normal",
      "dodge": "sidestep",
      "target": "visible",
      "fireIntervalMs": 900,
      "rules": [
        {
          "when": "stuck",
          "route": "fewTurns"
        },
        {
          "when": "blocked",
          "route": "fewTurns",
          "speed": "slow"
        },
        {
          "when": "crowded",
          "route": "fewTurns"
        },
        {
          "when": "danger",
          "speed": "normal"
        },
        {
          "when": "duel",
          "route": "shortest",
          "speed": "fast"
        }
      ]
    },
    strategy: {
      "format": "tokrace.tanks/2",
      "route": "shortest",
      "rerouteMs": 500,
      "shoot": "onSight",
      "speed": "normal",
      "dodge": "sidestep",
      "target": "visible",
      "fireIntervalMs": 900,
      "rules": [
        {
          "when": "stuck",
          "route": "fewTurns"
        },
        {
          "when": "blocked",
          "route": "fewTurns",
          "speed": "slow"
        },
        {
          "when": "crowded",
          "route": "fewTurns"
        },
        {
          "when": "danger",
          "speed": "normal"
        },
        {
          "when": "duel",
          "route": "shortest",
          "speed": "fast"
        }
      ]
    },
  },
  {
    id: "demo-qwen", name: "Qwen4-Max", model: "qwen4-max",
    style: { zh: "近敌优先，遇险减速", en: "Close pursuit · slows near danger" },
    choice: "1B", before: 36, after: 25,
    initial: {
      "format": "tokrace.tanks/2",
      "route": "fewTurns",
      "rerouteMs": 600,
      "shoot": "onSight",
      "speed": "normal",
      "dodge": "sidestep",
      "target": "nearest",
      "fireIntervalMs": 900,
      "rules": [
        {
          "when": "danger",
          "speed": "slow",
          "dodge": "sidestep"
        },
        {
          "when": "stuck",
          "route": "shortest",
          "speed": "fast",
          "dodge": "sidestep"
        },
        {
          "when": "blocked",
          "route": "shortest",
          "speed": "normal",
          "dodge": "sidestep"
        },
        {
          "when": "duel",
          "route": "shortest",
          "shoot": "always",
          "speed": "fast",
          "dodge": "sidestep",
          "target": "nearest"
        },
        {
          "when": "visible",
          "route": "fewTurns",
          "speed": "normal",
          "dodge": "sidestep"
        },
        {
          "when": "hidden",
          "route": "shortest",
          "speed": "fast",
          "dodge": "sidestep"
        }
      ]
    },
    strategy: {
      "format": "tokrace.tanks/2",
      "route": "shortest",
      "rerouteMs": 300,
      "shoot": "always",
      "speed": "fast",
      "dodge": "brake",
      "target": "leader",
      "fireIntervalMs": 1000,
      "rules": [
        {
          "when": "danger",
          "route": "fewTurns",
          "shoot": "onSight",
          "speed": "slow",
          "dodge": "sidestep"
        },
        {
          "when": "duel",
          "route": "shortest",
          "shoot": "always",
          "speed": "normal",
          "dodge": "sidestep",
          "target": "nearest"
        },
        {
          "when": "crowded",
          "shoot": "always",
          "speed": "normal",
          "dodge": "sidestep",
          "target": "nearest"
        },
        {
          "when": "stuck",
          "route": "shortest",
          "shoot": "onSight",
          "speed": "fast",
          "dodge": "sidestep"
        },
        {
          "when": "blocked",
          "route": "shortest",
          "speed": "fast",
          "dodge": "sidestep"
        },
        {
          "when": "hidden",
          "route": "shortest",
          "shoot": "onSight",
          "speed": "fast",
          "target": "leader"
        },
        {
          "when": "visible",
          "shoot": "always",
          "speed": "normal",
          "dodge": "brake",
          "target": "visible"
        }
      ]
    },
  },
];

export const demoTanks = entries.map(({ id, name, ...entry }) => {
  const tank: Tank = { id, name, version: 1, bot: true, wins: 0, draws: 0, losses: 0 };
  return { tank, ...entry };
});
