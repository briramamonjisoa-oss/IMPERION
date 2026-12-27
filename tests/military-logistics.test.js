"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { getConvoyResource, calculateCombatLogistics } = require("../server/military-logistics");

test("military convoys map food, ammunition and fuel to the correct national resources", () => {
  assert.deepEqual(getConvoyResource("food"), { stock: "food", economy: "food" });
  assert.deepEqual(getConvoyResource("ammunition"), { stock: "ammunition", economy: "iron" });
  assert.deepEqual(getConvoyResource("fuel"), { stock: "fuel", economy: "oil" });
  assert.equal(getConvoyResource("gold"), null);
});

test("infantry does not consume ammunition or fuel stockpiles", () => {
  const result = calculateCombatLogistics("infantry", 100, 0, 0);
  assert.equal(result.supplied, true);
  assert.equal(result.combatFactor, 1);
  assert.equal(result.ammunitionRequired, 0);
  assert.equal(result.fuelRequired, 0);
});

test("archers and firearms consume ammunition and lose effectiveness when stockpiles are empty", () => {
  const supplied = calculateCombatLogistics("archer", 100, 10, 0);
  const empty = calculateCombatLogistics("musket", 100, 0, 0);
  assert.equal(supplied.supplied, true);
  assert.equal(supplied.ammunitionConsumed, 10);
  assert.equal(empty.supplied, false);
  assert.equal(empty.combatFactor, 0.6);
});

test("tanks require both ammunition and fuel and suffer compounded shortages", () => {
  const supplied = calculateCombatLogistics("tank", 50, 5, 10);
  const empty = calculateCombatLogistics("tank", 50, 0, 0);
  assert.equal(supplied.combatFactor, 1);
  assert.equal(supplied.ammunitionConsumed, 5);
  assert.equal(supplied.fuelConsumed, 10);
  assert.equal(empty.combatFactor, 0.39);
  assert.equal(empty.supplied, false);
});

test("logistics requirements and consumption are bounded integers", () => {
  const result = calculateCombatLogistics("artillery", 13, 1, 1);
  assert.equal(result.ammunitionRequired, 2);
  assert.equal(result.fuelRequired, 3);
  assert.equal(result.ammunitionConsumed, 1);
  assert.equal(result.fuelConsumed, 1);
  assert.ok(result.combatFactor >= 0.39 && result.combatFactor <= 1);
});
