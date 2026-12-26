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

module.exports = { buildCountryMap };
