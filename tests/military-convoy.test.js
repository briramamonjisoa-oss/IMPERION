"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { distanceKm, pointToSegmentDistance, convoyProgress, canEscortRepel } = require("../server/military-convoy");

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
