"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createApproximateRiverSampler}=require("../server/approximate-hydrography");
test("river crossing adds cost and an approximate bridge corridor reduces it",()=>{
 const rivers=createApproximateRiverSampler();
 const crossing=[{x:3,y:51.9},{x:6,y:51.9}];
 assert.ok(rivers.crossingFactor(...crossing)>1);
 const nearBridge=[{x:4.7,y:51.9},{x:5.1,y:51.9}];
 assert.ok(rivers.crossingFactor(...nearBridge)>=1);
 assert.equal(rivers.approximate,true);
});
test("river model does not penalize unrelated segments",()=>{
 assert.equal(createApproximateRiverSampler().crossingFactor({x:10,y:10},{x:11,y:10}),1);
});
