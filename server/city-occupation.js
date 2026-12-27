"use strict";

function calculateCityCaptureImpact(population, prosperity, isCapital) {
  const currentPopulation = Math.max(0, Math.floor(Number(population) || 0));
  const currentProsperity = Math.max(0, Math.min(100, Number(prosperity) || 0));
  return {
    displacedPopulation: Math.min(currentPopulation, Math.floor(currentPopulation * 0.05)),
    remainingPopulation: Math.max(0, currentPopulation - Math.floor(currentPopulation * 0.05)),
    remainingProsperity: Math.max(0, currentProsperity - 15),
    nationalHappinessLoss: isCapital ? 12 : 0
  };
}

module.exports = { calculateCityCaptureImpact };
