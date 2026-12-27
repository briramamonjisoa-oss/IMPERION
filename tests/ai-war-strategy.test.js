"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  calculateTerritoryDefenseScore,
  scoreAIAttackTarget,
  shouldCommitToEnemy,
  selectAISiegeAssault,
  selectAIBattleReinforcement,
  calculateOccupationGarrison
} = require("../server/ai-war-strategy");

test("territory defense score includes all fortification types", () => {
  const buildings = [
    { type: "palisade", durability: 100 },
    { type: "stone_wall", durability: 100 },
    { type: "watchtower", durability: 100 },
    { type: "fortress", durability: 100 },
    { type: "gatehouse", durability: 100 },
    { type: "curtain_wall", durability: 100 },
    { type: "bastion", durability: 100 }
  ];
  assert.equal(calculateTerritoryDefenseScore([], buildings), 315);
});

test("territory defense score combines garrison strength and building durability", () => {
  const score = calculateTerritoryDefenseScore(
    [{ unit_type: "infantry", quantity: 10 }, { unit_type: "cavalry", quantity: 2 }],
    [{ type: "fortress", durability: 50 }]
  );
  assert.equal(score, 50 + 14 + 40);
});

test("AI target scoring favors capitals but avoids heavily defended provinces", () => {
  const capital = scoreAIAttackTarget({ distance: 10, defenseScore: 20, isCapital: true });
  const defended = scoreAIAttackTarget({ distance: 10, defenseScore: 80, isCapital: false });
  assert.equal(capital, 8.4);
  assert.equal(defended, 19.6);
});

test("AI coordinates enough groups against a stronger enemy without excessive overcommitment", () => {
  assert.equal(shouldCommitToEnemy(0, 100), true);
  assert.equal(shouldCommitToEnemy(100, 100), true);
  assert.equal(shouldCommitToEnemy(124, 100), true);
  assert.equal(shouldCommitToEnemy(125, 100), false);
  assert.equal(shouldCommitToEnemy(0, 0), false);
});

test("AI chooses siege breach or infantry ladders only against intact fortifications", () => {
  const walls = [{ building_type: "stone_wall", durability: 100 }];
  assert.equal(selectAISiegeAssault("siege", walls), "breach");
  assert.equal(selectAISiegeAssault("trebuchet", walls), "breach");
  assert.equal(selectAISiegeAssault("infantry", walls), "ladder");
  assert.equal(selectAISiegeAssault("archer", walls), null);
  assert.equal(selectAISiegeAssault("siege", [{ type: "fortress", durability: 0 }]), null);
  assert.equal(selectAISiegeAssault("siege", []), null);
});


test("AI reinforces a battle with the nearest free group of the same unit type", () => {
  const engaged = { id: "front", unit_type: "infantry", x: 10, y: 10 };
  const selected = selectAIBattleReinforcement(engaged, [
    { id: "far", unit_type: "infantry", quantity: 8, x: 20, y: 20 },
    { id: "near", unit_type: "infantry", quantity: 3, x: 11, y: 10 },
    { id: "archers", unit_type: "archer", quantity: 5, x: 10.1, y: 10 }
  ]);
  assert.equal(selected.id, "near");
});

test("AI does not select distant or incompatible battle reinforcements", () => {
  const engaged = { id: "front", unit_type: "siege", x: 0, y: 0 };
  assert.equal(selectAIBattleReinforcement(engaged, [
    { id: "infantry", unit_type: "infantry", quantity: 10, x: 0.1, y: 0.1 },
    { id: "distant", unit_type: "siege", quantity: 1, x: 4, y: 4 }
  ]), null);
  assert.equal(selectAIBattleReinforcement(null, []), null);
});

test("AI strategic strength includes units from later military eras", () => {
  const { UNIT_POWER, calculateTerritoryDefenseScore } = require("../server/ai-war-strategy");
  assert.equal(UNIT_POWER.knight, 10);
  assert.equal(UNIT_POWER.trebuchet, 12);
  assert.equal(UNIT_POWER.musket, 8);
  assert.equal(UNIT_POWER.tank, 16);
  assert.equal(calculateTerritoryDefenseScore([
    { unit_type: "knight", quantity: 2 },
    { unit_type: "tank", quantity: 1 }
  ]), 36);
});


test("AI campaign scoring prioritizes strategic infrastructure without ignoring distance and defense", () => {
  const ordinary = scoreAIAttackTarget({ distance: 8, defenseScore: 20 });
  const strategic = scoreAIAttackTarget({ distance: 10, defenseScore: 20, strategicValue: 6 });
  const fortified = scoreAIAttackTarget({ distance: 8, defenseScore: 80, strategicValue: 0 });
  assert.equal(ordinary, 10.4);
  assert.equal(strategic, 6.4);
  assert.ok(fortified > ordinary);
});

test("artillery contributes to strategic army and garrison strength", () => {
  const { UNIT_POWER } = require("../server/ai-war-strategy");
  assert.equal(UNIT_POWER.artillery, 14);
  assert.equal(calculateTerritoryDefenseScore([
    { unit_type: "artillery", quantity: 2 }
  ]), 28);
});


test("AI occupation garrison secures a captured province without stripping the field army", () => {
  assert.equal(calculateOccupationGarrison(20, 0, 8), 3);
  assert.equal(calculateOccupationGarrison(20, 6, 8), 2);
  assert.equal(calculateOccupationGarrison(4, 0, 8), 0);
  assert.equal(calculateOccupationGarrison(100, 0, 8), 8);
  assert.equal(calculateOccupationGarrison(100, 8, 8), 0);
});
