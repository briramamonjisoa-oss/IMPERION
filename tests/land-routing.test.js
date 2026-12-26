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
  assert.ok(router.routeCost(route)>0);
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

test("verified elevation samples increase movement cost on steep segments",()=>{
  const sampler={sample:(lon)=>lon*100};
  const router=createLandRouter([landFeature],{elevationSampler:sampler});
  const route=[{x:0,y:0},{x:1,y:0}];
  assert.equal(router.elevationEnabled,true);
  assert.ok(router.routeCost(route)>routeCost(route));
  const end=router.positionAtCost(route,router.routeCost(route));
  assert.ok(Math.abs(end.x-1)<1e-8);
});

test("missing elevation coverage falls back to provisional terrain cost",()=>{
  const router=createLandRouter([landFeature],{elevationSampler:{sample:()=>null}});
  const route=[{x:0,y:0},{x:1,y:0}];
  assert.equal(router.elevationEnabled,true);
  assert.ok(Math.abs(router.routeCost(route)-routeCost(route))<1e-8);
});

const {createApproximatePassSampler}=require("../server/approximate-passes");

test("approximate mountain pass corridor reduces rough-terrain surcharge",()=>{
  const passes=createApproximatePassSampler();
  const router=createLandRouter([landFeature],{passSampler:passes});
  const ordinary=router.segmentFactor({x:0,y:0},{x:1,y:0});
  const pass=router.segmentFactor({x:6.9,y:45.2},{x:7.0,y:45.2});
  assert.equal(router.passApproximationEnabled,true);
  assert.ok(pass>=1);
  assert.equal(passes.approximate,true);
  assert.ok(passes.costFactor({x:6.9,y:45.2},{x:7.0,y:45.2})<1);
  assert.equal(passes.costFactor({x:30,y:0},{x:31,y:0}),1);
});


test("land router rejects invalid coordinates before searching",()=>{
  const router=createLandRouter([landFeature]);
  assert.equal(router.buildRoute({x:NaN,y:0},{x:10,y:0}),null);
  assert.equal(router.buildRoute({x:0,y:0},{x:Infinity,y:0}),null);
  assert.equal(router.buildRoute(null,{x:10,y:0}),null);
});

test("route progress clamps negative and excessive travel cost",()=>{
  const route=[{x:-10,y:0},{x:0,y:0},{x:10,y:0}];
  const start=positionAtCost(route,-100);
  const end=positionAtCost(route,routeCost(route)+100);
  assert.ok(Math.abs(start.x+10)<1e-8);
  assert.ok(Math.abs(start.y)<1e-8);
  assert.ok(Math.abs(end.x-10)<1e-8);
  assert.ok(Math.abs(end.y)<1e-8);
});

test("land router does not route through polygon holes",()=>{
  const islandWithLake={
    type:"Feature",properties:{},geometry:{type:"Polygon",coordinates:[
      [[-20,-10],[20,-10],[20,10],[-20,10],[-20,-10]],
      [[-5,-5],[5,-5],[5,5],[-5,5],[-5,-5]]
    ]}
  };
  const router=createLandRouter([islandWithLake]);
  const route=router.buildRoute({x:-15,y:0},{x:15,y:0});
  assert.ok(route);
  const gridPoints=route.slice(1,-1);
  for(const point of gridPoints){
    assert.equal(point.x>-5&&point.x<5&&point.y>-5&&point.y<5,false);
  }
});
