"use strict";

const CAPITULATION_PROTECTORATE_MS = 24 * 60 * 60 * 1000;

function shouldAIGrantCapitulation({
  requesterStrength = 0,
  defenderStrength = 0,
  requesterTerritories = 0,
  defenderTerritories = 0
}) {
  const requester = Math.max(0, Number(requesterStrength) || 0);
  const defender = Math.max(0, Number(defenderStrength) || 0);
  const losingLand = Math.max(0, Number(requesterTerritories) || 0);
  const winningLand = Math.max(0, Number(defenderTerritories) || 0);
  if (defender <= 0 || winningLand <= 0) return false;
  return requester <= defender * 0.65 || (losingLand <= 1 && winningLand >= 2);
}

function capitulationExpiry(now = Date.now()) {
  return now + CAPITULATION_PROTECTORATE_MS;
}

module.exports = {
  CAPITULATION_PROTECTORATE_MS,
  shouldAIGrantCapitulation,
  capitulationExpiry
};
