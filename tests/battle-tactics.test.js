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

test("defend and hold stances reduce casualties suffered by the selected side",()=>{
  const attack=calculateTacticFactors({attackerTactic:"attack",defenderTactic:"attack"});
  const defend=calculateTacticFactors({attackerTactic:"defend",defenderTactic:"defend"});
  const hold=calculateTacticFactors({attackerTactic:"hold",defenderTactic:"hold"});
  assert.equal(defend.attackerCasualtyFactor,0.8);
  assert.equal(defend.defenderCasualtyFactor,0.8);
  assert.equal(hold.attackerCasualtyFactor,0.9);
  assert.equal(hold.defenderCasualtyFactor,0.9);
  assert.equal(attack.attackerCasualtyFactor,1);
  assert.equal(attack.defenderCasualtyFactor,1);
});
