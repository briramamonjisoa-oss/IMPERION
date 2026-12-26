"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildCountryMap, buildCityMap, buildTerritoryMap } = require("../server/world-map");

test("country map serializer keeps real names, ISO codes and polygon points", () => {
  const result = buildCountryMap({
    features: [{
      properties: { name: "France", "ISO3166-1-Alpha-2": "FR" },
      geometry: { type: "Polygon", coordinates: [[[2, 48], [3, 48], [2, 48]]] }
    }]
  });

  assert.equal(result.projection, "equirectangular");
  assert.equal(result.features.length, 1);
  assert.equal(result.features[0].name, "France");
  assert.equal(result.features[0].code, "FR");
  assert.deepEqual(result.features[0].rings[0].points, [
    { lon: 2, lat: 48 }, { lon: 3, lat: 48 }, { lon: 2, lat: 48 }
  ]);
});

test("country map serializer flattens multipolygon rings without merging islands", () => {
  const result = buildCountryMap({
    features: [{
      properties: { name: "Island country", "ISO3166-1-Alpha-2": "XY" },
      geometry: { type: "MultiPolygon", coordinates: [
        [[[10, 10], [11, 10], [10, 10]]],
        [[[20, 20], [21, 20], [20, 20]]]
      ]}
    }]
  });

  assert.equal(result.features[0].rings.length, 2);
  assert.equal(result.features[0].rings[0].points[0].lon, 10);
  assert.equal(result.features[0].rings[1].points[0].lon, 20);
});

test("country map serializer skips invalid geometries and non-finite coordinates", () => {
  const result = buildCountryMap({
    features: [
      { properties: {}, geometry: null },
      { properties: { name: "Bad" }, geometry: { type: "Polygon", coordinates: [[[null, "x"], [2, 3]]] } }
    ]
  });

  assert.deepEqual(result.features, []);
});

test("city map serializer preserves real city names, country codes and capitals", () => {
  const result = buildCityMap({ features: [
    { properties: { NAME: "Paris", NAME_FR: "Paris", ISO_A2: "FR", ADM0NAME: "France", ADM0CAP: 1, POP_MAX: 11000000 }, geometry: { type: "Point", coordinates: [2.35, 48.86] } },
    { properties: { NAME: "Lyon", NAME_FR: "Lyon", ISO_A2: "FR", ADM0NAME: "France", ADM0CAP: 0, POP_MAX: 500000 }, geometry: { type: "Point", coordinates: [4.83, 45.76] } }
  ]});

  assert.equal(result.features.length, 2);
  assert.equal(result.features[0].name, "Paris");
  assert.equal(result.features[0].isCapital, true);
  assert.equal(result.features[1].isCapital, false);
  assert.equal(result.features[1].countryCode, "FR");
});

test("city map serializer skips invalid or unassigned locations", () => {
  const result = buildCityMap({ features: [
    { properties: { NAME: "Unknown", ISO_A2: "-99" }, geometry: { type: "Point", coordinates: [1, 2] } },
    { properties: { NAME: "Bad", ISO_A2: "FR" }, geometry: { type: "Point", coordinates: ["x", 2] } }
  ]});
  assert.deepEqual(result.features, []);
});


test("territory map serializer includes real provinces and current owner", () => {
  const result = buildTerritoryMap({ features: [{
    properties: { adm1_code: "FRA.1", iso_a2: "FR", name_fr: "Ain" },
    geometry: { type: "Polygon", coordinates: [[[5, 46], [6, 46], [5, 46]]] }
  }]}, [{ territory_id: "FRA.1", owner_country: "DE" }]);

  assert.equal(result.features.length, 1);
  assert.equal(result.features[0].id, "FRA.1");
  assert.equal(result.features[0].name, "Ain");
  assert.equal(result.features[0].countryCode, "FR");
  assert.equal(result.features[0].ownerCountry, "DE");
  assert.deepEqual(result.features[0].rings[0].points[0], { lon: 5, lat: 46 });
});

test("territory map serializer defaults unrecorded province ownership to its real country", () => {
  const result = buildTerritoryMap({ features: [{
    properties: { adm1_code: "MG.1", iso_a2: "MG", name: "Analamanga" },
    geometry: { type: "Polygon", coordinates: [[[47, -19], [48, -19], [47, -19]]] }
  }]}, []);
  assert.equal(result.features[0].ownerCountry, "MG");
});


test("territory map serializer preserves polygon groups and interior holes", () => {
  const result = buildTerritoryMap({ features: [{
    properties: { adm1_code: "XY.1", iso_a2: "XY", name: "Test province" },
    geometry: { type: "Polygon", coordinates: [
      [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
      [[3, 3], [7, 3], [7, 7], [3, 7], [3, 3]]
    ] }
  }]});
  assert.equal(result.features[0].polygons.length, 1);
  assert.equal(result.features[0].polygons[0].length, 2);
  assert.equal(result.features[0].rings.length, 2);
});
