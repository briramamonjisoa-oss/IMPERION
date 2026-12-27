"use strict";

const UNIT_VISION_KM = Object.freeze({
  scout: 110,
  cavalry: 55,
  archer: 45,
  infantry: 35,
  siege: 22,
  villager: 12
});
const FLEET_VISION_KM = Object.freeze({ warship: 140 });

function distanceKm(a, b) {
  if (!a || !b || ![a.x, a.y, b.x, b.y].every(Number.isFinite)) return Infinity;
  const radians = value => value * Math.PI / 180;
  const dLat = radians(b.y - a.y);
  const dLon = radians(b.x - a.x);
  const lat1 = radians(a.y), lat2 = radians(b.y);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}


function createPublicWorldSnapshot(snapshot) {
  if (!snapshot) return snapshot;
  return {
    world: snapshot.world,
    territories: snapshot.territories,
    cities: snapshot.cities,
    buildings: snapshot.buildings,
    unitTypes: snapshot.unitTypes,
    serverTime: snapshot.serverTime
  };
}

function filterWorldSnapshotForPlayer(snapshot, countryCode) {
  if (!snapshot || !countryCode) return snapshot;
  const ownUnits = (snapshot.units || []).filter(unit => unit.country_code === countryCode);
  const ownUnitIds = new Set(ownUnits.map(unit => unit.id));
  const visibleUnitIds = new Set(ownUnitIds);
  const visibleUnit = unit => {
    if (unit.country_code === countryCode) return true;
    return ownUnits.some(observer => distanceKm(
      { x: observer.x, y: observer.y },
      { x: unit.x, y: unit.y }
    ) <= (UNIT_VISION_KM[observer.unit_type] || 20));
  };
  const visibleUnits = (snapshot.units || []).filter(unit => visibleUnit(unit));
  for (const unit of visibleUnits) visibleUnitIds.add(unit.id);

  const ownFleetPositions = (snapshot.fleetPositions || []).filter(fleet => fleet.countryCode === countryCode);
  const ownFleetIds = new Set(ownFleetPositions.map(fleet => fleet.fleetId));
  const visibleFleetIds = new Set(ownFleetIds);
  const visibleFleet = fleet => {
    if (fleet.countryCode === countryCode) return true;
    return ownFleetPositions.some(observer => distanceKm(
      { x: observer.lon, y: observer.lat },
      { x: fleet.lon, y: fleet.lat }
    ) <= (FLEET_VISION_KM[observer.shipType] || 80));
  };
  const fleetPositions = (snapshot.fleetPositions || []).filter(visibleFleet);
  for (const fleet of fleetPositions) visibleFleetIds.add(fleet.fleetId);

  const visibleBattles = (snapshot.battles || []).filter(battle =>
    battle.attacker_country === countryCode ||
    battle.defender_country === countryCode ||
    visibleUnitIds.has(battle.attacker_group_id) ||
    visibleUnitIds.has(battle.defender_group_id)
  );
  const battleIds = new Set(visibleBattles.map(battle => battle.id));
  const ownTerritoryIds = new Set((snapshot.territories || [])
    .filter(territory => territory.owner_country === countryCode)
    .map(territory => territory.territory_id));
  const visibleTerritoryIds = new Set(ownTerritoryIds);
  for (const structure of snapshot.structures || []) {
    if (structure.country_code === countryCode) visibleTerritoryIds.add(structure.territory_id);
  }
  const visibleStructures = (snapshot.structures || []).filter(structure =>
    structure.country_code === countryCode || ownTerritoryIds.has(structure.territory_id)
  );

  return {
    ...snapshot,
    economies: (snapshot.economies || []).filter(row => row.country_code === countryCode),
    militarySupply: (snapshot.militarySupply || []).filter(row => row.country_code === countryCode),
    militaryConvoys: (snapshot.militaryConvoys || []).filter(row => row.country_code === countryCode),
    territorySupply: (snapshot.territorySupply || []).filter(row => row.country_code === countryCode),
    populations: (snapshot.populations || []).filter(row => row.country_code === countryCode),
    construction: (snapshot.construction || []).filter(row => row.country_code === countryCode),
    constructionWorkers: (snapshot.constructionWorkers || []).filter(row => row.country_code === countryCode),
    recruitment: (snapshot.recruitment || []).filter(row => row.country_code === countryCode),
    research: (snapshot.research || []).filter(row => row.country_code === countryCode),
    workerOrders: (snapshot.workerOrders || []).filter(row => row.country_code === countryCode),
    units: visibleUnits,
    formations: (snapshot.formations || []).filter(formation => formation.country_code === countryCode),
    generals: (snapshot.generals || []).filter(general => general.country_code === countryCode),
    divisions: (snapshot.divisions || []).filter(division => division.country_code === countryCode),
    divisionGenerals: (snapshot.divisionGenerals || []).filter(general => general.country_code === countryCode),
    armies: (snapshot.armies || []).filter(army => army.country_code === countryCode),
    armyGenerals: (snapshot.armyGenerals || []).filter(general => general.country_code === countryCode),
    militaryOperations: (snapshot.militaryOperations || []).filter(operation => operation.country_code === countryCode),
    frontAssignments: (snapshot.frontAssignments || []).filter(assignment => assignment.country_code === countryCode),
    orders: (snapshot.orders || []).filter(order => ownUnitIds.has(order.group_id)),
    battles: visibleBattles,
    battleSpecialOrders: (snapshot.battleSpecialOrders || []).filter(row => battleIds.has(row.battle_id)),
    battleAssaultOrders: (snapshot.battleAssaultOrders || []).filter(row => battleIds.has(row.battle_id)),
    battleCityEntries: (snapshot.battleCityEntries || []).filter(row => battleIds.has(row.battle_id)),
    battleUrbanPositions: (snapshot.battleUrbanPositions || []).filter(row => battleIds.has(row.battle_id)),
    battleUrbanDistricts: (snapshot.battleUrbanDistricts || []).filter(row => battleIds.has(row.battle_id)),
    battleUrbanBuildings: (snapshot.battleUrbanBuildings || []).filter(row => battleIds.has(row.battle_id)),
    battleUrbanBuildingOrders: (snapshot.battleUrbanBuildingOrders || []).filter(row => battleIds.has(row.battle_id)),
    battleUrbanBuildingGarrisons: (snapshot.battleUrbanBuildingGarrisons || []).filter(row => battleIds.has(row.battle_id)),
    garrisons: (snapshot.garrisons || []).filter(row => row.owner_country === countryCode),
    structures: visibleStructures,
    fleetPositions,
    fleets: (snapshot.fleets || []).filter(fleet => visibleFleetIds.has(fleet.id)),
    airWings: (snapshot.airWings || []).filter(wing => wing.country_code === countryCode),
    airOrders: (snapshot.airOrders || []).filter(order => order.country_code === countryCode),
    navalOrders: (snapshot.navalOrders || []).filter(order => ownFleetIds.has(order.fleet_id)),
    navalBattles: (snapshot.navalBattles || []).filter(battle =>
      battle.attacker_country === countryCode || battle.defender_country === countryCode ||
      visibleFleetIds.has(battle.attacker_fleet_id) || visibleFleetIds.has(battle.defender_fleet_id)
    ),
    navalBattleOrders: (snapshot.navalBattleOrders || []).filter(order => ownFleetIds.has(order.fleet_id)),
    seaEncounters: (snapshot.seaEncounters || []).filter(encounter =>
      encounter.country_code === countryCode
    ),
    shipments: (snapshot.shipments || []).filter(shipment =>
      shipment.country_code === countryCode
    ),
    intelligenceReports: (snapshot.intelligenceReports || []).filter(report =>
      report.country_code === countryCode
    ),
    relations: (snapshot.relations || []).filter(relation =>
      relation.from_country === countryCode || relation.to_country === countryCode
    ),
    warGoals: (snapshot.warGoals || []).filter(goal => goal.country_code === countryCode),
    reconnaissance: {
      unitVision: UNIT_VISION_KM,
      fleetVision: FLEET_VISION_KM,
      visibleEnemyUnitCount: visibleUnits.filter(unit => unit.country_code !== countryCode).length,
      visibleEnemyFleetCount: fleetPositions.filter(fleet => fleet.countryCode !== countryCode).length
    }
  };
}

module.exports = { UNIT_VISION_KM, FLEET_VISION_KM, distanceKm, filterWorldSnapshotForPlayer, createPublicWorldSnapshot };
