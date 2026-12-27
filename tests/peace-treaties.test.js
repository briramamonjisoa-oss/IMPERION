"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { PEACE_TREATY_DURATION_MS, shouldAIGrantPeace, peaceTreatyExpiry } = require("../server/peace-treaties");

test("balanced AI accepts peace when its military strength is not decisively superior", () => {
  assert.equal(shouldAIGrantPeace({personality:"balanced",requesterStrength:100,defenderStrength:120}),true);
  assert.equal(shouldAIGrantPeace({personality:"balanced",requesterStrength:100,defenderStrength:140}),false);
});

test("military AI requires a clear military disadvantage before accepting peace", () => {
  assert.equal(shouldAIGrantPeace({personality:"military",requesterStrength:100,defenderStrength:80}),true);
  assert.equal(shouldAIGrantPeace({personality:"military",requesterStrength:100,defenderStrength:90}),false);
});

test("peace proposals without a meaningful opposing force are rejected", () => {
  assert.equal(shouldAIGrantPeace({personality:"balanced",requesterStrength:0,defenderStrength:0}),false);
});

test("peace treaty expiry uses the fixed 24-hour duration", () => {
  assert.equal(peaceTreatyExpiry(1000),1000+PEACE_TREATY_DURATION_MS);
  assert.equal(PEACE_TREATY_DURATION_MS,24*60*60*1000);
});
