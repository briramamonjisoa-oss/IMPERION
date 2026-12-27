"use strict";

const AIRCRAFT = Object.freeze({
  fighter: Object.freeze({ label: "Chasseur", power: 10, rangeKm: 1800, speed: 850, cost: { oil: 90, iron: 100, gold: 90 }, requiredTech: "flight", duration: 100 }),
  bomber: Object.freeze({ label: "Bombardier", power: 16, rangeKm: 2600, speed: 650, cost: { oil: 140, iron: 150, gold: 140 }, requiredTech: "flight", duration: 130 }),
  helicopter: Object.freeze({ label: "Hélicoptère d'assaut", power: 12, rangeKm: 900, speed: 320, cost: { oil: 110, iron: 120, gold: 120 }, requiredTech: "flight", duration: 120 }),
  jet_fighter: Object.freeze({ label: "Chasseur à réaction", power: 18, rangeKm: 3200, speed: 1500, cost: { oil: 220, iron: 220, gold: 240 }, requiredTech: "jet_propulsion", duration: 170 }),
  strategic_bomber: Object.freeze({ label: "Bombardier stratégique", power: 24, rangeKm: 5200, speed: 900, cost: { oil: 300, iron: 280, gold: 320 }, requiredTech: "jet_propulsion", duration: 210 }),
  drone: Object.freeze({ label: "Drone de reconnaissance et de frappe", power: 8, rangeKm: 2400, speed: 500, cost: { oil: 130, iron: 100, gold: 180 }, requiredTech: "drone_warfare", duration: 150 })
});

function getAircraft(type) { return AIRCRAFT[type] || null; }
function distanceKm(a, b) {
  if (!a || !b || ![a.x,a.y,b.x,b.y].every(Number.isFinite)) return Infinity;
  const r=v=>v*Math.PI/180, dLat=r(b.y-a.y), dLon=r(b.x-a.x), lat1=r(a.y), lat2=r(b.y);
  const h=Math.sin(dLat/2)**2+Math.cos(lat1)*Math.cos(lat2)*Math.sin(dLon/2)**2;
  return 6371*2*Math.asin(Math.min(1,Math.sqrt(h)));
}
function calculateAirMissionLosses(airPower, targetPower, random=Math.random) {
  const ratio=Math.max(0,Number(targetPower)||0)/Math.max(1,Number(airPower)||0);
  return Math.max(0,Math.floor(Math.min(0.35,ratio*0.08)*random()*10));
}
function calculateAirStrikeCasualties(airPower, targetQuantity, random=Math.random) {
  const quantity=Math.max(0,Math.floor(Number(targetQuantity)||0));
  if(!quantity)return 0;
  return Math.min(quantity,Math.max(1,Math.floor(Math.max(0,airPower)*0.12*random())));
}
module.exports={AIRCRAFT,getAircraft,distanceKm,calculateAirMissionLosses,calculateAirStrikeCasualties};
