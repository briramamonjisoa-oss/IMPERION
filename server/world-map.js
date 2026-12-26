"use strict";

function geometryPolygons(geometry) {
  const source = geometry?.type === "Polygon"
    ? [geometry.coordinates || []]
    : geometry?.type === "MultiPolygon" ? geometry.coordinates || [] : [];
  return source.map(polygon => polygon
    .filter(ring => Array.isArray(ring) && ring.length >= 3)
    .map(ring => ({
      points: ring.map(point => ({ lon: Number(point[0]), lat: Number(point[1]) }))
        .filter(point => Number.isFinite(point.lon) && Number.isFinite(point.lat))
    }))
    .filter(ring => ring.points.length >= 3))
    .filter(polygon => polygon.length > 0);
}

function geometryRings(geometry) {
  return geometryPolygons(geometry).flat();
}

function buildCountryMap(source) {
  const features = (source && Array.isArray(source.features) ? source.features : [])
    .map(feature => ({
      name: String(feature?.properties?.name || "Territoire"),
      code: String(feature?.properties?.["ISO3166-1-Alpha-2"] || ""),
      rings: geometryRings(feature?.geometry)
    }))
    .filter(feature => feature.rings.length);

  return { projection: "equirectangular", features };
}

function buildCityMap(source) {
  const features = (source && Array.isArray(source.features) ? source.features : [])
    .map(feature => {
      const properties = feature?.properties || {};
      const coordinates = feature?.geometry?.coordinates || [];
      const lon = Number(coordinates[0] ?? properties.LONGITUDE);
      const lat = Number(coordinates[1] ?? properties.LATITUDE);
      const name = String(properties.NAME_FR || properties.NAME || "").trim();
      const countryCode = String(properties.ISO_A2 || "");
      if (!name || !countryCode || countryCode === "-99" ||
          !Number.isFinite(lon) || !Number.isFinite(lat)) return null;

      return {
        name,
        countryCode,
        countryName: String(properties.ADM0NAME || properties.SOV0NAME || ""),
        isCapital: Number(properties.ADM0CAP) === 1,
        isCapitalAlternative: Number(properties.CAPALT) === 1,
        featureClass: String(properties.FEATURECLA || ""),
        population: Math.max(0, Number(properties.POP_MAX) || 0),
        lon,
        lat
      };
    })
    .filter(Boolean)
    .sort((a, b) => Number(b.isCapital) - Number(a.isCapital) ||
      b.population - a.population || a.name.localeCompare(b.name, "fr"));

  return { projection: "equirectangular", features };
}

function buildTerritoryMap(source, ownership = []) {
  const owners = new Map((Array.isArray(ownership) ? ownership : [])
    .map(item => [String(item.territory_id), String(item.owner_country || "")]));
  const features = (source && Array.isArray(source.features) ? source.features : [])
    .map(feature => {
      const properties = feature?.properties || {};
      const id = String(properties.adm1_code || "");
      const countryCode = String(properties.iso_a2 || "");
      if (!id || !countryCode || countryCode === "-99") return null;
      const polygons = geometryPolygons(feature.geometry);
      if (!polygons.length) return null;
      return {
        id,
        name: String(properties.name_fr || properties.name || "Territoire"),
        countryCode,
        ownerCountry: owners.get(id) || countryCode,
        polygons,
        rings: polygons.flat()
      };
    })
    .filter(Boolean);

  return { projection: "equirectangular", features };
}

module.exports = { buildCountryMap, buildCityMap, buildTerritoryMap };
