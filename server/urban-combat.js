"use strict";

function parseStreetNode(value) {
  const match = /^street-(\d+)-(\d+)$/.exec(String(value || ""));
  return match ? { x: Number(match[1]), y: Number(match[2]) } : null;
}

function getUrbanCombatFactors({ insideCity, inContact, attackerUnitType, defenderUnitType }) {
  if (!insideCity) return { attacker: 1, defender: 1 };
  const contactFactors = { infantry: 1.25, cavalry: 0.9, archer: 0.65, siege: 0.35, scout: 0.8, villager: 0.2 };
  const separatedFactors = { infantry: 0.15, cavalry: 0.15, archer: 0.55, siege: 0.15, scout: 0.15, villager: 0.1 };
  const factors = inContact ? contactFactors : separatedFactors;
  return { attacker: factors[attackerUnitType] ?? 0.15, defender: factors[defenderUnitType] ?? 0.15 };
}

function resolveUrbanContact(firstNode, secondNode) {
  const first = parseStreetNode(firstNode);
  const second = parseStreetNode(secondNode);
  if (!first || !second) return null;
  const distance = Math.abs(first.x - second.x) + Math.abs(first.y - second.y);
  if (distance > 1) return null;
  return { nodeId: distance === 0 ? firstNode : secondNode, distance };
}

module.exports = { resolveUrbanContact, getUrbanCombatFactors };
