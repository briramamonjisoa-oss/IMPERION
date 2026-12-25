"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createApproximateRiverSampler}=require("../server/approximate-hydrography");
test("schematic major river crossings add a movement penalty",()=>{
 const rivers=createApproximateRiverSampler();
 assert.ok(rivers.crossingFactor({x:-60,y:-2},{x:-60,y:-4})>1);
 assert.equal(rivers.crossingFactor({x:10,y:10},{x:11,y:10}),1);
});
test("river approximation is explicitly marked as approximate",()=>{
 assert.equal(createApproximateRiverSampler().approximate,true);
});
