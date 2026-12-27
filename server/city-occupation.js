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


function calculateOccupationTick({ unrest, prosperity, garrisonCount, isCapital }) {
  const security = Math.max(0, Math.floor(Number(garrisonCount) || 0));
  const orderBonus = Math.min(6, Math.floor(security / 5) * 2);
  const prosperityPressure = Number(prosperity) < 30 ? 2 : 0;
  const capitalPressure = isCapital ? 2 : 0;
  const change = 3 + prosperityPressure + capitalPressure - orderBonus;
  return Math.max(0, Math.min(100, Math.floor(Number(unrest) || 0) + change));
}

function calculateOccupationGrowthFactor(unrest) {
  return Math.max(0.25, 1 - Math.max(0, Math.min(100, Number(unrest) || 0)) / 125);
}

function calculateCapitalDefenseFactor(isCapital) {
  return isCapital ? 1.15 : 1;
}


function resolveOccupationUprising({ unrest, garrisonCount }) {
  const currentUnrest = Math.max(0, Math.min(100, Math.floor(Number(unrest) || 0)));
  const garrison = Math.max(0, Math.floor(Number(garrisonCount) || 0));
  if (currentUnrest < 90) return { triggered: false, recaptured: false, garrisonLosses: 0, remainingUnrest: currentUnrest, resistanceStrength: 0 };
  const resistanceStrength = Math.max(10, Math.floor(currentUnrest / 4));
  if (garrison <= resistanceStrength) {
    return { triggered: true, recaptured: true, garrisonLosses: garrison, remainingUnrest: 0, resistanceStrength };
  }
  return {
    triggered: true, recaptured: false,
    garrisonLosses: Math.min(garrison, Math.ceil(resistanceStrength * 0.25)),
    remainingUnrest: Math.max(45, currentUnrest - 35), resistanceStrength
  };
}


function getOccupationAutonomyStatus(unrest) {
  const pressure = Math.max(0, Math.min(100, Math.floor(Number(unrest) || 0)));
  if (pressure >= 80) return "autonomous";
  if (pressure >= 60) return "autonomy_demand";
  return "integrating";
}

function calculateAutonomyUnrestRelief(unrest, autonomyStatus) {
  const pressure = Math.max(0, Math.min(100, Math.floor(Number(unrest) || 0)));
  if (autonomyStatus === "autonomous") return Math.max(0, pressure - 2);
  return pressure;
}

module.exports = { calculateCityCaptureImpact, calculateOccupationTick, calculateOccupationGrowthFactor, calculateCapitalDefenseFactor, resolveOccupationUprising, getOccupationAutonomyStatus, calculateAutonomyUnrestRelief };



