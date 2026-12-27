"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { calculateCityCaptureImpact } = require("../server/city-occupation");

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
