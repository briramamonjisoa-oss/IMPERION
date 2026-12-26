"use strict";

const DEFENSE_PRIORITY = [
  "fortress",
  "bastion",
  "gatehouse",
  "curtain_wall",
  "stone_wall",
  "watchtower",
  "palisade"
];

function selectAIDefenseBuilding(existingTypes, economy, buildingSpecs) {
  const existing = new Set(existingTypes || []);
  for (const type of DEFENSE_PRIORITY) {
    const spec = buildingSpecs[type];
    if (!spec || existing.has(type)) continue;
    const affordable = Object.entries(spec.cost || {}).every(
      ([resource, cost]) => Number(economy[resource] || 0) >= cost
    );
    if (affordable) return type;
  }
  return null;
}

module.exports = { DEFENSE_PRIORITY, selectAIDefenseBuilding };
