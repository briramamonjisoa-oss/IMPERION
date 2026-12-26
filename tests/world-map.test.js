"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildCountryMap } = require("../server/world-map");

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
