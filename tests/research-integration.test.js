"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const server = fs.readFileSync(path.join(root, "server/index.js"), "utf8");
const reconnaissance = fs.readFileSync(path.join(root, "server/reconnaissance.js"), "utf8");
const unityApi = fs.readFileSync(path.join(root, "client-unity/Assets/Scripts/Networking/ImperionApiClient.cs"), "utf8");
const unityHud = fs.readFileSync(path.join(root, "client-unity/Assets/Scripts/World/WorldSnapshotOverlay.cs"), "utf8");
const unityTerritoryHud = fs.readFileSync(path.join(root, "client-unity/Assets/Scripts/Map/WorldTerritoryOverlay.cs"), "utf8");

test("research is persisted and completed by the authoritative world simulation", () => {
  assert.match(server, /CREATE TABLE IF NOT EXISTS country_research/);
  assert.match(server, /UNIQUE\(country_code,tech_id\)/);
  assert.match(server, /SELECT \* FROM country_research WHERE completed=0 AND completes_at<=\?/);
  assert.match(server, /UPDATE country_research SET completed=1/);
  assert.match(server, /research\.completed/);
});

test("research start endpoint validates ownership, prerequisites, active queue and resources", () => {
  assert.match(server, /url\.pathname === "\/api\/research"/);
  assert.match(server, /isTechUnlocked\(tech\.id, completedTechIds\)/);
  assert.match(server, /SELECT 1 FROM country_research WHERE country_code=\? AND completed=0/);
  assert.match(server, /Ressources insuffisantes/);
  assert.match(server, /research\.started/);
});

test("advanced units and buildings require their researched technology", () => {
  assert.match(server, /spec\.requiredTech && !getCompletedTechIds\(owner\.country_code\)\.includes\(spec\.requiredTech\)/);
  assert.match(server, /requiredTech: "iron_working"/);
  assert.match(server, /requiredTech: "masonry"/);
  assert.match(server, /requiredTech: "feudal_organization"/);
  assert.match(server, /requiredTech: "steam_power"/);
});

test("technology research remains private to its owning country", () => {
  assert.match(reconnaissance, /research: \(snapshot\.research \|\| \[\]\)\.filter\(row => row\.country_code === countryCode\)/);
});

test("Unity exposes the research command and progression panel", () => {
  assert.match(unityApi, /StartResearchAsync\(string techId\)/);
  assert.match(unityApi, /"\/api\/research"/);
  assert.match(unityHud, /DrawResearchControls\(\)/);
  assert.match(unityHud, /availableTechnologies/);
});


test("AI countries share the persistent economy and autonomously start research", () => {
  assert.match(server, /SELECT country_code FROM players UNION SELECT country_code FROM ai_countries/);
  assert.match(server, /selectAIResearch\(completedTechIds, currentEconomy \|\| \{\}, ai\.personality, aiAtWar\)/);
  assert.match(server, /research\.ai_started/);
  assert.match(server, /aiAtWar = Boolean\(db\.prepare/);
  assert.match(server, /aiCompletedTechIds\.includes\("iron_working"\)/);
});

test("AI technology selection differentiates military and industrial personalities", () => {
  const research = fs.readFileSync(path.join(root, "server/research.js"), "utf8");
  assert.match(research, /military: \{/);
  assert.match(research, /industrial: \{/);
  assert.match(research, /if \(atWar && \["iron_working", "mechanical_engineering", "steam_power"\]/);
  assert.match(research, /selectAIResearch/);
});

test("era-specific production buildings require their matching technologies and produce resources", () => {
  const buildings = [
    ["workshop", "mechanical_engineering", "iron"],
    ["printing_house", "printing_press", "gold"],
    ["university", "scientific_method", "gold"],
    ["factory", "steam_power", "iron"],
    ["steelworks", "industrial_chemistry", "iron"],
    ["power_plant", "electrification", "gold"],
    ["data_center", "computing", "gold"],
    ["advanced_materials_plant", "advanced_materials", "iron"]
  ];
  const buildingLines = server.split("\n");
  for (const [type, technology, resource] of buildings) {
    const line = buildingLines.find(entry => entry.includes(type + ": {"));
    assert.ok(line, "Missing server building spec: " + type);
    assert.ok(line.includes('requiredTech: "' + technology + '"'), type + " must require " + technology);
    assert.ok(line.includes("production: {") && line.includes(resource + ":"), type + " must produce " + resource);
  }
  assert.match(server, /eraProductionPriority/);
  assert.match(server, /existingProductionBuildings/);
});

test("Unity province management exposes the eight technology-gated industry buildings", () => {
  for (const type of ["workshop", "printing_house", "university", "factory", "steelworks", "power_plant", "data_center", "advanced_materials_plant"])
    assert.match(unityTerritoryHud, new RegExp('BuildStructureAsync\\("' + type + '"\\)'));
});

test("later-era military units are gated by research and have distinct strategic power", () => {
  const unitLines = server.split("\n");
  const units = [
    ["knight", "feudal_organization"],
    ["trebuchet", "mechanical_engineering"],
    ["musket", "industrial_chemistry"],
    ["tank", "motorization"]
  ];
  for (const [type, technology] of units) {
    const line = unitLines.find(entry => entry.includes(type + ": {"));
    assert.ok(line, "Missing unit spec: " + type);
    assert.ok(line.includes('requiredTech: "' + technology + '"'), type + " must require " + technology);
  }
  assert.match(server, /knight:10/);
  assert.match(server, /trebuchet:12/);
  assert.match(server, /musket:8/);
  assert.match(server, /tank:16/);
  assert.match(server, /\["siege","trebuchet"\]\.includes\(assaultGroup\.unit_type\)/);
  assert.match(server, /advancedMilitaryCandidates/);
});

test("Unity exposes later-era military recruitment and combat orders", () => {
  for (const type of ["knight", "trebuchet", "musket", "tank"])
    assert.match(unityHud, new RegExp('RecruitUnitAsync\\("' + type + '"'));
  assert.match(unityHud, /selectedGroupType == "knight"/);
  assert.match(unityHud, /selectedGroupType == "trebuchet"/);
  assert.match(unityHud, /selectedGroupType == "musket"/);
  assert.match(unityHud, /selectedGroupType == "tank"/);
});

test("naval fleet construction is server-authoritative and technology-gated", () => {
  assert.match(server, /url\.pathname===\"\/api\/naval\/build\"/);
  assert.match(server, /Un chantier naval opérationnel est requis/);
  assert.match(server, /NAVAL_SHIPS\[input\.shipType\]/);
  assert.match(server, /spec\.requiredTech&&!getCompletedTechIds\(owner\.country_code\)\.includes\(spec\.requiredTech\)/);
  assert.match(server, /Limite de 12 flottes atteinte/);
});

test("Unity exposes naval fleet construction through the authenticated API", () => {
  assert.match(unityApi, /BuildNavalFleetAsync\(string cityId, string shipType, int quantity\)/);
  assert.match(unityApi, /\/api\/naval\/build/);
  assert.match(unityHud, /BuildNavalFleetAsync\("frigate"/);
  assert.match(unityHud, /BuildNavalFleetAsync\("destroyer"/);
  assert.match(unityHud, /BuildNavalFleetAsync\("submarine"/);
  assert.match(unityHud, /BuildNavalFleetAsync\("carrier"/);
});


test("aviation progression and airbase infrastructure are research-gated", () => {
  const research = fs.readFileSync(path.join(root, "server/research.js"), "utf8");
  assert.match(research, /id: "flight"/);
  assert.match(research, /id: "jet_propulsion"/);
  assert.match(research, /id: "drone_warfare"/);
  assert.match(server, /airbase: \{ label: "Base aérienne"/);
  assert.match(server, /requiredTech: "flight"/);
});

test("air wing production and air missions are server-authoritative", () => {
  assert.match(server, /CREATE TABLE IF NOT EXISTS air_wings/);
  assert.match(server, /CREATE TABLE IF NOT EXISTS air_orders/);
  assert.match(server, /\/api\/air\/build/);
  assert.match(server, /\/api\/air\/mission/);
  assert.match(server, /Une base aérienne opérationnelle est requise/);
  assert.match(server, /Une déclaration de guerre active est nécessaire/);
  assert.match(server, /air\.mission_resolved/);
});

test("Unity exposes airbase construction and aircraft production", () => {
  const territoryHud = fs.readFileSync(path.join(root, "client-unity/Assets/Scripts/Map/WorldTerritoryOverlay.cs"), "utf8");
  assert.match(territoryHud, /BuildStructureAsync\("airbase"\)/);
  assert.match(unityApi, /BuildAirWingAsync\(string cityId, string aircraftType, int quantity\)/);
  assert.match(unityApi, /SendAirMissionAsync\(string wingId, string mission, string targetType, string targetId\)/);
  assert.match(unityApi, /SendAirReconAsync\(string wingId, float longitude, float latitude\)/);
  assert.match(unityHud, /BuildAirWingAsync\("fighter"/);
  assert.match(unityHud, /BuildAirWingAsync\("strategic_bomber"/);
  assert.match(unityHud, /LaunchAirMissionAsync\(wing\.id, targetType, report\.target_id\)/);
  assert.match(unityHud, /Frapper /);
});


test("AI air doctrine produces wings and dispatches range-limited strikes", () => {
  assert.match(server, /ai\.airbase_started/);
  assert.match(server, /ai\.air_wing_built/);
  assert.match(server, /ai\.air_mission_started/);
  assert.match(server, /distanceKm\(center,\{x:enemy\.x,y:enemy\.y\}\)/);
});

test("air wings and missions are filtered to their owning country", () => {
  assert.match(reconnaissance, /airWings: \(snapshot\.airWings \|\| \[\]\)\.filter\(wing => wing\.country_code === countryCode\)/);
  assert.match(reconnaissance, /airOrders: \(snapshot\.airOrders \|\| \[\]\)\.filter\(order => order\.country_code === countryCode\)/);
});


test("completed aerial reconnaissance creates temporary intelligence reports", () => {
  assert.match(server, /order\.mission==="recon"/);
  assert.match(server, /radiusKm=wing\.aircraft_type==="drone"\?500:350/);
  assert.match(server, /INSERT INTO intelligence_reports/);
  assert.match(server, /expiresAt=timestamp\+30\*60\*1000/);
  assert.match(server, /upsertReport\.run\(order\.country_code,"land_unit"/);
  assert.match(server, /upsertReport\.run\(order\.country_code,"fleet"/);
});


test("combined air support can target an active land battle and damages only its opposing side", () => {
  assert.match(server, /mission==="strike"&&targetType==="battle"/);
  assert.match(server, /SELECT \* FROM battles WHERE id=\? AND status='active'/);
  assert.match(server, /order\.target_type==="battle"/);
  assert.match(server, /battle\.attacker_country===order\.country_code\?battle\.defender_group_id:battle\.attacker_group_id/);
  assert.match(unityHud, /LaunchAirMissionAsync\(wing\.id, "battle", battle\.id\)/);
});

test("naval interception validates the attacking fleet using its owner country", () => {
  assert.match(server, /SELECT \* FROM naval_fleets WHERE id=\? AND country_code=\?"/);
  assert.doesNotMatch(server, /country_code=\? undefined/);
});


test("industrial chemistry unlocks field artillery for players and AI armies", () => {
  const research = fs.readFileSync(path.join(root, "server/research.js"), "utf8");
  assert.match(research, /id: "industrial_chemistry"[^\n]*unlocks: \["artillery"\]/);
  assert.match(server, /artillery: \{ label: "Artillerie de campagne"/);
  assert.match(server, /artillery:14/);
  assert.match(server, /advancedMilitaryCandidates\.push\("artillery"\)/);
  assert.match(server, /artillery:\["attack","defend","hold","bombard","retreat"\]/);
  assert.match(unityHud, /RecruitUnitAsync\("artillery", 1\)/);
  assert.match(unityHud, /selectedGroupType == "artillery"/);
});


test("AI campaign target selection values cities and strategic infrastructure", () => {
  assert.match(server, /const strategicValue=/);
  assert.match(server, /factory","steelworks","power_plant","university","airbase","shipyard","oil_well","data_center/);
  assert.match(server, /strategicValue:item\.strategicValue/);
  assert.match(server, /artillery:14/);
});


test("AI automatically stations a limited occupation force after conquering a province", () => {
  assert.match(server, /calculateOccupationGarrison\(survivingAttacker\.quantity/);
  assert.match(server, /attackerIsAI/);
  assert.match(server, /ai\.territory_occupation/);
  assert.match(server, /unit_groups SET quantity=quantity-\?/);
  assert.match(server, /ON CONFLICT\(territory_id,unit_type\) DO UPDATE SET quantity=quantity\+excluded\.quantity/);
});

test("army food supply is persistent, consumes country food and affects marching speed", () => {
  assert.match(server, /CREATE TABLE IF NOT EXISTS military_supply/);
  assert.match(server, /calculateMilitarySupply\(totalSoldiers/);
  assert.match(server, /military\.supply_shortage/);
  assert.match(server, /military\.supply_restored/);
  assert.match(server, /calculateSupplyMorale\(group\.morale,supply\.coverage\)/);
  assert.match(server, /const moraleFactor=Math\.max\(0\.5/);
  assert.match(server, /country_economy SET food=MAX\(0,food-\?\)/);
});


test("military supply status is visible only to its owning country and rendered in Unity", () => {
  const reconnaissance = fs.readFileSync(path.join(root, "server/reconnaissance.js"), "utf8");
  assert.match(server, /militarySupply=db\.prepare\("SELECT country_code,last_tick_at,supplied FROM military_supply/);
  assert.match(server, /economies, militarySupply, populations/);
  assert.match(reconnaissance, /militarySupply: \(snapshot\.militarySupply \|\| \[\]\)\.filter\(row => row\.country_code === countryCode\)/);
  assert.match(unityHud, /public MilitarySupply\[\] militarySupply/);
  assert.match(unityHud, /Ravitaillement militaire : assuré/);
  assert.match(unityHud, /Ravitaillement militaire insuffisant/);
});

test("military supply depots are buildable and improve army food efficiency", () => {
  const territoryHud = fs.readFileSync(path.join(root, "client-unity/Assets/Scripts/Map/WorldTerritoryOverlay.cs"), "utf8");
  assert.match(server, /supply_depot: \{ label: "Dépôt de ravitaillement"/);
  assert.match(server, /building_type='supply_depot'/);
  assert.match(server, /Math\.min\(0\.3,depotCount\*0\.1\)/);
  assert.match(territoryHud, /BuildStructureAsync\("supply_depot"\)/);
});

test("military convoys are authenticated, deliver forward food stocks and can be intercepted in wartime", () => {
  const convoy = fs.readFileSync(path.join(root, "server/military-convoy.js"), "utf8");
  assert.match(server, /CREATE TABLE IF NOT EXISTS military_convoys/);
  assert.match(server, /CREATE TABLE IF NOT EXISTS territory_supply/);
  assert.match(server, /url\.pathname==="\/api\/military-convoy"/);
  assert.match(server, /military_convoy\.dispatched/);
  assert.match(server, /military_convoy\.intercepted/);
  assert.match(server, /military_convoy\.delivered/);
  assert.match(server, /INSERT INTO territory_supply/);
  assert.match(server, /forwardFoodUsed/);
  assert.match(convoy, /function pointToSegmentDistance/);
  assert.match(unityApi, /DispatchMilitaryConvoyAsync/);
  assert.match(unityTerritoryHud, /Envoyer le convoi vers cette province/);
  assert.match(reconnaissance, /militaryConvoys: \(snapshot\.militaryConvoys \|\| \[\]\)\.filter\(row => row\.country_code === countryCode\)/);
  assert.match(reconnaissance, /territorySupply: \(snapshot\.territorySupply \|\| \[\]\)\.filter\(row => row\.country_code === countryCode\)/);
  assert.match(unityTerritoryHud, /Authorization", "Bearer " \+ api\.SessionToken/);
});

test("active military convoys are interpolated and rendered on the Unity world map", () => {
  assert.match(server, /start_x,start_y,end_x,end_y/);
  assert.match(unityHud, /public MilitaryConvoy\[\] militaryConvoys/);
  assert.match(unityHud, /DateTimeOffset\.UtcNow\.ToUnixTimeMilliseconds/);
  assert.match(unityHud, /UpdateConvoyMarker\(key, x, y, convoy\.amount\)/);
  assert.match(unityHud, /IMPERION Supply Convoy/);
});

test("forward military bases are buildable defensive logistics structures", () => {
  assert.match(server, /forward_base: \{ label: "Base militaire avancée"/);
  assert.match(server, /forward_base: \{ label: "Base militaire avancée"[^\n]*defense: 30, towerDamage: 1/);
  assert.match(unityTerritoryHud, /BuildStructureAsync\("forward_base"\)/);
});

test("military convoy escorts are assigned, move with the convoy and screen weaker interceptors", () => {
  const convoy = fs.readFileSync(path.join(root, "server/military-convoy.js"), "utf8");
  assert.match(server, /escort_group_id TEXT/);
  assert.match(server, /ALTER TABLE military_convoys ADD COLUMN escort_group_id TEXT/);
  assert.match(server, /input\.escortGroupId/);
  assert.match(server, /UPDATE unit_groups SET x=\?,y=\? WHERE id=\?/);
  assert.match(server, /resolveConvoyEscort\(escort,nearbyThreats\)/);
  assert.match(server, /const nearbyThreats=\[\]/);
  assert.match(convoy, /function resolveConvoyEscort/);
  assert.match(server, /Ce groupe escorte actuellement un convoi/);
  assert.match(convoy, /function canEscortRepel/);
  assert.match(unityApi, /escortGroupId = escortGroupId/);
  assert.match(unityTerritoryHud, /Escorte terrestre/);
  assert.match(unityTerritoryHud, /escorte affectée/);
});

test("Unity convoy escort picker excludes moving, working, battling and already assigned groups", () => {
  assert.match(unityTerritoryHud, /public UnitOrder\[\] orders/);
  assert.match(unityTerritoryHud, /public WorkerOrder\[\] workerOrders/);
  assert.match(unityTerritoryHud, /attacker_group_id/);
  assert.match(unityTerritoryHud, /convoy\.escort_group_id == group\.id/);
  assert.match(unityTerritoryHud, /if \(!busy\) availableEscortGroups\.Add\(group\)/);
});

test("assigned convoy escorts cannot be diverted into battles or workforce orders", () => {
  assert.match(server, /ne peut pas participer à une autre bataille/);
  assert.match(server, /ne peut pas recevoir d’ordre de combat/);
  assert.match(server, /ne peut pas le quitter pour renforcer une bataille/);
  assert.match(server, /ne peut pas recevoir de travail/);
  assert.match(server, /ne peut pas être affectée à un chantier/);
  assert.match(server, /ne peut pas recevoir d’autre ordre/);
});

test("capturing a city records its occupation impact and capturing the capital lowers national happiness", () => {
  const occupation = fs.readFileSync(path.join(root, "server/city-occupation.js"), "utf8");
  assert.match(server, /calculateCityCaptureImpact\(capturedCity\.population,capturedCity\.prosperity,isCapital\)/);
  assert.match(server, /city\.captured/);
  assert.match(server, /capital\.captured/);
  assert.match(server, /UPDATE country_population SET happiness=MAX\(10,happiness-\?\)/);
  assert.match(server, /ORDER BY founded_at ASC,id ASC LIMIT 1/);
  assert.match(occupation, /nationalHappinessLoss: isCapital \? 12 : 0/);
});

test("world snapshots identify founding capitals and Unity labels them distinctly", () => {
  assert.match(server, /AS is_capital,COALESCE\(occupation\.unrest,0\) AS occupation_unrest,COALESCE\(occupation\.autonomy_status/);
  assert.match(unityTerritoryHud, /public int is_capital/);
  assert.match(unityTerritoryHud, /CAPITALE : /);
});

test("prolonged city occupation tracks unrest, rewards garrisons and weakens growth until stabilized", () => {
  const occupation = fs.readFileSync(path.join(root, "server/city-occupation.js"), "utf8");
  assert.match(server, /CREATE TABLE IF NOT EXISTS city_occupations/);
  assert.match(server, /is_capital INTEGER NOT NULL DEFAULT 0/);
  assert.match(server, /occupation\.is_capital===1/);
  assert.match(server, /ALTER TABLE city_occupations ADD COLUMN is_capital INTEGER NOT NULL DEFAULT 0/);
  assert.match(server, /city\.occupation_unrest/);
  assert.match(server, /calculateOccupationTick\(/);
  assert.match(server, /calculateOccupationGrowthFactor\(occupation\.unrest\)/);
  assert.match(server, /calculateCapitalDefenseFactor\(/);
  assert.match(unityTerritoryHud, /occupation_unrest/);
  assert.match(unityTerritoryHud, /Occupation · troubles/);
  assert.match(occupation, /function calculateOccupationTick/);
});

test("occupation uprisings can reconquer provinces and transfer local assets back to the former owner", () => {
  const occupation = fs.readFileSync(path.join(root, "server/city-occupation.js"), "utf8");
  assert.match(server, /resolveOccupationUprising\(\{unrest,garrisonCount:garrison\}\)/);
  assert.match(server, /city\.resistance_uprising/);
  assert.match(server, /city\.resistance_suppressed/);
  assert.match(server, /territory\.reconquered/);
  assert.match(server, /reason:"resistance_uprising"/);
  assert.match(server, /UPDATE territory_control SET previous_owner=owner_country,owner_country=\?,updated_at=\? WHERE territory_id=\? AND owner_country=\?/);
  assert.match(occupation, /function resolveOccupationUprising/);
});

test("occupation autonomy transitions are persisted, announced and visible in Unity", () => {
  const occupation = fs.readFileSync(path.join(root, "server/city-occupation.js"), "utf8");
  assert.match(server, /autonomy_status TEXT NOT NULL DEFAULT 'integrating'/);
  assert.match(server, /ALTER TABLE city_occupations ADD COLUMN autonomy_status TEXT NOT NULL DEFAULT 'integrating'/);
  assert.match(server, /city\.autonomy_demand/);
  assert.match(server, /city\.autonomy_granted/);
  assert.match(server, /city\.autonomy_reintegrated/);
  assert.match(server, /AS autonomy_status FROM cities/);
  assert.match(unityTerritoryHud, /public string autonomy_status/);
  assert.match(unityTerritoryHud, /REVENDICATION D’AUTONOMIE/);
  assert.match(unityTerritoryHud, /RÉGION AUTONOME/);
  assert.match(occupation, /function getOccupationAutonomyStatus/);
});
