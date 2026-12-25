"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createLandRouter,routeCost,positionAtCost}=require("../server/land-routing");

const landFeature={
  type:"Feature",
  properties:{},
  geometry:{type:"Polygon",coordinates:[[[-20,-10],[20,-10],[20,10],[-20,10],[-20,-10]]]}
};

test("land router finds a route between two points on the same landmass",()=>{
  const router=createLandRouter([landFeature]);
  const route=router.buildRoute({x:-15,y:0},{x:15,y:0});
  assert.ok(Array.isArray(route));
  assert.ok(route.length>=3);
  assert.deepEqual(route[0],{x:-15,y:0});
  assert.deepEqual(route[route.length-1],{x:15,y:0});
  assert.ok(routeCost(route)>0);
});

test("route progress returns the destination at full route cost",()=>{
  const route=[{x:-10,y:0},{x:0,y:0},{x:10,y:0}];
  const end=positionAtCost(route,routeCost(route));
  assert.ok(Math.abs(end.x-10)<1e-8);
  assert.ok(Math.abs(end.y)<1e-8);
});

test("land router rejects destinations separated by ocean",()=>{
  const router=createLandRouter([landFeature]);
  const route=router.buildRoute({x:0,y:0},{x:90,y:0});
  assert.equal(route,null);
});
