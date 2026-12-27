"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {haversineKm,pointSegmentDistanceKm,measureRouteKm,evaluateSupplyLine}=require("../server/military-supply-lines");

test("supply route length uses geographic kilometres",()=>{
  assert.equal(haversineKm({x:2,y:48},{x:2,y:48}),0);
  const km=haversineKm({x:0,y:0},{x:1,y:0});
  assert.ok(km>111&&km<112);
  assert.ok(measureRouteKm([{x:0,y:0},{x:1,y:0},{x:2,y:0}])>222);
});

test("hostile units close to a route interdict it, distant units do not",()=>{
  const route=[{x:0,y:0},{x:1,y:0},{x:2,y:0}];
  const safe=evaluateSupplyLine(route,[{id:"far",x:1,y:1}],25);
  assert.equal(safe.connected,true);
  assert.equal(safe.interdicted,false);
  const cut=evaluateSupplyLine(route,[{id:"enemy",x:1,y:0.1}],25);
  assert.equal(cut.connected,false);
  assert.equal(cut.interdicted,true);
  assert.equal(cut.interdictor.id,"enemy");
});

test("supply line evaluation handles empty or invalid routes safely",()=>{
  assert.deepEqual(evaluateSupplyLine(null,[]),{connected:false,interdicted:false,distanceKm:null,interdictor:null});
  assert.equal(pointSegmentDistanceKm({x:0,y:1},{x:0,y:0},{x:1,y:0})>100,true);
});

test("multiple enemy groups are checked and the closest route threat is identified",()=>{
  const route=[{x:0,y:0},{x:2,y:0}];
  const result=evaluateSupplyLine(route,[
    {id:"near",x:1,y:0.05},
    {id:"far",x:1,y:0.2}
  ],25);
  assert.equal(result.interdicted,true);
  assert.equal(result.interdictor.id,"near");
});
