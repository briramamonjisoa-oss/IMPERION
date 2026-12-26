"use strict";

function buildCountryMap(source) {
  const features = (source && Array.isArray(source.features) ? source.features : [])
    .map(feature => {
      const geometry = feature && feature.geometry ? feature.geometry : {};
      const polygons = geometry.type === "Polygon"
        ? [geometry.coordinates || []]
        : geometry.type === "MultiPolygon" ? geometry.coordinates || [] : [];
      const rings = polygons.flatMap(polygon => polygon)
        .filter(ring => Array.isArray(ring) && ring.length >= 2)
        .map(ring => ({
          points: ring.map(point => ({ lon: Number(point[0]), lat: Number(point[1]) }))
            .filter(point => Number.isFinite(point.lon) && Number.isFinite(point.lat))
        }))
        .filter(ring => ring.points.length >= 2);
      return {
        name: String(feature?.properties?.name || "Territoire"),
        code: String(feature?.properties?.["ISO3166-1-Alpha-2"] || ""),
        rings
      };
    })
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

module.exports = { buildCountryMap, buildCityMap };
