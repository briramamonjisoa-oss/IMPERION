"use strict";

// Samples a preprocessed Copernicus elevation grid. This module is deliberately
// independent of land-routing until real source tiles have been validated.
function validateGrid(grid) {
  if (!grid || grid.format !== "imperion-elevation-grid" || grid.version !== 1) {
    throw new TypeError("Unsupported elevation grid format or version");
  }
  const b = grid.bounds;
  if (!b || ![b.west,b.south,b.east,b.north,grid.resolutionDegrees].every(Number.isFinite) ||
      !(b.west < b.east && b.south < b.north) || !(grid.resolutionDegrees > 0)) {
    throw new TypeError("Invalid elevation grid bounds or resolution");
  }
  if (!Number.isInteger(grid.width) || !Number.isInteger(grid.height) ||
      grid.width < 2 || grid.height < 2 || !Array.isArray(grid.values) ||
      grid.values.length !== grid.height || grid.values.some(row => !Array.isArray(row) || row.length !== grid.width)) {
    throw new TypeError("Elevation grid dimensions do not match its values");
  }
  if (grid.rowOrder !== "north-to-south" || !Number.isFinite(grid.noData)) {
    throw new TypeError("Unsupported elevation grid orientation or no-data value");
  }
}

function createElevationSampler(grid) {
  validateGrid(grid);
  const { west, south, east, north } = grid.bounds;
  const step = grid.resolutionDegrees;
  const noData = grid.noData;

  function sample(lon, lat) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
    // The pilot grids do not cross the antimeridian.
    if (lon < west || lon > east || lat < south || lat > north) return null;

    // GeoTIFF resampling stores values at pixel centres.
    const gx = Math.max(0, Math.min(grid.width - 1, (lon - west) / step - 0.5));
    const gy = Math.max(0, Math.min(grid.height - 1, (north - lat) / step - 0.5));
    const x0 = Math.floor(gx), y0 = Math.floor(gy);
    const x1 = Math.min(grid.width - 1, x0 + 1);
    const y1 = Math.min(grid.height - 1, y0 + 1);
    const tx = gx - x0, ty = gy - y0;
    const candidates = [
      [grid.values[y0][x0], (1 - tx) * (1 - ty)],
      [grid.values[y0][x1], tx * (1 - ty)],
      [grid.values[y1][x0], (1 - tx) * ty],
      [grid.values[y1][x1], tx * ty]
    ];
    let weighted = 0, weight = 0;
    for (const [value, w] of candidates) {
      if (w <= 0 || value === noData || value === null || !Number.isFinite(value)) continue;
      weighted += value * w;
      weight += w;
    }
    // Avoid inventing an altitude when most of the interpolation footprint
    // is missing (e.g. at a tile seam or outside valid source coverage).
    if (weight < 0.75) return null;
    return weighted / weight;
  }

  return { sample, bounds: { west, south, east, north }, resolutionDegrees: step };
}

module.exports = { createElevationSampler, validateGrid };
