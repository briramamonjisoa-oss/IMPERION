"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  calculateTerritoryDefenseScore,
  scoreAIAttackTarget,
  shouldCommitToEnemy,
  selectAISiegeAssault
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
  assert.equal(selectAISiegeAssault("infantry", walls), "ladder");
  assert.equal(selectAISiegeAssault("archer", walls), null);
  assert.equal(selectAISiegeAssault("siege", [{ type: "fortress", durability: 0 }]), null);
  assert.equal(selectAISiegeAssault("siege", []), null);
});
