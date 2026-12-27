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

const UNIT_POWER = Object.freeze({
  villager: 1,
  infantry: 5,
  archer: 4,
  cavalry: 7,
  scout: 2,
  siege: 9,
  knight: 10,
  trebuchet: 12,
  musket: 8,
  tank: 16,
  artillery: 14
});

function calculateTerritoryDefenseScore(garrisons = [], buildings = []) {
  const garrisonPower = garrisons.reduce((total, garrison) => {
    const quantity = Math.max(0, Number(garrison.quantity ?? garrison.soldiers ?? 0));
    return total + quantity * (UNIT_POWER[garrison.unit_type ?? garrison.unitType] || 0);
  }, 0);

  const buildingPower = buildings.reduce((total, building) => {
    const type = building.building_type ?? building.type;
    const basePower = DEFENSE_POWER[type] || 0;
    const durability = Math.max(0, Math.min(100, Number(building.durability ?? 100)));
    return total + basePower * durability / 100;
  }, 0);

  return garrisonPower + buildingPower;
}

function selectAISiegeAssault(unitType, fortifications = []) {
  const hasIntactWall = fortifications.some(building =>
    ["palisade", "stone_wall", "curtain_wall", "gatehouse", "bastion", "fortress"].includes(
      building.building_type ?? building.type
    ) && Number(building.durability ?? 100) > 0
  );
  if (!hasIntactWall) return null;
  if (unitType === "siege" || unitType === "trebuchet") return "breach";
  if (unitType === "infantry") return "ladder";
  return null;
}

function shouldCommitToEnemy(committedStrength, enemyStrength, maximumRatio = 1.25) {
  const committed = Math.max(0, Number(committedStrength) || 0);
  const enemy = Math.max(0, Number(enemyStrength) || 0);
  if (enemy <= 0) return false;
  return committed < enemy * maximumRatio;
}


function selectAIBattleReinforcement(engagedGroup, supportGroups = [], maximumDistance = 2.5) {
  if (!engagedGroup || !Number.isFinite(Number(engagedGroup.x)) || !Number.isFinite(Number(engagedGroup.y))) return null;
  const candidates = supportGroups
    .filter(group => group && group.id !== engagedGroup.id &&
      group.unit_type === engagedGroup.unit_type &&
      Number(group.quantity) > 0 &&
      Number.isFinite(Number(group.x)) && Number.isFinite(Number(group.y)))
    .map(group => ({ group, distance: Math.hypot(Number(group.x) - Number(engagedGroup.x), Number(group.y) - Number(engagedGroup.y)) }))
    .filter(item => item.distance <= maximumDistance)
    .sort((a, b) => a.distance - b.distance);
  return candidates.length ? candidates[0].group : null;
}

function calculateOccupationGarrison(survivingQuantity, existingGarrison = 0, maximumGarrison = 8) {
  const available = Math.max(0, Math.floor(Number(survivingQuantity) || 0) - 3);
  const capacity = Math.max(0, Math.floor(maximumGarrison - (Number(existingGarrison) || 0)));
  return Math.min(capacity, Math.floor(available * 0.2));
}

function scoreAIAttackTarget({ distance = 0, defenseScore = 0, isCapital = false, strategicValue = 0 } = {}) {
  return Number(distance || 0) + Number(defenseScore || 0) * 0.12 - (isCapital ? 4 : 0) - Math.max(0, Number(strategicValue) || 0);
}

module.exports = {
  DEFENSE_POWER,
  UNIT_POWER,
  calculateTerritoryDefenseScore,
  scoreAIAttackTarget,
  shouldCommitToEnemy,
  selectAISiegeAssault,
  selectAIBattleReinforcement,
  calculateOccupationGarrison
};
