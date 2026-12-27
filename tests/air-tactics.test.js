"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { AIRCRAFT, getAircraft, distanceKm, calculateAirStrikeCasualties } = require("../server/air-tactics");

test("aircraft classes expose distinct combat power, range and research gates", () => {
  assert.equal(getAircraft("fighter").power, 10);
  assert.equal(getAircraft("bomber").power, 16);
  assert.equal(getAircraft("helicopter").rangeKm, 900);
  assert.equal(getAircraft("jet_fighter").requiredTech, "jet_propulsion");
  assert.equal(getAircraft("strategic_bomber").rangeKm, 5200);
  assert.equal(getAircraft("drone").requiredTech, "drone_warfare");
  assert.equal(getAircraft("unknown"), null);
  assert.equal(Object.keys(AIRCRAFT).length, 6);
});

test("air mission range uses geographic distance in kilometres", () => {
  const paris = { x: 2.35, y: 48.86 };
  const london = { x: -0.12, y: 51.51 };
  const distance = distanceKm(paris, london);
  assert.ok(distance > 300 && distance < 400);
  assert.equal(distanceKm(paris, paris), 0);
});

test("air strike casualties are bounded by target strength", () => {
  assert.equal(calculateAirStrikeCasualties(100, 0, () => 1), 0);
  assert.equal(calculateAirStrikeCasualties(100, 2, () => 1), 2);
  assert.ok(calculateAirStrikeCasualties(20, 100, () => 0.5) <= 100);
  assert.equal(calculateAirStrikeCasualties(100, 100, () => 0), 0);
});
