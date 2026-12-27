"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { calculateCityCaptureImpact, calculateOccupationTick, calculateOccupationProductionFactor, calculateCapitalDefenseFactor } = require("../server/city-occupation");

test("city capture applies controlled displacement and prosperity damage", () => {
  assert.deepEqual(calculateCityCaptureImpact(1000, 70, false), {
    displacedPopulation: 50, remainingPopulation: 950, remainingProsperity: 55, nationalHappinessLoss: 0
  });
});

test("capital capture creates a larger national stability shock", () => {
  const impact = calculateCityCaptureImpact(200, 8, true);
  assert.equal(impact.displacedPopulation, 10);
  assert.equal(impact.remainingPopulation, 190);
  assert.equal(impact.remainingProsperity, 0);
  assert.equal(impact.nationalHappinessLoss, 12);
});

test("city capture impact never produces negative population or prosperity", () => {
  const impact = calculateCityCaptureImpact(0, 0, true);
  assert.equal(impact.remainingPopulation, 0);
  assert.equal(impact.remainingProsperity, 0);
});

test("garrisons reduce occupation unrest and weakly secured capitals are harder to stabilize", () => {
  const undefended = calculateOccupationTick({ unrest: 30, prosperity: 50, garrisonCount: 0, isCapital: false });
  const defended = calculateOccupationTick({ unrest: 30, prosperity: 50, garrisonCount: 15, isCapital: false });
  const capital = calculateOccupationTick({ unrest: 30, prosperity: 50, garrisonCount: 0, isCapital: true });
  assert.equal(undefended, 33);
  assert.equal(defended, 27);
  assert.equal(capital, 35);
});

test("occupation unrest reduces city growth and production without eliminating it", () => {
  assert.equal(calculateOccupationProductionFactor(0), 1);
  assert.equal(calculateOccupationProductionFactor(50), 0.6);
  assert.equal(calculateOccupationProductionFactor(100), 0.25);
});

test("a capital provides a fifteen percent defensive bonus", () => {
  assert.equal(calculateCapitalDefenseFactor(true), 1.15);
  assert.equal(calculateCapitalDefenseFactor(false), 1);
});
