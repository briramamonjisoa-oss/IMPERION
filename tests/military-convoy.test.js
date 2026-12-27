"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { distanceKm, pointToSegmentDistance, convoyProgress, canEscortRepel, resolveConvoyEscort } = require("../server/military-convoy");

test("convoy distance uses geographic coordinates and returns zero for same point", () => {
  assert.equal(distanceKm({x:2,y:48},{x:2,y:48}),0);
  const distance=distanceKm({x:0,y:0},{x:1,y:0});
  assert.ok(distance>110 && distance<112);
});

test("interception distance only considers the travelled part of the convoy route", () => {
  const start={x:0,y:0},end={x:10,y:0};
  assert.equal(pointToSegmentDistance({x:5,y:1},start,end,1),1);
  assert.equal(pointToSegmentDistance({x:8,y:0},start,end,0.5),3);
});

test("convoy progress is bounded and advances over its travel duration", () => {
  assert.equal(convoyProgress(100,200,50),0);
  assert.equal(convoyProgress(100,200,150),0.5);
  assert.equal(convoyProgress(100,200,250),1);
});

test("a stronger or equal land escort screens the convoy from weaker enemy groups", () => {
  assert.equal(canEscortRepel("infantry", 20, "cavalry", 10), true);
  assert.equal(canEscortRepel("archer", 10, "infantry", 11), false);
  assert.equal(canEscortRepel("infantry", 0, "infantry", 1), false);
  assert.equal(canEscortRepel("tank", 2, "infantry", 6), true);
});


test("convoy escorts are tested against the combined combat power of nearby enemies", () => {
  const escort = { unit_type: "infantry", quantity: 20 };
  const weakerEnemies = [
    { unit_type: "cavalry", quantity: 5 },
    { unit_type: "archer", quantity: 5 }
  ];
  const defended = resolveConvoyEscort(escort, weakerEnemies);
  assert.equal(defended.escortPower, 100);
  assert.equal(defended.enemyPower, 55);
  assert.equal(defended.protected, true);
  const overwhelmed = resolveConvoyEscort(escort, [
    ...weakerEnemies,
    { unit_type: "tank", quantity: 4 }
  ]);
  assert.equal(overwhelmed.enemyPower, 119);
  assert.equal(overwhelmed.protected, false);
});

test("a convoy without an escort cannot repel even a small enemy force", () => {
  const result = resolveConvoyEscort(null, [{ unit_type: "infantry", quantity: 1 }]);
  assert.equal(result.escortPower, 0);
  assert.equal(result.protected, false);
});

test("a strong escort can screen a convoy from multiple weaker enemy units", () => {
  const result = resolveConvoyEscort(
    { unit_type: "tank", quantity: 5 },
    [{ unit_type: "cavalry", quantity: 5 }, { unit_type: "infantry", quantity: 5 }]
  );
  assert.equal(result.escortPower, 80);
  assert.equal(result.enemyPower, 60);
  assert.equal(result.protected, true);
});


test("server uses aggregate convoy escort power and only intercepts when nearby enemies overwhelm it", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const server = fs.readFileSync(path.resolve(__dirname, "..", "server", "index.js"), "utf8");
  assert.ok(server.includes("resolveConvoyEscort(escort,nearbyThreats)"));
  assert.ok(server.includes("const nearbyThreats=[]"));
  assert.ok(server.includes("unitCombatPower(b.unit_type,b.quantity)-unitCombatPower(a.unit_type,a.quantity)"));
  assert.ok(!server.includes("protectedRadius=escort&&canEscortRepel"));
});
