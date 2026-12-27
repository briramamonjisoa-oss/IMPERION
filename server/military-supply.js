"use strict";

const FOOD_PER_HUNDRED_SOLDIERS_PER_MINUTE = 1;

function calculateMilitarySupply(totalSoldiers, foodAvailable, elapsedMinutes = 1) {
  const soldiers = Math.max(0, Math.floor(Number(totalSoldiers) || 0));
  const food = Math.max(0, Math.floor(Number(foodAvailable) || 0));
  const minutes = Math.max(0, Number(elapsedMinutes) || 0);
  const requiredFood = Math.ceil(soldiers / 100 * FOOD_PER_HUNDRED_SOLDIERS_PER_MINUTE * minutes);
  const consumedFood = Math.min(food, requiredFood);
  const coverage = requiredFood === 0 ? 1 : consumedFood / requiredFood;
  return {
    requiredFood,
    consumedFood,
    coverage,
    supplied: coverage >= 1
  };
}

function calculateSupplyMorale(morale, coverage) {
  const current = Math.max(0, Math.min(100, Number(morale) || 0));
  const ratio = Math.max(0, Math.min(1, Number(coverage) || 0));
  if (ratio >= 1) return Math.min(100, current + 1);
  return Math.max(0, current - Math.max(1, Math.ceil((1 - ratio) * 3)));
}

module.exports = {
  FOOD_PER_HUNDRED_SOLDIERS_PER_MINUTE,
  calculateMilitarySupply,
  calculateSupplyMorale
};
