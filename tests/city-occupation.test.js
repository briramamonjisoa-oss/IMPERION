"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { calculateCityCaptureImpact, calculateOccupationTick, calculateOccupationGrowthFactor, calculateCapitalDefenseFactor, resolveOccupationUprising, getOccupationAutonomyStatus, calculateAutonomyUnrestRelief } = require("../server/city-occupation");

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
  assert.equal(calculateOccupationGrowthFactor(0), 1);
  assert.equal(calculateOccupationGrowthFactor(50), 0.6);
  assert.equal(calculateOccupationGrowthFactor(100), 0.25);
});

test("a capital provides a fifteen percent defensive bonus", () => {
  assert.equal(calculateCapitalDefenseFactor(true), 1.15);
  assert.equal(calculateCapitalDefenseFactor(false), 1);
});

test("high unrest can reconquer a city when its occupation garrison is too weak", () => {
  const result = resolveOccupationUprising({ unrest: 95, garrisonCount: 8 });
  assert.equal(result.triggered, true);
  assert.equal(result.recaptured, true);
  assert.equal(result.garrisonLosses, 8);
  assert.equal(result.remainingUnrest, 0);
});

test("a sufficiently strong garrison suppresses an uprising but suffers losses", () => {
  const result = resolveOccupationUprising({ unrest: 95, garrisonCount: 50 });
  assert.equal(result.triggered, true);
  assert.equal(result.recaptured, false);
  assert.ok(result.garrisonLosses > 0);
  assert.ok(result.remainingUnrest < 95);
});

test("resistance cannot trigger below ninety unrest", () => {
  const result = resolveOccupationUprising({ unrest: 89, garrisonCount: 0 });
  assert.equal(result.triggered, false);
  assert.equal(result.recaptured, false);
});

test("occupied cities demand autonomy as unrest rises and receive autonomous status at critical pressure", () => {
  assert.equal(getOccupationAutonomyStatus(59), "integrating");
  assert.equal(getOccupationAutonomyStatus(60), "autonomy_demand");
  assert.equal(getOccupationAutonomyStatus(80), "autonomous");
  assert.equal(getOccupationAutonomyStatus(100), "autonomous");
});

test("autonomous status slightly relieves unrest while autonomy demands do not", () => {
  assert.equal(calculateAutonomyUnrestRelief(82, "autonomous"), 80);
  assert.equal(calculateAutonomyUnrestRelief(82, "autonomy_demand"), 82);
  assert.equal(calculateAutonomyUnrestRelief(1, "autonomous"), 0);
});
