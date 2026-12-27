"use strict";

const TACTIC_FACTORS=Object.freeze({attack:1.12,defend:0.9,hold:0.96});
const SPECIAL_ATTACK_FACTORS=Object.freeze({charge:1.5,volley:1.4,bombard:1.65});

function calculateTacticFactors({attackerTactic="attack",defenderTactic="defend",attackerSpecial=null,defenderSpecial=null}={}){
  const attackerFactor=(TACTIC_FACTORS[attackerTactic]||1)*(SPECIAL_ATTACK_FACTORS[attackerSpecial]||1);
  const defenderBase=defenderTactic==="defend"?1.12:defenderTactic==="hold"?1.06:1;
  // Brace adds 25% to the defender's selected stance, rather than weakening it.
  const defenderFactor=defenderBase*(defenderSpecial==="brace"?1.25:1);
  const casualtyProtection={defend:0.8,hold:0.9};
  const attackerCasualtyFactor=casualtyProtection[attackerTactic]||1;
  const defenderCasualtyFactor=casualtyProtection[defenderTactic]||1;
  return {attackerFactor,defenderFactor,attackerCasualtyFactor,defenderCasualtyFactor};
}

function calculateElevationCombatFactors({ attackerElevation, defenderElevation, thresholdMeters = 80 } = {}) {
  if (!Number.isFinite(attackerElevation) || !Number.isFinite(defenderElevation))
    return { attackerPowerFactor: 1, defenderPowerFactor: 1, attackerCasualtyFactor: 1, defenderCasualtyFactor: 1, advantage: "neutral" };

  const difference = attackerElevation - defenderElevation;
  if (difference >= thresholdMeters)
    return { attackerPowerFactor: 1.15, defenderPowerFactor: 1, attackerCasualtyFactor: 0.9, defenderCasualtyFactor: 1, advantage: "attacker_high_ground" };
  if (difference <= -thresholdMeters)
    return { attackerPowerFactor: 1, defenderPowerFactor: 1.15, attackerCasualtyFactor: 1, defenderCasualtyFactor: 0.9, advantage: "defender_high_ground" };
  return { attackerPowerFactor: 1, defenderPowerFactor: 1, attackerCasualtyFactor: 1, defenderCasualtyFactor: 1, advantage: "neutral" };
}

function calculateBattleCasualties({
  attackPower,defendPower,attackerQuantity,defenderQuantity,
  attackerCasualtyFactor=1,defenderCasualtyFactor=1,
  urbanAttackFactor=1,urbanDefendFactor=1,
  towerDamage=0,urbanGarrisonTowerDamage=0,random=Math.random
}){
  const attackerLoss=Math.min(Math.max(0,attackerQuantity),Math.max(0,
    Math.floor(Math.floor(defendPower/Math.max(1,attackPower)*random()*2*urbanDefendFactor)*attackerCasualtyFactor)
      +Math.floor(towerDamage+urbanGarrisonTowerDamage)));
  const defenderLoss=Math.min(Math.max(0,defenderQuantity),Math.max(0,
    Math.floor(Math.floor(attackPower/Math.max(1,defendPower)*random()*2*urbanAttackFactor)*defenderCasualtyFactor)));
  return {attackerLoss,defenderLoss};
}

function calculateGarrisonCasualties({fieldGarrisonCount=0,buildingGarrisonCount=0,attackPower=0,defendPower=0,random=Math.random}={}){
  const total=Math.max(0,Number(fieldGarrisonCount)||0)+Math.max(0,Number(buildingGarrisonCount)||0);
  return Math.min(total,Math.max(0,Math.floor(Math.max(0,attackPower)/Math.max(1,defendPower)*random()*2)));
}

function evaluateBattleOutcome({attackerRemaining=0,defenderRemaining=0,garrisonRemaining=0}={}){
  if(Number(attackerRemaining)<=0)return {resolved:true,winner:"defender"};
  if(Number(defenderRemaining)<=0&&Number(garrisonRemaining)<=0)return {resolved:true,winner:"attacker"};
  return {resolved:false,winner:null};
}

function isSafeRetreatTerritory({territoryId,battleTerritoryId}={}){
  return Boolean(territoryId)&&territoryId!==battleTerritoryId;
}

function shouldRetreatFromBattle({quantity=0,morale=0,threshold=18}={}){
  return Number(quantity)>0&&Number(morale)<=threshold;
}

module.exports={calculateTacticFactors,calculateElevationCombatFactors,calculateBattleCasualties,shouldRetreatFromBattle,isSafeRetreatTerritory,evaluateBattleOutcome,calculateGarrisonCasualties};
