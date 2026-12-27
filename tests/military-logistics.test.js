"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { getConvoyResource, calculateCombatLogistics, calculateForwardStorageCapacity, calculateCargoDelivery } = require("../server/military-logistics");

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


test("server dispatches typed military cargo, stores forward stockpiles and applies combat logistics", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const server = fs.readFileSync(path.resolve(__dirname, "..", "server", "index.js"), "utf8");
  const api = fs.readFileSync(path.resolve(__dirname, "..", "client-unity/Assets/Scripts/Networking/ImperionApiClient.cs"), "utf8");
  const hud = fs.readFileSync(path.resolve(__dirname, "..", "client-unity/Assets/Scripts/World/WorldSnapshotOverlay.cs"), "utf8");
  assert.ok(server.includes('url.pathname==="/api/military-convoy"'));
  assert.ok(server.includes('const cargoType=String(input.cargoType||"food")'));
  assert.ok(server.includes('ALTER TABLE military_convoys ADD COLUMN cargo_type'));
  assert.ok(server.includes('ADD COLUMN ammunition INTEGER'));
  assert.ok(server.includes('ADD COLUMN fuel INTEGER'));
  assert.ok(server.includes('territory_supply(territory_id,country_code,food,ammunition,fuel,updated_at)'));
  assert.ok(server.includes('calculateCombatLogistics(group.unit_type,group.quantity'));
  assert.ok(server.includes('military.ammunition_shortage'));
  assert.ok(server.includes('military.fuel_shortage'));
  assert.ok(server.includes('attackerLogistics.combatFactor'));
  assert.ok(server.includes('defenderLogistics.combatFactor'));
  assert.ok(api.includes('cargoType = "food"'));
  assert.ok(hud.includes('Envoyer des munitions (fer)'));
  assert.ok(hud.includes('Envoyer du carburant (pétrole)'));
});


test("forward depots increase per-resource storage capacity up to a safe cap", () => {
  assert.equal(calculateForwardStorageCapacity(0), 500);
  assert.equal(calculateForwardStorageCapacity(1), 3000);
  assert.equal(calculateForwardStorageCapacity(2), 5500);
  assert.equal(calculateForwardStorageCapacity(100), 50500);
  assert.equal(calculateForwardStorageCapacity(-3), 500);
});

test("cargo delivery accepts only available storage and reports overflow", () => {
  assert.deepEqual(calculateCargoDelivery(100, 200, 0), {
    capacity: 500, currentStock: 100, delivered: 200, overflow: 0, finalStock: 300
  });
  assert.deepEqual(calculateCargoDelivery(450, 200, 0), {
    capacity: 500, currentStock: 450, delivered: 50, overflow: 150, finalStock: 500
  });
  assert.deepEqual(calculateCargoDelivery(450, 200, 1), {
    capacity: 3000, currentStock: 450, delivered: 200, overflow: 0, finalStock: 650
  });
});

test("cargo delivery clamps invalid quantities and never exceeds depot capacity", () => {
  const result = calculateCargoDelivery(-10, 100000, 1);
  assert.equal(result.currentStock, 0);
  assert.equal(result.finalStock, 3000);
  assert.equal(result.delivered, 3000);
  assert.equal(result.overflow, 97000);
});
