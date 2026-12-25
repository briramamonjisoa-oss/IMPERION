"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createApproximateRiverSampler}=require("../server/approximate-hydrography");
test("river crossing adds cost and an approximate bridge corridor reduces it",()=>{
 const rivers=createApproximateRiverSampler();
 const unbridged=[{x:-60,y:-2},{x:-60,y:-4}];
 assert.ok(rivers.crossingFactor(...unbridged)>1);
 const bridged=[{x:4.9,y:51},{x:4.9,y:53}];
 assert.ok(rivers.crossingFactor(...bridged)<rivers.crossingFactor(...unbridged));
 assert.equal(rivers.approximate,true);
});
test("river model does not penalize unrelated segments",()=>{
 assert.equal(createApproximateRiverSampler().crossingFactor({x:10,y:10},{x:11,y:10}),1);
});
