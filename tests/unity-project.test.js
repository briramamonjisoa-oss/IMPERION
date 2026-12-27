"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "..", "client-unity");
const scenePath = "Assets/Scenes/ImperionWorld.unity";

test("Unity project registers its launchable Imperion world scene", () => {
  const scene = fs.readFileSync(path.join(projectRoot, scenePath), "utf8");
  const sceneMeta = fs.readFileSync(path.join(projectRoot, scenePath + ".meta"), "utf8");
  const buildSettings = fs.readFileSync(path.join(projectRoot, "ProjectSettings/EditorBuildSettings.asset"), "utf8");
  const version = fs.readFileSync(path.join(projectRoot, "ProjectSettings/ProjectVersion.txt"), "utf8");

  const guid = sceneMeta.match(/^guid: ([a-f0-9]{32})$/m)?.[1];
  assert.ok(guid, "startup scene must have a stable Unity asset GUID");
  assert.ok(buildSettings.includes("path: " + scenePath), "startup scene must be included in build settings");
  assert.ok(buildSettings.includes("guid: " + guid), "build settings must reference the scene GUID");
  assert.match(version, /m_EditorVersion: 2022\.3\./, "project must target the documented Unity 2022.3 LTS editor");
  assert.match(scene, /m_Name: Main Camera/);
  assert.match(scene, /m_TagString: MainCamera/);
  assert.match(scene, /m_Orthographic: 1/);
  assert.match(scene, /m_OrthographicSize: 10\.4/);
  assert.match(scene, /m_NearClipPlane: 0\.3/);
  assert.match(scene, /m_FarClipPlane: 1000/);
});


test("Unity multiplayer endpoint configuration is shared by every world overlay", () => {
  const api = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/Networking/ImperionApiClient.cs"), "utf8");
  const hud = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/World/WorldSnapshotOverlay.cs"), "utf8");
  const overlays = [
    ["Assets/Scripts/Map/WorldMapRenderer.cs", "/api/map/countries"],
    ["Assets/Scripts/Map/WorldCityOverlay.cs", "/api/map/cities"],
    ["Assets/Scripts/Map/WorldTerritoryOverlay.cs", "/api/map/territories"]
  ];

  assert.match(api, /PlayerPrefs\.GetString\("imperion\.server\.url"/);
  assert.match(api, /ConfigureServerUrl\(string candidate\)/);
  assert.match(api, /ServerUrlChanged\?\.Invoke\(BaseUrl\)/);
  assert.match(hud, /DrawServerConnectionControls\(\)/);
  assert.match(hud, /api\.ConfigureServerUrl\(serverUrlInput\)/);
  for (const [relativePath, endpoint] of overlays) {
    const source = fs.readFileSync(path.join(projectRoot, relativePath), "utf8");
    assert.ok(source.includes('api.BaseUrl + "' + endpoint + '"'),
      relativePath + " must use the shared configured server URL");
    assert.match(source, /ServerUrlChanged \+= HandleServerUrlChanged/);
  }
});


test("Unity multiplayer HUD detects stale snapshots and falls back to HTTP polling", () => {
  const api = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/Networking/ImperionApiClient.cs"), "utf8");
  const hud = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/World/WorldSnapshotOverlay.cs"), "utf8");
  assert.match(api, /IsRealtimeConnected/);
  assert.match(api, /LastSnapshotReceivedUtc/);
  assert.match(api, /HasRecentWorldSnapshot/);
  assert.match(api, /snapshotStaleAfterSeconds = 15f/);
  assert.match(api, /!webSocketConnected \|\| !HasRecentWorldSnapshot/);
  assert.match(hud, /Synchronisation temps réel/);
  assert.match(hud, /Synchronisation de secours/);
  assert.match(hud, /Dernière mise à jour/);
});


test("Unity selected army panel displays its active order type and destination", () => {
  const hud = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/World/WorldSnapshotOverlay.cs"), "utf8");
  assert.match(hud, /selectedOrderDetails/);
  assert.match(hud, /Ordre : /);
  assert.match(hud, /destination /);
  assert.match(hud, /order\.target_x\.ToString\("F2"\)/);
  assert.match(hud, /order\.target_y\.ToString\("F2"\)/);
  assert.match(hud, /selectedOrderActive && !string\.IsNullOrEmpty\(selectedOrderDetails\)/);
});


test("army splitting is server-authoritative, preserves morale and blocks unsafe active assignments", () => {
  const server = fs.readFileSync(path.join(projectRoot, "..", "server", "index.js"), "utf8");
  const api = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/Networking/ImperionApiClient.cs"), "utf8");
  const hud = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/World/WorldSnapshotOverlay.cs"), "utf8");
  assert.match(server, /url\.pathname === "\/api\/unit-split"/);
  assert.match(server, /quantity >= group\.quantity/);
  assert.match(server, /battles WHERE status='active'/);
  assert.match(server, /unit_orders WHERE group_id=\? AND status='moving'/);
  assert.match(server, /worker_orders WHERE group_id=\? AND status='gathering'/);
  assert.ok(server.includes("military_convoy.delivered"));
  assert.ok(server.includes("military_convoy.destination_lost"));
  assert.ok(server.includes("military_convoy.overflow"));
  assert.match(server, /group\.morale,timestamp/);
  assert.match(server, /unit\.group_split/);
  assert.match(api, /SplitUnitGroupAsync/);
  assert.match(api, /\/api\/unit-split/);
  assert.match(hud, /SplitSelectedArmyAsync/);
  assert.match(hud, /Créer un groupe/);
});


test("army regrouping is server-authoritative and exposed for nearby compatible groups in Unity", () => {
  const server = fs.readFileSync(path.resolve(__dirname, "..", "server", "index.js"), "utf8");
  const api = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/Networking/ImperionApiClient.cs"), "utf8");
  const hud = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/World/WorldSnapshotOverlay.cs"), "utf8");
  assert.match(server, /url\.pathname === "\/api\/unit-merge"/);
  assert.match(server, /target\.unit_type !== source\.unit_type/);
  assert.match(server, /distance > 1/);
  assert.match(server, /battles WHERE status='active'/);
  assert.match(server, /unit_orders WHERE group_id=\? AND status='moving'/);
  assert.match(server, /worker_orders WHERE group_id=\? AND status='gathering'/);
  assert.match(server, /military_convoys WHERE escort_group_id=\? AND status='in_transit'/);
  assert.match(server, /const morale=\(target\.morale\*target\.quantity\+source\.morale\*source\.quantity\)\/total/);
  assert.match(server, /unit\.groups_merged/);
  assert.match(api, /MergeUnitGroupsAsync/);
  assert.match(api, /\/api\/unit-merge/);
  assert.match(hud, /currentUnitGroups/);
  assert.match(hud, /selectedGroupX/);
  assert.match(hud, /Regrouper /);
  assert.match(hud, /MergeSelectedArmiesAsync/);
});


test("military corps creation validates ownership, proximity and idle status and is visible only to its owner", () => {
  const server = fs.readFileSync(path.resolve(__dirname, "..", "server", "index.js"), "utf8");
  const reconnaissance = fs.readFileSync(path.resolve(__dirname, "..", "server", "reconnaissance.js"), "utf8");
  const api = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/Networking/ImperionApiClient.cs"), "utf8");
  const hud = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/World/WorldSnapshotOverlay.cs"), "utf8");
  assert.match(server, /CREATE TABLE IF NOT EXISTS military_formations/);
  assert.match(server, /CREATE TABLE IF NOT EXISTS military_formation_members/);
  assert.match(server, /url\.pathname === "\/api\/formation\/create"/);
  assert.match(server, /ids\.length<2\|\|ids\.length>12/);
  assert.match(server, /groups\.some\(group=>Math\.hypot\(group\.x-origin\.x,group\.y-origin\.y\)>2\.5\)/);
  assert.match(server, /military\.formation_created/);
  assert.match(server, /AS formation_name/);
  assert.match(reconnaissance, /formations: \(snapshot\.formations \|\| \[\]\)\.filter\(formation => formation\.country_code === countryCode\)/);
  assert.match(api, /CreateMilitaryFormationAsync/);
  assert.match(api, /\/api\/formation\/create/);
  assert.match(hud, /CRÉER UN CORPS D’ARMÉE/);
  assert.match(hud, /CreateFormationAsync/);
  assert.match(hud, /formation_name/);
});


test("military corps movement issues validated land routes to every member group", () => {
  const server = fs.readFileSync(path.resolve(__dirname, "..", "server", "index.js"), "utf8");
  const api = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/Networking/ImperionApiClient.cs"), "utf8");
  const hud = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/World/WorldSnapshotOverlay.cs"), "utf8");
  assert.match(server, /url\.pathname === "\/api\/formation\/order"/);
  assert.match(server, /military_formation_members m JOIN unit_groups u/);
  assert.match(server, /landRouter\.buildRoute\(\{x:group\.x,y:group\.y\},\{x,y\}\)/);
  assert.match(server, /Aucun itinéraire terrestre praticable pour tous les groupes/);
  assert.match(server, /military\.formation_order/);
  assert.match(server, /INSERT INTO unit_orders/);
  assert.match(api, /OrderMilitaryFormationAsync/);
  assert.match(api, /\/api\/formation\/order/);
  assert.match(hud, /selectedFormationId/);
  assert.match(hud, /SendFormationMoveOrderAsync/);
  assert.match(hud, /OrderMilitaryFormationAsync/);
});


test("corps generals are persistent, owner-private, gain battle experience and improve combat leadership", () => {
  const server = fs.readFileSync(path.resolve(__dirname, "..", "server", "index.js"), "utf8");
  const reconnaissance = fs.readFileSync(path.resolve(__dirname, "..", "server", "reconnaissance.js"), "utf8");
  const api = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/Networking/ImperionApiClient.cs"), "utf8");
  const hud = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/World/WorldSnapshotOverlay.cs"), "utf8");
  assert.match(server, /CREATE TABLE IF NOT EXISTS military_generals/);
  assert.match(server, /url\.pathname === "\/api\/general\/appoint"/);
  assert.match(server, /military\.general_appointed/);
  assert.match(server, /experience=experience\+10/);
  assert.match(server, /level=MIN\(10,1\+CAST\(\(experience\+10\)\/100 AS INTEGER\)\)/);
  assert.match(server, /command_rating=MIN\(5,1\+CAST\(\(experience\+10\)\/250 AS INTEGER\)\)/);
  assert.match(server, /attackerGeneralBonus\.attack/);
  assert.match(server, /defenderGeneralBonus\.defense/);
  assert.match(reconnaissance, /generals: \(snapshot\.generals \|\| \[\]\)\.filter\(general => general\.country_code === countryCode\)/);
  assert.match(api, /AppointGeneralAsync/);
  assert.match(api, /\/api\/general\/appoint/);
  assert.match(hud, /MilitaryGeneral\[\] generals/);
  assert.match(hud, /AppointGeneralToSelectedFormationAsync/);
  assert.match(hud, /Nommer ce général/);
  assert.match(hud, /GeneralSpecialtyCode/);
});


test("military divisions persist two to six nearby corps and remain private to their owner", () => {
  const server = fs.readFileSync(path.resolve(__dirname, "..", "server", "index.js"), "utf8");
  const reconnaissance = fs.readFileSync(path.resolve(__dirname, "..", "server", "reconnaissance.js"), "utf8");
  const api = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/Networking/ImperionApiClient.cs"), "utf8");
  const hud = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/World/WorldSnapshotOverlay.cs"), "utf8");
  assert.match(server, /CREATE TABLE IF NOT EXISTS military_divisions/);
  assert.match(server, /CREATE TABLE IF NOT EXISTS military_division_members/);
  assert.match(server, /url\.pathname === "\/api\/division\/create"/);
  assert.match(server, /ids\.length<2\|\|ids\.length>6/);
  assert.match(server, /Math\.hypot\(center\.x-referenceCenter\.x,center\.y-referenceCenter\.y\)>2\.5/);
  assert.match(server, /military\.division_created/);
  assert.match(server, /military_division_members\.division_id/);
  assert.match(reconnaissance, /divisions: \(snapshot\.divisions \|\| \[\]\)\.filter\(division => division\.country_code === countryCode\)/);
  assert.match(api, /CreateMilitaryDivisionAsync/);
  assert.match(api, /\/api\/division\/create/);
  assert.match(hud, /FORMER UNE DIVISION/);
  assert.match(hud, /CreateDivisionAsync/);
  assert.match(hud, /selectedDivisionName/);
});


test("division generals are persistent, owner-private, gain battle experience and provide command bonuses", () => {
  const server = fs.readFileSync(path.resolve(__dirname, "..", "server", "index.js"), "utf8");
  const reconnaissance = fs.readFileSync(path.resolve(__dirname, "..", "server", "reconnaissance.js"), "utf8");
  const api = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/Networking/ImperionApiClient.cs"), "utf8");
  const hud = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/World/WorldSnapshotOverlay.cs"), "utf8");
  assert.match(server, /CREATE TABLE IF NOT EXISTS military_division_generals/);
  assert.match(server, /url\.pathname === "\/api\/division\/general\/appoint"/);
  assert.match(server, /military\.division_general_appointed/);
  assert.match(server, /JOIN military_division_generals g ON g\.division_id=dm\.division_id/);
  assert.match(server, /awardDivisionGeneralExperience/);
  assert.match(reconnaissance, /divisionGenerals: \(snapshot\.divisionGenerals \|\| \[\]\)\.filter\(general => general\.country_code === countryCode\)/);
  assert.match(api, /AppointDivisionGeneralAsync/);
  assert.match(api, /\/api\/division\/general\/appoint/);
  assert.match(hud, /MilitaryDivisionGeneral/);
  assert.match(hud, /AppointDivisionGeneralAsync/);
  assert.match(hud, /Nommer le général de division/);
});


test("military armies group two to four nearby divisions and issue coordinated server-validated movement orders", () => {
  const server = fs.readFileSync(path.resolve(__dirname, "..", "server", "index.js"), "utf8");
  const reconnaissance = fs.readFileSync(path.resolve(__dirname, "..", "server", "reconnaissance.js"), "utf8");
  const api = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/Networking/ImperionApiClient.cs"), "utf8");
  const hud = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/World/WorldSnapshotOverlay.cs"), "utf8");
  assert.match(server, /CREATE TABLE IF NOT EXISTS military_armies/);
  assert.match(server, /CREATE TABLE IF NOT EXISTS military_army_members/);
  assert.match(server, /CREATE TABLE IF NOT EXISTS military_army_generals/);
  assert.match(server, /url\.pathname === "\/api\/army\/create"/);
  assert.match(server, /ids\.length<2\|\|ids\.length>4/);
  assert.match(server, /url\.pathname === "\/api\/army\/order"/);
  assert.match(server, /landRouter\.buildRoute\(\{x:group\.x,y:group\.y\},\{x,y\}\)/);
  assert.match(server, /military\.army_order/);
  assert.match(server, /url\.pathname === "\/api\/army\/general\/appoint"/);
  assert.match(server, /JOIN military_army_generals g ON g\.army_id=am\.army_id/);
  assert.match(reconnaissance, /armies: \(snapshot\.armies \|\| \[\]\)\.filter\(army => army\.country_code === countryCode\)/);
  assert.match(api, /CreateMilitaryArmyAsync/);
  assert.match(api, /OrderMilitaryArmyAsync/);
  assert.match(api, /AppointArmyGeneralAsync/);
  assert.match(hud, /FORMER UNE ARMÉE/);
  assert.match(hud, /SendArmyMoveOrderAsync/);
  assert.match(hud, /AppointArmyGeneralAsync/);
});


test("armies persist two to four nearby divisions, support collective orders and have an owner-only commander", () => {
  const server = fs.readFileSync(path.resolve(__dirname, "..", "server", "index.js"), "utf8");
  const reconnaissance = fs.readFileSync(path.resolve(__dirname, "..", "server", "reconnaissance.js"), "utf8");
  const api = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/Networking/ImperionApiClient.cs"), "utf8");
  const hud = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/World/WorldSnapshotOverlay.cs"), "utf8");
  assert.match(server, /CREATE TABLE IF NOT EXISTS military_armies/);
  assert.match(server, /CREATE TABLE IF NOT EXISTS military_army_members/);
  assert.match(server, /CREATE TABLE IF NOT EXISTS military_army_generals/);
  assert.match(server, /url\.pathname === "\/api\/army\/create"/);
  assert.match(server, /ids\.length<2\|\|ids\.length>4/);
  assert.match(server, /url\.pathname === "\/api\/army\/order"/);
  assert.match(server, /military\.army_order/);
  assert.match(server, /url\.pathname === "\/api\/army\/general\/appoint"/);
  assert.match(server, /JOIN military_army_generals g ON g\.army_id=am\.army_id/);
  assert.match(server, /awardArmyGeneralExperience/);
  assert.match(reconnaissance, /armies: \(snapshot\.armies \|\| \[\]\)\.filter\(army => army\.country_code === countryCode\)/);
  assert.match(reconnaissance, /armyGenerals: \(snapshot\.armyGenerals \|\| \[\]\)\.filter\(general => general\.country_code === countryCode\)/);
  assert.match(api, /CreateMilitaryArmyAsync/);
  assert.match(api, /OrderMilitaryArmyAsync/);
  assert.match(api, /AppointArmyGeneralAsync/);
  assert.match(hud, /SendArmyMoveOrderAsync/);
  assert.match(hud, /CreateArmyAsync/);
  assert.match(hud, /AppointArmyGeneralAsync/);
  assert.match(hud, /FORMER UNE ARMÉE/);
});


test("army capture operations persist, require an active war, route every army group and complete on territory capture", () => {
  const server = fs.readFileSync(path.resolve(__dirname, "..", "server", "index.js"), "utf8");
  const reconnaissance = fs.readFileSync(path.resolve(__dirname, "..", "server", "reconnaissance.js"), "utf8");
  const api = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/Networking/ImperionApiClient.cs"), "utf8");
  const hud = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/World/WorldSnapshotOverlay.cs"), "utf8");
  assert.match(server, /CREATE TABLE IF NOT EXISTS military_operations/);
  assert.match(server, /url\.pathname === "\/api\/army\/operation\/start"/);
  assert.match(server, /relation='war'/);
  assert.match(server, /provinceCenter\(territoryId\)/);
  assert.match(server, /landRouter\.buildRoute\(\{x:group\.x,y:group\.y\},\{x:target\.x,y:target\.y\}\)/);
  assert.match(server, /military\.operation_started/);
  assert.match(server, /status='completed',progress=100,completed_at/);
  assert.match(server, /militaryOperations/);
  assert.match(reconnaissance, /militaryOperations: \(snapshot\.militaryOperations \|\| \[\]\)\.filter\(operation => operation\.country_code === countryCode\)/);
  assert.match(api, /StartArmyOperationAsync/);
  assert.match(api, /\/api\/army\/operation\/start/);
  assert.match(hud, /StartArmyOperationAsync/);
  assert.match(hud, /PLANIFIER UNE OPÉRATION DE CONQUÊTE/);
  assert.match(hud, /WorldTerritoryOverlay\.SelectedTerritoryId/);
});


test("army operations report live subordinate march progress and fail when war, target or army is no longer valid", () => {
  const server = fs.readFileSync(path.resolve(__dirname, "..", "server", "index.js"), "utf8");
  assert.match(server, /military\.operation_completed/);
  assert.match(server, /military\.operation_failed/);
  assert.match(server, /reason:!stillAtWar\?'war_ended'/);
  assert.ok(server.includes("target_changed_hands"));
  assert.ok(server.includes("army_unavailable"));
  assert.match(server, /landRouter\.routeCost\(route\)/);
  assert.match(server, /Number\(order\.path_progress\)\|\|0\)\/total/);
  assert.match(server, /UPDATE military_operations SET progress=\?/);
  assert.match(server, /status==='arrived'\)return 1/);
});


test("national front sectors assign nearby armies, reserve forces and apply combat posture bonuses", () => {
  const server = fs.readFileSync(path.resolve(__dirname, "..", "server", "index.js"), "utf8");
  const reconnaissance = fs.readFileSync(path.resolve(__dirname, "..", "server", "reconnaissance.js"), "utf8");
  const api = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/Networking/ImperionApiClient.cs"), "utf8");
  const hud = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/World/WorldSnapshotOverlay.cs"), "utf8");
  assert.match(server, /CREATE TABLE IF NOT EXISTS military_front_assignments/);
  assert.match(server, /idx_front_sector_unique/);
  assert.match(server, /url\.pathname === "\/api\/front\/assign"/);
  assert.match(server, /relation='war'/);
  assert.match(server, /assignmentType==="reserve"\?null:territoryId,assignmentType,posture/);
  assert.match(server, /military\.front_assignment_changed/);
  assert.match(server, /a\.territory_id=\? AND a\.assignment_type='frontline'/);
  assert.match(server, /return \{attack:0\.97,defense:1\.12,casualty:0\.92\}/);
  assert.match(server, /return \{attack:1\.08,defense:0\.96,casualty:1\}/);
  assert.match(reconnaissance, /frontAssignments: \(snapshot\.frontAssignments \|\| \[\]\)\.filter\(assignment => assignment\.country_code === countryCode\)/);
  assert.match(api, /AssignArmyToFrontAsync/);
  assert.match(api, /\/api\/front\/assign/);
  assert.match(hud, /FrontAssignment/);
  assert.match(hud, /Tenir le secteur/);
  assert.match(hud, /Placer en réserve stratégique/);
});


test("military convoys carry food, ammunition and fuel into forward stockpiles and combat consumes nearby reserves", () => {
  const server = fs.readFileSync(path.resolve(__dirname, "..", "server", "index.js"), "utf8");
  const api = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/Networking/ImperionApiClient.cs"), "utf8");
  const hud = fs.readFileSync(path.join(projectRoot, "Assets/Scripts/World/WorldSnapshotOverlay.cs"), "utf8");
  assert.match(server, /cargoType=String\(input\.cargoType\|\|"food"\)/);
  assert.ok(server.includes('"UPDATE country_economy SET "+cargo.economy+"="+cargo.economy+"-? WHERE country_code=?"'));
  assert.match(server, /cargo_type TEXT NOT NULL DEFAULT 'food'/);
  assert.match(server, /ammunition INTEGER NOT NULL DEFAULT 0/);
  assert.match(server, /fuel INTEGER NOT NULL DEFAULT 0/);
  assert.ok(server.includes("calculateCargoDelivery(current?.stock||0,convoy.amount,depots)"));
  assert.ok(server.includes("building_type='supply_depot' AND durability>0"));
  assert.ok(server.includes("military_convoy.delivered"));
  assert.match(server, /calculateCombatLogistics\(group\.unit_type,group\.quantity/);
  assert.match(server, /distance<=300/);
  assert.match(server, /military\.ammunition_shortage/);
  assert.match(api, /string cargoType = "food"/);
  assert.match(api, /cargoType = cargoType/);
  assert.match(hud, /Envoyer des munitions/);
  assert.match(hud, /Envoyer du carburant/);
  assert.match(hud, /territorySupply/);
});
