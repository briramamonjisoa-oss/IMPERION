"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createElevationSampler, validateGrid } = require("../server/elevation-grid");

const fixture = {
  format: "imperion-elevation-grid",
  version: 1,
  bounds: { west: 0, south: 0, east: 2, north: 2 },
  resolutionDegrees: 1,
  width: 2,
  height: 2,
  rowOrder: "north-to-south",
  noData: -9999,
  values: [[100, 200], [300, 400]]
};

test("elevation sampler returns exact pixel-centre values", () => {
  const sampler = createElevationSampler(fixture);
  assert.equal(sampler.sample(0.5, 1.5), 100);
  assert.equal(sampler.sample(1.5, 0.5), 400);
});

test("elevation sampler bilinearly interpolates between pixel centres", () => {
  const sampler = createElevationSampler(fixture);
  assert.equal(sampler.sample(1, 1), 250);
});

test("elevation sampler returns null outside coverage and for invalid coordinates", () => {
  const sampler = createElevationSampler(fixture);
  assert.equal(sampler.sample(3, 1), null);
  assert.equal(sampler.sample(Number.NaN, 1), null);
});

test("elevation sampler does not invent values when most interpolation data is missing", () => {
  const grid = { ...fixture, values: [[-9999, -9999], [-9999, 400]] };
  const sampler = createElevationSampler(grid);
  assert.equal(sampler.sample(1, 1), null);
});

test("elevation grid validation rejects inconsistent dimensions", () => {
  assert.throws(() => validateGrid({ ...fixture, values: [[1]] }), /dimensions/);
});
