"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { collectIntelligenceReports } = require("../server/intelligence-reports");

test("reports only enemy land units detected by owned scouts or nearby armies", () => {
  const reports = collectIntelligenceReports("FR", [
    {id:"scout",country_code:"FR",unit_type:"scout",x:0,y:0},
    {id:"near",country_code:"DE",unit_type:"infantry",quantity:20,x:0.7,y:0},
    {id:"far",country_code:"DE",unit_type:"infantry",quantity:30,x:3,y:0}
  ], [], 1000);
  assert.equal(reports.length,1);
  assert.deepEqual(reports[0], {
    country_code:"FR",target_type:"land_unit",target_id:"near",
    observed_country:"DE",unit_type:"infantry",quantity:20,x:0.7,y:0,observed_at:1000
  });
});

test("reports enemy fleets only when a friendly warship is in detection range", () => {
  const reports = collectIntelligenceReports("FR", [], [
    {fleetId:"own",countryCode:"FR",shipType:"warship",lon:0,lat:0},
    {fleetId:"near",countryCode:"DE",shipType:"warship",quantity:3,lon:1,lat:0},
    {fleetId:"far",countryCode:"DE",shipType:"warship",quantity:4,lon:5,lat:0}
  ], 2000);
  assert.deepEqual(reports.map(report=>report.target_id),["near"]);
  assert.equal(reports[0].target_type,"fleet");
  assert.equal(reports[0].observed_at,2000);
});

test("countries without friendly observers receive no intelligence reports", () => {
  assert.deepEqual(collectIntelligenceReports("FR", [
    {id:"enemy",country_code:"DE",unit_type:"infantry",x:0,y:0}
  ], [
    {fleetId:"enemy-fleet",countryCode:"DE",shipType:"warship",lon:0,lat:0}
  ], 3000), []);
});
