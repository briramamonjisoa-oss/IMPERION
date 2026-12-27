"use strict";

const AMMUNITION_UNITS = new Set(["archer","musket","siege","trebuchet","artillery","tank"]);
const FUEL_UNITS = new Set(["tank","artillery"]);

function getConvoyResource(resource) {
  const values = {
    food: { stock: "food", economy: "food" },
    ammunition: { stock: "ammunition", economy: "iron" },
    fuel: { stock: "fuel", economy: "oil" }
  };
  return values[resource] || null;
}

function calculateCombatLogistics(unitType, quantity, ammunitionAvailable, fuelAvailable) {
  const count = Math.max(0, Math.floor(Number(quantity) || 0));
  const ammunitionRequired = AMMUNITION_UNITS.has(unitType) ? Math.ceil(count / 10) : 0;
  const fuelRequired = FUEL_UNITS.has(unitType) ? Math.ceil(count / 5) : 0;
  const ammoStock = Math.max(0, Math.floor(Number(ammunitionAvailable) || 0));
  const fuelStock = Math.max(0, Math.floor(Number(fuelAvailable) || 0));
  const ammunitionCoverage = ammunitionRequired ? Math.min(1, ammoStock / ammunitionRequired) : 1;
  const fuelCoverage = fuelRequired ? Math.min(1, fuelStock / fuelRequired) : 1;
  return {
    ammunitionRequired,
    fuelRequired,
    ammunitionConsumed: Math.min(ammoStock, ammunitionRequired),
    fuelConsumed: Math.min(fuelStock, fuelRequired),
    ammunitionCoverage,
    fuelCoverage,
    combatFactor: (0.6 + 0.4 * ammunitionCoverage) * (0.65 + 0.35 * fuelCoverage),
    supplied: ammunitionCoverage >= 1 && fuelCoverage >= 1
  };
}

module.exports = { getConvoyResource, calculateCombatLogistics };
