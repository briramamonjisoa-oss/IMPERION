"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { calculateMilitarySupply, calculateSupplyMorale, FOOD_PER_HUNDRED_SOLDIERS_PER_MINUTE } = require("../server/military-supply");

test("army supply scales food consumption with troop count and elapsed time", () => {
  assert.equal(FOOD_PER_HUNDRED_SOLDIERS_PER_MINUTE, 1);
  assert.deepEqual(calculateMilitarySupply(100, 10, 1), { requiredFood: 1, consumedFood: 1, coverage: 1, supplied: true, foodRemainder: 0, efficiency: 0 });
  assert.equal(calculateMilitarySupply(250, 10, 2).requiredFood, 5);
  assert.equal(calculateMilitarySupply(250, 10, 2).consumedFood, 5);
  assert.equal(calculateMilitarySupply(1, 10, 1).requiredFood, 0);
  assert.equal(calculateMilitarySupply(1, 10, 1).foodRemainder, 0.01);
  assert.equal(calculateMilitarySupply(1, 10, 100).requiredFood, 1);
});

test("insufficient food is rationed and reported as a supply shortage", () => {
  const result = calculateMilitarySupply(500, 2, 1);
  assert.equal(result.requiredFood, 5);
  assert.equal(result.consumedFood, 2);
  assert.equal(result.coverage, 0.4);
  assert.equal(result.supplied, false);
});

test("supply restores morale and shortages reduce it without going out of bounds", () => {
  assert.equal(calculateSupplyMorale(70, 1), 71);
  assert.equal(calculateSupplyMorale(70, 0.4), 68);
  assert.equal(calculateSupplyMorale(1, 0), 0);
  assert.equal(calculateSupplyMorale(100, 1), 100);
});

test("empty armies do not consume food", () => {
  assert.deepEqual(calculateMilitarySupply(0, 0, 5), { requiredFood: 0, consumedFood: 0, coverage: 1, supplied: true, foodRemainder: 0, efficiency: 0 });
});

test("military depots reduce food demand up to a 30 percent cap", () => {
  const ordinary = calculateMilitarySupply(1000, 100, 1, 0, 0);
  const depot = calculateMilitarySupply(1000, 100, 1, 0, 0.1);
  const capped = calculateMilitarySupply(1000, 100, 1, 0, 0.9);
  assert.equal(ordinary.requiredFood, 10);
  assert.equal(depot.requiredFood, 9);
  assert.equal(capped.requiredFood, 7);
  assert.equal(capped.efficiency, 0.3);
});
