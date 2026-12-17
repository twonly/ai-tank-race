import assert from "node:assert/strict";
import { test } from "node:test";
import { demoTanks } from "../lib/tanks/showcase.ts";
import { movementTrials, selectionMaps, trainingMap, liveTanks, tryouts } from "../lib/tanks/showcase-current.ts";
import { parseStrategy } from "../lib/tanks/strategy.ts";
import { trainStrategy } from "../lib/tanks/training.ts";
import { simulateScores } from "../lib/tanks/engine.ts";
import { styleSample } from "../app/[lang]/tanks/styleSample.ts";

test("movement rerun keeps voluntary picks separate from the displayed trials", () => {
  assert.equal(new Set(selectionMaps).size, 100);
  assert.deepEqual(movementTrials.map(r=>r.choice), ["3A","2A","0","0","3B"]);
  assert.deepEqual(movementTrials.filter(r=>r.adopted).map(r=>r.code), ["glm","qwen"]);
  for (const [i,r] of movementTrials.entries()) {
    assert.equal(r.name,demoTanks[i].tank.name);
    assert.equal(r.model,demoTanks[i].model);
    assert.deepEqual(parseStrategy(JSON.stringify(r.trial)),r.trial);
    assert.equal(r.adopted, r.choice!=="0" && r.after5>r.before5 && r.after4>=r.before4-6);
    assert.equal(tryouts[i].strategy,r.trial);
    assert.equal(liveTanks[i].strategy,r.adopted?r.trial:demoTanks[i].strategy);
    for (const [data,n] of [[styleSample.models,r.liveWins],[styleSample.experiment,r.exhibitWins]]) {
      assert.equal(data.rows[i].id,demoTanks[i].tank.id);
      assert.equal(data.rows[i].wins,n);
      assert.equal(data.count,500);
    }
  }
});

test("the paired study rotates starts against four frozen opponents and matches both score columns", () => {
  const originals=demoTanks.map(d=>d.strategy);
  const allScores=plans=>selectionMaps.flatMap(seed=>simulateScores(plans,seed));
  const old=allScores(originals);
  for (const [i,r] of movementTrials.entries()) {
    const four=trainStrategy({strategy:originals[i],candidate:r.trial,players:4,seed:trainingMap,fixedRoster:true});
    assert.deepEqual([four.comparison.before.wins,four.comparison.after.wins],[r.before4,r.after4]);
    assert.equal(old.filter(w=>w===i).length,r.before5);
    assert.equal(allScores(originals.with(i,r.trial)).filter(w=>w===i).length,r.after5);
  }
});
