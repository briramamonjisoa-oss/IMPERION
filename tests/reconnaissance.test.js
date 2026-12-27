"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { distanceKm, filterWorldSnapshotForPlayer, createPublicWorldSnapshot } = require("../server/reconnaissance");

test("scouts reveal distant enemy armies that remain hidden from infantry", () => {
  const snapshot = {
    units: [
      { id: "own-infantry", country_code: "FR", unit_type: "infantry", x: 0, y: 0 },
      { id: "enemy-near", country_code: "DE", unit_type: "infantry", x: 0.2, y: 0 },
      { id: "enemy-far", country_code: "DE", unit_type: "infantry", x: 1.5, y: 0 },
      { id: "own-scout", country_code: "FR", unit_type: "scout", x: 0, y: 0 }
    ],
    orders: [
      { group_id: "enemy-near" },
      { group_id: "enemy-far" },
      { group_id: "own-infantry" }
    ],
    battles: [
      { id: "near-battle", attacker_country: "DE", defender_country: "IT", attacker_group_id: "enemy-near", defender_group_id: "other" },
      { id: "far-battle", attacker_country: "DE", defender_country: "IT", attacker_group_id: "enemy-far", defender_group_id: "other" }
    ],
    territories: [{ territory_id: "fr-1", owner_country: "FR" }],
    garrisons: [{ owner_country: "FR" }, { owner_country: "DE" }],
    economies: [{ country_code: "FR" }, { country_code: "DE" }],
    populations: [{ country_code: "FR" }, { country_code: "DE" }],
    construction: [{ country_code: "FR" }, { country_code: "DE" }],
    research: [{ country_code: "FR", tech_id: "masonry" }, { country_code: "DE", tech_id: "iron_working" }],
    intelligenceReports: [
      {country_code:"FR",target_id:"seen-by-fr"},
      {country_code:"DE",target_id:"seen-by-de"}
    ],
    warGoals: [
      {country_code:"FR",id:"goal-fr"},
      {country_code:"DE",id:"goal-de"}
    ],
    relations: [
      {from_country:"FR",to_country:"DE",relation:"war"},
      {from_country:"US",to_country:"CN",relation:"peace"}
    ]
  };
  const filtered = filterWorldSnapshotForPlayer(snapshot, "FR");
  const ids = filtered.units.map(unit => unit.id);
  assert.ok(ids.includes("own-infantry"));
  assert.ok(ids.includes("own-scout"));
  assert.ok(ids.includes("enemy-near"));
  assert.ok(!ids.includes("enemy-far"));
  assert.deepEqual(filtered.orders.map(order => order.group_id), ["own-infantry"]);
  assert.deepEqual(filtered.battles.map(battle => battle.id), ["near-battle"]);
  assert.equal(filtered.garrisons.length, 1);
  assert.equal(filtered.economies.length, 1);
  assert.equal(filtered.populations.length, 1);
  assert.equal(filtered.construction.length, 1);
  assert.deepEqual(filtered.research.map(item => item.tech_id), ["masonry"]);
  assert.deepEqual(filtered.intelligenceReports.map(report=>report.target_id), ["seen-by-fr"]);
  assert.deepEqual(filtered.warGoals.map(goal=>goal.id), ["goal-fr"]);
  assert.deepEqual(filtered.relations.map(relation=>relation.relation), ["war"]);
});

test("naval reconnaissance reveals enemy fleets only within friendly fleet range", () => {
  const snapshot = {
    fleetPositions: [
      { fleetId: "own-fleet", countryCode: "FR", shipType: "warship", lon: 0, lat: 0 },
      { fleetId: "enemy-near", countryCode: "DE", shipType: "warship", lon: 0.5, lat: 0 },
      { fleetId: "enemy-far", countryCode: "DE", shipType: "warship", lon: 5, lat: 0 }
    ],
    fleets: [{ id: "own-fleet" }, { id: "enemy-near" }, { id: "enemy-far" }],
    navalOrders: [{ fleet_id: "own-fleet" }, { fleet_id: "enemy-near" }, { fleet_id: "enemy-far" }]
  };
  const filtered = filterWorldSnapshotForPlayer(snapshot, "FR");
  assert.deepEqual(filtered.fleetPositions.map(fleet => fleet.fleetId), ["own-fleet", "enemy-near"]);
  assert.deepEqual(filtered.fleets.map(fleet => fleet.id), ["own-fleet", "enemy-near"]);
  assert.deepEqual(filtered.navalOrders.map(order => order.fleet_id), ["own-fleet"]);
});

test("missing own forces reveal no enemy unit or fleet positions", () => {
  const filtered = filterWorldSnapshotForPlayer({
    units: [{ id: "enemy", country_code: "DE", unit_type: "infantry", x: 0, y: 0 }],
    fleetPositions: [{ fleetId: "enemy-fleet", countryCode: "DE", shipType: "warship", lon: 0, lat: 0 }]
  }, "FR");
  assert.deepEqual(filtered.units, []);
  assert.deepEqual(filtered.fleetPositions, []);
});

test("geographic distance uses a stable spherical approximation", () => {
  assert.ok(Math.abs(distanceKm({ x: 0, y: 0 }, { x: 1, y: 0 }) - 111.2) < 1);
});

test("public spectator snapshots never disclose units, economies or battle state", () => {
  const snapshot = {
    world:{food:100}, players:[{player_id:"p1"}], aiPlayers:[],
    territories:[{territory_id:"t1"}], cities:[{id:"c1"}],
    relations:[], buildings:{}, unitTypes:{}, serverTime:1,
    units:[{id:"secret-army"}], economies:[{country_code:"FR"}],
    intelligenceReports:[{country_code:"FR",target_id:"enemy-sighting"}],
    research:[{country_code:"FR",tech_id:"masonry"}],
    warGoals:[{country_code:"FR",id:"goal-fr"},{country_code:"DE",id:"goal-de"}],
    battles:[{id:"secret-battle"}], garrisons:[{quantity:100}],
    structures:[{id:"secret-fort"}], fleetPositions:[{fleetId:"secret-fleet"}]
  };
  const publicSnapshot = createPublicWorldSnapshot(snapshot);
  assert.deepEqual(publicSnapshot.territories, snapshot.territories);
  assert.deepEqual(publicSnapshot.cities, snapshot.cities);
  assert.equal("units" in publicSnapshot, false);
  assert.equal("economies" in publicSnapshot, false);
  assert.equal("battles" in publicSnapshot, false);
  assert.equal("garrisons" in publicSnapshot, false);
  assert.equal("structures" in publicSnapshot, false);
  assert.equal("fleetPositions" in publicSnapshot, false);
  assert.equal("intelligenceReports" in publicSnapshot, false);
  assert.equal("warGoals" in publicSnapshot, false);
  assert.equal("research" in publicSnapshot, false);
  assert.equal("relations" in publicSnapshot, false);
  assert.equal("players" in publicSnapshot, false);
  assert.equal("aiPlayers" in publicSnapshot, false);
  assert.equal("relations" in publicSnapshot, false);
});
