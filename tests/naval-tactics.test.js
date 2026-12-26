const test = require("node:test");
const assert = require("node:assert/strict");
const { getNavalStanceFactors, calculateNavalCasualties, resolveNavalBattleOutcome } = require("../server/naval-tactics");

test("unknown naval stance safely falls back to balanced", () => {
  assert.deepEqual(getNavalStanceFactors("unknown"), { attack: 1, defense: 1 });
});

test("aggressive stance increases attack and reduces defense", () => {
  assert.deepEqual(getNavalStanceFactors("aggressive"), { attack: 1.25, defense: 0.8 });
});

test("defensive stance reduces losses suffered by the defending fleet", () => {
  const balanced = calculateNavalCasualties(100, 100, "balanced", "balanced", () => 0.99);
  const defended = calculateNavalCasualties(100, 100, "balanced", "defensive", () => 0.99);
  assert.ok(defended.defenderLoss < balanced.defenderLoss);
});

test("defensive stance also protects an attacking fleet when selected by its commander", () => {
  const balanced = calculateNavalCasualties(100, 100, "balanced", "balanced", () => 0.99);
  const defended = calculateNavalCasualties(100, 100, "defensive", "balanced", () => 0.99);
  assert.ok(defended.attackerLoss < balanced.attackerLoss);
});

test("naval battle outcome identifies a surviving fleet or a draw", () => {
  assert.equal(resolveNavalBattleOutcome(true, true), null);
  assert.equal(resolveNavalBattleOutcome(true, false), "attacker");
  assert.equal(resolveNavalBattleOutcome(false, true), "defender");
  assert.equal(resolveNavalBattleOutcome(false, false), "draw");
});

test("evasive stance trades attack power for stronger protection", () => {
  const evasive = getNavalStanceFactors("evasive");
  assert.ok(evasive.defense > 1);
  assert.ok(evasive.attack < 1);
});

test("casualties are non-negative integers", () => {
  const result = calculateNavalCasualties(10, 20, "aggressive", "defensive", () => 0.5);
  assert.ok(Number.isInteger(result.attackerLoss));
  assert.ok(Number.isInteger(result.defenderLoss));
  assert.ok(result.attackerLoss >= 0 && result.defenderLoss >= 0);
});
