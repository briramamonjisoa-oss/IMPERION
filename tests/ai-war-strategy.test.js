"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DEFENSE_POWER, calculateTerritoryDefenseScore, scoreAIAttackTarget } = require("../server/ai-war-strategy");

test("all implemented fortifications contribute to AI target defense scoring", () => {
  const buildings = Object.entries(DEFENSE_POWER).map(([building_type]) => ({ building_type, durability: 100 }));
  assert.equal(calculateTerritoryDefenseScore([], buildings),
    Object.values(DEFENSE_POWER).reduce((sum, value) => sum + value, 0));
});

test("garrison strength and remaining building durability affect defense score", () => {
  assert.equal(calculateTerritoryDefenseScore(
    [{ unit_type: "infantry", quantity: 10 }, { unit_type: "archer", quantity: 5 }],
    [{ building_type: "bastion", durability: 50 }]
  ), 50 + 20 + 32.5);
});

test("AI favors a capital but penalizes heavily defended targets", () => {
  const nearbyCapital = scoreAIAttackTarget({ distance: 5, defenseScore: 0, isCapital: true });
  const defendedProvince = scoreAIAttackTarget({ distance: 5, defenseScore: 100, isCapital: false });
  assert.equal(nearbyCapital, 1);
  assert.equal(defendedProvince, 17);
});
