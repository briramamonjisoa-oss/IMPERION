"use strict";

const DEFENSE_POWER = Object.freeze({
  palisade: 15,
  stone_wall: 35,
  watchtower: 20,
  fortress: 80,
  gatehouse: 45,
  curtain_wall: 55,
  bastion: 65
});

function calculateTerritoryDefenseScore(garrisons, buildings) {
  const unitPower = { villager: 1, infantry: 5, archer: 4, cavalry: 7, scout: 2 };
  const garrisonPower = (garrisons || []).reduce(
    (sum, unit) => sum + (unitPower[unit.unit_type] || 1) * Number(unit.quantity || 0), 0
  );
  const fortificationPower = (buildings || []).reduce(
    (sum, building) => sum + (DEFENSE_POWER[building.building_type] || 0)
      * Math.max(0, Math.min(100, Number(building.durability ?? 100))) / 100, 0
  );
  return garrisonPower + fortificationPower;
}

function scoreAIAttackTarget({ distance, defenseScore, isCapital }) {
  return Number(distance) + Number(defenseScore || 0) * 0.12 - (isCapital ? 4 : 0);
}

module.exports = { DEFENSE_POWER, calculateTerritoryDefenseScore, scoreAIAttackTarget };
