"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveUrbanContact, getUrbanCombatFactors } = require("../server/urban-combat");

test("groups on the same intersection make contact", () => {
  assert.deepEqual(resolveUrbanContact("street-2-2", "street-2-2"), { nodeId: "street-2-2", distance: 0 });
});

test("groups on adjacent intersections make contact", () => {
  assert.deepEqual(resolveUrbanContact("street-1-2", "street-2-2"), { nodeId: "street-2-2", distance: 1 });
});

test("groups separated by more than one street do not make contact", () => {
  assert.equal(resolveUrbanContact("street-0-0", "street-3-3"), null);
});

test("unknown street nodes cannot create contact", () => {
  assert.equal(resolveUrbanContact("street-0-0", "unknown"), null);
});

test("urban contact rewards infantry in close street combat", () => {
  const factors = getUrbanCombatFactors({ insideCity: true, inContact: true, attackerUnitType: "infantry", defenderUnitType: "infantry" });
  assert.equal(factors.attacker, 1.25);
  assert.equal(factors.defender, 1.25);
});

test("urban contact constrains cavalry and siege units", () => {
  const factors = getUrbanCombatFactors({ insideCity: true, inContact: true, attackerUnitType: "cavalry", defenderUnitType: "siege" });
  assert.equal(factors.attacker, 0.9);
  assert.equal(factors.defender, 0.35);
});

test("separated archers retain limited ranged effectiveness", () => {
  const factors = getUrbanCombatFactors({ insideCity: true, inContact: false, attackerUnitType: "archer", defenderUnitType: "infantry" });
  assert.equal(factors.attacker, 0.55);
  assert.equal(factors.defender, 0.15);
});

test("urban combat modifiers do not affect battles outside cities", () => {
  assert.deepEqual(getUrbanCombatFactors({ insideCity: false, inContact: false, attackerUnitType: "infantry", defenderUnitType: "cavalry" }), { attacker: 1, defender: 1 });
});
