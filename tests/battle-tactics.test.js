"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {calculateTacticFactors,calculateElevationCombatFactors,calculateBattleCasualties,shouldRetreatFromBattle,isSafeRetreatTerritory,evaluateBattleOutcome,calculateGarrisonCasualties}=require("../server/battle-tactics");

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

test("battle casualty resolver is deterministic with a supplied random source",()=>{
  const losses=calculateBattleCasualties({
    attackPower:100,defendPower:100,attackerQuantity:50,defenderQuantity:50,
    random:()=>0.5
  });
  assert.deepEqual(losses,{attackerLoss:1,defenderLoss:1});
});

test("defensive stances reduce ordinary losses but never tower damage",()=>{
  const base=calculateBattleCasualties({
    attackPower:100,defendPower:100,attackerQuantity:50,defenderQuantity:50,
    attackerCasualtyFactor:1,defenderCasualtyFactor:1,towerDamage:5,random:()=>0.5
  });
  const guarded=calculateBattleCasualties({
    attackPower:100,defendPower:100,attackerQuantity:50,defenderQuantity:50,
    attackerCasualtyFactor:0.8,defenderCasualtyFactor:0.8,towerDamage:5,random:()=>0.5
  });
  assert.equal(base.attackerLoss,6);
  assert.equal(guarded.attackerLoss,5);
  assert.ok(guarded.defenderLoss<=base.defenderLoss);
});

test("battle casualties are capped by the remaining unit counts",()=>{
  const losses=calculateBattleCasualties({
    attackPower:10000,defendPower:10000,attackerQuantity:2,defenderQuantity:3,
    towerDamage:100,random:()=>1
  });
  assert.deepEqual(losses,{attackerLoss:2,defenderLoss:2});
});

test("only surviving groups with broken morale are ordered to retreat",()=>{
  assert.equal(shouldRetreatFromBattle({quantity:12,morale:18}),true);
  assert.equal(shouldRetreatFromBattle({quantity:12,morale:0}),true);
  assert.equal(shouldRetreatFromBattle({quantity:12,morale:19}),false);
  assert.equal(shouldRetreatFromBattle({quantity:0,morale:0}),false);
});

test("retreat destination must be a different friendly territory",()=>{
  assert.equal(isSafeRetreatTerritory({territoryId:"friendly-2",battleTerritoryId:"battle-1"}),true);
  assert.equal(isSafeRetreatTerritory({territoryId:"battle-1",battleTerritoryId:"battle-1"}),false);
  assert.equal(isSafeRetreatTerritory({territoryId:null,battleTerritoryId:"battle-1"}),false);
});

test("battle ends in defender victory when the attacking force is eliminated",()=>{
  assert.deepEqual(evaluateBattleOutcome({attackerRemaining:0,defenderRemaining:10,garrisonRemaining:5}),{resolved:true,winner:"defender"});
});

test("battle ends in attacker victory only after defenders and garrisons are eliminated",()=>{
  assert.deepEqual(evaluateBattleOutcome({attackerRemaining:10,defenderRemaining:0,garrisonRemaining:0}),{resolved:true,winner:"attacker"});
  assert.deepEqual(evaluateBattleOutcome({attackerRemaining:10,defenderRemaining:0,garrisonRemaining:3}),{resolved:false,winner:null});
});

test("battle remains active while both sides retain fighting strength",()=>{
  assert.deepEqual(evaluateBattleOutcome({attackerRemaining:4,defenderRemaining:2,garrisonRemaining:0}),{resolved:false,winner:null});
});

test("building garrisons contribute to total defending garrison casualties",()=>{
  const losses=calculateGarrisonCasualties({
    fieldGarrisonCount:0,buildingGarrisonCount:8,
    attackPower:100,defendPower:100,random:()=>0.5
  });
  assert.equal(losses,1);
});

test("garrison casualties are capped by combined field and building garrisons",()=>{
  const losses=calculateGarrisonCasualties({
    fieldGarrisonCount:2,buildingGarrisonCount:3,
    attackPower:10000,defendPower:1,random:()=>1
  });
  assert.equal(losses,5);
});

test("verified elevation gives the higher attacker a power and casualty advantage",()=>{
  const factors=calculateElevationCombatFactors({attackerElevation:950,defenderElevation:700});
  assert.equal(factors.advantage,"attacker_high_ground");
  assert.equal(factors.attackerPowerFactor,1.15);
  assert.equal(factors.attackerCasualtyFactor,0.9);
  assert.equal(factors.defenderPowerFactor,1);
});

test("verified elevation gives the higher defender a defensive advantage",()=>{
  const factors=calculateElevationCombatFactors({attackerElevation:400,defenderElevation:620});
  assert.equal(factors.advantage,"defender_high_ground");
  assert.equal(factors.defenderPowerFactor,1.15);
  assert.equal(factors.defenderCasualtyFactor,0.9);
  assert.equal(factors.attackerPowerFactor,1);
});

test("small elevation differences and missing terrain data do not invent an advantage",()=>{
  assert.equal(calculateElevationCombatFactors({attackerElevation:500,defenderElevation:560}).advantage,"neutral");
  assert.equal(calculateElevationCombatFactors({attackerElevation:null,defenderElevation:900}).advantage,"neutral");
});
