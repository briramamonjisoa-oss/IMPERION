"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {createApproximateReliefSampler}=require("../server/approximate-relief");

test("approximate relief identifies major mountain regions",()=>{
  const sampler=createApproximateReliefSampler();
  assert.ok(sampler.sample(86,28)>sampler.sample(50,20)); // Himalaya vs Arabian Sea
  assert.ok(sampler.sample(8,46)>sampler.sample(0,40)); // Alps vs nearby lowland
  assert.equal(sampler.approximate,true);
});

test("approximate relief returns safe values for valid coordinates",()=>{
  const sampler=createApproximateReliefSampler();
  assert.equal(sampler.sample(0,0),0);
  assert.equal(sampler.sample(0,91),null);
  assert.equal(sampler.sample(Number.NaN,0),null);
});
