"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {calculateTacticFactors}=require("../server/battle-tactics");

test("attack order increases attacker combat power",()=>{
  const result=calculateTacticFactors({attackerTactic:"attack"});
  assert.equal(result.attackerFactor,1.12);
});

test("charge, volley and bombard apply their unit ability multipliers",()=>{
  assert.equal(calculateTacticFactors({attackerSpecial:"charge"}).attackerFactor,1.5*1.12);
  assert.equal(calculateTacticFactors({attackerSpecial:"volley"}).attackerFactor,1.4*1.12);
  assert.equal(calculateTacticFactors({attackerSpecial:"bombard"}).attackerFactor,1.65*1.12);
});

test("brace strengthens the defender by 25 percent over the selected stance",()=>{
  const normal=calculateTacticFactors({defenderTactic:"defend"}).defenderFactor;
  const braced=calculateTacticFactors({defenderTactic:"defend",defenderSpecial:"brace"}).defenderFactor;
  assert.ok(braced>normal);
  assert.ok(Math.abs(braced/normal-1.25)<1e-12);
});

test("hold stance is more defensive than an unmodified attack stance",()=>{
  const hold=calculateTacticFactors({defenderTactic:"hold"}).defenderFactor;
  const attack=calculateTacticFactors({defenderTactic:"attack"}).defenderFactor;
  assert.ok(hold>attack);
});
