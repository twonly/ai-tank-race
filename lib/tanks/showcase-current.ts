// Frozen model selections. The first-season submissions remain in showcase.ts.
// The comparison changes one strategy at a time, followed by separate lineup games.
import { demoTanks } from "./showcase.ts";
import type { Strategy } from "./types.ts";

export const trainingMap = 1134256644;
export const showcaseMap = 559334368;
export const selectionMaps = [1227418112, 296318363, 1645629634, 230726668, 462730947, 422489491, 73174545, 478735089, 1977819525, 61452338, 1074826252, 129556236, 576434487, 1927636149, 2056299321, 1968399987, 1827220312, 2064764090, 1090832782, 1116214099, 1772611563, 1452469660, 399544978, 1433241649, 1774778447, 1731680223, 630001813, 1007096090, 354540137, 274787506, 863277218, 779613283, 1953614707, 2060813514, 977569810, 365917194, 2018797008, 1122124482, 1640340192, 387552860, 924734080, 1387794975, 2064004194, 1647872678, 631945257, 1708832111, 1472399744, 30337967, 1946230618, 1836042542, 2113314804, 2113813988, 1530871398, 17047574, 624688079, 2092695180, 1021481984, 125119466, 1835594235, 1699200850, 379009275, 1950148872, 404451966, 249848175, 1457454938, 163604014, 1411714400, 109117296, 1408104951, 1657254301, 1585345036, 906188199, 414880530, 1651969725, 8891675, 879248513, 918147941, 1376717977, 197941325, 1073387038, 1856281722, 410257900, 380544801, 606538886, 1188670934, 1855687519, 1476988449, 1070159004, 1052585194, 2135961245, 1432563975, 1810679075, 234881662, 2010684574, 176800863, 1328912682, 850648939, 280256130, 2114798306, 831846285];
type Label = {zh: string; en: string};
type Selection = {
  code: string; name: string; model: string; choice: string; exhibit: string;
  adopted: boolean; before4: number; after4: number; before5: number; after5: number;
  liveWins: number; exhibitWins: number; style: Label; trialStyle: Label; trial: Strategy;
};

export const movementTrials: Selection[] = [
  {
    "code": "glm",
    "name": "GLM",
    "model": "glm-5.4",
    "choice": "3A",
    "exhibit": "3A",
    "adopted": true,
    "before4": 53,
    "after4": 59,
    "before5": 128,
    "after5": 133,
    "liveWins": 125,
    "exhibitWins": 152,
    "style": {
      "zh": "游走猎手",
      "en": "Roaming hunter"
    },
    "trialStyle": {
      "zh": "游走猎手",
      "en": "Roaming hunter"
    },
    "trial": {
      "format": "tokrace.tanks/2",
      "route": "shortest",
      "rerouteMs": 300,
      "shoot": "onSight",
      "speed": "normal",
      "dodge": "sidestep",
      "target": "visible",
      "pursuitMs": 800,
      "targetStability": "focused",
      "fireIntervalMs": 1500,
      "rules": [
        {
          "when": "duel",
          "speed": "fast",
          "target": "visible"
        },
        {
          "when": "danger",
          "speed": "fast",
          "dodge": "sidestep",
          "preferredGap": 3
        },
        {
          "when": "hidden",
          "speed": "normal",
          "pursuitMs": 800,
          "roamRadius": 8
        },
        {
          "when": "crowded",
          "speed": "normal",
          "dodge": "sidestep",
          "target": "nearest"
        },
        {
          "when": "blocked",
          "route": "fewTurns",
          "speed": "normal",
          "target": "nearest"
        },
        {
          "when": "stuck",
          "route": "fewTurns",
          "speed": "fast"
        }
      ]
    }
  },
  {
    "code": "sol",
    "name": "Sol-6.2",
    "model": "gpt-6.2-sol",
    "choice": "2A",
    "exhibit": "2A",
    "adopted": false,
    "before4": 52,
    "after4": 49,
    "before5": 145,
    "after5": 108,
    "liveWins": 123,
    "exhibitWins": 111,
    "style": {
      "zh": "灵活追击",
      "en": "Flexible chase"
    },
    "trialStyle": {
      "zh": "灵活追击",
      "en": "Flexible chase"
    },
    "trial": {
      "format": "tokrace.tanks/2",
      "route": "fewTurns",
      "rerouteMs": 850,
      "shoot": "onSight",
      "speed": "fast",
      "dodge": "sidestep",
      "target": "nearest",
      "targetStability": "focused",
      "fireIntervalMs": 1050,
      "rules": [
        {
          "when": "danger",
          "route": "shortest",
          "dodge": "sidestep"
        },
        {
          "when": "stuck",
          "route": "shortest"
        },
        {
          "when": "blocked",
          "route": "shortest"
        },
        {
          "when": "duel",
          "route": "shortest",
          "target": "visible",
          "preferredGap": 1,
          "pursuitMs": 2400
        },
        {
          "when": "visible",
          "route": "shortest",
          "target": "visible"
        },
        {
          "when": "moving",
          "roamRadius": 8
        }
      ]
    }
  },
  {
    "code": "astra",
    "name": "Astra-6.3",
    "model": "gpt-6.3-astra",
    "choice": "0",
    "exhibit": "3A",
    "adopted": false,
    "before4": 57,
    "after4": 57,
    "before5": 122,
    "after5": 121,
    "liveWins": 134,
    "exhibitWins": 146,
    "style": {
      "zh": "稳中带狠",
      "en": "Steady tempo"
    },
    "trialStyle": {
      "zh": "主动游走",
      "en": "On the move"
    },
    "trial": {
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
          "target": "nearest",
          "pursuitMs": 1450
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
    }
  },
  {
    "code": "ds",
    "name": "DeepSeek-4.1-flash-1214",
    "model": "deepseek-flash",
    "choice": "0",
    "exhibit": "3A",
    "adopted": false,
    "before4": 49,
    "after4": 22,
    "before5": 82,
    "after5": 39,
    "liveWins": 86,
    "exhibitWins": 50,
    "style": {
      "zh": "稳健游击",
      "en": "Steady roaming"
    },
    "trialStyle": {
      "zh": "机动逼近型",
      "en": "Close the gap"
    },
    "trial": {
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
          "speed": "normal",
          "dodge": "sidestep",
          "preferredGap": 3
        },
        {
          "when": "duel",
          "route": "shortest",
          "speed": "fast",
          "preferredGap": 2.5
        },
        {
          "when": "hidden",
          "speed": "normal",
          "pursuitMs": 700,
          "roamRadius": 7
        }
      ]
    }
  },
  {
    "code": "qwen",
    "name": "Qwen4-Max",
    "model": "qwen4-max",
    "choice": "3B",
    "exhibit": "3B",
    "adopted": true,
    "before4": 28,
    "after4": 34,
    "before5": 19,
    "after5": 32,
    "liveWins": 29,
    "exhibitWins": 37,
    "style": {
      "zh": "疾行猎手",
      "en": "Fast pursuit"
    },
    "trialStyle": {
      "zh": "疾行猎手",
      "en": "Fast pursuit"
    },
    "trial": {
      "format": "tokrace.tanks/2",
      "route": "shortest",
      "rerouteMs": 1200,
      "shoot": "onSight",
      "speed": "fast",
      "dodge": "sidestep",
      "target": "leader",
      "preferredGap": 2,
      "pursuitMs": 2500,
      "roamRadius": 8,
      "fireIntervalMs": 900,
      "rules": [
        {
          "when": "danger",
          "route": "fewTurns",
          "shoot": "onSight",
          "speed": "slow",
          "dodge": "sidestep",
          "preferredGap": 3,
          "pursuitMs": 1000
        },
        {
          "when": "stuck",
          "route": "shortest",
          "shoot": "onSight",
          "speed": "fast",
          "dodge": "sidestep",
          "pursuitMs": 0,
          "roamRadius": 8
        },
        {
          "when": "blocked",
          "route": "shortest",
          "shoot": "onSight",
          "speed": "fast",
          "dodge": "sidestep",
          "pursuitMs": 0,
          "roamRadius": 8
        },
        {
          "when": "duel",
          "route": "shortest",
          "shoot": "always",
          "speed": "fast",
          "dodge": "sidestep",
          "target": "nearest",
          "preferredGap": 1,
          "pursuitMs": 3000
        },
        {
          "when": "hidden",
          "route": "shortest",
          "shoot": "onSight",
          "speed": "fast",
          "dodge": "sidestep",
          "target": "leader",
          "pursuitMs": 2500,
          "roamRadius": 8
        },
        {
          "when": "moving",
          "route": "shortest",
          "shoot": "onSight",
          "speed": "fast",
          "dodge": "sidestep",
          "target": "leader",
          "preferredGap": 2,
          "pursuitMs": 2500,
          "roamRadius": 8
        }
      ]
    }
  }
];

// The launch lineup only includes changes selected by both the model and the holdout check.
export const liveTanks = demoTanks.map((entry, i) => {
  const result = movementTrials[i];
  return {
    tank: entry.tank, model: entry.model,
    strategy: result.adopted ? result.trial : entry.strategy,
    style: result.adopted || result.choice === "0" ? result.style : entry.style,
  };
});

export const tryouts = demoTanks.map((entry, i) => ({
  tank: entry.tank, model: entry.model,
  strategy: movementTrials[i].trial, style: movementTrials[i].trialStyle,
}));

// Additional playable model contestant added after the frozen 5-model study.
export const geminiNeonTank: {
  tank: (typeof demoTanks)[number]["tank"];
  model: string;
  strategy: Strategy;
  style: Label;
} = {
  tank: { id: "demo-gemini-neon", name: "Gemini 4 Neon", version: 1, bot: true, wins: 0, draws: 0, losses: 0 },
  model: "gemini-4-neon",
  strategy: {
    format: "tokrace.tanks/2",
    route: "fewTurns",
    rerouteMs: 1200,
    shoot: "onSight",
    speed: "normal",
    dodge: "sidestep",
    target: "visible",
    fireIntervalMs: 1100,
    rules: [
      { when: "danger", speed: "fast", dodge: "sidestep" },
      { when: "duel", speed: "fast", route: "shortest", target: "visible" },
    ],
  },
  style: { zh: "疾闪收割者", en: "Sidestep finisher" },
};

export const contestantTanks = [...liveTanks, geminiNeonTank];
