"use strict";

const { UNIT_VISION_KM, FLEET_VISION_KM, distanceKm } = require("./reconnaissance");

function collectIntelligenceReports(countryCode, units, fleetPositions, observedAt) {
  if (!countryCode) return [];
  const ownUnits = (units || []).filter(unit => unit.country_code === countryCode);
  const ownFleets = (fleetPositions || []).filter(fleet => fleet.countryCode === countryCode);
  const reports = [];

  for (const enemy of units || []) {
    if (enemy.country_code === countryCode) continue;
    const observer = ownUnits.find(unit => distanceKm(
      { x: unit.x, y: unit.y }, { x: enemy.x, y: enemy.y }
    ) <= (UNIT_VISION_KM[unit.unit_type] || 20));
    if (!observer) continue;
    reports.push({
      country_code: countryCode,
      target_type: "land_unit",
      target_id: enemy.id,
      observed_country: enemy.country_code,
      unit_type: enemy.unit_type,
      quantity: enemy.quantity,
      x: enemy.x,
      y: enemy.y,
      observed_at: observedAt
    });
  }

  for (const enemy of fleetPositions || []) {
    if (enemy.countryCode === countryCode) continue;
    const observer = ownFleets.find(fleet => distanceKm(
      { x: fleet.lon, y: fleet.lat }, { x: enemy.lon, y: enemy.lat }
    ) <= (FLEET_VISION_KM[fleet.shipType] || 80));
    if (!observer) continue;
    reports.push({
      country_code: countryCode,
      target_type: "fleet",
      target_id: enemy.fleetId,
      observed_country: enemy.countryCode,
      unit_type: enemy.shipType,
      quantity: enemy.quantity,
      x: enemy.lon,
      y: enemy.lat,
      observed_at: observedAt
    });
  }

  return reports;
}

module.exports = { collectIntelligenceReports };
