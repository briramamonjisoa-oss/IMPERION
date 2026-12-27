"use strict";

const NAVAL_SHIPS = Object.freeze({
  warship: Object.freeze({ label: "Navire de guerre", power: 8, speed: 5, cost: { wood: 180, iron: 60, gold: 50 }, requiredTech: null, duration: 90 }),
  frigate: Object.freeze({ label: "Frégate", power: 11, speed: 5, cost: { wood: 220, iron: 90, gold: 80 }, requiredTech: "mechanical_engineering", duration: 120 }),
  destroyer: Object.freeze({ label: "Destroyer", power: 15, speed: 5, cost: { wood: 160, iron: 180, coal: 90, gold: 130 }, requiredTech: "industrial_chemistry", duration: 150 }),
  submarine: Object.freeze({ label: "Sous-marin", power: 18, speed: 6, cost: { iron: 180, oil: 120, gold: 150 }, requiredTech: "motorization", duration: 180 }),
  carrier: Object.freeze({ label: "Porte-avions", power: 22, speed: 7, cost: { iron: 300, oil: 220, gold: 260 }, requiredTech: "electrification", duration: 240 })
});

function getNavalShipPower(shipType) {
  return NAVAL_SHIPS[shipType]?.power || NAVAL_SHIPS.warship.power;
}

function getNavalShipSpeed(shipType) {
  return NAVAL_SHIPS[shipType]?.speed || NAVAL_SHIPS.warship.speed;
}

const NAVAL_STANCES = Object.freeze({
  aggressive: Object.freeze({ attack: 1.25, defense: 0.8 }),
  balanced: Object.freeze({ attack: 1, defense: 1 }),
  defensive: Object.freeze({ attack: 0.85, defense: 1.3 }),
  evasive: Object.freeze({ attack: 0.65, defense: 1.5 })
});

function getNavalStanceFactors(stance = "balanced") {
  return NAVAL_STANCES[stance] || NAVAL_STANCES.balanced;
}

function calculateNavalCasualties(attackerPower, defenderPower, attackerStance = "balanced", defenderStance = "balanced", random = Math.random) {
  const attacker = getNavalStanceFactors(attackerStance);
  const defender = getNavalStanceFactors(defenderStance);
  const attackerLoss = Math.max(0, Math.floor(
    (defenderPower * defender.attack) / Math.max(1, attackerPower * attacker.defense) * random() * 2
  ));
  const defenderLoss = Math.max(0, Math.floor(
    (attackerPower * attacker.attack) / Math.max(1, defenderPower * defender.defense) * random() * 2
  ));
  return { attackerLoss, defenderLoss };
}

function resolveNavalBattleOutcome(attackerAlive, defenderAlive) {
  if (attackerAlive && defenderAlive) return null;
  if (attackerAlive) return "attacker";
  if (defenderAlive) return "defender";
  return "draw";
}

module.exports = {
  NAVAL_SHIPS,
  getNavalShipPower,
  getNavalShipSpeed,
  NAVAL_STANCES,
  getNavalStanceFactors,
  calculateNavalCasualties,
  resolveNavalBattleOutcome
};
