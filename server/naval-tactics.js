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

module.exports = { NAVAL_SHIPS, getNavalShipPower, getNavalShipSpeed, NAVAL_STANCES, getNavalStanceFactors, calculateNavalCasualties, resolveNavalBattleOutcome };
