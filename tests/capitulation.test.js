"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  CAPITULATION_PROTECTORATE_MS,
  shouldAIGrantCapitulation,
  capitulationExpiry
} = require("../server/capitulation");

test("AI accepts capitulation when the surrendering army is decisively weaker", () => {
  assert.equal(shouldAIGrantCapitulation({
    requesterStrength: 60, defenderStrength: 100, requesterTerritories: 4, defenderTerritories: 3
  }), true);
  assert.equal(shouldAIGrantCapitulation({
    requesterStrength: 80, defenderStrength: 100, requesterTerritories: 4, defenderTerritories: 3
  }), false);
});

test("AI accepts capitulation when the losing country retains at most one province", () => {
  assert.equal(shouldAIGrantCapitulation({
    requesterStrength: 90, defenderStrength: 100, requesterTerritories: 1, defenderTerritories: 2
  }), true);
});

test("AI cannot accept capitulation without a surviving military or territory", () => {
  assert.equal(shouldAIGrantCapitulation({
    requesterStrength: 0, defenderStrength: 100, requesterTerritories: 1, defenderTerritories: 0
  }), false);
});

test("capitulation protectorate lasts exactly 24 hours", () => {
  assert.equal(capitulationExpiry(500), 500 + CAPITULATION_PROTECTORATE_MS);
  assert.equal(CAPITULATION_PROTECTORATE_MS, 24 * 60 * 60 * 1000);
});
