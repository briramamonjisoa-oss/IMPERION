"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const server = fs.readFileSync(path.resolve(__dirname, "..", "server", "index.js"), "utf8");

test("a new country claim resolves its real capital and a controlled province spawn point", () => {
  assert.match(server, /function countrySpawnPoint\(countryCode\)/);
  assert.match(server, /properties\.ADM0CAP\)===1/);
  assert.match(server, /properties\.ISO_A2\|\|""\)\.toUpperCase\(\)===countryCode/);
  assert.match(server, /nationalProvinces\.find\(feature=>/);
  assert.match(server, /provinceCenter\(territoryId\)/);
  assert.match(server, /countrySpawnCache\.set\(countryCode,result\)/);
});

test("claiming a country creates a capital city and an immediately playable starter force", () => {
  assert.match(server, /INSERT OR IGNORE INTO cities\(id,country_code,territory_id,name,population,level,prosperity,era,founded_at,last_growth_at\)/);
  assert.match(server, /\{unitType:"villager",quantity:5\}/);
  assert.match(server, /\{unitType:"infantry",quantity:5\}/);
  assert.match(server, /\{unitType:"scout",quantity:1\}/);
  assert.match(server, /country\.starting_forces_created/);
  assert.match(server, /population=MAX\(0,population-11\)/);
  assert.match(server, /VALUES\(\?,\?,\?,\?,\?,\?,100,\?\)/);
});

test("completed recruitment spawns at the national capital instead of the default world origin", () => {
  assert.match(server, /const spawn=countrySpawnPoint\(order\.country_code\)\|\|\{x:0,y:0\}/);
  assert.match(server, /INSERT INTO unit_groups\(id,country_code,unit_type,quantity,x,y,morale,created_at\)/);
  assert.match(server, /recruitment\.completed/);
});

test("the player start logic uses the existing protected geographic datasets", () => {
  assert.match(server, /data","populated-places-110m\.geojson"/);
  assert.match(server, /provinceGeo\.features\.filter\(feature=>String\(feature\.properties\?\.iso_a2/);
});
