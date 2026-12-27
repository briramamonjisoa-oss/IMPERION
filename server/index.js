const http = require("node:http");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const Database = require("better-sqlite3");
const { WebSocketServer, WebSocket } = require("ws");
const { createLandRouter } = require("./land-routing");
const { createElevationSampler } = require("./elevation-grid");
const { createApproximateRiverSampler } = require("./approximate-hydrography");
const { createUrbanStreetGraph, findUrbanRoute } = require("./urban-routing");
const { resolveUrbanContact, getUrbanCombatFactors } = require("./urban-combat");
const { filterWorldSnapshotForPlayer, createPublicWorldSnapshot } = require("./reconnaissance");
const { collectIntelligenceReports } = require("./intelligence-reports");
const { calculateWarGoalProgress } = require("./war-goals");
const { shouldAIGrantPeace, peaceTreatyExpiry } = require("./peace-treaties");
const { shouldAIGrantCapitulation, capitulationExpiry } = require("./capitulation");
const { calculateTacticFactors, calculateElevationCombatFactors, calculateBattleCasualties, shouldRetreatFromBattle, isSafeRetreatTerritory, evaluateBattleOutcome, calculateGarrisonCasualties } = require("./battle-tactics");
const { buildCountryMap, buildCityMap, buildTerritoryMap } = require("./world-map");
const { selectAIDefenseBuilding } = require("./ai-defense");
const { NAVAL_SHIPS, getNavalShipPower, getNavalShipSpeed, calculateNavalCasualties, resolveNavalBattleOutcome } = require("./naval-tactics");
const { AIRCRAFT, getAircraft, distanceKm, calculateAirStrikeCasualties } = require("./air-tactics");
const { calculateTerritoryDefenseScore, scoreAIAttackTarget, shouldCommitToEnemy, selectAISiegeAssault, selectAIBattleReinforcement, calculateOccupationGarrison } = require("./ai-war-strategy");
const { calculateMilitarySupply, calculateSupplyMorale } = require("./military-supply");
const { evaluateSupplyLine } = require("./military-supply-lines");
const { getConvoyResource, calculateCombatLogistics, calculateCargoDelivery } = require("./military-logistics");
const { pointToSegmentDistance, convoyProgress, resolveConvoyEscort, unitCombatPower } = require("./military-convoy");
const { calculateCityCaptureImpact, calculateOccupationTick, calculateOccupationGrowthFactor, calculateCapitalDefenseFactor, resolveOccupationUprising, getOccupationAutonomyStatus, calculateAutonomyUnrestRelief } = require("./city-occupation");
const { TECH_TREE, getTech, isTechUnlocked, calculateProductionMultiplier, getCurrentEra, selectAffordableResearch, selectAIResearch } = require("./research");

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "127.0.0.1";
const ROOT = path.resolve(__dirname, "..");
const db = new Database(process.env.IMPERION_DB || path.join(__dirname, "imperion.sqlite"));
let cachedCountryMap = null;
let cachedCityMap = null;
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY,
    player_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS auth_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    player_id TEXT NOT NULL UNIQUE,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS players (
    player_id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS world (
    world_id INTEGER PRIMARY KEY CHECK (world_id = 1),
    food INTEGER NOT NULL,
    wood INTEGER NOT NULL,
    stone INTEGER NOT NULL,
    gold INTEGER NOT NULL,
    last_tick_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS construction (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    building_type TEXT NOT NULL,
    territory_id TEXT,
    started_at INTEGER NOT NULL,
    completes_at INTEGER NOT NULL,
    completed INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS construction_workers (
    id TEXT PRIMARY KEY,
    construction_id TEXT NOT NULL,
    group_id TEXT NOT NULL UNIQUE,
    country_code TEXT NOT NULL,
    assigned_at INTEGER NOT NULL,
    last_work_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'working'
  );
  CREATE TABLE IF NOT EXISTS intelligence_reports (
    country_code TEXT NOT NULL,
    target_type TEXT NOT NULL CHECK(target_type IN ('land_unit','fleet')),
    target_id TEXT NOT NULL,
    observed_country TEXT NOT NULL,
    unit_type TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    first_seen_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    PRIMARY KEY(country_code,target_type,target_id)
  );
  CREATE TABLE IF NOT EXISTS war_goals (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    target_country TEXT NOT NULL,
    goal_type TEXT NOT NULL CHECK(goal_type IN ('capture_territory','eliminate_army')),
    target_territory_id TEXT,
    baseline_quantity INTEGER NOT NULL DEFAULT 0,
    progress INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','achieved','cancelled')),
    created_at INTEGER NOT NULL,
    achieved_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS battle_group_orders (
    group_id TEXT PRIMARY KEY,
    battle_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    order_type TEXT NOT NULL CHECK(order_type IN ('attack','defend','hold')),
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS battle_special_orders (
    group_id TEXT PRIMARY KEY,
    battle_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    ability TEXT NOT NULL CHECK(ability IN ('charge','volley','brace','bombard')),
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS battle_assault_orders (
    group_id TEXT PRIMARY KEY,battle_id TEXT NOT NULL,country_code TEXT NOT NULL,
    method TEXT NOT NULL CHECK(method IN ('ladder','breach')),progress REAL NOT NULL DEFAULT 0,updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS battle_city_entries (
    battle_id TEXT PRIMARY KEY, attacker_country TEXT NOT NULL, method TEXT NOT NULL CHECK(method IN ('ladder','breach')),
    progress REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'crossing', updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS battle_urban_positions (
    battle_id TEXT NOT NULL, group_id TEXT NOT NULL, country_code TEXT NOT NULL,
    current_node TEXT NOT NULL, target_node TEXT, path_json TEXT NOT NULL DEFAULT '[]',
    path_progress REAL NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL,
    PRIMARY KEY(battle_id,group_id)
  );
  CREATE TABLE IF NOT EXISTS battle_urban_building_orders (
    battle_id TEXT NOT NULL, building_id TEXT NOT NULL, group_id TEXT NOT NULL,
    country_code TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('attack','defend')),
    updated_at INTEGER NOT NULL, PRIMARY KEY(battle_id,building_id,group_id)
  );
  CREATE TABLE IF NOT EXISTS battle_urban_building_garrisons (
    battle_id TEXT NOT NULL, building_id TEXT NOT NULL, garrison_id TEXT NOT NULL,
    country_code TEXT NOT NULL, unit_type TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>0),
    updated_at INTEGER NOT NULL, PRIMARY KEY(battle_id,building_id,unit_type)
  );
  CREATE TABLE IF NOT EXISTS battle_urban_districts (
    battle_id TEXT NOT NULL, district_id TEXT NOT NULL,
    control_country TEXT, claimant_country TEXT, progress INTEGER NOT NULL DEFAULT 0,
    contested INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL,
    PRIMARY KEY(battle_id,district_id)
  );
  CREATE TABLE IF NOT EXISTS country_economy (
    country_code TEXT PRIMARY KEY,
    food INTEGER NOT NULL DEFAULT 250,
    wood INTEGER NOT NULL DEFAULT 180,
    stone INTEGER NOT NULL DEFAULT 120,
    gold INTEGER NOT NULL DEFAULT 90,
    iron INTEGER NOT NULL DEFAULT 0,
    coal INTEGER NOT NULL DEFAULT 0,
    oil INTEGER NOT NULL DEFAULT 0,
    last_tick_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS buildings (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    building_type TEXT NOT NULL,
    territory_id TEXT,
    level INTEGER NOT NULL DEFAULT 1,
    durability INTEGER NOT NULL DEFAULT 100,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS country_population (
    country_code TEXT PRIMARY KEY,
    population INTEGER NOT NULL DEFAULT 2500,
    happiness INTEGER NOT NULL DEFAULT 65,
    housing_capacity INTEGER NOT NULL DEFAULT 5000,
    last_tick_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS cities (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    territory_id TEXT NOT NULL,
    name TEXT NOT NULL,
    population INTEGER NOT NULL DEFAULT 500,
    level INTEGER NOT NULL DEFAULT 1,
    prosperity INTEGER NOT NULL DEFAULT 50,
    era TEXT NOT NULL DEFAULT 'Antiquité',
    founded_at INTEGER NOT NULL,
    last_growth_at INTEGER NOT NULL,
    UNIQUE(territory_id)
  );
  CREATE TABLE IF NOT EXISTS city_occupations (
    city_id TEXT PRIMARY KEY, occupier_country TEXT NOT NULL, former_country TEXT NOT NULL,
    unrest INTEGER NOT NULL DEFAULT 0, is_capital INTEGER NOT NULL DEFAULT 0, autonomy_status TEXT NOT NULL DEFAULT 'integrating', started_at INTEGER NOT NULL, last_tick_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS roads (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    from_city_id TEXT NOT NULL,
    to_city_id TEXT NOT NULL,
    length REAL NOT NULL,
    cost_gold INTEGER NOT NULL DEFAULT 0,
    started_at INTEGER NOT NULL,
    completes_at INTEGER NOT NULL,
    completed INTEGER NOT NULL DEFAULT 0,
    last_income_at INTEGER NOT NULL DEFAULT 0,
    UNIQUE(from_city_id,to_city_id)
  );
  CREATE TABLE IF NOT EXISTS shipments (
    id TEXT PRIMARY KEY,
    from_country TEXT NOT NULL,
    to_country TEXT NOT NULL,
    from_city_id TEXT NOT NULL,
    to_city_id TEXT NOT NULL,
    resource TEXT NOT NULL,
    amount INTEGER NOT NULL,
    transport TEXT NOT NULL DEFAULT 'caravan',
    distance REAL NOT NULL,
    dispatched_at INTEGER NOT NULL,
    arrives_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'in_transit',
    arrived_at INTEGER,
    escort_fleet_id TEXT,
    escort_quantity INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS military_convoys (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    origin_city_id TEXT NOT NULL,
    destination_territory_id TEXT NOT NULL,
    amount INTEGER NOT NULL,
    start_x REAL NOT NULL,
    start_y REAL NOT NULL,
    end_x REAL NOT NULL,
    end_y REAL NOT NULL,
    dispatched_at INTEGER NOT NULL,
    arrives_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'in_transit',
    resolved_at INTEGER,
    escort_group_id TEXT
  );
  CREATE TABLE IF NOT EXISTS territory_supply (
    territory_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    food INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY(territory_id,country_code)
  );
  CREATE TABLE IF NOT EXISTS naval_fleets (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    city_id TEXT NOT NULL,
    ship_type TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    health INTEGER NOT NULL DEFAULT 100,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS naval_orders (
    id TEXT PRIMARY KEY,
    fleet_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    target_city_id TEXT NOT NULL,
    path_json TEXT NOT NULL DEFAULT '[]',
    started_at INTEGER NOT NULL,
    arrives_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'sailing'
  );
  CREATE TABLE IF NOT EXISTS sea_encounters (
    id TEXT PRIMARY KEY,
    shipment_id TEXT NOT NULL UNIQUE,
    pirate_power INTEGER NOT NULL,
    rounds_completed INTEGER NOT NULL DEFAULT 0,
    cargo_lost INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',
    started_at INTEGER NOT NULL,
    resolved_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS naval_battles (
    id TEXT PRIMARY KEY,
    attacker_fleet_id TEXT NOT NULL,
    defender_fleet_id TEXT NOT NULL,
    attacker_country TEXT NOT NULL,
    defender_country TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    resolved_at INTEGER,
    status TEXT NOT NULL DEFAULT 'active',
    attacker_losses INTEGER NOT NULL DEFAULT 0,
    defender_losses INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS air_wings (
    id TEXT PRIMARY KEY, country_code TEXT NOT NULL, city_id TEXT NOT NULL,
    aircraft_type TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>0),
    health INTEGER NOT NULL DEFAULT 100, fuel REAL NOT NULL DEFAULT 100, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS air_orders (
    id TEXT PRIMARY KEY, wing_id TEXT NOT NULL, country_code TEXT NOT NULL,
    mission TEXT NOT NULL CHECK(mission IN ('patrol','strike','intercept','recon')),
    target_type TEXT, target_id TEXT, target_x REAL, target_y REAL,
    started_at INTEGER NOT NULL, completes_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'active'
  );
  CREATE TABLE IF NOT EXISTS naval_battle_orders (
    fleet_id TEXT PRIMARY KEY,
    battle_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    stance TEXT NOT NULL CHECK(stance IN ('aggressive','balanced','defensive','evasive')),
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS unit_groups (
    id TEXT PRIMARY KEY, country_code TEXT NOT NULL, unit_type TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1, x REAL NOT NULL DEFAULT 0,
    y REAL NOT NULL DEFAULT 0, morale REAL NOT NULL DEFAULT 100, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS military_formations (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    name TEXT NOT NULL,
    formation_type TEXT NOT NULL CHECK(formation_type IN ('infantry','armored','mechanized','mixed')),
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS military_formation_members (
    formation_id TEXT NOT NULL REFERENCES military_formations(id) ON DELETE CASCADE,
    group_id TEXT NOT NULL UNIQUE REFERENCES unit_groups(id) ON DELETE CASCADE,
    assigned_at INTEGER NOT NULL,
    PRIMARY KEY(formation_id,group_id)
  );
  CREATE TABLE IF NOT EXISTS military_generals (
    id TEXT PRIMARY KEY,
    formation_id TEXT NOT NULL UNIQUE REFERENCES military_formations(id) ON DELETE CASCADE,
    country_code TEXT NOT NULL,
    name TEXT NOT NULL,
    specialty TEXT NOT NULL CHECK(specialty IN ('command','assault','defense','logistics')),
    level INTEGER NOT NULL DEFAULT 1,
    experience INTEGER NOT NULL DEFAULT 0,
    command_rating INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS military_divisions (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS military_division_members (
    division_id TEXT NOT NULL REFERENCES military_divisions(id) ON DELETE CASCADE,
    formation_id TEXT NOT NULL UNIQUE REFERENCES military_formations(id) ON DELETE CASCADE,
    assigned_at INTEGER NOT NULL,
    PRIMARY KEY(division_id,formation_id)
  );
  CREATE TABLE IF NOT EXISTS military_division_generals (
    id TEXT PRIMARY KEY,
    division_id TEXT NOT NULL UNIQUE REFERENCES military_divisions(id) ON DELETE CASCADE,
    country_code TEXT NOT NULL,
    name TEXT NOT NULL,
    specialty TEXT NOT NULL CHECK(specialty IN ('command','assault','defense','logistics')),
    level INTEGER NOT NULL DEFAULT 1,
    experience INTEGER NOT NULL DEFAULT 0,
    command_rating INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS military_armies (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS military_army_members (
    army_id TEXT NOT NULL REFERENCES military_armies(id) ON DELETE CASCADE,
    division_id TEXT NOT NULL UNIQUE REFERENCES military_divisions(id) ON DELETE CASCADE,
    assigned_at INTEGER NOT NULL,
    PRIMARY KEY(army_id,division_id)
  );
  CREATE TABLE IF NOT EXISTS military_army_generals (
    id TEXT PRIMARY KEY,
    army_id TEXT NOT NULL UNIQUE REFERENCES military_armies(id) ON DELETE CASCADE,
    country_code TEXT NOT NULL,
    name TEXT NOT NULL,
    specialty TEXT NOT NULL CHECK(specialty IN ('command','assault','defense','logistics')),
    level INTEGER NOT NULL DEFAULT 1,
    experience INTEGER NOT NULL DEFAULT 0,
    command_rating INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS military_operations (
    id TEXT PRIMARY KEY,
    army_id TEXT NOT NULL REFERENCES military_armies(id) ON DELETE CASCADE,
    country_code TEXT NOT NULL,
    target_country TEXT NOT NULL,
    target_territory_id TEXT NOT NULL,
    operation_type TEXT NOT NULL CHECK(operation_type IN ('capture_territory')),
    status TEXT NOT NULL DEFAULT 'in_progress' CHECK(status IN ('in_progress','completed','cancelled','failed')),
    progress INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    completed_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS military_front_assignments (
    id TEXT PRIMARY KEY,
    army_id TEXT NOT NULL UNIQUE REFERENCES military_armies(id) ON DELETE CASCADE,
    country_code TEXT NOT NULL,
    enemy_country TEXT NOT NULL,
    territory_id TEXT,
    assignment_type TEXT NOT NULL CHECK(assignment_type IN ('frontline','reserve')),
    posture TEXT NOT NULL CHECK(posture IN ('defensive','balanced','offensive')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    CHECK((assignment_type='frontline' AND territory_id IS NOT NULL) OR
          (assignment_type='reserve' AND territory_id IS NULL))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_front_sector_unique
    ON military_front_assignments(country_code,enemy_country,territory_id)
    WHERE assignment_type='frontline';
  CREATE TABLE IF NOT EXISTS recruitment (
    id TEXT PRIMARY KEY, country_code TEXT NOT NULL, unit_type TEXT NOT NULL,
    quantity INTEGER NOT NULL, started_at INTEGER NOT NULL,
    completes_at INTEGER NOT NULL, completed INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS country_research (
    id TEXT PRIMARY KEY, country_code TEXT NOT NULL, tech_id TEXT NOT NULL,
    started_at INTEGER NOT NULL, completes_at INTEGER NOT NULL,
    completed INTEGER NOT NULL DEFAULT 0, UNIQUE(country_code,tech_id)
  );
  CREATE TABLE IF NOT EXISTS unit_orders (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    order_type TEXT NOT NULL,
    target_x REAL NOT NULL,
    target_y REAL NOT NULL,
    issued_at INTEGER NOT NULL,
    last_update_at INTEGER NOT NULL DEFAULT 0,
    path_json TEXT NOT NULL DEFAULT '[]',
    path_progress REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'moving'
  );
  CREATE TABLE IF NOT EXISTS worker_orders (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL UNIQUE,
    country_code TEXT NOT NULL,
    territory_id TEXT NOT NULL,
    resource TEXT NOT NULL CHECK(resource IN ('food','wood','stone')),
    assigned_at INTEGER NOT NULL,
    last_gather_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'gathering'
  );
  CREATE TABLE IF NOT EXISTS battles (
    id TEXT PRIMARY KEY,
    attacker_group_id TEXT NOT NULL,
    defender_group_id TEXT NOT NULL,
    attacker_country TEXT NOT NULL,
    defender_country TEXT NOT NULL,
    territory_id TEXT,
    x REAL NOT NULL,
    y REAL NOT NULL,
    attacker_losses INTEGER NOT NULL DEFAULT 0,
    defender_losses INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',
    started_at INTEGER NOT NULL,
    resolved_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS ai_countries (
    country_code TEXT PRIMARY KEY,
    personality TEXT NOT NULL DEFAULT 'balanced',
    last_action_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS diplomacy (
    id TEXT PRIMARY KEY,
    from_country TEXT NOT NULL,
    to_country TEXT NOT NULL,
    relation TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_at INTEGER NOT NULL,
    expires_at INTEGER,
    reparations_gold INTEGER NOT NULL DEFAULT 0,
    concession_territory_id TEXT
  );
  CREATE TABLE IF NOT EXISTS trades (
    id TEXT PRIMARY KEY,
    from_country TEXT NOT NULL,
    to_country TEXT NOT NULL,
    offer_resource TEXT NOT NULL,
    offer_amount INTEGER NOT NULL,
    request_resource TEXT NOT NULL,
    request_amount INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at INTEGER NOT NULL,
    resolved_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS territory_control (
    territory_id TEXT PRIMARY KEY,
    owner_country TEXT NOT NULL,
    previous_owner TEXT,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS garrisons (
    id TEXT PRIMARY KEY,
    territory_id TEXT NOT NULL,
    owner_country TEXT NOT NULL,
    unit_type TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    created_at INTEGER NOT NULL,
    UNIQUE(territory_id, unit_type)
  );
`);


const diplomacyColumns = db.prepare("PRAGMA table_info(diplomacy)").all().map(column => column.name);
if (!diplomacyColumns.includes("resolved_at")) {
  db.exec("ALTER TABLE diplomacy ADD COLUMN resolved_at INTEGER");
}
if (!diplomacyColumns.includes("reparations_gold")) db.exec("ALTER TABLE diplomacy ADD COLUMN reparations_gold INTEGER NOT NULL DEFAULT 0");
if (!diplomacyColumns.includes("concession_territory_id")) db.exec("ALTER TABLE diplomacy ADD COLUMN concession_territory_id TEXT");

const orderColumns = db.prepare("PRAGMA table_info(unit_orders)").all().map(column => column.name);
if (!orderColumns.includes("last_update_at")) {
  db.exec("ALTER TABLE unit_orders ADD COLUMN last_update_at INTEGER NOT NULL DEFAULT 0");
  db.exec("UPDATE unit_orders SET last_update_at=issued_at WHERE last_update_at=0");
}
if (!orderColumns.includes("path_json")) db.exec("ALTER TABLE unit_orders ADD COLUMN path_json TEXT NOT NULL DEFAULT '[]'");
if (!orderColumns.includes("path_progress")) db.exec("ALTER TABLE unit_orders ADD COLUMN path_progress REAL NOT NULL DEFAULT 0");

const unitGroupColumns=db.prepare("PRAGMA table_info(unit_groups)").all().map(column=>column.name);
if(!unitGroupColumns.includes("morale"))db.exec("ALTER TABLE unit_groups ADD COLUMN morale REAL NOT NULL DEFAULT 100");
const militaryConvoyColumns=db.prepare("PRAGMA table_info(military_convoys)").all().map(column=>column.name);
if(!militaryConvoyColumns.includes("escort_group_id"))db.exec("ALTER TABLE military_convoys ADD COLUMN escort_group_id TEXT");
const occupationColumns=db.prepare("PRAGMA table_info(city_occupations)").all().map(column=>column.name);
if(!occupationColumns.includes("autonomy_status"))db.exec("ALTER TABLE city_occupations ADD COLUMN autonomy_status TEXT NOT NULL DEFAULT 'integrating'");
if(!occupationColumns.includes("is_capital"))db.exec("ALTER TABLE city_occupations ADD COLUMN is_capital INTEGER NOT NULL DEFAULT 0");
const shipmentColumns=db.prepare("PRAGMA table_info(shipments)").all().map(column=>column.name);
if(!shipmentColumns.includes("escort_fleet_id"))db.exec("ALTER TABLE shipments ADD COLUMN escort_fleet_id TEXT");
if(!shipmentColumns.includes("escort_quantity"))db.exec("ALTER TABLE shipments ADD COLUMN escort_quantity INTEGER NOT NULL DEFAULT 0");
const constructionColumns=db.prepare("PRAGMA table_info(construction)").all().map(column=>column.name);
if(!constructionColumns.includes("territory_id"))db.exec("ALTER TABLE construction ADD COLUMN territory_id TEXT");
const buildingColumns=db.prepare("PRAGMA table_info(buildings)").all().map(column=>column.name);
if(!buildingColumns.includes("territory_id"))db.exec("ALTER TABLE buildings ADD COLUMN territory_id TEXT");
if(!buildingColumns.includes("durability"))db.exec("ALTER TABLE buildings ADD COLUMN durability INTEGER NOT NULL DEFAULT 100");
const battleColumns = db.prepare("PRAGMA table_info(battles)").all().map(column => column.name);
if (!battleColumns.includes("territory_id")) db.exec("ALTER TABLE battles ADD COLUMN territory_id TEXT");
db.exec("CREATE TABLE IF NOT EXISTS military_supply (country_code TEXT PRIMARY KEY,last_tick_at INTEGER NOT NULL,supplied INTEGER NOT NULL DEFAULT 1,food_remainder REAL NOT NULL DEFAULT 0)");
const convoyColumns=db.prepare("PRAGMA table_info(military_convoys)").all().map(column=>column.name);
if(!convoyColumns.includes("cargo_type"))db.exec("ALTER TABLE military_convoys ADD COLUMN cargo_type TEXT NOT NULL DEFAULT 'food'");
const forwardSupplyColumns=db.prepare("PRAGMA table_info(territory_supply)").all().map(column=>column.name);
if(!forwardSupplyColumns.includes("ammunition"))db.exec("ALTER TABLE territory_supply ADD COLUMN ammunition INTEGER NOT NULL DEFAULT 0");
if(!forwardSupplyColumns.includes("fuel"))db.exec("ALTER TABLE territory_supply ADD COLUMN fuel INTEGER NOT NULL DEFAULT 0");
const militarySupplyColumns=db.prepare("PRAGMA table_info(military_supply)").all().map(column=>column.name);
if(!militarySupplyColumns.includes("food_remainder"))db.exec("ALTER TABLE military_supply ADD COLUMN food_remainder REAL NOT NULL DEFAULT 0");
const navalOrderColumns=db.prepare("PRAGMA table_info(naval_orders)").all().map(column=>column.name);
if(!navalOrderColumns.includes("from_city_id"))db.exec("ALTER TABLE naval_orders ADD COLUMN from_city_id TEXT NOT NULL DEFAULT ''");
const navalPathColumns=db.prepare("PRAGMA table_info(naval_orders)").all().map(column=>column.name);
if(!navalPathColumns.includes("path_json"))db.exec("ALTER TABLE naval_orders ADD COLUMN path_json TEXT NOT NULL DEFAULT '[]'");
const now = Date.now();
db.prepare(`INSERT OR IGNORE INTO world(world_id,food,wood,stone,gold,last_tick_at)
  VALUES(1,250,180,120,90,?)`).run(now);

// Country list is derived from the bundled Natural Earth GeoJSON so the
// country picker and the clickable world map use the same ISO-3166-1 codes.
const provincePath = path.join(ROOT, "data", "admin1-50m.geojson");
const provinceGeo = JSON.parse(fs.readFileSync(provincePath, "utf8"));
const provinces = provinceGeo.features.map(feature => ({
  id: feature.properties.adm1_code,
  countryCode: feature.properties.iso_a2,
  name: feature.properties.name_fr || feature.properties.name
})).filter(province => province.id && province.countryCode && province.countryCode !== "-99");
const geographyPath = path.join(ROOT, "data", "countries-110m.geojson");
const geography = JSON.parse(fs.readFileSync(geographyPath, "utf8"));
let elevationSampler = null;
const elevationGridPath = process.env.IMPERION_ELEVATION_GRID;
if (elevationGridPath) {
  try {
    const gridPath = path.isAbsolute(elevationGridPath) ? elevationGridPath : path.join(ROOT, elevationGridPath);
    elevationSampler = createElevationSampler(JSON.parse(fs.readFileSync(gridPath, "utf8")));
    console.log(`Loaded IMPERION elevation grid: ${gridPath}`);
  } catch (error) {
    console.error(`Could not load IMPERION_ELEVATION_GRID; using provisional terrain costs: ${error.message}`);
  }
}
if (!elevationSampler) {
  console.log("No verified elevation grid configured; using baseline routing costs without invented mountain elevations.");
}
const riverSampler = createApproximateRiverSampler();
const landRouter = createLandRouter(geography.features, { elevationSampler, riverSampler });
const countries = geography.features
  .map(feature => ({
    code: feature.properties["ISO3166-1-Alpha-2"],
    name: feature.properties.name
  }))
  .filter(country => country.code && country.code !== "-99")
  .sort((a, b) => a.name.localeCompare(b.name, "fr"));
const seedTerritories = db.transaction(() => {
  for (const province of provinces) {
    db.prepare("INSERT OR IGNORE INTO territory_control(territory_id,owner_country,updated_at) VALUES(?,?,?)")
      .run(province.id, province.countryCode, Date.now());
  }
});
seedTerritories();

const provinceCenterCache=new Map();
function provinceCenter(territoryId){
  if(provinceCenterCache.has(territoryId))return provinceCenterCache.get(territoryId);
  const feature=provinceGeo.features.find(item=>item.properties.adm1_code===territoryId);
  if(!feature){provinceCenterCache.set(territoryId,null);return null;}
  const points=[];
  const walk=coords=>{if(typeof coords[0]==="number")points.push(coords);else for(const item of coords)walk(item);};
  walk(feature.geometry.coordinates);
  if(!points.length){provinceCenterCache.set(territoryId,null);return null;}
  const center={x:points.reduce((sum,p)=>sum+p[0],0)/points.length,y:points.reduce((sum,p)=>sum+p[1],0)/points.length};
  provinceCenterCache.set(territoryId,center);return center;
}
const countrySpawnCache=new Map();
let populatedPlacesSource=null;
function countrySpawnPoint(countryCode){
  if(countrySpawnCache.has(countryCode))return countrySpawnCache.get(countryCode);
  if(!populatedPlacesSource){
    try{populatedPlacesSource=JSON.parse(fs.readFileSync(path.join(ROOT,"data","populated-places-110m.geojson"),"utf8"));}
    catch{populatedPlacesSource={features:[]};}
  }
  const capital=(populatedPlacesSource.features||[]).find(feature=>{
    const properties=feature.properties||{};
    return String(properties.ISO_A2||"").toUpperCase()===countryCode&&Number(properties.ADM0CAP)===1;
  });
  const coordinates=capital?.geometry?.coordinates||[];
  const capitalPoint=Number.isFinite(Number(coordinates[0]))&&Number.isFinite(Number(coordinates[1]))
    ?{x:Number(coordinates[0]),y:Number(coordinates[1])}:null;
  const nationalProvinces=provinceGeo.features.filter(feature=>String(feature.properties?.iso_a2||"").toUpperCase()===countryCode);
  let selected=null;
  if(capitalPoint){
    selected=nationalProvinces.find(feature=>{
      const geometry=feature.geometry;
      const polygons=geometry?.type==="Polygon"?[geometry.coordinates]:geometry?.type==="MultiPolygon"?geometry.coordinates:[];
      return polygons.some(polygon=>polygon.length>0&&pointInRing(capitalPoint.x,capitalPoint.y,polygon[0])&&
        !polygon.slice(1).some(hole=>pointInRing(capitalPoint.x,capitalPoint.y,hole)));
    })||null;
  }
  if(!selected)selected=nationalProvinces[0]||null;
  const territoryId=selected?.properties?.adm1_code||null;
  const center=territoryId?provinceCenter(territoryId):capitalPoint;
  const result=center?{
    x:center.x,y:center.y,territoryId,
    cityName:capital?.properties?.NAME_FR||capital?.properties?.NAME||selected?.properties?.name_fr||selected?.properties?.name||"Capitale"
  }:null;
  countrySpawnCache.set(countryCode,result);
  return result;
}

const SEA_GRID={step:2.5,width:144,height:72};
function pointInRing(lon,lat,ring){let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const a=ring[i],b=ring[j];if(((a[1]>lat)!==(b[1]>lat))&&(lon<(b[0]-a[0])*(lat-a[1])/(b[1]-a[1])+a[0]))inside=!inside;}return inside;}
function isLandPoint(lon,lat){
  for(const feature of geography.features){const g=feature.geometry;if(!g)continue;const polygons=g.type==="Polygon"?[g.coordinates]:g.type==="MultiPolygon"?g.coordinates:[];
    for(const polygon of polygons){if(!polygon.length||!pointInRing(lon,lat,polygon[0]))continue;let hole=false;for(let h=1;h<polygon.length;h++)if(pointInRing(lon,lat,polygon[h])){hole=true;break;}if(!hole)return true;}
  }return false;
}
const seaGridWater=new Array(SEA_GRID.width*SEA_GRID.height).fill(false);
for(let y=0;y<SEA_GRID.height;y++)for(let x=0;x<SEA_GRID.width;x++){const lon=-178.75+x*2.5,lat=-88.75+y*2.5;seaGridWater[y*SEA_GRID.width+x]=!isLandPoint(lon,lat);}
function seaNodePoint(index){const x=index%SEA_GRID.width,y=Math.floor(index/SEA_GRID.width);return {x:-178.75+x*2.5,y:-88.75+y*2.5};}
const nearestSeaNodeCache=new Map();
function nearestSeaNode(point){const key=point.x.toFixed(3)+','+point.y.toFixed(3);if(nearestSeaNodeCache.has(key))return nearestSeaNodeCache.get(key);let best=-1,bestDistance=Infinity;for(let i=0;i<seaGridWater.length;i++){if(!seaGridWater[i])continue;const q=seaNodePoint(i),dx=((q.x-point.x+540)%360)-180,dy=q.y-point.y,d=Math.hypot(dx*Math.cos(point.y*Math.PI/180),dy);if(d<bestDistance){bestDistance=d;best=i;}}const result=bestDistance<=8?best:-1;if(nearestSeaNodeCache.size>2048)nearestSeaNodeCache.clear();nearestSeaNodeCache.set(key,result);return result;}
function buildSeaRoute(originPoint,targetPoint){
  const start=nearestSeaNode(originPoint),goal=nearestSeaNode(targetPoint);if(start<0||goal<0)return null;
  const count=seaGridWater.length,came=new Int32Array(count).fill(-1),g=new Float64Array(count).fill(Infinity),f=new Float64Array(count).fill(Infinity),closed=new Uint8Array(count);
  const heap=[];
  const push=(id,score)=>{
    let i=heap.length;heap.push({id,score});
    while(i>0){const parent=(i-1)>>1;if(heap[parent].score<=score)break;heap[i]=heap[parent];i=parent;}
    heap[i]={id,score};
  };
  const pop=()=>{
    const first=heap[0],last=heap.pop();
    if(heap.length){let i=0;while(true){let child=i*2+1;if(child>=heap.length)break;if(child+1<heap.length&&heap[child+1].score<heap[child].score)child++;if(heap[child].score>=last.score)break;heap[i]=heap[child];i=child;}heap[i]=last;}
    return first;
  };
  const heuristic=(a,b)=>{const p=seaNodePoint(a),q=seaNodePoint(b),dx=Math.min(Math.abs(p.x-q.x),360-Math.abs(p.x-q.x))*Math.cos((p.y+q.y)*Math.PI/360),dy=p.y-q.y;return Math.hypot(dx,dy);};
  g[start]=0;f[start]=heuristic(start,goal);push(start,f[start]);
  while(heap.length){
    const entry=pop(),current=entry.id;
    if(closed[current]||entry.score>f[current]+1e-9)continue;
    if(current===goal){const path=[];let n=current;while(n!==-1){path.push(seaNodePoint(n));n=came[n];}path.reverse();const full=[{x:originPoint.x,y:originPoint.y},...path,{x:targetPoint.x,y:targetPoint.y}];return full.filter((point,index)=>index===0||Math.abs(point.x-full[index-1].x)>1e-6||Math.abs(point.y-full[index-1].y)>1e-6);}
    closed[current]=1;
    const x=current%SEA_GRID.width,y=Math.floor(current/SEA_GRID.width);
    for(let oy=-1;oy<=1;oy++)for(let ox=-1;ox<=1;ox++){
      if(!ox&&!oy)continue;
      const ny=y+oy;if(ny<0||ny>=SEA_GRID.height)continue;
      const nx=(x+ox+SEA_GRID.width)%SEA_GRID.width,next=ny*SEA_GRID.width+nx;
      if(!seaGridWater[next]||closed[next])continue;
      if(ox&&oy){const sideA=y*SEA_GRID.width+nx,sideB=ny*SEA_GRID.width+x;if(!seaGridWater[sideA]||!seaGridWater[sideB])continue;}
      const step=oy===0||ox===0?2.5:3.5355,score=g[current]+step;
      if(score<g[next]){came[next]=current;g[next]=score;f[next]=score+heuristic(next,goal);push(next,f[next]);}
    }
  }
  return null;
}
function routeDistance(route){let total=0;for(let i=1;i<route.length;i++){const a=route[i-1],b=route[i],dx=((b.x-a.x+540)%360)-180;total+=Math.hypot(dx*Math.cos((a.y+b.y)*Math.PI/360),b.y-a.y)*111;}return total;}
function pointAlongRoute(route,progress){const lengths=[];let total=0;for(let i=1;i<route.length;i++){const a=route[i-1],b=route[i],dx=((b.x-a.x+540)%360)-180;const d=Math.hypot(dx*Math.cos((a.y+b.y)*Math.PI/360),b.y-a.y);lengths.push(d);total+=d;}let target=total*Math.max(0,Math.min(1,progress));for(let i=0;i<lengths.length;i++){if(target<=lengths[i]||i===lengths.length-1){const a=route[i],b=route[i+1],t=lengths[i]?target/lengths[i]:1,dx=((b.x-a.x+540)%360)-180;return {x:((a.x+dx*t+540)%360)-180,y:a.y+(b.y-a.y)*t};}target-=lengths[i];}return route[route.length-1];}
function fleetPosition(fleet, timestamp=Date.now()){
  const order=db.prepare("SELECT * FROM naval_orders WHERE fleet_id=? AND status='sailing' ORDER BY started_at DESC LIMIT 1").get(fleet.id);
  const destination=db.prepare("SELECT * FROM cities WHERE id=?").get(order?.target_city_id||fleet.city_id);
  const origin=db.prepare("SELECT * FROM cities WHERE id=?").get(order?.from_city_id||fleet.city_id);
  const a=origin&&provinceCenter(origin.territory_id),b=destination&&provinceCenter(destination.territory_id);
  if(!a||!b)return null;
  const progress=order?Math.max(0,Math.min(1,(timestamp-order.started_at)/Math.max(1,order.arrives_at-order.started_at))):1;
  const route=order?JSON.parse(order.path_json||"[]"):[{x:a.x,y:a.y},{x:b.x,y:b.y}];
  const position=route.length>1?pointAlongRoute(route,progress):{x:a.x+(b.x-a.x)*progress,y:a.y+(b.y-a.y)*progress};
  return {lon:position.x,lat:position.y,inTransit:!!order,progress,targetCityId:order?.target_city_id||null,route};
}
const AI_START_COUNTRIES = ["US","CN","RU","GB","DE","JP","IN","BR","ZA","AU","CA","MX"];
for (const code of AI_START_COUNTRIES) {
  if (countries.some(country => country.code === code) &&
      !db.prepare("SELECT 1 FROM players WHERE country_code=?").get(code)) {
    db.prepare("INSERT OR IGNORE INTO ai_countries(country_code,personality,created_at) VALUES(?,?,?)")
      .run(code, code === "RU" || code === "CN" ? "military" : code === "DE" || code === "JP" ? "industrial" : "balanced", Date.now());
    ensureEconomy(code); ensurePopulation(code);
  }
}

const BUILDINGS = {
  farm: { label: "Ferme", cost: { wood: 30, stone: 5 }, duration: 60, production: { food: 12 } },
  lumber_mill: { label: "Camp de bûcherons", cost: { wood: 20, stone: 10 }, duration: 75, production: { wood: 10 } },
  quarry: { label: "Carrière", cost: { wood: 25, stone: 15 }, duration: 90, production: { stone: 8 } },
  mine: { label: "Mine de fer", cost: { wood: 40, stone: 35 }, duration: 120, production: { iron: 5 } },
  coal_mine: { label: "Mine de charbon", cost: { wood: 45, stone: 35 }, duration: 120, production: { coal: 5 } },
  oil_well: { label: "Puits de pétrole", cost: { wood: 60, stone: 60, gold: 25 }, duration: 180, production: { oil: 3 }, requiredTech: "steam_power" },
  market: { label: "Marché", cost: { wood: 50, stone: 30 }, duration: 120, production: { gold: 2 } },
  house: { label: "Maison", cost: { wood: 35, stone: 5 }, duration: 50, production: {}, housing: 2500 },
  town_center: { label: "Centre-ville", cost: { wood: 100, stone: 80, gold: 25 }, duration: 240, production: {}, housing: 10000, requiresTerritory: true },
  supply_depot: { label: "Dépôt de ravitaillement", cost: { wood: 100, stone: 80, iron: 35, gold: 25 }, duration: 180, production: {}, requiresTerritory: true },
  forward_base: { label: "Base militaire avancée", cost: { wood: 160, stone: 140, iron: 70, gold: 45 }, duration: 300, production: {}, defense: 30, towerDamage: 1, requiresTerritory: true },
  palisade: { label: "Palissade", cost: { wood: 90, stone: 10 }, duration: 90, production: {}, defense: 15, requiresTerritory: true },
  stone_wall: { label: "Muraille de pierre", cost: { wood: 60, stone: 140 }, duration: 180, production: {}, defense: 35, requiresTerritory: true, requiredTech: "masonry" },
  watchtower: { label: "Tour de guet", cost: { wood: 80, stone: 70, gold: 15 }, duration: 150, production: {}, defense: 20, towerDamage: 2, requiresTerritory: true, requiredTech: "masonry" },
  fortress: { label: "Forteresse", cost: { wood: 180, stone: 260, gold: 100, iron: 60 }, duration: 360, production: {}, defense: 80, towerDamage: 5, requiresTerritory: true, requiredTech: "feudal_organization" },
  gatehouse: { label: "Porte fortifiée", cost: { wood: 100, stone: 180, gold: 35 }, duration: 210, production: {}, defense: 45, towerDamage: 2, requiresTerritory: true, requiredTech: "masonry" },
  curtain_wall: { label: "Rempart de ville", cost: { wood: 90, stone: 220, gold: 25 }, duration: 240, production: {}, defense: 55, requiresTerritory: true, requiredTech: "masonry" },
  bastion: { label: "Bastion", cost: { wood: 120, stone: 240, gold: 55, iron: 25 }, duration: 300, production: {}, defense: 65, towerDamage: 4, requiresTerritory: true, requiredTech: "feudal_organization" },
  port: { label: "Port commercial", cost: { wood: 120, stone: 80, gold: 25 }, duration: 240, production: {}, requiresTerritory: true },
  shipyard: { label: "Chantier naval", cost: { wood: 180, stone: 120, gold: 60 }, duration: 360, production: {}, requiresTerritory: true },
  workshop: { label: "Atelier mécanique", cost: { wood: 120, stone: 90, iron: 35, gold: 20 }, duration: 240, production: { iron: 3 }, requiresTerritory: true, requiredTech: "mechanical_engineering" },
  printing_house: { label: "Imprimerie", cost: { wood: 140, stone: 70, gold: 45 }, duration: 270, production: { gold: 3 }, requiresTerritory: true, requiredTech: "printing_press" },
  university: { label: "Université", cost: { wood: 180, stone: 140, gold: 100 }, duration: 360, production: { gold: 4 }, requiresTerritory: true, requiredTech: "scientific_method" },
  factory: { label: "Usine à vapeur", cost: { wood: 160, stone: 120, iron: 100, coal: 60 }, duration: 420, production: { iron: 7, coal: 2 }, requiresTerritory: true, requiredTech: "steam_power" },
  steelworks: { label: "Aciérie", cost: { wood: 180, stone: 140, iron: 120, coal: 100 }, duration: 480, production: { iron: 10 }, requiresTerritory: true, requiredTech: "industrial_chemistry" },
  power_plant: { label: "Centrale électrique", cost: { wood: 160, stone: 180, iron: 160, oil: 40 }, duration: 540, production: { gold: 6 }, requiresTerritory: true, requiredTech: "electrification" },
  data_center: { label: "Centre informatique", cost: { wood: 140, stone: 100, iron: 180, oil: 80, gold: 80 }, duration: 600, production: { gold: 8 }, requiresTerritory: true, requiredTech: "computing" },
  advanced_materials_plant: { label: "Usine de matériaux avancés", cost: { wood: 200, stone: 180, iron: 220, oil: 120, gold: 120 }, duration: 720, production: { iron: 12 }, requiresTerritory: true, requiredTech: "advanced_materials" },
  airbase: { label: "Base aérienne", cost: { wood: 180, stone: 140, iron: 160, oil: 60, gold: 100 }, duration: 540, production: {}, requiresTerritory: true, requiredTech: "flight" }
};
function urbanBuildingGarrisonProfile(type){
  const profiles={
    watchtower:{capacity:12,allowed:["archer"],powerMultiplier:1.35,archerDamage:3},
    palisade:{capacity:12,allowed:["infantry"],powerMultiplier:1.1,archerDamage:0},
    stone_wall:{capacity:20,allowed:["infantry"],powerMultiplier:1.2,archerDamage:0},
    curtain_wall:{capacity:24,allowed:["infantry"],powerMultiplier:1.25,archerDamage:0},
    gatehouse:{capacity:16,allowed:["infantry"],powerMultiplier:1.3,archerDamage:0},
    fortress:{capacity:50,allowed:["infantry","archer","cavalry","scout","knight","musket"],powerMultiplier:1.25,archerDamage:2},
    bastion:{capacity:24,allowed:["infantry","archer","musket"],powerMultiplier:1.3,archerDamage:4}
  };
  return profiles[type]||{capacity:0,allowed:[],powerMultiplier:1,archerDamage:0};
}
const UNITS = {
  villager: { label: "Villageois", cost: { food: 50 }, population: 1, duration: 20 },
  infantry: { label: "Fantassin", cost: { food: 60, gold: 15 }, population: 1, duration: 30 },
  archer: { label: "Archer", cost: { food: 45, wood: 25, gold: 10 }, population: 1, duration: 35 },
  cavalry: { label: "Cavalier", cost: { food: 80, gold: 35 }, population: 2, duration: 50 },
  scout: { label: "Éclaireur", cost: { food: 35, gold: 10 }, population: 1, duration: 20 },
  siege: { label: "Machine de siège", cost: { food: 100, wood: 100, iron: 80, gold: 50 }, population: 3, duration: 90, requiredTech: "iron_working" },
  knight: { label: "Chevalier", cost: { food: 120, iron: 35, gold: 70 }, population: 3, duration: 75, requiredTech: "feudal_organization" },
  trebuchet: { label: "Trébuchet", cost: { food: 100, wood: 180, iron: 60, gold: 90 }, population: 3, duration: 110, requiredTech: "mechanical_engineering" },
  musket: { label: "Infanterie au mousquet", cost: { food: 90, wood: 35, iron: 70, gold: 55 }, population: 2, duration: 85, requiredTech: "industrial_chemistry" },
  tank: { label: "Char de combat", cost: { food: 120, iron: 180, oil: 100, gold: 120 }, population: 4, duration: 150, requiredTech: "motorization" },
  artillery: { label: "Artillerie de campagne", cost: { food: 100, wood: 70, iron: 160, coal: 80, gold: 100 }, population: 3, duration: 135, requiredTech: "industrial_chemistry" }
};
function ensureEconomy(code, timestamp = Date.now()) {
  db.prepare("INSERT OR IGNORE INTO country_economy(country_code,last_tick_at) VALUES(?,?)").run(code,timestamp);
}
function getCompletedTechIds(countryCode) {
  return db.prepare("SELECT tech_id FROM country_research WHERE country_code=? AND completed=1")
    .all(countryCode).map(row => row.tech_id);
}

function ensurePopulation(code, timestamp = Date.now()) {
  db.prepare("INSERT OR IGNORE INTO country_population(country_code,last_tick_at) VALUES(?,?)").run(code,timestamp);
}
function advanceAI(timestamp) {
  const brains=db.prepare("SELECT * FROM ai_countries").all();
  for(const ai of brains){
    if(timestamp-ai.last_action_at<60_000)continue;
    const pendingTrades=db.prepare("SELECT * FROM trades WHERE to_country=? AND status='pending' ORDER BY created_at").all(ai.country_code);
    for(const trade of pendingTrades){
      const resources=["food","wood","stone","gold","iron","coal","oil"];
      if(!resources.includes(trade.offer_resource)||!resources.includes(trade.request_resource)||
        !Number.isInteger(trade.offer_amount)||!Number.isInteger(trade.request_amount)||
        trade.offer_amount<1||trade.request_amount<1)continue;
      ensureEconomy(ai.country_code,timestamp);
      ensureEconomy(trade.from_country,timestamp);
      const stock=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(ai.country_code);
      const lowStock=stock[trade.offer_resource]<300;
      const fairOffer=trade.offer_amount>=Math.ceil(trade.request_amount*.75);
      let accept=stock[trade.request_resource]>=trade.request_amount&&(lowStock||fairOffer);
      const settlement=db.transaction(()=>{
        const pending=db.prepare("SELECT id FROM trades WHERE id=? AND status='pending'").get(trade.id);
        if(!pending)return {settled:false};
        if(accept){
          const debit=db.prepare("UPDATE country_economy SET "+trade.request_resource+"="+trade.request_resource+"-? WHERE country_code=? AND "+trade.request_resource+">=?")
            .run(trade.request_amount,ai.country_code,trade.request_amount);
          if(debit.changes!==1)accept=false;
        }
        if(accept){
          db.prepare("UPDATE country_economy SET "+trade.offer_resource+"="+trade.offer_resource+"+? WHERE country_code=?").run(trade.offer_amount,ai.country_code);
          db.prepare("UPDATE country_economy SET "+trade.request_resource+"="+trade.request_resource+"+? WHERE country_code=?").run(trade.request_amount,trade.from_country);
        }else{
          db.prepare("UPDATE country_economy SET "+trade.offer_resource+"="+trade.offer_resource+"+? WHERE country_code=?").run(trade.offer_amount,trade.from_country);
        }
        db.prepare("UPDATE trades SET status=?,resolved_at=? WHERE id=? AND status='pending'").run(accept?"accepted":"rejected",timestamp,trade.id);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('trade.ai_resolved',?,?)")
          .run(JSON.stringify({tradeId:trade.id,countryCode:ai.country_code,accepted:accept}),timestamp);
        return {settled:true,accepted:accept};
      });
      settlement();
    }
    const owner=db.prepare("SELECT 1 FROM players WHERE country_code=?").get(ai.country_code);
    if(owner){db.prepare("DELETE FROM ai_countries WHERE country_code=?").run(ai.country_code);continue;}
    ensureEconomy(ai.country_code,timestamp);ensurePopulation(ai.country_code,timestamp);
    const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(ai.country_code);
    const population=db.prepare("SELECT * FROM country_population WHERE country_code=?").get(ai.country_code);
    const aiCompletedTechIds = getCompletedTechIds(ai.country_code);
    const activeBuild=db.prepare("SELECT COUNT(*) AS n FROM construction WHERE country_code=? AND completed=0").get(ai.country_code).n;
    const activeRecruit=db.prepare("SELECT COUNT(*) AS n FROM recruitment WHERE country_code=? AND completed=0").get(ai.country_code).n;
    const units=db.prepare("SELECT unit_type,quantity FROM unit_groups WHERE country_code=?").all(ai.country_code);
    const infantry=units.filter(unit=>unit.unit_type==="infantry").reduce((n,unit)=>n+unit.quantity,0);
    const timestampNow=timestamp;
    if(activeBuild===0){
      const aiCity=db.prepare("SELECT * FROM cities WHERE country_code=? ORDER BY founded_at LIMIT 1").get(ai.country_code);
      const aiProvince=provinces.find(item=>item.countryCode===ai.country_code);
      const hasPort=aiCity&&db.prepare("SELECT 1 FROM buildings WHERE country_code=? AND territory_id=? AND building_type='port' AND durability>0").get(ai.country_code,aiCity.territory_id);
      const hasShipyard=aiCity&&db.prepare("SELECT 1 FROM buildings WHERE country_code=? AND territory_id=? AND building_type='shipyard' AND durability>0").get(ai.country_code,aiCity.territory_id);
      let buildingType=economy.food<180?"farm":economy.wood<100?"lumber_mill":economy.stone<100?"quarry":economy.gold<100?"market":economy.iron<60?"mine":null;
      let buildTerritory=null;
      const canAfford=type=>Object.entries(BUILDINGS[type].cost).every(([resource,cost])=>economy[resource]>=cost);
      if(!aiCity&&aiProvince&&canAfford("town_center")){buildingType="town_center";buildTerritory=aiProvince.id;}
      else if(aiCity&&!hasPort&&canAfford("port")){buildingType="port";buildTerritory=aiCity.territory_id;}
      else if(aiCity&&hasPort&&!hasShipyard&&canAfford("shipyard")){buildingType="shipyard";buildTerritory=aiCity.territory_id;}
      const aiCityCount=db.prepare("SELECT COUNT(*) AS n FROM cities WHERE country_code=?").get(ai.country_code).n;
      const cityLimit=Math.min(5,1+Math.floor(population.population/10000));
      if(aiCityCount<cityLimit&&aiCity&&canAfford("town_center")){
        const aiCitiesForExpansion=db.prepare("SELECT territory_id FROM cities WHERE country_code=?").all(ai.country_code);
        const ownedProvinces=db.prepare("SELECT territory_id FROM territory_control WHERE owner_country=?").all(ai.country_code)
          .filter(item=>!db.prepare("SELECT 1 FROM cities WHERE territory_id=?").get(item.territory_id))
          .map(item=>({territoryId:item.territory_id,center:provinceCenter(item.territory_id)}))
          .filter(item=>item.center)
          .map(item=>({...item,spacing:Math.min(...aiCitiesForExpansion.map(city=>{
            const center=provinceCenter(city.territory_id);
            return center?Math.hypot(center.x-item.center.x,center.y-item.center.y):Infinity;
          }))}))
          .sort((a,b)=>b.spacing-a.spacing);
        const expansion=ownedProvinces[0];
        if(expansion&&expansion.spacing>2){buildingType="town_center";buildTerritory=expansion.territoryId;}
      }
      const defendingFromWar=Boolean(db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND (from_country=? OR to_country=?) LIMIT 1").get(ai.country_code,ai.country_code));
      if(population.population>=population.housing_capacity*0.9&&canAfford("house")){buildingType="house";buildTerritory=null;}
      if(aiCity&&defendingFromWar){
        const defenses=db.prepare("SELECT building_type FROM buildings WHERE country_code=? AND territory_id=? AND durability>0").all(ai.country_code,aiCity.territory_id);
        const defenseType=selectAIDefenseBuilding(
          defenses.map(item=>item.building_type),
          economy,
          BUILDINGS
        );
        if(defenseType){buildingType=defenseType;buildTerritory=aiCity.territory_id;}
      }
      if (aiCity) {
        const existingProductionBuildings = new Set(db.prepare(
          "SELECT building_type FROM construction WHERE country_code=? AND completed=1"
        ).all(ai.country_code).map(row => row.building_type));
        const eraProductionPriority = ai.personality === "industrial"
          ? ["workshop", "printing_house", "university", "factory", "steelworks", "power_plant", "data_center", "advanced_materials_plant"]
          : ai.personality === "military"
            ? ["workshop", "factory", "steelworks", "university", "printing_house", "power_plant", "data_center", "advanced_materials_plant"]
            : ["workshop", "printing_house", "university", "factory", "steelworks", "power_plant", "data_center", "advanced_materials_plant"];
        for (const candidateType of eraProductionPriority) {
          const candidateSpec = BUILDINGS[candidateType];
          if (existingProductionBuildings.has(candidateType) ||
              !aiCompletedTechIds.includes(candidateSpec.requiredTech) ||
              !Object.entries(candidateSpec.cost).every(([resource, cost]) => economy[resource] >= cost))
            continue;
          buildingType = candidateType;
          buildTerritory = aiCity.territory_id;
          break;
        }
      }
      if(buildingType){
        const spec=BUILDINGS[buildingType];
        if((!spec.requiredTech || aiCompletedTechIds.includes(spec.requiredTech)) && Object.entries(spec.cost).every(([resource,cost])=>economy[resource]>=cost)){
          const id=crypto.randomUUID();
          db.prepare("INSERT INTO construction(id,country_code,building_type,territory_id,started_at,completes_at) VALUES(?,?,?,?,?,?)")
            .run(id,ai.country_code,buildingType,buildTerritory,timestampNow,timestampNow+spec.duration*1000);
          for(const [resource,cost] of Object.entries(spec.cost))
            db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(cost,ai.country_code);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('ai.construction',?,?)")
            .run(JSON.stringify({countryCode:ai.country_code,buildingType}),timestampNow);
        }
      }
    }
    const pendingConstruction=db.prepare("SELECT COUNT(*) AS n FROM construction WHERE country_code=? AND completed=0").get(ai.country_code).n;
    if(pendingConstruction===0){
      const aiCities=db.prepare("SELECT * FROM cities WHERE country_code=? ORDER BY founded_at").all(ai.country_code);
      let roadPair=null,roadPairScore=-Infinity;
      for(let i=0;i<aiCities.length;i++){
        for(let j=i+1;j<aiCities.length;j++){
          const a=aiCities[i],b=aiCities[j];
          const exists=db.prepare("SELECT 1 FROM roads WHERE (from_city_id=? AND to_city_id=?) OR (from_city_id=? AND to_city_id=?)").get(a.id,b.id,b.id,a.id);
          if(exists)continue;
          const pointA=provinceCenter(a.territory_id),pointB=provinceCenter(b.territory_id);
          if(!pointA||!pointB)continue;
          const distance=Math.max(1,Math.hypot((pointA.x-pointB.x)*Math.cos((pointA.y+pointB.y)*Math.PI/360),pointA.y-pointB.y)*111);
          const traffic=Math.min(a.population,b.population);
          const score=traffic/distance;
          if(score>roadPairScore){roadPairScore=score;roadPair={a,b};}
        }
      }
      if(roadPair){
        const a=provinceCenter(roadPair.a.territory_id),b=provinceCenter(roadPair.b.territory_id);
        const distance=a&&b?Math.hypot((a.x-b.x)*Math.cos((a.y+b.y)*Math.PI/360),a.y-b.y)*111:100;
        const woodCost=Math.max(20,Math.ceil(distance*1.5));
        const stoneCost=Math.max(10,Math.ceil(distance*.7));
        const roadEconomy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(ai.country_code);
        if(roadEconomy.wood>=woodCost&&roadEconomy.stone>=stoneCost){
          const roadId=crypto.randomUUID();
          db.transaction(()=>{
            db.prepare("UPDATE country_economy SET wood=wood-?,stone=stone-? WHERE country_code=?").run(woodCost,stoneCost,ai.country_code);
            db.prepare("INSERT INTO roads(id,country_code,from_city_id,to_city_id,length,cost_gold,started_at,completes_at,last_income_at) VALUES(?,?,?,?,?,0,?,?,?)")
              .run(roadId,ai.country_code,roadPair.a.id,roadPair.b.id,distance,timestamp,timestamp+Math.max(60,Math.ceil(distance*12))*1000,timestamp);
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES('ai.road_started',?,?)")
              .run(JSON.stringify({roadId,countryCode:ai.country_code,fromCity:roadPair.a.name,toCity:roadPair.b.name,distance,woodCost,stoneCost}),timestamp);
          })();
        }
      }
    }
    const atWar=Boolean(db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND (from_country=? OR to_country=?) LIMIT 1").get(ai.country_code,ai.country_code));
    if(atWar){
      // AI sends nearby idle units to reinforce its side of active land battles.
      const activeBattles=db.prepare("SELECT * FROM battles WHERE status='active' AND (attacker_country=? OR defender_country=?)").all(ai.country_code,ai.country_code);
      for(const battle of activeBattles){
        const engagedId=battle.attacker_country===ai.country_code?battle.attacker_group_id:battle.defender_group_id;
        const engaged=db.prepare("SELECT * FROM unit_groups WHERE id=? AND country_code=? AND quantity>0").get(engagedId,ai.country_code);
        if(!engaged)continue;
        const supportGroups=db.prepare("SELECT * FROM unit_groups WHERE country_code=? AND quantity>0 AND id<>?").all(ai.country_code,engaged.id)
          .filter(candidate=>
            !db.prepare("SELECT 1 FROM battles WHERE status='active' AND (attacker_group_id=? OR defender_group_id=?)").get(candidate.id,candidate.id) &&
            !db.prepare("SELECT 1 FROM unit_orders WHERE group_id=? AND status='moving'").get(candidate.id) &&
            !db.prepare("SELECT 1 FROM worker_orders WHERE group_id=?").get(candidate.id)
          );
        const support=selectAIBattleReinforcement(
          {...engaged,x:battle.x,y:battle.y},
          supportGroups,
          2.5
        );
        if(!support)continue;
        const quantity=support.quantity;
        db.transaction(()=>{
          db.prepare("UPDATE unit_groups SET quantity=quantity+? WHERE id=?").run(quantity,engaged.id);
          db.prepare("DELETE FROM unit_groups WHERE id=?").run(support.id);
          db.prepare("DELETE FROM battle_group_orders WHERE group_id=?").run(support.id);
          db.prepare("DELETE FROM battle_special_orders WHERE group_id=?").run(support.id);
          db.prepare("DELETE FROM battle_assault_orders WHERE group_id=?").run(support.id);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('battle.ai_reinforced',?,?)")
            .run(JSON.stringify({battleId:battle.id,countryCode:ai.country_code,unitType:support.unit_type,quantity,engagedGroupId:engaged.id}),timestamp);
        })();
      }
      const enemies=db.prepare("SELECT CASE WHEN from_country=? THEN to_country ELSE from_country END AS country_code FROM diplomacy WHERE status='active' AND relation='war' AND (from_country=? OR to_country=?)").all(ai.country_code,ai.country_code,ai.country_code);
      const enemyCodes=enemies.map(item=>item.country_code);
      const enemyGroups=enemyCodes.length?db.prepare("SELECT * FROM unit_groups WHERE country_code IN ("+enemyCodes.map(()=>"?").join(",")+") AND quantity>0").all(...enemyCodes)
        .filter(enemy=>!db.prepare("SELECT 1 FROM battles WHERE status='active' AND (attacker_group_id=? OR defender_group_id=?)").get(enemy.id,enemy.id)):[];
      const aiGroups=db.prepare("SELECT * FROM unit_groups WHERE country_code=? AND quantity>0").all(ai.country_code);
      const assignedEnemyGroups=new Set();
      const committedEnemyStrength=new Map();
      for(const group of aiGroups){
        if(db.prepare("SELECT 1 FROM battles WHERE status='active' AND (attacker_group_id=? OR defender_group_id=?)").get(group.id,group.id))continue;
        const capitalProvince=db.prepare("SELECT territory_id FROM cities WHERE country_code=? ORDER BY founded_at LIMIT 1").get(ai.country_code);
        const threatened=enemyGroups.map(enemy=>{
          const front=provinces.filter(province=>province.countryCode===ai.country_code)
            .map(province=>({province,center:provinceCenter(province.id)}))
            .filter(item=>item.center)
            .map(item=>({ ...item, distance:Math.hypot(item.center.x-enemy.x,item.center.y-enemy.y)}))
            .sort((a,b)=>a.distance-b.distance)[0];
          const capital=capitalProvince&&provinces.find(province=>province.id===capitalProvince.territory_id);
          const capitalCenter=capital?provinceCenter(capital.id):null;
          const capitalDistance=capitalCenter?Math.hypot(capitalCenter.x-enemy.x,capitalCenter.y-enemy.y):Infinity;
          const selected=capitalDistance<=10&&(!front||capitalDistance<=front.distance+2)
            ?{province:capital,center:capitalCenter,distance:capitalDistance,capital:true}
            :front?{...front,capital:false}:null;
          return selected?{...selected,enemy}:null;
        }).filter(item=>item&&item.distance<=10)
          .sort((a,b)=>a.distance-b.distance)[0];
        const movingBeforeReinforcement=db.prepare("SELECT 1 FROM unit_orders WHERE group_id=? AND status='moving'").get(group.id);
        if(threatened&&group.quantity>=4&&!movingBeforeReinforcement){
          const existingGarrison=db.prepare("SELECT * FROM garrisons WHERE territory_id=? AND owner_country=? AND unit_type=?")
            .get(threatened.province.id,ai.country_code,group.unit_type);
          const targetGarrison=8;
          const needed=targetGarrison-(existingGarrison?.quantity||0);
          const quantity=Math.min(Math.max(0,needed),Math.max(1,Math.floor(group.quantity/4)),group.quantity-2);
          if(quantity>0){
            db.transaction(()=>{
              db.prepare("UPDATE unit_groups SET quantity=quantity-? WHERE id=?").run(quantity,group.id);
              if(existingGarrison){
                db.prepare("UPDATE garrisons SET quantity=quantity+? WHERE id=?").run(quantity,existingGarrison.id);
              }else{
                db.prepare("INSERT INTO garrisons(id,territory_id,owner_country,unit_type,quantity,created_at) VALUES(?,?,?,?,?,?)")
                  .run(crypto.randomUUID(),threatened.province.id,ai.country_code,group.unit_type,quantity,timestamp);
              }
              db.prepare("INSERT INTO events(type,payload,created_at) VALUES('ai.frontline_reinforced',?,?)")
                .run(JSON.stringify({countryCode:ai.country_code,territoryId:threatened.province.id,enemyCountry:threatened.enemy.country_code,unitType:group.unit_type,quantity,totalGarrison:(existingGarrison?.quantity||0)+quantity}),timestamp);
            })();
            continue;
          }
        }
        const movingOrder=db.prepare("SELECT * FROM unit_orders WHERE group_id=? AND status='moving'").get(group.id);
        if(movingOrder){
          if(movingOrder.order_type!=="retreat"&&enemyGroups.length){
            const pursuit=enemyGroups.filter(enemy=>!assignedEnemyGroups.has(enemy.id))
              .map(enemy=>({enemy,distance:Math.hypot(group.x-enemy.x,group.y-enemy.y)}))
              .sort((a,b)=>a.distance-b.distance)[0];
            if(pursuit){
              assignedEnemyGroups.add(pursuit.enemy.id);
            }
            if(pursuit&&Math.hypot(pursuit.enemy.x-movingOrder.target_x,pursuit.enemy.y-movingOrder.target_y)>1.5){
              db.prepare("UPDATE unit_orders SET target_x=?,target_y=?,last_update_at=? WHERE id=? AND status='moving'")
                .run(pursuit.enemy.x,pursuit.enemy.y,timestamp,movingOrder.id);
              db.prepare("INSERT INTO events(type,payload,created_at) VALUES('ai.pursuit_updated',?,?)")
                .run(JSON.stringify({countryCode:ai.country_code,groupId:group.id,targetGroupId:pursuit.enemy.id}),timestamp);
            }
          }
          continue;
        }
        const spawnTerritory=db.prepare("SELECT territory_id FROM territory_control WHERE owner_country=? ORDER BY updated_at LIMIT 1").get(ai.country_code);
        const spawn=spawnTerritory?provinceCenter(spawnTerritory.territory_id):null;
        if(spawn&&Math.abs(group.x)<0.0001&&Math.abs(group.y)<0.0001){
          db.prepare("UPDATE unit_groups SET x=?,y=? WHERE id=?").run(spawn.x,spawn.y,group.id);
          group.x=spawn.x;group.y=spawn.y;
        }
        if(!enemyGroups.length)continue;
        const unitPower={villager:1,infantry:5,archer:4,cavalry:7,scout:2,siege:9,knight:10,trebuchet:12,musket:8,tank:16,artillery:14};
        const ownStrength=(unitPower[group.unit_type]||1)*group.quantity;
        const target=enemyGroups.filter(enemy=>{
          const enemyStrength=(unitPower[enemy.unit_type]||1)*enemy.quantity;
          const alreadyEngaged=db.prepare("SELECT 1 FROM battles WHERE status='active' AND (attacker_group_id=? OR defender_group_id=?)").get(enemy.id,enemy.id);
          return !alreadyEngaged&&shouldCommitToEnemy(committedEnemyStrength.get(enemy.id)||0,enemyStrength);
        }).map(enemy=>{
          const distance=Math.hypot(group.x-enemy.x,group.y-enemy.y);
          const enemyStrength=(unitPower[enemy.unit_type]||1)*enemy.quantity;
          const strengthPenalty=Math.max(0,enemyStrength-ownStrength)*0.08;
          return {enemy,distance,enemyStrength,score:distance+strengthPenalty};
        }).sort((a,b)=>a.score-b.score)[0];
        if(!target)continue;
        assignedEnemyGroups.add(target.enemy.id);
        committedEnemyStrength.set(target.enemy.id,(committedEnemyStrength.get(target.enemy.id)||0)+ownStrength);
        const enemyStrength=target.enemyStrength;
        const previousRetreat=db.prepare("SELECT * FROM unit_orders WHERE group_id=? AND order_type='retreat' ORDER BY issued_at DESC LIMIT 1").get(group.id);
        const regrouping=previousRetreat&&previousRetreat.status==='arrived'&&target.distance<=10&&ownStrength<enemyStrength*0.8;
        if(regrouping)continue;
        if(target.distance<=8&&ownStrength<enemyStrength*0.65){
          const safeTerritory=db.prepare("SELECT territory_id FROM territory_control WHERE owner_country=?").all(ai.country_code)
            .map(item=>({id:item.territory_id,center:provinceCenter(item.territory_id)}))
            .filter(item=>item.center)
            .map(item=>({...item,distance:Math.hypot(item.center.x-group.x,item.center.y-group.y)}))
            .sort((a,b)=>a.distance-b.distance)[0];
          if(safeTerritory&&safeTerritory.distance>1.5){
            const retreatId=crypto.randomUUID();
            const retreatRoute=landRouter.buildRoute({x:group.x,y:group.y},safeTerritory.center);
            if(retreatRoute){
              db.prepare("INSERT INTO unit_orders(id,group_id,country_code,order_type,target_x,target_y,issued_at,last_update_at,path_json,path_progress) VALUES(?,?,?,'retreat',?,?,?,?,?,0)")
                .run(retreatId,group.id,ai.country_code,safeTerritory.center.x,safeTerritory.center.y,timestamp,timestamp,JSON.stringify(retreatRoute));
            }
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES('ai.tactical_retreat',?,?)")
              .run(JSON.stringify({countryCode:ai.country_code,groupId:group.id,enemyCountry:target.enemy.country_code,retreatTerritory:safeTerritory.id,ownStrength,enemyStrength}),timestamp);
            continue;
          }
        }
        if(target.distance>3){
          const orderId=crypto.randomUUID();
          const advanceRoute=landRouter.buildRoute({x:group.x,y:group.y},{x:target.enemy.x,y:target.enemy.y});
          if(advanceRoute){
            db.prepare("INSERT INTO unit_orders(id,group_id,country_code,order_type,target_x,target_y,issued_at,last_update_at,path_json,path_progress) VALUES(?,?,?,'move',?,?,?,?,?,0)")
              .run(orderId,group.id,ai.country_code,target.enemy.x,target.enemy.y,timestamp,timestamp,JSON.stringify(advanceRoute));
          }
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('ai.land_advance',?,?)")
            .run(JSON.stringify({countryCode:ai.country_code,enemyCountry:target.enemy.country_code,groupId:group.id,targetGroupId:target.enemy.id}),timestamp);
          continue;
        }
        const enemyTerritories=db.prepare("SELECT territory_id FROM territory_control WHERE owner_country=?").all(target.enemy.country_code);
        const enemyCapital=db.prepare("SELECT territory_id FROM cities WHERE country_code=? ORDER BY founded_at LIMIT 1").get(target.enemy.country_code);
        const territory=enemyTerritories.map(item=>{
          const garrison=db.prepare("SELECT unit_type,SUM(quantity) AS quantity FROM garrisons WHERE territory_id=? AND owner_country=? GROUP BY unit_type")
            .all(item.territory_id,target.enemy.country_code);
          const defenses=db.prepare("SELECT building_type,durability FROM buildings WHERE territory_id=? AND country_code=? AND durability>0")
            .all(item.territory_id,target.enemy.country_code);
          const city=db.prepare("SELECT population,prosperity FROM cities WHERE territory_id=? AND country_code=? ORDER BY population DESC LIMIT 1").get(item.territory_id,target.enemy.country_code);
          const infrastructure=db.prepare("SELECT building_type,level,durability FROM buildings WHERE territory_id=? AND country_code=? AND durability>0").all(item.territory_id,target.enemy.country_code);
          const strategicValue=(city?6+Math.min(4,Number(city.population||0)/5000)+Math.min(2,Number(city.prosperity||0)/50):0)
            +infrastructure.reduce((value,building)=>value+(["factory","steelworks","power_plant","university","airbase","shipyard","oil_well","data_center"].includes(building.building_type)?Math.min(2,Number(building.level||1))*Math.min(1,Number(building.durability||0)/100):0),0);
          return {id:item.territory_id,center:provinceCenter(item.territory_id),isCapital:item.territory_id===enemyCapital?.territory_id,
            strategicValue,defenseScore:calculateTerritoryDefenseScore(garrison,defenses)};
        }).filter(item=>item.center).sort((a,b)=>{
          const score=item=>scoreAIAttackTarget({
            distance:Math.hypot(item.center.x-target.enemy.x,item.center.y-target.enemy.y),
            defenseScore:item.defenseScore,
            isCapital:item.isCapital,
            strategicValue:item.strategicValue
          });
          return score(a)-score(b);
        })[0];
        if(!territory)continue;
        const relation=db.prepare("SELECT relation FROM diplomacy WHERE status='active' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) ORDER BY created_at DESC LIMIT 1")
          .get(ai.country_code,target.enemy.country_code,target.enemy.country_code,ai.country_code);
        if(relation?.relation!=="war")continue;
        const battleId=crypto.randomUUID();
        db.prepare("INSERT INTO battles(id,attacker_group_id,defender_group_id,attacker_country,defender_country,territory_id,x,y,started_at) VALUES(?,?,?,?,?,?,?,?,?)")
          .run(battleId,group.id,target.enemy.id,ai.country_code,target.enemy.country_code,territory.id,(group.x+target.enemy.x)/2,(group.y+target.enemy.y)/2,timestamp);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('battle.started',?,?)")
          .run(JSON.stringify({battleId,attackerGroupId:group.id,defenderGroupId:target.enemy.id,aiInitiated:true}),timestamp);

        // AI siege preparation: assign a suitable entry method as soon as the battle begins.
        const targetFortifications=db.prepare("SELECT building_type,durability FROM buildings WHERE territory_id=? AND country_code=? AND durability>0")
          .all(territory.id,target.enemy.country_code);
        const assaultMethod=selectAISiegeAssault(group.unit_type,targetFortifications);
        if(assaultMethod){
          db.prepare("INSERT INTO battle_assault_orders(group_id,battle_id,country_code,method,progress,updated_at) VALUES(?,?,?,?,0,?) ON CONFLICT(group_id) DO UPDATE SET battle_id=excluded.battle_id,country_code=excluded.country_code,method=excluded.method,progress=0,updated_at=excluded.updated_at")
            .run(group.id,battleId,ai.country_code,assaultMethod,timestamp);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('siege.assault_order',?,?)")
            .run(JSON.stringify({battleId,groupId:group.id,countryCode:ai.country_code,method:assaultMethod,aiInitiated:true}),timestamp);
        }
      }
    }
    if(!atWar){
      const capital=db.prepare("SELECT territory_id FROM cities WHERE country_code=? ORDER BY founded_at LIMIT 1").get(ai.country_code);
      if(capital&&db.prepare("SELECT 1 FROM territory_control WHERE territory_id=? AND owner_country=?").get(capital.territory_id,ai.country_code)){
        const defensiveGroups=db.prepare("SELECT * FROM unit_groups WHERE country_code=? AND quantity>=3 ORDER BY CASE unit_type WHEN 'infantry' THEN 0 WHEN 'archer' THEN 1 ELSE 2 END,created_at").all(ai.country_code);
        for(const group of defensiveGroups){
          const already=db.prepare("SELECT id FROM garrisons WHERE territory_id=? AND owner_country=? AND unit_type=?").get(capital.territory_id,ai.country_code,group.unit_type);
          if(already)continue;
          const quantity=Math.max(1,Math.floor(group.quantity/3));
          if(group.quantity-quantity<2)continue;
          db.transaction(()=>{
            db.prepare("UPDATE unit_groups SET quantity=quantity-? WHERE id=?").run(quantity,group.id);
            db.prepare("INSERT INTO garrisons(id,territory_id,owner_country,unit_type,quantity,created_at) VALUES(?,?,?,?,?,?)")
              .run(crypto.randomUUID(),capital.territory_id,ai.country_code,group.unit_type,quantity,timestampNow);
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES('ai.garrison_deployed',?,?)")
              .run(JSON.stringify({countryCode:ai.country_code,territoryId:capital.territory_id,unitType:group.unit_type,quantity}),timestampNow);
          })();
        }
      }
    }
    const army=db.prepare("SELECT unit_type,SUM(quantity) AS quantity FROM unit_groups WHERE country_code=? GROUP BY unit_type").all(ai.country_code);
    const armyCounts=Object.fromEntries(army.map(unit=>[unit.unit_type,unit.quantity]));
    const personality=ai.personality||"balanced";
    const enemyFortified=atWar&&db.prepare("SELECT 1 FROM buildings b JOIN diplomacy d ON d.status='active' AND d.relation='war' AND ((d.from_country=? AND d.to_country=b.country_code) OR (d.to_country=? AND d.from_country=b.country_code)) WHERE b.durability>0 AND b.building_type IN ('palisade','stone_wall','curtain_wall','gatehouse','bastion','fortress') LIMIT 1")
      .get(ai.country_code,ai.country_code);
    const canAffordUnit = type => Object.entries(UNITS[type].cost).every(([resource, cost]) => economy[resource] >= cost);
    const advancedMilitaryCandidates = [];
    if (atWar && enemyFortified && aiCompletedTechIds.includes("mechanical_engineering") && canAffordUnit("trebuchet") && (armyCounts.trebuchet || 0) < 2)
      advancedMilitaryCandidates.push("trebuchet");
    if (personality === "military" && aiCompletedTechIds.includes("feudal_organization") && canAffordUnit("knight"))
      advancedMilitaryCandidates.push("knight");
    if (personality === "industrial" && aiCompletedTechIds.includes("motorization") && canAffordUnit("tank"))
      advancedMilitaryCandidates.push("tank");
    if (personality === "industrial" && aiCompletedTechIds.includes("industrial_chemistry") && canAffordUnit("musket"))
      advancedMilitaryCandidates.push("musket");
    if (atWar && ["industrial","military"].includes(personality) && aiCompletedTechIds.includes("industrial_chemistry") && canAffordUnit("artillery") && (armyCounts.artillery||0)<3)
      advancedMilitaryCandidates.push("artillery");
    const preferredUnit=advancedMilitaryCandidates[0] || (
      atWar&&enemyFortified&&aiCompletedTechIds.includes("iron_working")&&canAffordUnit("siege")&&(armyCounts.siege||0)<2?"siege":
      atWar&&personality==="military"&&economy.gold>=100?"cavalry":
      personality==="industrial"&&economy.wood>=100?"archer":
      personality==="balanced"&&economy.wood>=80?"archer":"infantry");
    const unitSpec=UNITS[preferredUnit];
    const unitTarget=["siege","trebuchet"].includes(preferredUnit)?2:atWar?24:12;
    const preferredCount=armyCounts[preferredUnit]||0;
    const affordableCount=Math.min(3,unitTarget-preferredCount,
      ...Object.entries(unitSpec.cost).map(([resource,cost])=>Math.floor(economy[resource]/cost)));
    if(activeRecruit===0&&preferredCount<unitTarget&&population.population>100&&affordableCount>0){
      const count=affordableCount,id=crypto.randomUUID();
      db.prepare("INSERT INTO recruitment(id,country_code,unit_type,quantity,started_at,completes_at) VALUES(?,?,?,?,?,?)")
        .run(id,ai.country_code,preferredUnit,count,timestampNow,timestampNow+unitSpec.duration*1000*count);
      for(const [resource,cost] of Object.entries(unitSpec.cost))
        db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(cost*count,ai.country_code);
      db.prepare("UPDATE country_population SET population=population-? WHERE country_code=?").run(count*unitSpec.population,ai.country_code);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('ai.recruitment',?,?)")
        .run(JSON.stringify({countryCode:ai.country_code,unitType:preferredUnit,quantity:count,atWar,personality}),timestampNow);
    }
    const aiTechIds=getCompletedTechIds(ai.country_code);
    const airbaseCity=db.prepare("SELECT c.* FROM cities c JOIN territory_control t ON t.territory_id=c.territory_id AND t.owner_country=c.country_code WHERE c.country_code=? ORDER BY c.population DESC LIMIT 1").get(ai.country_code);
    if(aiTechIds.includes("flight")&&airbaseCity){
      const hasAirbase=db.prepare("SELECT 1 FROM buildings WHERE country_code=? AND territory_id=? AND building_type='airbase' AND durability>0").get(ai.country_code,airbaseCity.territory_id);
      const airbaseUnderConstruction=db.prepare("SELECT 1 FROM construction WHERE country_code=? AND territory_id=? AND building_type='airbase' AND completed=0").get(ai.country_code,airbaseCity.territory_id);
      const airbaseSpec=BUILDINGS.airbase;
      if(!hasAirbase&&!airbaseUnderConstruction&&Object.entries(airbaseSpec.cost).every(([resource,cost])=>economy[resource]>=cost)){
        const id=crypto.randomUUID();
        db.transaction(()=>{
          for(const [resource,cost] of Object.entries(airbaseSpec.cost))
            db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(cost,ai.country_code);
          db.prepare("INSERT INTO construction(id,country_code,building_type,territory_id,started_at,completes_at) VALUES(?,?,?,?,?,?)")
            .run(id,ai.country_code,"airbase",airbaseCity.territory_id,timestampNow,timestampNow+airbaseSpec.duration*1000);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('ai.airbase_started',?,?)")
            .run(JSON.stringify({countryCode:ai.country_code,cityId:airbaseCity.id,territoryId:airbaseCity.territory_id}),timestampNow);
        })();
      }
      if(hasAirbase){
        const airCounts=Object.fromEntries(db.prepare("SELECT aircraft_type,COUNT(*) AS n FROM air_wings WHERE country_code=? GROUP BY aircraft_type").all(ai.country_code).map(row=>[row.aircraft_type,row.n]));
        const airCandidates=["strategic_bomber","jet_fighter","drone","bomber","fighter","helicopter"].filter(type=>{
          const spec=AIRCRAFT[type];
          return (airCounts[type]||0)<1&&aiTechIds.includes(spec.requiredTech)&&Object.entries(spec.cost).every(([resource,cost])=>economy[resource]>=cost);
        });
        const aircraftType=airCandidates[0];
        if(aircraftType){
          const spec=AIRCRAFT[aircraftType],id=crypto.randomUUID();
          db.transaction(()=>{
            for(const [resource,cost] of Object.entries(spec.cost))
              db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(cost,ai.country_code);
            db.prepare("INSERT INTO air_wings(id,country_code,city_id,aircraft_type,quantity,health,fuel,created_at) VALUES(?,?,?,?,1,100,100,?)")
              .run(id,ai.country_code,airbaseCity.id,aircraftType,timestampNow);
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES('ai.air_wing_built',?,?)")
              .run(JSON.stringify({countryCode:ai.country_code,cityId:airbaseCity.id,wingId:id,aircraftType}),timestampNow);
          })();
        }
      }
    }
    const enemyAirTargets=db.prepare("SELECT u.* FROM unit_groups u JOIN diplomacy d ON d.status='active' AND d.relation='war' AND ((d.from_country=? AND d.to_country=u.country_code) OR (d.to_country=? AND d.from_country=u.country_code)) WHERE u.quantity>0").all(ai.country_code,ai.country_code);
    const idleAirWings=db.prepare("SELECT w.* FROM air_wings w WHERE w.country_code=? AND w.quantity>0 AND w.fuel>=20 AND NOT EXISTS(SELECT 1 FROM air_orders o WHERE o.wing_id=w.id AND o.status='active')").all(ai.country_code);
    for(const wing of idleAirWings){
      const spec=getAircraft(wing.aircraft_type),city=db.prepare("SELECT * FROM cities WHERE id=?").get(wing.city_id),center=city&&provinceCenter(city.territory_id);
      if(!spec||!center)continue;
      const target=enemyAirTargets.map(enemy=>({enemy,distance:distanceKm(center,{x:enemy.x,y:enemy.y})}))
        .filter(item=>item.distance<=spec.rangeKm).sort((a,b)=>a.distance-b.distance)[0];
      if(!target)continue;
      const orderId=crypto.randomUUID(),duration=Math.max(30000,Math.round(target.distance/spec.speed*3600000));
      db.prepare("INSERT INTO air_orders(id,wing_id,country_code,mission,target_type,target_id,target_x,target_y,started_at,completes_at,status) VALUES(?,?,?,'strike','unit',?,?,?,?,?,?,'active')")
        .run(orderId,wing.id,ai.country_code,target.enemy.id,target.enemy.x,target.enemy.y,timestampNow,timestampNow+duration);
      db.prepare("UPDATE air_wings SET fuel=MAX(0,fuel-20) WHERE id=?").run(wing.id);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('ai.air_mission_started',?,?)")
        .run(JSON.stringify({countryCode:ai.country_code,wingId:wing.id,targetGroupId:target.enemy.id}),timestampNow);
    }
    const navalCity=db.prepare("SELECT c.* FROM cities c JOIN buildings b ON b.country_code=c.country_code AND b.territory_id=c.territory_id AND b.building_type='shipyard' AND b.durability>0 WHERE c.country_code=? LIMIT 1").get(ai.country_code);
    if(navalCity){
      const existingShips=db.prepare("SELECT ship_type,COUNT(*) AS n FROM naval_fleets WHERE country_code=? GROUP BY ship_type").all(ai.country_code);
      const shipCounts=Object.fromEntries(existingShips.map(row=>[row.ship_type,row.n]));
      const navalCandidates=["carrier","submarine","destroyer","frigate","warship"].filter(type=>{
        const spec=NAVAL_SHIPS[type];
        return (shipCounts[type]||0)<(type==="warship"?2:1) &&
          (!spec.requiredTech||aiCompletedTechIds.includes(spec.requiredTech)) &&
          Object.entries(spec.cost).every(([resource,cost])=>economy[resource]>=cost);
      });
      const chosenShip=navalCandidates[0];
      if(chosenShip){
        const spec=NAVAL_SHIPS[chosenShip],id=crypto.randomUUID();
        db.transaction(()=>{
          db.prepare("INSERT INTO naval_fleets(id,country_code,city_id,ship_type,quantity,health,created_at) VALUES(?,?,?,?,1,100,?)")
            .run(id,ai.country_code,navalCity.id,chosenShip,timestampNow);
          for(const [resource,cost] of Object.entries(spec.cost))
            db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(cost,ai.country_code);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('ai.naval_fleet_built',?,?)")
            .run(JSON.stringify({countryCode:ai.country_code,cityId:navalCity.id,fleetId:id,shipType:chosenShip}),timestampNow);
        })();
      }
    }
        // AI nations use the same persistent research queue as human-controlled countries.
    if (!db.prepare("SELECT 1 FROM country_research WHERE country_code=? AND completed=0").get(ai.country_code)) {
      const completedTechIds = getCompletedTechIds(ai.country_code);
      const currentEconomy = db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(ai.country_code);
      const aiAtWar = Boolean(db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND (from_country=? OR to_country=?) LIMIT 1").get(ai.country_code, ai.country_code));
      const candidate = selectAIResearch(completedTechIds, currentEconomy || {}, ai.personality, aiAtWar);
      if (candidate) {
        const researchId = crypto.randomUUID();
        db.transaction(() => {
          for (const [resource, cost] of Object.entries(candidate.cost))
            db.prepare("UPDATE country_economy SET " + resource + "=" + resource + "-? WHERE country_code=?").run(cost, ai.country_code);
          db.prepare("INSERT INTO country_research(id,country_code,tech_id,started_at,completes_at) VALUES(?,?,?,?,?)")
            .run(researchId, ai.country_code, candidate.id, timestampNow, timestampNow + candidate.durationSeconds * 1000);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('research.ai_started',?,?)")
            .run(JSON.stringify({ countryCode: ai.country_code, techId: candidate.id, name: candidate.name, completesAt: timestampNow + candidate.durationSeconds * 1000 }), timestampNow);
        })();
      }
    }
    db.prepare("UPDATE ai_countries SET last_action_at=? WHERE country_code=?").run(timestampNow,ai.country_code);
  }
}
function applyCapitulation(fromCountry, toCountry, now, proposalId) {
  const capital = db.prepare("SELECT territory_id FROM cities WHERE country_code=? ORDER BY founded_at LIMIT 1").get(fromCountry);
  const capitalTerritoryId = capital?.territory_id || null;
  const territories = db.prepare("SELECT territory_id FROM territory_control WHERE owner_country=?").all(fromCountry);
  const cededTerritories = territories.filter(item => item.territory_id !== capitalTerritoryId);
  for (const territory of cededTerritories) {
    const changed = db.prepare("UPDATE territory_control SET previous_owner=owner_country,owner_country=?,updated_at=? WHERE territory_id=? AND owner_country=?")
      .run(toCountry, now, territory.territory_id, fromCountry);
    if (changed.changes !== 1) throw new Error("La capitulation a échoué : contrôle territorial modifié pendant le règlement.");
    db.prepare("UPDATE cities SET country_code=?,prosperity=MAX(0,prosperity-25) WHERE territory_id=? AND country_code=?")
      .run(toCountry, territory.territory_id, fromCountry);
    db.prepare("UPDATE buildings SET country_code=?,durability=MAX(10,durability-30) WHERE territory_id=? AND country_code=?")
      .run(toCountry, territory.territory_id, fromCountry);
  }

  db.prepare("UPDATE battles SET status='resolved',resolved_at=? WHERE status='active' AND (attacker_country=? OR defender_country=?)")
    .run(now, fromCountry, fromCountry);
  db.prepare("UPDATE naval_battles SET status='resolved',resolved_at=? WHERE status='active' AND (attacker_country=? OR defender_country=?)")
    .run(now, fromCountry, fromCountry);
  for (const table of ["battle_group_orders","battle_special_orders","battle_assault_orders","battle_urban_positions","battle_urban_building_orders","battle_urban_building_garrisons"]) {
    db.prepare("DELETE FROM " + table + " WHERE country_code=?").run(fromCountry);
  }
  db.prepare("DELETE FROM construction_workers WHERE country_code=?").run(fromCountry);
  db.prepare("DELETE FROM worker_orders WHERE country_code=?").run(fromCountry);
  db.prepare("DELETE FROM unit_orders WHERE country_code=?").run(fromCountry);
  db.prepare("DELETE FROM recruitment WHERE country_code=?").run(fromCountry);
  db.prepare("DELETE FROM construction WHERE country_code=? AND completed=0").run(fromCountry);
  db.prepare("DELETE FROM garrisons WHERE owner_country=?").run(fromCountry);
  db.prepare("DELETE FROM unit_groups WHERE country_code=?").run(fromCountry);
  db.prepare("DELETE FROM naval_orders WHERE country_code=?").run(fromCountry);
  db.prepare("DELETE FROM naval_battle_orders WHERE country_code=?").run(fromCountry);
  db.prepare("DELETE FROM naval_fleets WHERE country_code=?").run(fromCountry);
  db.prepare("UPDATE war_goals SET status='cancelled' WHERE status='active' AND (country_code=? OR target_country=?)")
    .run(fromCountry, fromCountry);
  db.prepare("UPDATE diplomacy SET status='ended' WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?))")
    .run(fromCountry, toCountry, toCountry, fromCountry);

  const expiry = capitulationExpiry(now);
  const existing = db.prepare("SELECT id FROM diplomacy WHERE id=? AND status='pending'").get(proposalId);
  if (existing) {
    db.prepare("UPDATE diplomacy SET status='active',resolved_at=?,expires_at=? WHERE id=? AND status='pending'")
      .run(now, expiry, proposalId);
  } else {
    db.prepare("INSERT INTO diplomacy(id,from_country,to_country,relation,status,created_at,resolved_at,expires_at) VALUES(?,?,?,'capitulation','active',?,?,?)")
      .run(proposalId, fromCountry, toCountry, now, now, expiry);
  }
  db.prepare("INSERT INTO events(type,payload,created_at) VALUES('country.capitulated',?,?)")
    .run(JSON.stringify({
      proposalId,
      defeatedCountry: fromCountry,
      victorCountry: toCountry,
      retainedCapitalTerritoryId: capitalTerritoryId,
      cededTerritoryCount: cededTerritories.length,
      disarmed: true,
      protectorateExpiresAt: expiry
    }), now);
  return { retainedCapitalTerritoryId: capitalTerritoryId, cededTerritoryCount: cededTerritories.length, protectorateExpiresAt: expiry };
}

function advanceWorld() {
  db.prepare("UPDATE diplomacy SET status='ended' WHERE relation IN ('peace','capitulation') AND status='active' AND expires_at IS NOT NULL AND expires_at<=?")
    .run(Date.now());

  const timestamp = Date.now();
  const suppliedCountries=db.prepare("SELECT DISTINCT country_code FROM unit_groups WHERE quantity>0").all();
  for(const entry of suppliedCountries){
    const countryCode=entry.country_code;
    ensureEconomy(countryCode,timestamp);
    const account=db.prepare("SELECT * FROM military_supply WHERE country_code=?").get(countryCode);
    if(!account){db.prepare("INSERT INTO military_supply(country_code,last_tick_at,supplied) VALUES(?,?,1)").run(countryCode,timestamp);continue;}
    const elapsedMs=Math.max(0,Math.min(10*60_000,timestamp-account.last_tick_at));
    if(elapsedMs<60_000)continue;
    const groups=db.prepare("SELECT id,quantity,morale FROM unit_groups WHERE country_code=? AND quantity>0").all(countryCode);
    const totalSoldiers=groups.reduce((sum,group)=>sum+group.quantity,0);
    const economy=db.prepare("SELECT food FROM country_economy WHERE country_code=?").get(countryCode);
    const forwardStocks=db.prepare("SELECT territory_id,food FROM territory_supply WHERE country_code=? AND food>0 ORDER BY updated_at ASC").all(countryCode);
    const forwardFood=forwardStocks.reduce((sum,stock)=>sum+stock.food,0);
    const depotCount=db.prepare("SELECT COUNT(*) AS count FROM buildings WHERE country_code=? AND building_type='supply_depot' AND durability>0").get(countryCode)?.count||0;
    const depotEfficiency=Math.min(0.3,depotCount*0.1);
    const supply=calculateMilitarySupply(totalSoldiers,(economy?.food||0)+forwardFood,elapsedMs/60_000,account.food_remainder||0,depotEfficiency);
    db.transaction(()=>{
      const nationalFoodUsed=Math.min(economy?.food||0,supply.consumedFood);
      db.prepare("UPDATE country_economy SET food=MAX(0,food-?) WHERE country_code=?").run(nationalFoodUsed,countryCode);
      let forwardFoodUsed=supply.consumedFood-nationalFoodUsed;
      for(const stock of forwardStocks){
        if(forwardFoodUsed<=0)break;
        const used=Math.min(stock.food,forwardFoodUsed);
        db.prepare("UPDATE territory_supply SET food=MAX(0,food-?),updated_at=? WHERE territory_id=? AND country_code=?").run(used,timestamp,stock.territory_id,countryCode);
        forwardFoodUsed-=used;
      }
      for(const group of groups){const morale=calculateSupplyMorale(group.morale,supply.coverage);db.prepare("UPDATE unit_groups SET morale=? WHERE id=?").run(morale,group.id);}
      db.prepare("UPDATE military_supply SET last_tick_at=?,supplied=?,food_remainder=? WHERE country_code=?").run(timestamp,supply.supplied?1:0,supply.foodRemainder,countryCode);
      if(Boolean(account.supplied)!==supply.supplied){
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)").run(supply.supplied?"military.supply_restored":"military.supply_shortage",JSON.stringify({countryCode,totalSoldiers,requiredFood:supply.requiredFood,consumedFood:supply.consumedFood,coverage:supply.coverage,depotCount,depotEfficiency}),timestamp);
      }
    })();
  }
  const completedAirOrders=db.prepare("SELECT * FROM air_orders WHERE status='active' AND completes_at<=?").all(timestamp);
  for(const order of completedAirOrders){
    const wing=db.prepare("SELECT * FROM air_wings WHERE id=?").get(order.wing_id);
    if(!wing||wing.quantity<=0){db.prepare("UPDATE air_orders SET status='cancelled' WHERE id=?").run(order.id);continue;}
    const spec=getAircraft(wing.aircraft_type);
    let losses=0,target=null;
    if(order.mission==="strike"&&order.target_type==="unit"){
      target=db.prepare("SELECT * FROM unit_groups WHERE id=? AND country_code<>?").get(order.target_id,order.country_code);
      if(target){losses=calculateAirStrikeCasualties(spec.power*wing.quantity*(wing.health/100),target.quantity);db.prepare("UPDATE unit_groups SET quantity=MAX(0,quantity-?) WHERE id=?").run(losses,target.id);}
    }else if(order.mission==="strike"&&order.target_type==="fleet"){
      target=db.prepare("SELECT * FROM naval_fleets WHERE id=? AND country_code<>?").get(order.target_id,order.country_code);
      if(target){losses=calculateAirStrikeCasualties(spec.power*wing.quantity*(wing.health/100),target.quantity);db.prepare("UPDATE naval_fleets SET quantity=MAX(0,quantity-?) WHERE id=?").run(losses,target.id);}
    }else if(order.mission==="strike"&&order.target_type==="battle"){
      const battle=db.prepare("SELECT * FROM battles WHERE id=? AND status='active' AND (attacker_country=? OR defender_country=?)").get(order.target_id,order.country_code,order.country_code);
      if(battle){
        const enemyGroupId=battle.attacker_country===order.country_code?battle.defender_group_id:battle.attacker_group_id;
        target=db.prepare("SELECT * FROM unit_groups WHERE id=? AND country_code<>? AND quantity>0").get(enemyGroupId,order.country_code);
        if(target){losses=calculateAirStrikeCasualties(spec.power*wing.quantity*(wing.health/100),target.quantity);db.prepare("UPDATE unit_groups SET quantity=MAX(0,quantity-?) WHERE id=?").run(losses,target.id);}
      }
    }else if(order.mission==="intercept"&&order.target_type==="airwing"){
      target=db.prepare("SELECT * FROM air_wings WHERE id=? AND country_code<>?").get(order.target_id,order.country_code);
      if(target){
        const enemySpec=getAircraft(target.aircraft_type);
        losses=calculateAirStrikeCasualties(spec.power*wing.quantity*(wing.health/100),target.quantity);
        const ownLosses=calculateAirStrikeCasualties(enemySpec.power*target.quantity*(target.health/100),wing.quantity);
        db.prepare("UPDATE air_wings SET quantity=MAX(0,quantity-?),health=MAX(0,health-?) WHERE id=?").run(losses,Math.min(35,losses*8),target.id);
        db.prepare("UPDATE air_wings SET quantity=MAX(0,quantity-?),health=MAX(0,health-?) WHERE id=?").run(ownLosses,Math.min(35,ownLosses*8),wing.id);
      }
    }else if(order.mission==="recon"){
      const radiusKm=wing.aircraft_type==="drone"?500:350;
      const expiresAt=timestamp+30*60*1000;
      const upsertReport=db.prepare(`INSERT INTO intelligence_reports(country_code,target_type,target_id,observed_country,unit_type,quantity,x,y,first_seen_at,last_seen_at,expires_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(country_code,target_type,target_id) DO UPDATE SET
          observed_country=excluded.observed_country,unit_type=excluded.unit_type,quantity=excluded.quantity,
          x=excluded.x,y=excluded.y,last_seen_at=excluded.last_seen_at,expires_at=excluded.expires_at`);
      const enemyUnits=db.prepare("SELECT * FROM unit_groups WHERE country_code<>? AND quantity>0").all(order.country_code);
      for(const enemy of enemyUnits){
        if(distanceKm({x:order.target_x,y:order.target_y},{x:enemy.x,y:enemy.y})<=radiusKm)
          upsertReport.run(order.country_code,"land_unit",enemy.id,enemy.country_code,enemy.unit_type,enemy.quantity,enemy.x,enemy.y,timestamp,timestamp,expiresAt);
      }
      const enemyFleets=db.prepare("SELECT * FROM naval_fleets WHERE country_code<>? AND quantity>0").all(order.country_code);
      for(const enemy of enemyFleets){
        const position=fleetPosition(enemy,timestamp);
        if(position&&distanceKm({x:order.target_x,y:order.target_y},{x:position.lon,y:position.lat})<=radiusKm)
          upsertReport.run(order.country_code,"fleet",enemy.id,enemy.country_code,enemy.ship_type,enemy.quantity,position.lon,position.lat,timestamp,timestamp,expiresAt);
      }
      losses=0;
    }
    db.prepare("UPDATE air_orders SET status='completed' WHERE id=?").run(order.id);
    db.prepare("INSERT INTO events(type,payload,created_at) VALUES('air.mission_resolved',?,?)")
      .run(JSON.stringify({orderId:order.id,wingId:wing.id,countryCode:order.country_code,mission:order.mission,targetType:order.target_type,targetId:order.target_id,losses}),timestamp);
  }
  advanceAI(timestamp);
  const completedResearch = db.prepare("SELECT * FROM country_research WHERE completed=0 AND completes_at<=?").all(timestamp);
  for (const project of completedResearch) {
    db.transaction(() => {
      db.prepare("UPDATE country_research SET completed=1 WHERE id=? AND completed=0").run(project.id);
      const completedTechIds = getCompletedTechIds(project.country_code);
      const era = getCurrentEra(completedTechIds);
      db.prepare("UPDATE cities SET era=? WHERE country_code=?").run(era, project.country_code);
      const tech = getTech(project.tech_id);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('research.completed',?,?)")
        .run(JSON.stringify({ countryCode: project.country_code, techId: project.tech_id, name: tech?.name || project.tech_id, era }), timestamp);
    })();
  }
  const world = db.prepare("SELECT * FROM world WHERE world_id=1").get();
  const elapsedSeconds = Math.max(0, Math.floor((timestamp - world.last_tick_at) / 10_000));
  if (elapsedSeconds > 0) db.prepare("UPDATE world SET food=food+?,last_tick_at=? WHERE world_id=1")
    .run(elapsedSeconds,world.last_tick_at+elapsedSeconds*10_000);
  const aiWarships=db.prepare("SELECT f.* FROM naval_fleets f JOIN ai_countries a ON a.country_code=f.country_code WHERE f.ship_type IN ('warship','frigate','destroyer','submarine','carrier') AND f.quantity>0 AND f.health>0").all();
  const sailingEnemies=db.prepare("SELECT f.* FROM naval_fleets f JOIN naval_orders o ON o.fleet_id=f.id AND o.status='sailing' WHERE f.ship_type IN ('warship','frigate','destroyer','submarine','carrier') AND f.quantity>0 AND f.health>0").all();
  for(const patrol of aiWarships){
    if(db.prepare("SELECT 1 FROM naval_orders WHERE fleet_id=? AND status='sailing'").get(patrol.id))continue;
    const patrolPosition=fleetPosition(patrol,timestamp);if(!patrolPosition)continue;
    for(const enemy of sailingEnemies){
      if(enemy.country_code===patrol.country_code)continue;
      const relation=db.prepare("SELECT relation FROM diplomacy WHERE status='active' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) ORDER BY created_at DESC LIMIT 1").get(patrol.country_code,enemy.country_code,enemy.country_code,patrol.country_code);
      if(relation?.relation!=="war")continue;
      if(db.prepare("SELECT 1 FROM naval_battles WHERE status='active' AND (attacker_fleet_id IN (?,?) OR defender_fleet_id IN (?,?))").get(patrol.id,enemy.id,patrol.id,enemy.id))continue;
      if(!db.prepare("SELECT 1 FROM naval_orders WHERE fleet_id=? AND status='sailing'").get(enemy.id))continue;
      const enemyPosition=fleetPosition(enemy,timestamp);if(!enemyPosition)continue;
      const distance=Math.hypot((patrolPosition.lon-enemyPosition.lon)*Math.cos((patrolPosition.lat+enemyPosition.lat)*Math.PI/360),patrolPosition.lat-enemyPosition.lat);
      if(distance>3)continue;
      const battleId=crypto.randomUUID();
      db.prepare("UPDATE naval_orders SET status='intercepted' WHERE fleet_id=? AND status='sailing'").run(enemy.id);
      db.prepare("INSERT INTO naval_battles(id,attacker_fleet_id,defender_fleet_id,attacker_country,defender_country,started_at) VALUES(?,?,?,?,?,?)").run(battleId,patrol.id,enemy.id,patrol.country_code,enemy.country_code,timestamp);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('ai.naval_interception',?,?)").run(JSON.stringify({battleId,aiCountry:patrol.country_code,enemyCountry:enemy.country_code,aiFleetId:patrol.id,enemyFleetId:enemy.id}),timestamp);
      break;
    }
  }
  const idleAIPatrols=db.prepare("SELECT f.* FROM naval_fleets f JOIN ai_countries a ON a.country_code=f.country_code WHERE f.ship_type IN ('warship','frigate','destroyer','submarine','carrier') AND f.quantity>0 AND f.health>0 AND NOT EXISTS(SELECT 1 FROM naval_orders o WHERE o.fleet_id=f.id AND o.status='sailing') AND NOT EXISTS(SELECT 1 FROM naval_battles b WHERE b.status='active' AND (b.attacker_fleet_id=f.id OR b.defender_fleet_id=f.id)) ORDER BY f.country_code,f.city_id").all();
  const dispatchedWings=new Set();
  for(const fleet of idleAIPatrols){
    const wingKey=`${fleet.country_code}:${fleet.city_id}`;
    if(dispatchedWings.has(wingKey))continue;
    dispatchedWings.add(wingKey);
    const origin=db.prepare("SELECT * FROM cities WHERE id=?").get(fleet.city_id);if(!origin)continue;
    const originPoint=provinceCenter(origin.territory_id);if(!originPoint)continue;
    const wing=db.prepare("SELECT f.* FROM naval_fleets f WHERE f.country_code=? AND f.city_id=? AND f.ship_type IN ('warship','frigate','destroyer','submarine','carrier') AND f.quantity>0 AND f.health>0 AND NOT EXISTS(SELECT 1 FROM naval_orders o WHERE o.fleet_id=f.id AND o.status='sailing') AND NOT EXISTS(SELECT 1 FROM naval_battles b WHERE b.status='active' AND (b.attacker_fleet_id=f.id OR b.defender_fleet_id=f.id))").all(fleet.country_code,origin.id);
    if(!wing.length)continue;
    const ports=db.prepare("SELECT c.* FROM cities c JOIN buildings b ON b.country_code=c.country_code AND b.territory_id=c.territory_id AND b.building_type='port' AND b.durability>0 WHERE c.country_code=? AND c.id<>? ORDER BY c.population DESC").all(fleet.country_code,fleet.city_id);
    if(!ports.length)continue;
    const previousPatrol=db.prepare("SELECT from_city_id FROM naval_orders WHERE country_code=? AND target_city_id=? AND status='arrived' ORDER BY arrives_at DESC LIMIT 1").get(fleet.country_code,origin.id);
    const previousPortId=previousPatrol?.from_city_id||null;
    const hostileFleets=db.prepare("SELECT f.* FROM naval_fleets f WHERE f.country_code<>? AND f.ship_type IN ('warship','frigate','destroyer','submarine','carrier') AND f.quantity>0 AND f.health>0").all(fleet.country_code);
    const hostileRelations=new Set(db.prepare("SELECT CASE WHEN from_country=? THEN to_country ELSE from_country END AS enemy_country FROM diplomacy WHERE status='active' AND relation='war' AND (from_country=? OR to_country=?)").all(fleet.country_code,fleet.country_code,fleet.country_code).map(row=>row.enemy_country));
    const hostilePositions=hostileFleets.filter(enemy=>hostileRelations.has(enemy.country_code)).map(enemy=>({enemy,position:fleetPosition(enemy,timestamp)})).filter(item=>item.position);
    const candidates=ports.map(city=>{
      const point=provinceCenter(city.territory_id);if(!point)return null;
      const dx=((point.x-originPoint.x+540)%360)-180;
      const distance=Math.hypot(dx*Math.cos(originPoint.y*Math.PI/180),point.y-originPoint.y);
      let threat=0;
      for(const {enemy,position:enemyPosition} of hostilePositions){
        const ex=((enemyPosition.lon-point.x+540)%360)-180;
        const range=Math.hypot(ex*Math.cos(point.y*Math.PI/180),enemyPosition.lat-point.y);
        if(range<12)threat+=Math.max(1,Math.round((12-range)*enemy.quantity*(enemy.health/100)));
      }
      return {city,point,distance,threat,returningToPreviousPort:city.id===previousPortId};
    }).filter(Boolean).sort((a,b)=>(b.threat-a.threat)||(Number(a.returningToPreviousPort)-Number(b.returningToPreviousPort))||(a.distance-b.distance));
    for(const candidate of candidates){
      const route=buildSeaRoute(originPoint,candidate.point);if(!route)continue;
      const distance=routeDistance(route),duration=Math.max(60,Math.ceil(distance*5));
      const fleetIds=[];
      for(const wingFleet of wing){
        const orderId=crypto.randomUUID();
        db.prepare("INSERT INTO naval_orders(id,fleet_id,country_code,from_city_id,target_city_id,path_json,started_at,arrives_at,status) VALUES(?,?,?,?,?,?,?,?, 'sailing')").run(orderId,wingFleet.id,wingFleet.country_code,origin.id,candidate.city.id,JSON.stringify(route),timestamp,timestamp+duration*1000);
        fleetIds.push(wingFleet.id);
      }
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('ai.naval_formation_departed',?,?)").run(JSON.stringify({formationId:crypto.randomUUID(),fleetIds,countryCode:fleet.country_code,fromCityId:origin.id,targetCityId:candidate.city.id,duration,threatScore:candidate.threat}),timestamp);
      break;
    }
  }
  const dueFleetOrders=db.prepare("SELECT * FROM naval_orders WHERE status='sailing' AND arrives_at<=?").all(timestamp);
  for(const order of dueFleetOrders){
    const target=db.prepare("SELECT id,country_code FROM cities WHERE id=?").get(order.target_city_id);
    const fleet=db.prepare("SELECT * FROM naval_fleets WHERE id=? AND country_code=?").get(order.fleet_id,order.country_code);
    if(target&&fleet){
      db.prepare("UPDATE naval_fleets SET city_id=? WHERE id=?").run(target.id,fleet.id);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('naval.fleet_arrived',?,?)")
        .run(JSON.stringify({fleetId:fleet.id,countryCode:fleet.country_code,cityId:target.id}),timestamp);
    }
    db.prepare("UPDATE naval_orders SET status=?,arrives_at=? WHERE id=?").run(target&&fleet?"arrived":"cancelled",timestamp,order.id);
  }
  const activeNavalBattles=db.prepare("SELECT * FROM naval_battles WHERE status='active'").all();
  for(const battle of activeNavalBattles){
    const attacker=db.prepare("SELECT * FROM naval_fleets WHERE id=?").get(battle.attacker_fleet_id);
    const defender=db.prepare("SELECT * FROM naval_fleets WHERE id=?").get(battle.defender_fleet_id);
    if(!attacker||!defender||attacker.quantity<=0||defender.quantity<=0||attacker.health<=0||defender.health<=0){
      const winner=resolveNavalBattleOutcome(!!attacker&&attacker.quantity>0&&attacker.health>0,!!defender&&defender.quantity>0&&defender.health>0);
      db.transaction(()=>{
        db.prepare("UPDATE naval_battles SET status='resolved',resolved_at=? WHERE id=?").run(timestamp,battle.id);
        db.prepare("DELETE FROM naval_battle_orders WHERE battle_id=?").run(battle.id);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('naval.battle_resolved',?,?)")
          .run(JSON.stringify({battleId:battle.id,winnerCountry:winner==="attacker"?battle.attacker_country:winner==="defender"?battle.defender_country:null,outcome:winner,attackerFleetId:battle.attacker_fleet_id,defenderFleetId:battle.defender_fleet_id,attackerLosses:battle.attacker_losses,defenderLosses:battle.defender_losses}),timestamp);
      })();
      continue;
    }
    const lastRound=db.prepare("SELECT MAX(created_at) AS t FROM events WHERE type='naval.battle_round' AND json_extract(payload,'$.battleId')=?").get(battle.id)?.t||battle.started_at;
    if(timestamp-lastRound<15000)continue;
    const attackerPower=attacker.quantity*getNavalShipPower(attacker.ship_type)*(attacker.health/100);
    const defenderPower=defender.quantity*getNavalShipPower(defender.ship_type)*(defender.health/100);
    const attackerOrder=db.prepare("SELECT stance FROM naval_battle_orders WHERE fleet_id=? AND battle_id=?").get(attacker.id,battle.id);
    const defenderOrder=db.prepare("SELECT stance FROM naval_battle_orders WHERE fleet_id=? AND battle_id=?").get(defender.id,battle.id);
    const casualties=calculateNavalCasualties(attackerPower,defenderPower,attackerOrder?.stance||"balanced",defenderOrder?.stance||"balanced");
    const attackerLoss=Math.min(attacker.quantity,casualties.attackerLoss);
    const defenderLoss=Math.min(defender.quantity,casualties.defenderLoss);
    db.transaction(()=>{
      db.prepare("UPDATE naval_fleets SET quantity=MAX(0,quantity-?),health=MAX(0,health-?) WHERE id=?").run(attackerLoss,attackerLoss*8,battle.attacker_fleet_id);
      db.prepare("UPDATE naval_fleets SET quantity=MAX(0,quantity-?),health=MAX(0,health-?) WHERE id=?").run(defenderLoss,defenderLoss*8,battle.defender_fleet_id);
      db.prepare("DELETE FROM naval_fleets WHERE quantity<=0 OR health<=0").run();
      db.prepare("UPDATE naval_battles SET attacker_losses=attacker_losses+?,defender_losses=defender_losses+? WHERE id=?").run(attackerLoss,defenderLoss,battle.id);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('naval.battle_round',?,?)").run(JSON.stringify({battleId:battle.id,attackerLoss,defenderLoss}),timestamp);
      const a=db.prepare("SELECT id,quantity,health FROM naval_fleets WHERE id=?").get(battle.attacker_fleet_id);
      const d=db.prepare("SELECT id,quantity,health FROM naval_fleets WHERE id=?").get(battle.defender_fleet_id);
      if(!a||!d){
        const outcome=resolveNavalBattleOutcome(!!a,!!d);
        const winnerCountry=outcome==="attacker"?battle.attacker_country:outcome==="defender"?battle.defender_country:null;
        db.prepare("UPDATE naval_battles SET status='resolved',resolved_at=? WHERE id=?").run(timestamp,battle.id);
        db.prepare("DELETE FROM naval_battle_orders WHERE battle_id=?").run(battle.id);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('naval.battle_resolved',?,?)").run(JSON.stringify({battleId:battle.id,winnerCountry,outcome,attackerFleetId:battle.attacker_fleet_id,defenderFleetId:battle.defender_fleet_id,attackerLosses:battle.attacker_losses+attackerLoss,defenderLosses:battle.defender_losses+defenderLoss}),timestamp);
      }else{
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('naval.battle_status',?,?)").run(JSON.stringify({battleId:battle.id,attacker:{quantity:a.quantity,health:a.health},defender:{quantity:d.quantity,health:d.health}}),timestamp);
      }
    })();
  }
  const activeSeaEncounters=db.prepare("SELECT * FROM sea_encounters WHERE status='active'").all();
  for(const encounter of activeSeaEncounters){
    const shipment=db.prepare("SELECT * FROM shipments WHERE id=? AND status='in_transit'").get(encounter.shipment_id);
    if(!shipment){db.prepare("UPDATE sea_encounters SET status='cancelled',resolved_at=? WHERE id=?").run(timestamp,encounter.id);continue;}
    const lastRound=db.prepare("SELECT MAX(created_at) AS t FROM events WHERE type='pirate.encounter_round' AND json_extract(payload,'$.encounterId')=?").get(encounter.id)?.t||encounter.started_at;
    if(timestamp-lastRound<10000)continue;
    const round=encounter.rounds_completed+1;
    const escort=shipment.escort_fleet_id?db.prepare("SELECT * FROM naval_fleets WHERE id=? AND country_code=? AND health>0").get(shipment.escort_fleet_id,shipment.from_country):null;
    const escortPower=escort&&shipment.escort_quantity>0?Math.min(escort.quantity,shipment.escort_quantity)*8*(escort.health/100):0;
    const pirateWins=escortPower<encounter.pirate_power;
    const finalRound=round>=3;
    const cargoLost=finalRound&&pirateWins?Math.max(1,Math.ceil(shipment.amount*(0.25+Math.random()*0.45))):0;
    db.prepare("UPDATE sea_encounters SET rounds_completed=?,cargo_lost=?,status=?,resolved_at=? WHERE id=?").run(round,cargoLost,finalRound?"resolved":"active",finalRound?timestamp:null,encounter.id);
    if(escort&&pirateWins){db.prepare("UPDATE naval_fleets SET quantity=MAX(0,quantity-1),health=MAX(0,health-18) WHERE id=?").run(escort.id);db.prepare("DELETE FROM naval_fleets WHERE id=? AND (quantity<=0 OR health<=0)").run(escort.id);}
    db.prepare("INSERT INTO events(type,payload,created_at) VALUES('pirate.encounter_round',?,?)").run(JSON.stringify({encounterId:encounter.id,shipmentId:shipment.id,round,piratePower:encounter.pirate_power,escortPower:Math.round(escortPower),pirateWins,cargoLost}),timestamp);
    if(finalRound)db.prepare("INSERT INTO events(type,payload,created_at) VALUES('pirate.encounter_resolved',?,?)").run(JSON.stringify({encounterId:encounter.id,shipmentId:shipment.id,cargoLost,piratesRepelled:!pirateWins}),timestamp);
  }
  const activeConvoys=db.prepare("SELECT * FROM military_convoys WHERE status='in_transit'").all();
  for(const convoy of activeConvoys){
    const progress=convoyProgress(convoy.dispatched_at,convoy.arrives_at,timestamp);
    const enemyGroups=db.prepare("SELECT * FROM unit_groups g WHERE g.country_code<>? AND g.quantity>0 AND NOT EXISTS(SELECT 1 FROM battles b WHERE b.status='active' AND (b.attacker_group_id=g.id OR b.defender_group_id=g.id))").all(convoy.country_code);
    const escort=convoy.escort_group_id?db.prepare("SELECT * FROM unit_groups WHERE id=? AND country_code=? AND quantity>0").get(convoy.escort_group_id,convoy.country_code):null;
    if(escort){
      const x=convoy.start_x+(convoy.end_x-convoy.start_x)*progress;
      const y=convoy.start_y+(convoy.end_y-convoy.start_y)*progress;
      db.prepare("UPDATE unit_groups SET x=?,y=? WHERE id=?").run(x,y,escort.id);
    }
    const nearbyThreats=[];
    for(const enemy of enemyGroups){
      const atWar=db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) LIMIT 1")
        .get(convoy.country_code,enemy.country_code,enemy.country_code,convoy.country_code);
      if(!atWar)continue;
      const distance=pointToSegmentDistance({x:enemy.x,y:enemy.y},{x:convoy.start_x,y:convoy.start_y},{x:convoy.end_x,y:convoy.end_y},progress);
      if(distance<=0.8)nearbyThreats.push({...enemy,routeDistance:distance});
    }
    const escortResult=resolveConvoyEscort(escort,nearbyThreats);
    const interceptor=escortResult.protected?null:nearbyThreats
      .sort((a,b)=>unitCombatPower(b.unit_type,b.quantity)-unitCombatPower(a.unit_type,a.quantity))[0]||null;
    if(interceptor){
      db.prepare("UPDATE military_convoys SET status='intercepted',resolved_at=? WHERE id=? AND status='in_transit'").run(timestamp,convoy.id);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military_convoy.intercepted',?,?)")
        .run(JSON.stringify({convoyId:convoy.id,countryCode:convoy.country_code,interceptorCountry:interceptor.country_code,interceptorGroupId:interceptor.id,territoryId:convoy.destination_territory_id,amount:convoy.amount}),timestamp);
      continue;
    }
    if(timestamp>=convoy.arrives_at){
      const cargo=getConvoyResource(convoy.cargo_type||"food");
      const destinationOwner=db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(convoy.destination_territory_id);
      if(!destinationOwner||destinationOwner.owner_country!==convoy.country_code){
        db.prepare("UPDATE military_convoys SET status='intercepted',resolved_at=? WHERE id=? AND status='in_transit'").run(timestamp,convoy.id);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military_convoy.destination_lost',?,?)")
          .run(JSON.stringify({convoyId:convoy.id,countryCode:convoy.country_code,territoryId:convoy.destination_territory_id,amount:convoy.amount,cargoType:convoy.cargo_type||"food"}),timestamp);
        continue;
      }
      if(cargo){
        const current=db.prepare("SELECT "+cargo.stock+" AS stock FROM territory_supply WHERE territory_id=? AND country_code=?").get(convoy.destination_territory_id,convoy.country_code);
        const depots=db.prepare("SELECT COUNT(*) AS count FROM buildings WHERE territory_id=? AND country_code=? AND building_type='supply_depot' AND durability>0").get(convoy.destination_territory_id,convoy.country_code)?.count||0;
        const delivery=calculateCargoDelivery(current?.stock||0,convoy.amount,depots);
        db.prepare("INSERT INTO territory_supply(territory_id,country_code,food,ammunition,fuel,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(territory_id,country_code) DO UPDATE SET "+cargo.stock+"=excluded."+cargo.stock+",updated_at=excluded.updated_at")
          .run(convoy.destination_territory_id,convoy.country_code,cargo.stock==="food"?delivery.finalStock:current?.stock||0,cargo.stock==="ammunition"?delivery.finalStock:0,cargo.stock==="fuel"?delivery.finalStock:0,timestamp);
        db.prepare("UPDATE military_convoys SET status='delivered',resolved_at=? WHERE id=? AND status='in_transit'").run(timestamp,convoy.id);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military_convoy.delivered',?,?)")
          .run(JSON.stringify({convoyId:convoy.id,countryCode:convoy.country_code,territoryId:convoy.destination_territory_id,amount:convoy.amount,deliveredAmount:delivery.delivered,overflow:delivery.overflow,storageCapacity:delivery.capacity,cargoType:convoy.cargo_type||"food"}),timestamp);
        if(delivery.overflow>0)db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military_convoy.overflow',?,?)")
          .run(JSON.stringify({convoyId:convoy.id,countryCode:convoy.country_code,territoryId:convoy.destination_territory_id,cargoType:convoy.cargo_type||"food",overflow:delivery.overflow,storageCapacity:delivery.capacity}),timestamp);
      }
    }
  }
  const dueShipments=db.prepare("SELECT * FROM shipments WHERE status='in_transit' AND arrives_at<=?").all(timestamp);
  for(const shipment of dueShipments){
    const destination=db.prepare("SELECT * FROM cities WHERE id=? AND country_code=?").get(shipment.to_city_id,shipment.to_country);
    const destinationPort=destination?db.prepare("SELECT 1 FROM buildings WHERE country_code=? AND territory_id=? AND building_type='port' AND durability>0").get(shipment.to_country,destination.territory_id):null;
    const canArrive=destination&&(shipment.transport!=="ship"||destinationPort);
    let deliveredAmount=shipment.amount;
    if(canArrive&&shipment.transport==="ship"){
      const encounter=db.prepare("SELECT * FROM sea_encounters WHERE shipment_id=? AND status='active'").get(shipment.id);
      if(encounter)continue;
      const resolved=db.prepare("SELECT * FROM sea_encounters WHERE shipment_id=? AND status='resolved'").get(shipment.id);
      if(!resolved&&Math.random()<0.18){
        const id=crypto.randomUUID();
        db.prepare("INSERT INTO sea_encounters(id,shipment_id,pirate_power,started_at) VALUES(?,?,?,?)").run(id,shipment.id,8+Math.floor(Math.random()*17),timestamp);
        db.prepare("UPDATE shipments SET arrives_at=? WHERE id=?").run(timestamp+30000,shipment.id);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('pirate.encounter_started',?,?)").run(JSON.stringify({encounterId:id,shipmentId:shipment.id}),timestamp);
        continue;
      }
      if(resolved)deliveredAmount=Math.max(0,shipment.amount-resolved.cargo_lost);
    }
    if(canArrive){
      ensureEconomy(shipment.to_country,timestamp);
      if(deliveredAmount>0)db.prepare("UPDATE country_economy SET "+shipment.resource+"="+shipment.resource+"+? WHERE country_code=?").run(deliveredAmount,shipment.to_country);
      db.prepare("UPDATE cities SET prosperity=MIN(100,prosperity+2) WHERE id=?").run(destination.id);
      db.prepare("UPDATE shipments SET status='delivered',arrived_at=? WHERE id=?").run(timestamp,shipment.id);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('shipment.delivered',?,?)")
        .run(JSON.stringify({shipmentId:shipment.id,toCountry:shipment.to_country,resource:shipment.resource,amount:deliveredAmount,originalAmount:shipment.amount}),timestamp);
    }else{
      ensureEconomy(shipment.from_country,timestamp);
      db.prepare("UPDATE country_economy SET "+shipment.resource+"="+shipment.resource+"+? WHERE country_code=?").run(shipment.amount,shipment.from_country);
      db.prepare("UPDATE shipments SET status='returned',arrived_at=? WHERE id=?").run(timestamp,shipment.id);
    }
  }
  const completedRoads=db.prepare("SELECT * FROM roads WHERE completed=0 AND completes_at<=?").all(timestamp);
  for(const road of completedRoads){
    db.prepare("UPDATE roads SET completed=1,last_income_at=? WHERE id=?").run(timestamp,road.id);
    db.prepare("INSERT INTO events(type,payload,created_at) VALUES('road.completed',?,?)")
      .run(JSON.stringify({roadId:road.id,countryCode:road.country_code,fromCityId:road.from_city_id,toCityId:road.to_city_id}),timestamp);
  }
  const activeConstructionWorkers=db.prepare("SELECT cw.*,ug.quantity FROM construction_workers cw JOIN unit_groups ug ON ug.id=cw.group_id JOIN construction c ON c.id=cw.construction_id WHERE cw.status='working' AND c.completed=0").all();
  for(const worker of activeConstructionWorkers){
    const elapsed=Math.max(0,timestamp-worker.last_work_at);
    if(elapsed<=0)continue;
    const speed=Math.min(0.8,worker.quantity*0.1);
    const reduction=Math.floor(elapsed*speed);
    if(reduction>0)db.prepare("UPDATE construction SET completes_at=MAX(?,completes_at-?) WHERE id=? AND completed=0").run(timestamp+1000,reduction,worker.construction_id);
    db.prepare("UPDATE construction_workers SET last_work_at=? WHERE id=?").run(timestamp,worker.id);
    if(reduction>0)db.prepare("INSERT INTO events(type,payload,created_at) VALUES('construction.worked',?,?)")
      .run(JSON.stringify({constructionId:worker.construction_id,groupId:worker.group_id,workers:worker.quantity,timeReducedMs:reduction}),timestamp);
  }
  const completedConstructions=db.prepare("SELECT * FROM construction WHERE completed=0 AND completes_at<=?").all(timestamp);
  for(const project of completedConstructions){
    db.transaction(()=>{
      db.prepare("UPDATE construction SET completed=1 WHERE id=?").run(project.id);
      if(project.building_type==="house"){
        db.prepare("UPDATE country_population SET housing_capacity=housing_capacity+? WHERE country_code=?")
          .run(BUILDINGS.house.housing,project.country_code);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('ai.housing_completed',?,?)")
          .run(JSON.stringify({countryCode:project.country_code,capacityAdded:BUILDINGS.house.housing}),timestamp);
      }
      if(project.building_type==="town_center"&&project.territory_id){
        const existingCity=db.prepare("SELECT id FROM cities WHERE territory_id=?").get(project.territory_id);
        if(!existingCity){
          const province=provinces.find(item=>item.id===project.territory_id);
          const cityName=province?province.name+"-Ville":"Nouvelle cité";
          const era=getCurrentEra(getCompletedTechIds(project.country_code));
          db.prepare("INSERT INTO cities(id,country_code,territory_id,name,population,level,prosperity,era,founded_at,last_growth_at) VALUES(?,?,?,?,500,1,50,?,?,?)")
            .run(crypto.randomUUID(),project.country_code,project.territory_id,cityName,era,timestamp,timestamp);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('city.founded',?,?)")
            .run(JSON.stringify({countryCode:project.country_code,territoryId:project.territory_id,name:cityName}),timestamp);
        }
      }
      if(BUILDINGS[project.building_type]?.requiresTerritory){
        db.prepare("INSERT INTO buildings(id,country_code,building_type,territory_id,level,durability,created_at) VALUES(?,?,?,?,1,100,?)")
          .run(crypto.randomUUID(),project.country_code,project.building_type,project.territory_id,timestamp);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)")
          .run(BUILDINGS[project.building_type]?.defense?"fortification.completed":"infrastructure.completed",JSON.stringify({countryCode:project.country_code,territoryId:project.territory_id,buildingType:project.building_type}),timestamp);
      }
    })();
  }
  const enteredCities=db.prepare("SELECT * FROM battle_city_entries WHERE status='inside_city'").all();
  for(const entry of enteredCities){
    const battle=db.prepare("SELECT * FROM battles WHERE id=? AND status='active'").get(entry.battle_id);
    if(!battle)continue;
    for(const [groupId,countryCode,node] of [[battle.attacker_group_id,battle.attacker_country,"street-0-2"],[battle.defender_group_id,battle.defender_country,"street-4-2"]]){
      if(!groupId)continue;
      db.prepare("INSERT OR IGNORE INTO battle_urban_positions(battle_id,group_id,country_code,current_node,updated_at) VALUES(?,?,?,?,?)").run(battle.id,groupId,countryCode,node,timestamp);
    }
  }
  const urbanPositions=db.prepare("SELECT p.* FROM battle_urban_positions p JOIN battles b ON b.id=p.battle_id JOIN battle_city_entries e ON e.battle_id=p.battle_id WHERE b.status='active' AND e.status='inside_city'").all();
  for(const position of urbanPositions){
    if(!position.target_node)continue;
    let route=[];try{route=JSON.parse(position.path_json||"[]")}catch{}
    if(route.length<2||route[0]!==position.current_node||route.at(-1)!==position.target_node){
      route=findUrbanRoute(createUrbanStreetGraph(position.battle_id),position.current_node,position.target_node)||[];
      if(route.length<2)continue;
      db.prepare("UPDATE battle_urban_positions SET path_json=?,path_progress=0 WHERE battle_id=? AND group_id=?").run(JSON.stringify(route),position.battle_id,position.group_id);
      position.path_progress=0;
    }
    const elapsed=Math.max(0,Math.min(30000,timestamp-position.updated_at));
    const progress=Number(position.path_progress||0)+elapsed/4000;
    const steps=Math.floor(progress),nextIndex=Math.min(route.length-1,steps),arrived=nextIndex>=route.length-1;
    db.prepare("UPDATE battle_urban_positions SET current_node=?,target_node=?,path_json=?,path_progress=?,updated_at=? WHERE battle_id=? AND group_id=?")
      .run(route[nextIndex],arrived?null:position.target_node,arrived?"[]":JSON.stringify(route.slice(nextIndex)),arrived?0:progress-steps,timestamp,position.battle_id,position.group_id);
    if(route[nextIndex]!==position.current_node)db.prepare("INSERT INTO events(type,payload,created_at) VALUES('battle.urban_moved',?,?)")
      .run(JSON.stringify({battleId:position.battle_id,groupId:position.group_id,countryCode:position.country_code,nodeId:route[nextIndex]}),timestamp);
  }
  // Resolve persistent battles in discrete server-side rounds.
  const activeBattles=db.prepare("SELECT * FROM battles WHERE status='active'").all();
  for(const battle of activeBattles){
    const attacker=db.prepare("SELECT * FROM unit_groups WHERE id=?").get(battle.attacker_group_id);
    const defender=db.prepare("SELECT * FROM unit_groups WHERE id=?").get(battle.defender_group_id);
    const survivingGarrisonCount=battle.territory_id?db.prepare("SELECT (SELECT COALESCE(SUM(quantity),0) FROM garrisons WHERE territory_id=? AND owner_country=?)+(SELECT COALESCE(SUM(quantity),0) FROM battle_urban_building_garrisons WHERE battle_id=? AND country_code=?) AS n").get(battle.territory_id,battle.defender_country,battle.id,battle.defender_country).n:0;
    if(!attacker||attacker.quantity<=0||(!defender&&survivingGarrisonCount<=0)){
      db.prepare("UPDATE battles SET status='resolved',resolved_at=? WHERE id=?").run(timestamp,battle.id);
      continue;
    }
    if(defender&&defender.quantity<=0&&survivingGarrisonCount<=0){
      db.prepare("UPDATE battles SET status='resolved',resolved_at=? WHERE id=?").run(timestamp,battle.id);
      continue;
    }
    const lastRound=db.prepare("SELECT MAX(created_at) AS t FROM events WHERE type='battle.round' AND json_extract(payload,'$.battleId')=?").get(battle.id)?.t||battle.started_at;
    if(timestamp-lastRound<10_000)continue;
    const power={villager:1,infantry:5,archer:4,cavalry:7,scout:2,siege:9,knight:10,trebuchet:12,musket:8,tank:16,artillery:14};
    const attackerOrder=db.prepare("SELECT order_type FROM unit_orders WHERE group_id=? AND status='moving'").get(attacker.id);
    const attackerMorale=Math.max(0,Math.min(100,Number(attacker.morale??100)));
    const defenderMorale=Math.max(0,Math.min(100,Number(defender?.morale??100)));
    const moraleFactor=value=>.55+(value/100)*.45;
    const attackerTypeBonus=attacker.unit_type==='archer'||attacker.unit_type==='musket'?1.12:(attacker.unit_type==='cavalry'||attacker.unit_type==='knight')&&attackerOrder?.order_type==='move'?1.35:1;
    const defenderTypeBonus=defender?.unit_type==='archer'?1.08:1;
    const attackerTactic=db.prepare("SELECT order_type FROM battle_group_orders WHERE group_id=? AND battle_id=?").get(attacker.id,battle.id)?.order_type||"attack";
    const defenderTactic=defender?db.prepare("SELECT order_type FROM battle_group_orders WHERE group_id=? AND battle_id=?").get(defender.id,battle.id)?.order_type||"defend":"defend";
    const attackerSpecial=db.prepare("SELECT ability FROM battle_special_orders WHERE group_id=? AND battle_id=?").get(attacker.id,battle.id)?.ability;
    const defenderSpecial=defender?db.prepare("SELECT ability FROM battle_special_orders WHERE group_id=? AND battle_id=?").get(defender.id,battle.id)?.ability:null;
    const {attackerFactor:attackerTacticFactor,defenderFactor:defenderTacticFactor,attackerCasualtyFactor,defenderCasualtyFactor}=calculateTacticFactors({attackerTactic,defenderTactic,attackerSpecial,defenderSpecial});
    const getGeneralBonus=(groupId)=>{
      const general=db.prepare("SELECT g.specialty,g.level,g.command_rating FROM military_formation_members m JOIN military_generals g ON g.formation_id=m.formation_id WHERE m.group_id=?").get(groupId)
        || db.prepare("SELECT g.specialty,g.level,g.command_rating FROM military_formation_members fm JOIN military_division_members dm ON dm.formation_id=fm.formation_id JOIN military_division_generals g ON g.division_id=dm.division_id WHERE fm.group_id=?").get(groupId)
        || db.prepare("SELECT g.specialty,g.level,g.command_rating FROM military_formation_members fm JOIN military_division_members dm ON dm.formation_id=fm.formation_id JOIN military_army_members am ON am.division_id=dm.division_id JOIN military_army_generals g ON g.army_id=am.army_id WHERE fm.group_id=?").get(groupId);
      if(!general)return {attack:1,defense:1,casualty:1};
      const rating=Math.max(1,Math.min(5,Number(general.command_rating)||1));
      const level=Math.max(1,Number(general.level)||1);
      const skill=Math.min(0.08,(rating*0.01)+((level-1)*0.005));
      return {
        attack:general.specialty==="assault"||general.specialty==="command"?1+skill:1,
        defense:general.specialty==="defense"||general.specialty==="command"?1+skill:1,
        casualty:general.specialty==="defense"?1-skill:1
      };
    };
    const attackerGeneralBonus=getGeneralBonus(attacker.id);
    const defenderGeneralBonus=defender?getGeneralBonus(defender.id):{attack:1,defense:1,casualty:1};
    const getFrontBonus=(groupId,countryCode)=>{
      if(!battle.territory_id)return {attack:1,defense:1,casualty:1};
      const assignment=db.prepare("SELECT a.posture,a.assignment_type FROM military_formation_members fm JOIN military_division_members dm ON dm.formation_id=fm.formation_id JOIN military_army_members am ON am.division_id=dm.division_id JOIN military_front_assignments a ON a.army_id=am.army_id WHERE fm.group_id=? AND a.country_code=? AND a.territory_id=? AND a.assignment_type='frontline' AND a.enemy_country=?").get(groupId,countryCode,battle.territory_id,countryCode===battle.attacker_country?battle.defender_country:battle.attacker_country);
      if(!assignment)return {attack:1,defense:1,casualty:1};
      if(assignment.posture==="defensive")return {attack:0.97,defense:1.12,casualty:0.92};
      if(assignment.posture==="offensive")return {attack:1.08,defense:0.96,casualty:1};
      return {attack:1.02,defense:1.02,casualty:0.98};
    };
    const attackerFrontBonus=getFrontBonus(attacker.id,battle.attacker_country);
    const defenderFrontBonus=defender?getFrontBonus(defender.id,battle.defender_country):{attack:1,defense:1,casualty:1};
    const consumeCombatLogistics=(group,countryCode)=>{
      if(!group||!battle.territory_id)return {combatFactor:1,supplied:true,ammunitionConsumed:0,fuelConsumed:0,ammunitionCoverage:1,fuelCoverage:1};
      const hostileGroups=db.prepare("SELECT id,unit_type,quantity,x,y,country_code FROM unit_groups WHERE country_code<>? AND quantity>0 AND NOT EXISTS(SELECT 1 FROM battles b WHERE b.status='active' AND (b.attacker_group_id=unit_groups.id OR b.defender_group_id=unit_groups.id))").all(countryCode)
        .filter(enemy=>db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) LIMIT 1").get(countryCode,enemy.country_code,enemy.country_code,countryCode));
      const nearbyStocks=db.prepare("SELECT territory_id,ammunition,fuel FROM territory_supply WHERE country_code=? AND (ammunition>0 OR fuel>0)").all(countryCode)
        .map(stock=>({ ...stock, center:provinceCenter(stock.territory_id) }))
        .filter(stock=>stock.center)
        .map(stock=>{
          const route=landRouter.buildRoute(stock.center,{x:battle.x,y:battle.y});
          const line=evaluateSupplyLine(route,hostileGroups,25);
          return {...stock,route,line,distance:line.distanceKm};
        })
        .filter(stock=>stock.line.connected&&stock.distance<=300)
        .sort((left,right)=>left.distance-right.distance);
      const stock=nearbyStocks[0]||null;
      const logistics=calculateCombatLogistics(group.unit_type,group.quantity,stock?.ammunition||0,stock?.fuel||0);
      if(!stock&&hostileGroups.length){
        const blocked=db.prepare("SELECT territory_id FROM territory_supply WHERE country_code=? AND (ammunition>0 OR fuel>0)").all(countryCode)
          .map(item=>({center:provinceCenter(item.territory_id)})).filter(item=>item.center)
          .map(item=>({line:evaluateSupplyLine(landRouter.buildRoute(item.center,{x:battle.x,y:battle.y}),hostileGroups,25)}))
          .find(item=>item.line.interdicted);
        if(blocked)db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.supply_line_interdicted',?,?)")
          .run(JSON.stringify({battleId:battle.id,groupId:group.id,countryCode,interdictorId:blocked.line.interdictor?.id,distanceKm:blocked.line.distanceKm}),timestamp);
      }
      if(stock&&(logistics.ammunitionConsumed>0||logistics.fuelConsumed>0)){
        db.prepare("UPDATE territory_supply SET ammunition=MAX(0,ammunition-?),fuel=MAX(0,fuel-?),updated_at=? WHERE territory_id=? AND country_code=?")
          .run(logistics.ammunitionConsumed,logistics.fuelConsumed,timestamp,stock.territory_id,countryCode);
      }
      if(!logistics.supplied){
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)").run(
          logistics.ammunitionCoverage<1?"military.ammunition_shortage":"military.fuel_shortage",
          JSON.stringify({battleId:battle.id,groupId:group.id,countryCode,territoryId:stock?.territory_id||null,ammunitionCoverage:logistics.ammunitionCoverage,fuelCoverage:logistics.fuelCoverage}),timestamp);
      }
      return logistics;
    };
    const attackerLogistics=consumeCombatLogistics(attacker,battle.attacker_country);
    const defenderLogistics=defender?consumeCombatLogistics(defender,battle.defender_country):{combatFactor:1,supplied:true};

    const cityEntry=db.prepare("SELECT * FROM battle_city_entries WHERE battle_id=?").get(battle.id);
    if(cityEntry?.status==="crossing"){
      const progress=Math.min(100,Number(cityEntry.progress||0)+20);
      db.prepare("UPDATE battle_city_entries SET progress=?,status=?,updated_at=? WHERE battle_id=?").run(progress,progress>=100?"inside_city":"crossing",timestamp,battle.id);
      if(progress>=100)db.prepare("INSERT INTO events(type,payload,created_at) VALUES('siege.city_entered',?,?)").run(JSON.stringify({battleId:battle.id,attackerCountry:battle.attacker_country,method:cityEntry.method}),timestamp);
    }
    const cityEntryBonus=cityEntry?.status==="inside_city"?1.2:cityEntry?.status==="crossing"?1.08:1;
    const attackerElevation=elevationSampler?elevationSampler.sample(attacker.x,attacker.y):null;
    const defenderElevation=elevationSampler&&defender?elevationSampler.sample(defender.x,defender.y):null;
    const terrainFactors=calculateElevationCombatFactors({attackerElevation,defenderElevation});
    const attackPower=(power[attacker.unit_type]||1)*attacker.quantity*moraleFactor(attackerMorale)*attackerTypeBonus*attackerTacticFactor*attackerGeneralBonus.attack*attackerFrontBonus.attack*attackerLogistics.combatFactor*cityEntryBonus*terrainFactors.attackerPowerFactor;
    const defenderCapital=db.prepare("SELECT id FROM cities WHERE country_code=? ORDER BY founded_at ASC,id ASC LIMIT 1").get(battle.defender_country);
    const capitalDefenseFactor=calculateCapitalDefenseFactor(!!defenderCapital&&defenderCapital.id===db.prepare("SELECT id FROM cities WHERE territory_id=? AND country_code=?").get(battle.territory_id,battle.defender_country)?.id);
    const defendPower=defender&&defender.quantity>0?(power[defender.unit_type]||1)*defender.quantity*moraleFactor(defenderMorale)*defenderTypeBonus*defenderTacticFactor*defenderGeneralBonus.defense*defenderFrontBonus.defense*defenderLogistics.combatFactor*terrainFactors.defenderPowerFactor*capitalDefenseFactor:0;
    const urbanDefenseOrders=defender?db.prepare("SELECT building_id FROM battle_urban_building_orders WHERE battle_id=? AND group_id=? AND country_code=? AND action='defend'").all(battle.id,defender.id,battle.defender_country):[];
    const activeUrbanDefense=urbanDefenseOrders.filter(order=>db.prepare("SELECT 1 FROM buildings WHERE id=? AND country_code=? AND durability>0").get(order.building_id,battle.defender_country));
    const urbanBuildingDefenseBonus=activeUrbanDefense.length>0?1.25:1;
    const assaultOrders=db.prepare("SELECT * FROM battle_assault_orders WHERE battle_id=?").all(battle.id);
    for(const assault of assaultOrders){
      const assaultGroup=db.prepare("SELECT * FROM unit_groups WHERE id=? AND quantity>0").get(assault.group_id);
      if(!assaultGroup){db.prepare("DELETE FROM battle_assault_orders WHERE group_id=?").run(assault.group_id);continue;}
      const rate=assault.method==="breach"&&["siege","trebuchet"].includes(assaultGroup.unit_type)?Math.max(1,assaultGroup.quantity*.9):assault.method==="ladder"&&assaultGroup.unit_type==="infantry"?Math.max(1,assaultGroup.quantity*.35):0;
      if(rate<=0)continue;
      const progress=Math.min(100,Number(assault.progress||0)+rate);
      db.prepare("UPDATE battle_assault_orders SET progress=?,updated_at=? WHERE group_id=?").run(progress,timestamp,assault.group_id);
      if(progress>=100){
        if(assault.method==="breach"){
          const target=db.prepare("SELECT * FROM buildings WHERE territory_id=? AND country_code=? AND durability>0 AND building_type IN ('palisade','stone_wall','curtain_wall','gatehouse','bastion','fortress') ORDER BY CASE building_type WHEN 'gatehouse' THEN 0 WHEN 'curtain_wall' THEN 1 ELSE 2 END,durability ASC LIMIT 1").get(battle.territory_id,battle.defender_country);
          if(target){const after=Math.max(0,target.durability-35);db.prepare("UPDATE buildings SET durability=? WHERE id=?").run(after,target.id);db.prepare("INSERT INTO events(type,payload,created_at) VALUES('siege.breach_damage',?,?)").run(JSON.stringify({battleId:battle.id,groupId:assault.group_id,buildingId:target.id,buildingType:target.building_type,damage:target.durability-after,durability:after,breached:after===0}),timestamp);}
        }
        db.prepare("DELETE FROM battle_assault_orders WHERE group_id=?").run(assault.group_id);
        db.prepare("INSERT INTO battle_city_entries(battle_id,attacker_country,method,progress,status,updated_at) VALUES(?,?,?,0,'crossing',?) ON CONFLICT(battle_id) DO UPDATE SET method=excluded.method,progress=0,status='crossing',updated_at=excluded.updated_at").run(battle.id,battle.attacker_country,assault.method,timestamp);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('siege.assault_completed',?,?)").run(JSON.stringify({battleId:battle.id,groupId:assault.group_id,method:assault.method}),timestamp);
      }
    }
    const fortifications=battle.territory_id?db.prepare("SELECT * FROM buildings WHERE territory_id=? AND country_code=? AND durability>0").all(battle.territory_id,battle.defender_country):[];
    const fortificationDefense=fortifications.reduce((total,building)=>total+(BUILDINGS[building.building_type]?.defense||0)*(building.durability/100),0);
    const towerDamage=fortifications.reduce((total,building)=>total+(BUILDINGS[building.building_type]?.towerDamage||0)*(building.durability/100),0);
    const defendingGarrisons=battle.territory_id?db.prepare("SELECT * FROM garrisons WHERE territory_id=? AND owner_country=? ORDER BY created_at").all(battle.territory_id,battle.defender_country):[];
    const garrisonPower=defendingGarrisons.reduce((total,garrison)=>total+(power[garrison.unit_type]||1)*garrison.quantity,0);
    const buildingGarrisons=db.prepare("SELECT * FROM battle_urban_building_garrisons WHERE battle_id=? AND country_code=?").all(battle.id,battle.defender_country);
    const buildingGarrisonPower=buildingGarrisons.reduce((total,garrison)=>{
      const building=db.prepare("SELECT building_type FROM buildings WHERE id=? AND durability>0").get(garrison.building_id);
      if(!building)return total;
      const profile=urbanBuildingGarrisonProfile(building.building_type);
      return total+(power[garrison.unit_type]||1)*garrison.quantity*profile.powerMultiplier;
    },0);
    const urbanGarrisonTowerDamage=buildingGarrisons.reduce((total,garrison)=>{
      if(garrison.unit_type!=="archer")return total;
      const building=db.prepare("SELECT building_type,durability FROM buildings WHERE id=? AND durability>0").get(garrison.building_id);
      return building?total+urbanBuildingGarrisonProfile(building.building_type).archerDamage*(building.durability/100):total;
    },0);
    const totalDefendPower=defendPower*urbanBuildingDefenseBonus+garrisonPower+buildingGarrisonPower+fortificationDefense;
    const urbanPositions=cityEntry?.status==="inside_city"
      ?db.prepare("SELECT group_id,country_code,current_node FROM battle_urban_positions WHERE battle_id=?").all(battle.id):[];
    const attackerUrban=urbanPositions.find(position=>position.group_id===attacker.id);
    const defenderUrban=defender?urbanPositions.find(position=>position.group_id===defender.id):null;
    const urbanContact=cityEntry?.status==="inside_city"&&attackerUrban&&defenderUrban
      ?resolveUrbanContact(attackerUrban.current_node,defenderUrban.current_node):null;
    const urbanFactors=getUrbanCombatFactors({
      insideCity: cityEntry?.status==="inside_city",
      inContact: Boolean(urbanContact),
      attackerUnitType: attacker.unit_type,
      defenderUnitType: defender?.unit_type
    });
    const urbanAttackFactor=urbanFactors.attacker;
    const urbanDefendFactor=urbanFactors.defender;
    const {attackerLoss,defenderLoss}=calculateBattleCasualties({
      attackPower,defendPower:totalDefendPower,attackerQuantity:attacker.quantity,
      defenderQuantity:defender?.quantity||0,
      attackerCasualtyFactor:attackerCasualtyFactor*terrainFactors.attackerCasualtyFactor*defenderGeneralBonus.casualty*attackerFrontBonus.casualty,
      defenderCasualtyFactor:defenderCasualtyFactor*terrainFactors.defenderCasualtyFactor*attackerGeneralBonus.casualty*defenderFrontBonus.casualty,
      urbanAttackFactor,urbanDefendFactor,towerDamage,urbanGarrisonTowerDamage
    });
    const attackerMoraleAfter=Math.max(0,attackerMorale-Math.ceil(attackerLoss/Math.max(1,attacker.quantity)*65)-(totalDefendPower>attackPower?4:1));
    const defenderMoraleAfter=defender?Math.max(0,defenderMorale-Math.ceil(defenderLoss/Math.max(1,defender.quantity)*65)-(attackPower>totalDefendPower?4:1)):0;
    let garrisonCasualties=calculateGarrisonCasualties({fieldGarrisonCount:defendingGarrisons.reduce((n,g)=>n+g.quantity,0),buildingGarrisonCount:buildingGarrisons.reduce((n,g)=>n+g.quantity,0),attackPower,defendPower:totalDefendPower});
    db.transaction(()=>{
      db.prepare("UPDATE unit_groups SET quantity=MAX(0,quantity-?),morale=? WHERE id=?").run(attackerLoss,attackerMoraleAfter,attacker.id);
      if(defender)db.prepare("UPDATE unit_groups SET quantity=MAX(0,quantity-?),morale=? WHERE id=?").run(defenderLoss,defenderMoraleAfter,defender.id);
      const awardGeneralExperience=db.prepare("UPDATE military_generals SET experience=experience+10,level=MIN(10,1+CAST((experience+10)/100 AS INTEGER)),command_rating=MIN(5,1+CAST((experience+10)/250 AS INTEGER)) WHERE formation_id=(SELECT formation_id FROM military_formation_members WHERE group_id=?)");
      awardGeneralExperience.run(attacker.id);
      if(defender)awardGeneralExperience.run(defender.id);
      const awardDivisionGeneralExperience=db.prepare("UPDATE military_division_generals SET experience=experience+5,level=MIN(10,1+CAST((experience+5)/100 AS INTEGER)),command_rating=MIN(5,1+CAST((experience+5)/250 AS INTEGER)) WHERE division_id=(SELECT dm.division_id FROM military_division_members dm JOIN military_formation_members fm ON fm.formation_id=dm.formation_id WHERE fm.group_id=?)");
      awardDivisionGeneralExperience.run(attacker.id);
      if(defender)awardDivisionGeneralExperience.run(defender.id);
      const awardArmyGeneralExperience=db.prepare("UPDATE military_army_generals SET experience=experience+3,level=MIN(10,1+CAST((experience+3)/100 AS INTEGER)),command_rating=MIN(5,1+CAST((experience+3)/250 AS INTEGER)) WHERE army_id=(SELECT am.army_id FROM military_army_members am JOIN military_division_members dm ON dm.division_id=am.division_id JOIN military_formation_members fm ON fm.formation_id=dm.formation_id WHERE fm.group_id=?)");
      awardArmyGeneralExperience.run(attacker.id);
      if(defender)awardArmyGeneralExperience.run(defender.id);
      db.prepare("UPDATE battles SET attacker_losses=attacker_losses+?,defender_losses=defender_losses+? WHERE id=?").run(attackerLoss,defenderLoss,battle.id);
      const siegeMultiplier=["siege","trebuchet"].includes(attacker.unit_type)?(attackerSpecial==="bombard"?3.2:2.2):attackerSpecial==="bombard"?2.4:.35;
      const structureDamage=[];
      for(const fortification of fortifications){
        const baseDefense=BUILDINGS[fortification.building_type]?.defense||8;
        const guarded=db.prepare("SELECT 1 FROM battle_urban_building_orders WHERE battle_id=? AND building_id=? AND country_code=? AND action='defend'").get(battle.id,fortification.id,battle.defender_country);
        const wear=Math.max(1,Math.floor((attackPower/Math.max(1,baseDefense+fortificationDefense*.35))*siegeMultiplier*(guarded?.7:1)));
        const before=fortification.durability,after=Math.max(0,before-wear);
        db.prepare("UPDATE buildings SET durability=? WHERE id=?").run(after,fortification.id);
        structureDamage.push({buildingId:fortification.id,buildingType:fortification.building_type,damage:before-after,durability:after,destroyed:after===0});
        if(after===0)db.prepare("INSERT INTO events(type,payload,created_at) VALUES('building.destroyed',?,?)")
          .run(JSON.stringify({buildingId:fortification.id,territoryId:battle.territory_id,countryCode:battle.defender_country,attackerCountry:battle.attacker_country}),timestamp);
      }
      for(const garrison of defendingGarrisons){
        if(garrisonCasualties<=0)break;
        const losses=Math.min(garrison.quantity,garrisonCasualties);
        db.prepare("UPDATE garrisons SET quantity=quantity-? WHERE id=?").run(losses,garrison.id);
        db.prepare("DELETE FROM garrisons WHERE id=? AND quantity<=0").run(garrison.id);
        garrisonCasualties-=losses;
      }
      for(const garrison of buildingGarrisons){
        if(garrisonCasualties<=0)break;
        const losses=Math.min(garrison.quantity,garrisonCasualties);
        db.prepare("UPDATE battle_urban_building_garrisons SET quantity=quantity-?,updated_at=? WHERE battle_id=? AND building_id=? AND unit_type=?").run(losses,timestamp,battle.id,garrison.building_id,garrison.unit_type);
        db.prepare("DELETE FROM battle_urban_building_garrisons WHERE battle_id=? AND building_id=? AND unit_type=? AND quantity<=0").run(battle.id,garrison.building_id,garrison.unit_type);
        garrisonCasualties-=losses;
      }
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('battle.round',?,?)").run(JSON.stringify({battleId:battle.id,attackerLoss,defenderLoss,attackerMorale:attackerMoraleAfter,defenderMorale:defenderMoraleAfter,attackerBonus:attackerTypeBonus,defenderBonus:defenderTypeBonus,terrainAdvantage:terrainFactors.advantage,attackerElevation,defenderElevation,structureDamage}),timestamp);
      // Les capacités spéciales sont des ordres tactiques ponctuels : elles ne doivent pas
      // multiplier la puissance à chaque round indéfiniment après une seule activation.
      db.prepare("DELETE FROM battle_special_orders WHERE battle_id=? AND group_id IN (?,?)")
        .run(battle.id,attacker.id,defender?.id||"");
      if(urbanContact){
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('battle.urban_clash',?,?)")
          .run(JSON.stringify({battleId:battle.id,attackerGroupId:attacker.id,defenderGroupId:defender.id,nodeId:urbanContact.nodeId,attackerLoss,defenderLoss}),timestamp);
      }
      if(cityEntry?.status==="inside_city"){
        const districts=["northwest","northeast","southwest","southeast"];
        const districtFor=nodeId=>{
          const match=/^street-(\d+)-(\d+)$/.exec(String(nodeId||""));
          if(!match)return null;
          return (Number(match[2])<2?"north":"south")+(Number(match[1])<2?"west":"east");
        };
        const positions=db.prepare("SELECT group_id,country_code,current_node FROM battle_urban_positions WHERE battle_id=?").all(battle.id);
        for(const districtId of districts){
          const occupants=positions.filter(position=>districtFor(position.current_node)===districtId);
          const countries=[...new Set(occupants.map(position=>position.country_code))];
          const row=db.prepare("SELECT * FROM battle_urban_districts WHERE battle_id=? AND district_id=?").get(battle.id,districtId);
          const controlCountry=row?.control_country||null;
          if(countries.length>1){
            db.prepare("INSERT INTO battle_urban_districts(battle_id,district_id,control_country,claimant_country,progress,contested,updated_at) VALUES(?,?,?,NULL,0,1,?) ON CONFLICT(battle_id,district_id) DO UPDATE SET contested=1,updated_at=excluded.updated_at").run(battle.id,districtId,controlCountry,timestamp);
            continue;
          }
          const presentCountry=countries[0]||null;
          if(!presentCountry){
            if(row)db.prepare("UPDATE battle_urban_districts SET progress=MAX(0,progress-5),claimant_country=CASE WHEN progress<=5 THEN NULL ELSE claimant_country END,contested=0,updated_at=? WHERE battle_id=? AND district_id=?").run(timestamp,battle.id,districtId);
            continue;
          }
          if(presentCountry===controlCountry){
            db.prepare("INSERT INTO battle_urban_districts(battle_id,district_id,control_country,claimant_country,progress,contested,updated_at) VALUES(?,?,?,NULL,0,0,?) ON CONFLICT(battle_id,district_id) DO UPDATE SET claimant_country=NULL,progress=0,contested=0,updated_at=excluded.updated_at").run(battle.id,districtId,presentCountry,timestamp);
            continue;
          }
          const claimant=row?.claimant_country===presentCountry?presentCountry:presentCountry;
          const progress=Math.min(100,(row?.claimant_country===claimant?Number(row?.progress||0):0)+20);
          const captured=progress>=100;
          db.prepare("INSERT INTO battle_urban_districts(battle_id,district_id,control_country,claimant_country,progress,contested,updated_at) VALUES(?,?,?,?,?,0,?) ON CONFLICT(battle_id,district_id) DO UPDATE SET control_country=excluded.control_country,claimant_country=excluded.claimant_country,progress=excluded.progress,contested=0,updated_at=excluded.updated_at")
            .run(battle.id,districtId,captured?presentCountry:controlCountry,captured?null:claimant,captured?0:progress,timestamp);
          if(captured)db.prepare("INSERT INTO events(type,payload,created_at) VALUES('battle.urban_district_captured',?,?)")
            .run(JSON.stringify({battleId:battle.id,districtId,countryCode:presentCountry}),timestamp);
        }
      }
      const garrisonRemaining=db.prepare("SELECT (SELECT COALESCE(SUM(quantity),0) FROM garrisons WHERE territory_id=? AND owner_country=?)+(SELECT COALESCE(SUM(quantity),0) FROM battle_urban_building_garrisons WHERE battle_id=? AND country_code=?) AS n").get(battle.territory_id||"",battle.defender_country,battle.id,battle.defender_country).n;
      const defenderRemaining=(defender?.quantity||0)-defenderLoss;
      const outcome=evaluateBattleOutcome({
        attackerRemaining:attacker.quantity-attackerLoss,
        defenderRemaining,garrisonRemaining
      });
      if(outcome.resolved){
        const attackerWon=outcome.winner==="attacker";
        db.prepare("UPDATE battles SET status='resolved',resolved_at=? WHERE id=?").run(timestamp,battle.id);
        if(attackerWon){
          if(battle.territory_id){
            db.prepare("UPDATE territory_control SET previous_owner=owner_country,owner_country=?,updated_at=? WHERE territory_id=? AND owner_country=?")
              .run(battle.attacker_country,timestamp,battle.territory_id,battle.defender_country);
            const capturedCity=db.prepare("SELECT * FROM cities WHERE territory_id=? AND country_code=?").get(battle.territory_id,battle.defender_country);
            if(capturedCity){
              const defenderCapital=db.prepare("SELECT id FROM cities WHERE country_code=? ORDER BY founded_at ASC,id ASC LIMIT 1").get(battle.defender_country);
              const isCapital=defenderCapital?.id===capturedCity.id;
              const impact=calculateCityCaptureImpact(capturedCity.population,capturedCity.prosperity,isCapital);
              db.prepare("UPDATE cities SET country_code=?,population=?,prosperity=? WHERE id=?")
                .run(battle.attacker_country,impact.remainingPopulation,impact.remainingProsperity,capturedCity.id);
              db.prepare("INSERT INTO city_occupations(city_id,occupier_country,former_country,unrest,is_capital,started_at,last_tick_at) VALUES(?,?,?,25,?,?,?) ON CONFLICT(city_id) DO UPDATE SET occupier_country=excluded.occupier_country,former_country=excluded.former_country,unrest=MAX(city_occupations.unrest,25),is_capital=excluded.is_capital,started_at=excluded.started_at,last_tick_at=excluded.last_tick_at")
                .run(capturedCity.id,battle.attacker_country,battle.defender_country,isCapital?1:0,timestamp,timestamp);
              db.prepare("INSERT INTO events(type,payload,created_at) VALUES('city.captured',?,?)")
                .run(JSON.stringify({cityId:capturedCity.id,cityName:capturedCity.name,territoryId:battle.territory_id,from:battle.defender_country,to:battle.attacker_country,battleId:battle.id,isCapital,displacedPopulation:impact.displacedPopulation,remainingPopulation:impact.remainingPopulation,prosperity:impact.remainingProsperity}),timestamp);
              if(isCapital){
                db.prepare("UPDATE country_population SET happiness=MAX(10,happiness-?) WHERE country_code=?")
                  .run(impact.nationalHappinessLoss,battle.defender_country);
                db.prepare("INSERT INTO events(type,payload,created_at) VALUES('capital.captured',?,?)")
                  .run(JSON.stringify({cityId:capturedCity.id,cityName:capturedCity.name,territoryId:battle.territory_id,from:battle.defender_country,to:battle.attacker_country,battleId:battle.id,happinessLoss:impact.nationalHappinessLoss}),timestamp);
              }
            }
            db.prepare("UPDATE buildings SET country_code=?,durability=MAX(10,durability-20) WHERE territory_id=? AND country_code=?")
              .run(battle.attacker_country,battle.territory_id,battle.defender_country);
            const abandoned=db.prepare("SELECT id,unit_type,quantity FROM garrisons WHERE territory_id=? AND owner_country=?").all(battle.territory_id,battle.defender_country);
            db.prepare("DELETE FROM garrisons WHERE territory_id=? AND owner_country=?").run(battle.territory_id,battle.defender_country);
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES('territory.captured',?,?)")
              .run(JSON.stringify({territoryId:battle.territory_id,from:battle.defender_country,to:battle.attacker_country,battleId:battle.id,abandonedGarrisons:abandoned}),timestamp);
            const attackerIsAI=db.prepare("SELECT 1 FROM ai_countries WHERE country_code=?").get(battle.attacker_country);
            const survivingAttacker=db.prepare("SELECT id,unit_type,quantity FROM unit_groups WHERE id=? AND country_code=?").get(attacker.id,battle.attacker_country);
            if(attackerIsAI&&survivingAttacker&&survivingAttacker.unit_type!=="villager"){
              const existingOccupation=db.prepare("SELECT quantity FROM garrisons WHERE territory_id=? AND owner_country=? AND unit_type=?").get(battle.territory_id,battle.attacker_country,survivingAttacker.unit_type);
              const occupationQuantity=calculateOccupationGarrison(survivingAttacker.quantity,existingOccupation?.quantity||0,8);
              if(occupationQuantity>0){
                db.transaction(()=>{
                  db.prepare("UPDATE unit_groups SET quantity=quantity-? WHERE id=?").run(occupationQuantity,survivingAttacker.id);
                  db.prepare("INSERT INTO garrisons(id,territory_id,owner_country,unit_type,quantity,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(territory_id,unit_type) DO UPDATE SET quantity=quantity+excluded.quantity")
                    .run(crypto.randomUUID(),battle.territory_id,battle.attacker_country,survivingAttacker.unit_type,occupationQuantity,timestamp);
                  db.prepare("INSERT INTO events(type,payload,created_at) VALUES('ai.territory_occupation',?,?)")
                    .run(JSON.stringify({countryCode:battle.attacker_country,territoryId:battle.territory_id,battleId:battle.id,unitType:survivingAttacker.unit_type,quantity:occupationQuantity}),timestamp);
                })();
              }
            }
          }
        }
      }
    })();
    const battleStillActive=db.prepare("SELECT status FROM battles WHERE id=?").get(battle.id)?.status==="active";
    if(battleStillActive)for(const [group,morale,country] of [[attacker,attackerMoraleAfter,battle.attacker_country],[defender,defenderMoraleAfter,battle.defender_country]]){
      if(!group)continue;
      const survivingGroup=db.prepare("SELECT quantity FROM unit_groups WHERE id=?").get(group.id);
      if(!shouldRetreatFromBattle({quantity:survivingGroup?.quantity||0,morale}))continue;
      const safeTerritories=db.prepare("SELECT territory_id FROM territory_control WHERE owner_country=?").all(country)
        .filter(item=>isSafeRetreatTerritory({territoryId:item.territory_id,battleTerritoryId:battle.territory_id}))
        .map(item=>({id:item.territory_id,center:provinceCenter(item.territory_id)}))
        .filter(item=>item.center)
        .map(item=>({...item,distance:Math.hypot(item.center.x-group.x,item.center.y-group.y)}))
        .sort((a,b)=>a.distance-b.distance);
      let safeTerritory=null,route=null;
      for(const candidate of safeTerritories){
        const candidateRoute=landRouter.buildRoute({x:group.x,y:group.y},candidate.center);
        if(candidateRoute?.length){safeTerritory=candidate;route=candidateRoute;break;}
      }
      if(!safeTerritory)continue;
      db.prepare("UPDATE unit_orders SET status='replaced' WHERE group_id=? AND status='moving'").run(group.id);
      db.prepare("INSERT INTO unit_orders(id,group_id,country_code,order_type,target_x,target_y,issued_at,last_update_at,path_json,path_progress) VALUES(?,?,?,'retreat',?,?,?,?,?,0)")
        .run(crypto.randomUUID(),group.id,country,safeTerritory.center.x,safeTerritory.center.y,timestamp,timestamp,JSON.stringify(route));
      db.prepare("UPDATE battles SET status='resolved',resolved_at=? WHERE id=? AND status='active'").run(timestamp,battle.id);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('battle.tactical_retreat',?,?)")
        .run(JSON.stringify({battleId:battle.id,groupId:group.id,countryCode:country,territoryId:safeTerritory.id,morale}),timestamp);
      break;
    }
  }
  const movingOrders=db.prepare("SELECT * FROM unit_orders WHERE status='moving'").all();
  for(const order of movingOrders){
    const group=db.prepare("SELECT * FROM unit_groups WHERE id=?").get(order.group_id);
    if(!group){db.prepare("UPDATE unit_orders SET status='cancelled' WHERE id=?").run(order.id);continue;}
    const elapsed=Math.max(0,Math.min(30_000,timestamp-(order.last_update_at||order.issued_at)));
    const moraleFactor=Math.max(0.5,Math.min(1,0.5+(Number(group.morale??100)/200)));
    const speed=(90/60)*moraleFactor; // Le manque de ravitaillement et le moral dégradé ralentissent les marches.
    const travel=speed*elapsed/1000;
    let route=[];
    try{route=JSON.parse(order.path_json||"[]")}catch{}
    // Recalculer si l'IA a modifié la cible pendant une poursuite.
    if(route.length>1&&Math.hypot(route[route.length-1].x-order.target_x,route[route.length-1].y-order.target_y)>.05){
      route=landRouter.buildRoute({x:group.x,y:group.y},{x:order.target_x,y:order.target_y})||[];
      db.prepare("UPDATE unit_orders SET path_json=?,path_progress=0 WHERE id=?").run(JSON.stringify(route),order.id);
      order.path_progress=0;
    }
    if(route.length>1){
      const total=landRouter.routeCost(route),nextProgress=(Number(order.path_progress)||0)+travel;
      if(nextProgress>=total){
        db.prepare("UPDATE unit_groups SET x=?,y=? WHERE id=?").run(order.target_x,order.target_y,group.id);
        db.prepare("UPDATE unit_orders SET status='arrived',last_update_at=?,path_progress=? WHERE id=?").run(timestamp,total,order.id);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)").run("unit.arrived",JSON.stringify({groupId:group.id,countryCode:group.country_code,x:order.target_x,y:order.target_y}),timestamp);
      }else if(travel>0){
        const position=landRouter.positionAtCost(route,nextProgress);
        db.prepare("UPDATE unit_groups SET x=?,y=? WHERE id=?").run(position.x,position.y,group.id);
        db.prepare("UPDATE unit_orders SET last_update_at=?,path_progress=? WHERE id=?").run(timestamp,nextProgress,order.id);
      }
    }else{
      const dx=order.target_x-group.x,dy=order.target_y-group.y,distance=Math.hypot(dx,dy);
      if(distance<=travel||distance<0.001){
        db.prepare("UPDATE unit_groups SET x=?,y=? WHERE id=?").run(order.target_x,order.target_y,group.id);
        db.prepare("UPDATE unit_orders SET status='arrived',last_update_at=? WHERE id=?").run(timestamp,order.id);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)").run("unit.arrived",JSON.stringify({groupId:group.id,countryCode:group.country_code,x:order.target_x,y:order.target_y}),timestamp);
      }else if(travel>0){
        const ratio=travel/distance;
        db.prepare("UPDATE unit_groups SET x=?,y=? WHERE id=?").run(group.x+dx*ratio,group.y+dy*ratio,group.id);
        db.prepare("UPDATE unit_orders SET last_update_at=? WHERE id=?").run(timestamp,order.id);
      }
    }
  }
  // Villagers gather resources over server time while stationed in a province they own.
  const workerOrders=db.prepare("SELECT * FROM worker_orders WHERE status='gathering'").all();
  for(const order of workerOrders){
    const group=db.prepare("SELECT * FROM unit_groups WHERE id=? AND country_code=? AND unit_type='villager'").get(order.group_id,order.country_code);
    const territory=db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(order.territory_id);
    if(!group||territory?.owner_country!==order.country_code){
      db.prepare("UPDATE worker_orders SET status='stopped' WHERE id=?").run(order.id);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('worker.gathering_stopped',?,?)")
        .run(JSON.stringify({orderId:order.id,groupId:order.group_id,reason:!group?"worker_missing":"territory_lost"}),timestamp);
      continue;
    }
    const minutes=Math.max(0,Math.floor((timestamp-order.last_gather_at)/60_000));
    if(minutes<1)continue;
    const gathered=Math.min(1000,minutes*group.quantity*2);
    ensureEconomy(order.country_code,timestamp);
    db.prepare("UPDATE country_economy SET "+order.resource+"="+order.resource+"+? WHERE country_code=?")
      .run(gathered,order.country_code);
    db.prepare("UPDATE worker_orders SET last_gather_at=? WHERE id=?")
      .run(order.last_gather_at+minutes*60_000,order.id);
    db.prepare("INSERT INTO events(type,payload,created_at) VALUES('worker.resources_gathered',?,?)")
      .run(JSON.stringify({orderId:order.id,groupId:order.group_id,countryCode:order.country_code,territoryId:order.territory_id,resource:order.resource,amount:gathered}),timestamp);
  }
  const ready=db.prepare("SELECT * FROM recruitment WHERE completed=0 AND completes_at<=?").all(timestamp);
  for(const order of ready){
    const group=db.prepare("SELECT id FROM unit_groups WHERE country_code=? AND unit_type=? ORDER BY created_at LIMIT 1").get(order.country_code,order.unit_type);
    const spawn=countrySpawnPoint(order.country_code)||{x:0,y:0};
    if(group) db.prepare("UPDATE unit_groups SET quantity=quantity+? WHERE id=?").run(order.quantity,group.id);
    else db.prepare("INSERT INTO unit_groups(id,country_code,unit_type,quantity,x,y,morale,created_at) VALUES(?,?,?,?,?,?,100,?)")
      .run(crypto.randomUUID(),order.country_code,order.unit_type,order.quantity,spawn.x,spawn.y,timestamp);
    db.prepare("UPDATE recruitment SET completed=1 WHERE id=?").run(order.id);
    db.prepare("INSERT INTO events(type,payload,created_at) VALUES('recruitment.completed',?,?)")
      .run(JSON.stringify({countryCode:order.country_code,unitType:order.unit_type,quantity:order.quantity}),timestamp);
  }
  for (const player of db.prepare("SELECT country_code FROM players UNION SELECT country_code FROM ai_countries").all()) {
    ensureEconomy(player.country_code);
    ensurePopulation(player.country_code);
    const population=db.prepare("SELECT * FROM country_population WHERE country_code=?").get(player.country_code);
    const popSteps=Math.max(0,Math.floor((timestamp-population.last_tick_at)/3_600_000));
    if(popSteps>0){
      const completedHousing=db.prepare("SELECT building_type,COUNT(*) AS count FROM construction WHERE country_code=? AND completed=1 GROUP BY building_type").all(player.country_code);
      let capacity=5000;
      for(const row of completedHousing){const spec=BUILDINGS[row.building_type];if(spec?.housing)capacity+=spec.housing*row.count;}
      const economyNow=db.prepare("SELECT food FROM country_economy WHERE country_code=?").get(player.country_code);
      const consumption=Math.ceil(population.population/1000)*3*popSteps;
      const fed=economyNow.food>=consumption;
      const growth=fed?Math.min(Math.floor(population.population*0.002*popSteps),Math.max(0,capacity-population.population)):0;
      db.prepare("UPDATE country_economy SET food=MAX(0,food-?) WHERE country_code=?").run(consumption,player.country_code);
      db.prepare("UPDATE country_population SET population=MIN(?,population+?),housing_capacity=?,happiness=MAX(10,MIN(100,happiness+?)),last_tick_at=? WHERE country_code=?")
        .run(capacity,growth,capacity,fed?1:-3,population.last_tick_at+popSteps*3_600_000,player.country_code);
    }
    const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(player.country_code);
    const steps=Math.max(0,Math.floor((timestamp-economy.last_tick_at)/60_000));
    if(steps>0){
      const totals={};
      const completed=db.prepare("SELECT building_type,COUNT(*) AS count FROM construction WHERE country_code=? AND completed=1 GROUP BY building_type").all(player.country_code);
      const completedTechIds=getCompletedTechIds(player.country_code);
      for(const row of completed){const spec=BUILDINGS[row.building_type];if(!spec)continue;for(const [resource,rate] of Object.entries(spec.production)){const multiplier=calculateProductionMultiplier(completedTechIds,resource);totals[resource]=(totals[resource]||0)+Math.floor(rate*row.count*steps*multiplier)}}
      for(const [resource,amount] of Object.entries(totals))db.prepare("UPDATE country_economy SET "+resource+"="+resource+"+? WHERE country_code=?").run(amount,player.country_code);
      db.prepare("UPDATE country_economy SET last_tick_at=? WHERE country_code=?").run(economy.last_tick_at+steps*60_000,player.country_code);
    }
  }
    const occupations=db.prepare("SELECT * FROM city_occupations").all();
  for(const occupation of occupations){
    const hours=Math.max(0,Math.floor((timestamp-occupation.last_tick_at)/3_600_000));
    if(!hours)continue;
    const city=db.prepare("SELECT * FROM cities WHERE id=? AND country_code=?").get(occupation.city_id,occupation.occupier_country);
    if(!city){db.prepare("DELETE FROM city_occupations WHERE city_id=?").run(occupation.city_id);continue;}
    const garrison=db.prepare("SELECT COALESCE(SUM(quantity),0) AS n FROM garrisons WHERE territory_id=? AND owner_country=?").get(city.territory_id,occupation.occupier_country).n;
    const rawUnrest=calculateOccupationTick({unrest:occupation.unrest,prosperity:city.prosperity,garrisonCount:garrison,isCapital:occupation.is_capital===1});
    const autonomyStatus=getOccupationAutonomyStatus(rawUnrest);
    const unrest=calculateAutonomyUnrestRelief(rawUnrest,autonomyStatus);
    db.prepare("UPDATE city_occupations SET unrest=?,autonomy_status=?,last_tick_at=? WHERE city_id=?").run(unrest,autonomyStatus,occupation.last_tick_at+hours*3_600_000,city.id);
    if(autonomyStatus!==occupation.autonomy_status){
      const eventType=autonomyStatus==="autonomy_demand"?"city.autonomy_demand":autonomyStatus==="autonomous"?"city.autonomy_granted":"city.autonomy_reintegrated";
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)").run(eventType,JSON.stringify({cityId:city.id,cityName:city.name,territoryId:city.territory_id,occupierCountry:occupation.occupier_country,formerCountry:occupation.former_country,autonomyStatus,unrest}),timestamp);
    }
    if(unrest>=75&&occupation.unrest<75)
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('city.occupation_unrest',?,?)").run(JSON.stringify({cityId:city.id,cityName:city.name,territoryId:city.territory_id,occupierCountry:occupation.occupier_country,formerCountry:occupation.former_country,unrest}),timestamp);
    if(unrest>=90){
      const uprising=resolveOccupationUprising({unrest,garrisonCount:garrison});
      if(uprising.triggered){
        const territory=db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(city.territory_id);
        if(territory?.owner_country===occupation.occupier_country){
          let remainingLosses=uprising.garrisonLosses;
          const garrisonRows=db.prepare("SELECT id,unit_type,quantity FROM garrisons WHERE territory_id=? AND owner_country=? ORDER BY quantity DESC").all(city.territory_id,occupation.occupier_country);
          for(const row of garrisonRows){
            if(remainingLosses<=0)break;
            const losses=Math.min(row.quantity,remainingLosses);
            const left=row.quantity-losses;
            if(left>0)db.prepare("UPDATE garrisons SET quantity=? WHERE id=?").run(left,row.id);
            else db.prepare("DELETE FROM garrisons WHERE id=?").run(row.id);
            remainingLosses-=losses;
          }
          if(uprising.recaptured){
            db.prepare("UPDATE territory_control SET previous_owner=owner_country,owner_country=?,updated_at=? WHERE territory_id=? AND owner_country=?")
              .run(occupation.former_country,timestamp,city.territory_id,occupation.occupier_country);
            db.prepare("UPDATE cities SET country_code=?,prosperity=MAX(0,prosperity-10) WHERE id=? AND country_code=?")
              .run(occupation.former_country,city.id,occupation.occupier_country);
            db.prepare("UPDATE buildings SET country_code=?,durability=MAX(10,durability-15) WHERE territory_id=? AND country_code=?")
              .run(occupation.former_country,city.territory_id,occupation.occupier_country);
            db.prepare("DELETE FROM garrisons WHERE territory_id=? AND owner_country=?").run(city.territory_id,occupation.occupier_country);
            db.prepare("DELETE FROM city_occupations WHERE city_id=?").run(city.id);
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES('city.resistance_uprising',?,?)")
              .run(JSON.stringify({cityId:city.id,cityName:city.name,territoryId:city.territory_id,formerCountry:occupation.former_country,occupierCountry:occupation.occupier_country,resistanceStrength:uprising.resistanceStrength,garrisonLosses:uprising.garrisonLosses}),timestamp);
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES('territory.reconquered',?,?)")
              .run(JSON.stringify({territoryId:city.territory_id,cityId:city.id,cityName:city.name,from:occupation.occupier_country,to:occupation.former_country,reason:"resistance_uprising"}),timestamp);
          }else{
            db.prepare("UPDATE city_occupations SET unrest=?,last_tick_at=? WHERE city_id=?").run(uprising.remainingUnrest,timestamp,city.id);
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES('city.resistance_suppressed',?,?)")
              .run(JSON.stringify({cityId:city.id,cityName:city.name,territoryId:city.territory_id,occupierCountry:occupation.occupier_country,unrest:uprising.remainingUnrest,garrisonLosses:uprising.garrisonLosses,resistanceStrength:uprising.resistanceStrength}),timestamp);
          }
        }
      }
    }
  }
  const cities=db.prepare("SELECT * FROM cities").all();
  for(const city of cities){
    const hours=Math.max(0,Math.floor((timestamp-city.last_growth_at)/3_600_000));
    if(!hours)continue;
    const owner=db.prepare("SELECT * FROM territory_control WHERE territory_id=?").get(city.territory_id);
    if(!owner||owner.owner_country!==city.country_code){
      db.prepare("UPDATE cities SET prosperity=MAX(0,prosperity-?) WHERE id=?").run(hours,city.id);
      db.prepare("UPDATE cities SET last_growth_at=? WHERE id=?").run(city.last_growth_at+hours*3_600_000,city.id);
      continue;
    }
    const economy=db.prepare("SELECT food FROM country_economy WHERE country_code=?").get(city.country_code);
    const population=db.prepare("SELECT population,happiness FROM country_population WHERE country_code=?").get(city.country_code);
    const housing=db.prepare("SELECT COALESCE(SUM(CASE building_type WHEN 'house' THEN 2500 WHEN 'town_center' THEN 10000 ELSE 0 END),0) AS capacity FROM construction WHERE country_code=? AND completed=1").get(city.country_code).capacity;
    const fed=(economy?.food||0)>Math.ceil((population?.population||0)/1000)*3*hours;
    const occupation=db.prepare("SELECT unrest FROM city_occupations WHERE city_id=? AND occupier_country=?").get(city.id,city.country_code);
    const occupationFactor=occupation?calculateOccupationGrowthFactor(occupation.unrest):1;
    const rate=fed?Math.max(1,Math.floor(city.population*(0.003+(city.prosperity/10000))*occupationFactor)):0;
    const growth=Math.min(rate*hours,Math.max(0,5000+housing-city.population));
    const nextPopulation=city.population+growth;
    const nextLevel=nextPopulation>=100000?5:nextPopulation>=25000?4:nextPopulation>=5000?3:nextPopulation>=1500?2:1;
    db.prepare("UPDATE cities SET population=?,level=?,prosperity=MAX(0,MIN(100,prosperity+?)),last_growth_at=? WHERE id=?")
      .run(nextPopulation,nextLevel,fed?Math.min(2,hours):-Math.min(5,hours),city.last_growth_at+hours*3_600_000,city.id);
    if(nextLevel>city.level)db.prepare("INSERT INTO events(type,payload,created_at) VALUES('city.level_up',?,?)")
      .run(JSON.stringify({cityId:city.id,name:city.name,level:nextLevel,population:nextPopulation}),timestamp);
  }

  const activeRoads=db.prepare("SELECT * FROM roads WHERE completed=1").all();
  for(const road of activeRoads){
    const hours=Math.max(0,Math.floor((timestamp-road.last_income_at)/3_600_000));
    if(!hours)continue;
    const fromCity=db.prepare("SELECT * FROM cities WHERE id=?").get(road.from_city_id);
    const toCity=db.prepare("SELECT * FROM cities WHERE id=?").get(road.to_city_id);
    if(!fromCity||!toCity||fromCity.country_code!==road.country_code||toCity.country_code!==road.country_code){
      db.prepare("UPDATE roads SET last_income_at=? WHERE id=?").run(timestamp,road.id);continue;
    }
    const fromOwner=db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(fromCity.territory_id);
    const toOwner=db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(toCity.territory_id);
    if(fromOwner?.owner_country!==road.country_code||toOwner?.owner_country!==road.country_code){
      db.prepare("UPDATE roads SET last_income_at=? WHERE id=?").run(timestamp,road.id);continue;
    }
    const income=Math.max(1,Math.floor(Math.min(fromCity.population,toCity.population)/1000))*hours;
    ensureEconomy(road.country_code);
    db.prepare("UPDATE country_economy SET gold=gold+? WHERE country_code=?").run(income,road.country_code);
    db.prepare("UPDATE cities SET prosperity=MIN(100,prosperity+?) WHERE id IN (?,?)").run(Math.min(2,hours),fromCity.id,toCity.id);
    db.prepare("UPDATE roads SET last_income_at=? WHERE id=?").run(road.last_income_at+hours*3_600_000,road.id);
  }
  return getSnapshot();
}

function refreshIntelligenceReports(units, fleetPositions, players, now = Date.now()) {
  const upsert = db.prepare(`
    INSERT INTO intelligence_reports(
      country_code,target_type,target_id,observed_country,unit_type,quantity,x,y,
      first_seen_at,last_seen_at,expires_at
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(country_code,target_type,target_id) DO UPDATE SET
      observed_country=excluded.observed_country,
      unit_type=excluded.unit_type,
      quantity=excluded.quantity,
      x=excluded.x,
      y=excluded.y,
      last_seen_at=excluded.last_seen_at,
      expires_at=excluded.expires_at
  `);
  const reports = players.flatMap(player =>
    collectIntelligenceReports(player.country_code, units, fleetPositions, now)
  );
  const transaction = db.transaction(() => {
    for (const report of reports) {
      upsert.run(
        report.country_code, report.target_type, report.target_id,
        report.observed_country, report.unit_type, report.quantity,
        report.x, report.y, now, now, now + 30 * 60 * 1000
      );
    }
    db.prepare("DELETE FROM intelligence_reports WHERE expires_at<=?").run(now);
  });
  transaction();
  return db.prepare("SELECT * FROM intelligence_reports WHERE expires_at>? ORDER BY last_seen_at DESC LIMIT 500").all(now);
}

function getSnapshot() {
  const world = db.prepare("SELECT food,wood,stone,gold,last_tick_at FROM world WHERE world_id=1").get();
  const players = db.prepare("SELECT player_id,country_code,created_at FROM players ORDER BY created_at").all();
  const aiPlayers = db.prepare("SELECT country_code,personality FROM ai_countries ORDER BY country_code").all();
  const builds = db.prepare("SELECT id,country_code,building_type,territory_id,started_at,completes_at,completed FROM construction ORDER BY started_at").all().map(project=>{
    const durationMs=Math.max(1000,(BUILDINGS[project.building_type]?.duration||60)*1000);
    const remaining=Math.max(0,project.completes_at-Date.now());
    return {...project,progress:project.completed?1:Math.max(0,Math.min(1,1-remaining/durationMs))};
  });
  const economies=db.prepare("SELECT * FROM country_economy ORDER BY country_code").all();
  const militarySupply=db.prepare("SELECT country_code,last_tick_at,supplied FROM military_supply ORDER BY country_code").all();
  const populations=db.prepare("SELECT * FROM country_population ORDER BY country_code").all();
  const units=db.prepare("SELECT unit_groups.*,military_formation_members.formation_id,military_formations.name AS formation_name,military_formations.formation_type,military_division_members.division_id,military_divisions.name AS division_name,military_army_members.army_id,military_armies.name AS army_name FROM unit_groups LEFT JOIN military_formation_members ON military_formation_members.group_id=unit_groups.id LEFT JOIN military_formations ON military_formations.id=military_formation_members.formation_id LEFT JOIN military_division_members ON military_division_members.formation_id=military_formations.id LEFT JOIN military_divisions ON military_divisions.id=military_division_members.division_id LEFT JOIN military_army_members ON military_army_members.division_id=military_division_members.division_id LEFT JOIN military_armies ON military_armies.id=military_army_members.army_id ORDER BY unit_groups.created_at").all();
  const formations=db.prepare("SELECT f.*,COUNT(DISTINCT m.group_id) AS member_count,COALESCE(SUM(u.quantity),0) AS total_soldiers,AVG(u.x) AS center_x,AVG(u.y) AS center_y,dm.division_id,d.name AS division_name FROM military_formations f LEFT JOIN military_formation_members m ON m.formation_id=f.id LEFT JOIN unit_groups u ON u.id=m.group_id LEFT JOIN military_division_members dm ON dm.formation_id=f.id LEFT JOIN military_divisions d ON d.id=dm.division_id GROUP BY f.id ORDER BY f.created_at").all();
  const divisions=db.prepare("SELECT d.*,COUNT(m.formation_id) AS formation_count,COALESCE(SUM(f.member_count),0) AS group_count,COALESCE(SUM(f.total_soldiers),0) AS total_soldiers,AVG(f.center_x) AS center_x,AVG(f.center_y) AS center_y,am.army_id,a.name AS army_name FROM military_divisions d LEFT JOIN military_division_members m ON m.division_id=d.id LEFT JOIN (SELECT fm.formation_id,COUNT(ug.id) AS member_count,SUM(ug.quantity) AS total_soldiers,AVG(ug.x) AS center_x,AVG(ug.y) AS center_y FROM military_formation_members fm JOIN unit_groups ug ON ug.id=fm.group_id GROUP BY fm.formation_id) f ON f.formation_id=m.formation_id LEFT JOIN military_army_members am ON am.division_id=d.id LEFT JOIN military_armies a ON a.id=am.army_id GROUP BY d.id ORDER BY d.created_at").all();
  const armies=db.prepare("SELECT a.*,COUNT(am.division_id) AS division_count,COALESCE(SUM(d.formation_count),0) AS formation_count,COALESCE(SUM(d.group_count),0) AS group_count,COALESCE(SUM(d.total_soldiers),0) AS total_soldiers,AVG(d.center_x) AS center_x,AVG(d.center_y) AS center_y FROM military_armies a LEFT JOIN military_army_members am ON am.army_id=a.id LEFT JOIN (SELECT d.id,COUNT(dm.formation_id) AS formation_count,COALESCE(SUM(f.member_count),0) AS group_count,COALESCE(SUM(f.total_soldiers),0) AS total_soldiers,AVG(f.center_x) AS center_x,AVG(f.center_y) AS center_y FROM military_divisions d LEFT JOIN military_division_members dm ON dm.division_id=d.id LEFT JOIN (SELECT fm.formation_id,COUNT(ug.id) AS member_count,SUM(ug.quantity) AS total_soldiers,AVG(ug.x) AS center_x,AVG(ug.y) AS center_y FROM military_formation_members fm JOIN unit_groups ug ON ug.id=fm.group_id GROUP BY fm.formation_id) f ON f.formation_id=dm.formation_id GROUP BY d.id) d ON d.id=am.division_id GROUP BY a.id ORDER BY a.created_at").all();
  const armyGenerals=db.prepare("SELECT * FROM military_army_generals ORDER BY created_at").all();
  const frontAssignments=db.prepare("SELECT * FROM military_front_assignments ORDER BY created_at").all();

  const divisionGenerals=db.prepare("SELECT * FROM military_division_generals ORDER BY created_at").all();
  const recruitment=db.prepare("SELECT * FROM recruitment ORDER BY started_at").all();
  const research=db.prepare("SELECT * FROM country_research ORDER BY started_at").all();
  const orders=db.prepare("SELECT * FROM unit_orders WHERE status='moving' ORDER BY issued_at").all();
  const workerOrders=db.prepare("SELECT * FROM worker_orders WHERE status='gathering' ORDER BY assigned_at").all();
  const constructionWorkers=db.prepare("SELECT * FROM construction_workers WHERE status='working' ORDER BY assigned_at").all();
  const battles=db.prepare("SELECT * FROM battles ORDER BY started_at DESC LIMIT 100").all();
  const battleSpecialOrders=db.prepare("SELECT group_id,battle_id,country_code,ability,updated_at FROM battle_special_orders").all();
  const battleAssaultOrders=db.prepare("SELECT group_id,battle_id,country_code,method,progress,updated_at FROM battle_assault_orders").all();
  const battleCityEntries=db.prepare("SELECT battle_id,attacker_country,method,progress,status,updated_at FROM battle_city_entries").all();
  const battleUrbanPositions=db.prepare("SELECT battle_id,group_id,country_code,current_node,target_node,path_json,path_progress,updated_at FROM battle_urban_positions").all();
  const battleUrbanDistricts=db.prepare("SELECT battle_id,district_id,control_country,claimant_country,progress,contested,updated_at FROM battle_urban_districts").all();
  const battleUrbanBuildings=db.prepare("SELECT b.id AS building_id,battle.id AS battle_id,b.country_code,b.building_type,b.durability,b.level,b.territory_id FROM battles battle JOIN battle_city_entries entry ON entry.battle_id=battle.id AND entry.status IN ('crossing','inside_city') JOIN buildings b ON b.territory_id=battle.territory_id AND b.country_code IN (battle.attacker_country,battle.defender_country) WHERE battle.status='active' ORDER BY b.created_at,b.id").all();
  const battleUrbanBuildingOrders=db.prepare("SELECT battle_id,building_id,group_id,country_code,action,updated_at FROM battle_urban_building_orders").all();
  const battleUrbanBuildingGarrisons=db.prepare("SELECT battle_id,building_id,garrison_id,country_code,unit_type,quantity,updated_at FROM battle_urban_building_garrisons").all();
  const relations=db.prepare("SELECT * FROM diplomacy WHERE status IN ('active','pending') ORDER BY created_at DESC").all();

  const tradeOffers=db.prepare("SELECT * FROM trades ORDER BY created_at DESC LIMIT 100").all();
  const territories=db.prepare("SELECT * FROM territory_control ORDER BY territory_id").all();
  const militaryOperations=db.prepare("SELECT * FROM military_operations ORDER BY created_at DESC").all().map(operation=>{
    const territory=territories.find(item=>item.territory_id===operation.target_territory_id);
    const achieved=territory&&territory.owner_country===operation.country_code;
    let status=operation.status,progress=Number(operation.progress)||0;
    if(achieved&&status==='in_progress'){
      status='completed';progress=100;
      db.prepare("UPDATE military_operations SET status='completed',progress=100,completed_at=? WHERE id=? AND status='in_progress'").run(Date.now(),operation.id);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.operation_completed',?,?)").run(JSON.stringify({operationId:operation.id,armyId:operation.army_id,countryCode:operation.country_code,targetTerritoryId:operation.target_territory_id}),Date.now());
    } else if(status==='in_progress'){
      const stillAtWar=db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) LIMIT 1").get(operation.country_code,operation.target_country,operation.target_country,operation.country_code);
      const groups=db.prepare("SELECT DISTINCT u.id,u.x,u.y FROM military_army_members am JOIN military_division_members dm ON dm.division_id=am.division_id JOIN military_formation_members fm ON fm.formation_id=dm.formation_id JOIN unit_groups u ON u.id=fm.group_id WHERE am.army_id=? AND u.country_code=? AND u.quantity>0").all(operation.army_id,operation.country_code);
      if(!stillAtWar||territory?.owner_country!==operation.target_country||groups.length<2){
        status='failed';
        db.prepare("UPDATE military_operations SET status='failed' WHERE id=? AND status='in_progress'").run(operation.id);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.operation_failed',?,?)").run(JSON.stringify({operationId:operation.id,armyId:operation.army_id,countryCode:operation.country_code,reason:!stillAtWar?'war_ended':territory?.owner_country!==operation.target_country?'target_changed_hands':'army_unavailable'}),Date.now());
      } else {
        const orders=db.prepare("SELECT group_id,status,path_json,path_progress FROM unit_orders WHERE group_id IN (SELECT u.id FROM military_army_members am JOIN military_division_members dm ON dm.division_id=am.division_id JOIN military_formation_members fm ON fm.formation_id=dm.formation_id JOIN unit_groups u ON u.id=fm.group_id WHERE am.army_id=? AND u.country_code=?)").all(operation.army_id,operation.country_code);
        const byGroup=new Map(orders.map(order=>[order.group_id,order]));
        const ratios=groups.map(group=>{
          const order=byGroup.get(group.id);
          if(!order)return 0;
          if(order.status==='arrived')return 1;
          if(order.status!=='moving')return 0;
          let route=[];try{route=JSON.parse(order.path_json||'[]')}catch{}
          const total=route.length>1?landRouter.routeCost(route):0;
          return total>0?Math.max(0,Math.min(1,(Number(order.path_progress)||0)/total)):0;
        });
        progress=Math.round(ratios.reduce((sum,value)=>sum+value,0)/ratios.length*100);
        if(progress!==operation.progress)db.prepare("UPDATE military_operations SET progress=? WHERE id=? AND status='in_progress'").run(progress,operation.id);
      }
    }
    return {...operation,status,progress};
  });
  const warGoals = db.prepare("SELECT * FROM war_goals WHERE status!='cancelled' ORDER BY created_at DESC").all().map(goal => {
    const result = calculateWarGoalProgress(goal, { territories, units });
    if (goal.status === "active" && result.status === "achieved") {
      const achievedAt = Date.now();
      db.prepare("UPDATE war_goals SET progress=100,status='achieved',achieved_at=? WHERE id=? AND status='active'").run(achievedAt, goal.id);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('war_goal.achieved',?,?)")
        .run(JSON.stringify({goalId:goal.id,countryCode:goal.country_code,targetCountry:goal.target_country,goalType:goal.goal_type}), achievedAt);
    } else if (goal.status === "active" && result.progress !== goal.progress) {
      db.prepare("UPDATE war_goals SET progress=? WHERE id=? AND status='active'").run(result.progress, goal.id);
    }
    return { ...goal, progress: result.progress, status: result.status === "achieved" ? "achieved" : goal.status, remaining_enemy_units: result.remaining_enemy_units };
  });
  const garrisons=db.prepare("SELECT * FROM garrisons ORDER BY territory_id,unit_type").all();
  const structures=db.prepare("SELECT * FROM buildings ORDER BY territory_id,created_at").all();
  const cities=db.prepare("SELECT cities.*,CASE WHEN cities.id=(SELECT c2.id FROM cities c2 WHERE c2.country_code=cities.country_code ORDER BY c2.founded_at ASC,c2.id ASC LIMIT 1) THEN 1 ELSE 0 END AS is_capital,COALESCE(occupation.unrest,0) AS occupation_unrest,COALESCE(occupation.autonomy_status,'integrating') AS autonomy_status FROM cities LEFT JOIN city_occupations occupation ON occupation.city_id=cities.id AND occupation.occupier_country=cities.country_code ORDER BY population DESC").all();
  const roads=db.prepare("SELECT * FROM roads ORDER BY started_at").all();
  const shipments=db.prepare("SELECT * FROM shipments ORDER BY dispatched_at DESC LIMIT 100").all();
  const militaryConvoys=db.prepare("SELECT id,country_code,origin_city_id,destination_territory_id,amount,cargo_type,start_x,start_y,end_x,end_y,dispatched_at,arrives_at,status,resolved_at,escort_group_id FROM military_convoys ORDER BY dispatched_at DESC LIMIT 100").all();
  const territorySupply=db.prepare("SELECT territory_id,country_code,food,ammunition,fuel,updated_at FROM territory_supply ORDER BY territory_id").all();
  const airWings=db.prepare("SELECT * FROM air_wings ORDER BY created_at DESC").all();
  const airOrders=db.prepare("SELECT * FROM air_orders WHERE status='active' ORDER BY started_at").all();
  const fleets=db.prepare("SELECT * FROM naval_fleets ORDER BY created_at DESC").all();
  const fleetPositions=fleets.map(fleet=>({fleetId:fleet.id,countryCode:fleet.country_code,shipType:fleet.ship_type,quantity:fleet.quantity,...(fleetPosition(fleet)||{})}));
  const intelligenceReports = refreshIntelligenceReports(units, fleetPositions, players);
  const navalOrders=db.prepare("SELECT * FROM naval_orders WHERE status='sailing' ORDER BY started_at").all();
  const navalBattles=db.prepare("SELECT * FROM naval_battles ORDER BY started_at DESC LIMIT 50").all();
  const navalBattleOrders=db.prepare("SELECT * FROM naval_battle_orders").all();
  const seaEncounters=db.prepare("SELECT * FROM sea_encounters ORDER BY started_at DESC LIMIT 50").all();
  const generals=db.prepare("SELECT * FROM military_generals ORDER BY created_at").all();
  return { world, players, aiPlayers, construction: builds, constructionWorkers, economies, militarySupply, populations, units, formations, generals, divisions, divisionGenerals, armies, armyGenerals, militaryOperations, frontAssignments, recruitment, research, technologyTree: TECH_TREE, orders, workerOrders, battles, battleSpecialOrders, battleAssaultOrders, battleCityEntries, battleUrbanPositions,battleUrbanDistricts,battleUrbanBuildings,battleUrbanBuildingOrders,battleUrbanBuildingGarrisons, navalOrders, navalBattles, navalBattleOrders, seaEncounters, fleetPositions, airWings, airOrders, intelligenceReports, relations, warGoals, tradeOffers, territories, garrisons, structures, cities, roads, shipments, militaryConvoys, territorySupply, fleets, buildings: BUILDINGS, unitTypes: UNITS, serverTime: Date.now() };
}

function json(res, status, value) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(value));
}

function authenticatedPlayerId(req) {
  const header = String(req.headers.authorization || "");
  const match = header.match(/^Bearer ([A-Za-z0-9_-]{40,100})$/);
  if (!match) return null;
  const tokenHash = crypto.createHash("sha256").update(match[1]).digest("hex");
  const session = db.prepare("SELECT player_id,expires_at,revoked_at FROM auth_sessions WHERE token_hash=?").get(tokenHash);
  if (!session || session.revoked_at || session.expires_at <= Date.now()) return null;
  return session.player_id;
}

function issueSession(playerId) {
  const token = crypto.randomBytes(32).toString("base64url");
  const now = Date.now();
  db.prepare("DELETE FROM auth_sessions WHERE expires_at<=? OR revoked_at IS NOT NULL").run(now);
  db.prepare("INSERT INTO auth_sessions(token_hash,player_id,created_at,expires_at) VALUES(?,?,?,?)")
    .run(crypto.createHash("sha256").update(token).digest("hex"), playerId, now, now + 30 * 24 * 60 * 60 * 1000);
  return { token, expiresAt: now + 30 * 24 * 60 * 60 * 1000 };
}

function revokeRequestSession(req) {
  const match = String(req.headers.authorization || "").match(/^Bearer ([A-Za-z0-9_-]{40,100})$/);
  if (!match) return false;
  const tokenHash = crypto.createHash("sha256").update(match[1]).digest("hex");
  return db.prepare("UPDATE auth_sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL").run(Date.now(), tokenHash).changes === 1;
}
const authAttempts = new Map();
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 12;
const AUTH_MAX_TRACKED_IPS = 5000;
let authCleanupCounter = 0;
function authRateLimited(req) {
  const key = req.socket.remoteAddress || "unknown";
  const now = Date.now();
  const recent = (authAttempts.get(key) || []).filter(time => now - time < AUTH_WINDOW_MS);
  if (recent.length >= AUTH_MAX_ATTEMPTS) {
    authAttempts.set(key, recent);
    return true;
  }
  recent.push(now);
  authAttempts.set(key, recent);

  // Keep the in-memory limiter bounded when many distinct addresses connect.
  authCleanupCounter += 1;
  if (authCleanupCounter >= 256 || authAttempts.size > AUTH_MAX_TRACKED_IPS) {
    authCleanupCounter = 0;
    for (const [ip, attempts] of authAttempts) {
      const active = attempts.filter(time => now - time < AUTH_WINDOW_MS);
      if (active.length) authAttempts.set(ip, active);
      else authAttempts.delete(ip);
    }
    while (authAttempts.size > AUTH_MAX_TRACKED_IPS) {
      const oldestIp = authAttempts.keys().next().value;
      authAttempts.delete(oldestIp);
    }
  }
  return false;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (req.method === "GET" && url.pathname === "/api/health") {
    return json(res, 200, { ok: true, service: "imperion-dev-server", mode: "local-development" });
  }
  if (req.method === "GET" && url.pathname === "/api/events") {
    const afterId = Number(url.searchParams.get("afterId") || 0);
    const requestedLimit = Number(url.searchParams.get("limit") || 100);
    const eventType = url.searchParams.get("type");
    if (!Number.isSafeInteger(afterId) || afterId < 0 ||
        !Number.isSafeInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 200 ||
        (eventType !== null && !/^[a-z0-9._-]{1,80}$/i.test(eventType))) {
      return json(res, 400, { error: "Curseur, type ou limite d'événements invalide." });
    }
    const query = eventType
      ? db.prepare("SELECT id,type,payload,created_at FROM events WHERE id>? AND type=? ORDER BY id ASC LIMIT ?").all(afterId,eventType,requestedLimit)
      : db.prepare("SELECT id,type,payload,created_at FROM events WHERE id>? ORDER BY id ASC LIMIT ?").all(afterId,requestedLimit);
    const events = query.map(event => ({
        ...event,
        payload: JSON.parse(event.payload)
      }));
    return json(res, 200, {
      events,
      nextAfterId: events.length ? events[events.length - 1].id : afterId,
      hasMore: events.length === requestedLimit
    });
  }
  if (req.method === "GET" && url.pathname === "/api/map/territories") {
    try {
      const ownership = db.prepare("SELECT territory_id,owner_country FROM territory_control").all();
      return json(res, 200, buildTerritoryMap(provinceGeo, ownership));
    } catch (error) {
      return json(res, 500, { error: "Impossible de charger les territoires.", detail: error.message });
    }
  }
  if (req.method === "GET" && url.pathname === "/api/map/cities") {
    try {
      if (!cachedCityMap) {
        const source = JSON.parse(fs.readFileSync(path.join(ROOT, "data/populated-places-110m.geojson"), "utf8"));
        cachedCityMap = buildCityMap(source);
      }
      return json(res, 200, cachedCityMap);
    } catch (error) {
      return json(res, 500, { error: "Impossible de charger les villes géographiques.", detail: error.message });
    }
  }
  if (req.method === "GET" && url.pathname === "/api/map/countries") {
    try {
      if (!cachedCountryMap) {
        const source = JSON.parse(fs.readFileSync(path.join(ROOT, "data/countries-110m.geojson"), "utf8"));
        cachedCountryMap = buildCountryMap(source);
      }
      return json(res, 200, cachedCountryMap);
    } catch (error) {
      return json(res, 500, { error: "Impossible de charger la carte géographique.", detail: error.message });
    }
  }
  if (req.method === "GET" && url.pathname === "/api/world") {
    const snapshot = advanceWorld();
    const playerId = authenticatedPlayerId(req);
    const country = playerId
      ? db.prepare("SELECT country_code FROM players WHERE player_id=?").get(playerId)
      : null;
    return json(res, 200, country
      ? filterWorldSnapshotForPlayer(snapshot, country.country_code)
      : createPublicWorldSnapshot(snapshot));
  }
  if (req.method === "POST" && url.pathname === "/api/auth/register") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        if (authRateLimited(req)) return json(res, 429, { error: "Trop de tentatives. Réessayez dans 15 minutes." });
        const input = JSON.parse(body || "{}");
        const playerId = authenticatedPlayerId(req);
        const email = String(input.email || "").trim().toLowerCase();
        const password = String(input.password || "");
        if (!playerId) return json(res, 401, { error: "Session invité invalide. Rechargez la page." });
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return json(res, 400, { error: "Adresse e-mail invalide." });
        if (password.length < 10 || password.length > 200) return json(res, 400, { error: "Le mot de passe doit contenir entre 10 et 200 caractères." });
        const salt = crypto.randomBytes(16);
        const passwordHash = crypto.scryptSync(password, salt, 64);
        try {
          db.prepare("INSERT INTO auth_accounts(email,player_id,password_salt,password_hash,created_at) VALUES(?,?,?,?,?)")
            .run(email, playerId, salt.toString("hex"), passwordHash.toString("hex"), Date.now());
        } catch (error) {
          if (String(error.code).includes("CONSTRAINT")) return json(res, 409, { error: "Cette adresse e-mail possède déjà un compte." });
          throw error;
        }
        const currentToken = String(req.headers.authorization || "").match(/^Bearer ([A-Za-z0-9_-]{40,100})$/)?.[1];
        const currentHash = currentToken ? crypto.createHash("sha256").update(currentToken).digest("hex") : "";
        db.prepare("UPDATE auth_sessions SET revoked_at=? WHERE player_id=? AND token_hash<>? AND revoked_at IS NULL")
          .run(Date.now(), playerId, currentHash);
        return json(res, 201, { ok: true, email, message: "Compte créé et lié à votre progression actuelle." });
      } catch (error) { return json(res, 400, { error: error.message || "Invalid JSON" }); }
    });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/auth/session") {
    const playerId = authenticatedPlayerId(req);
    if (!playerId) return json(res, 401, { error: "Session expirée ou invalide." });
    const player = db.prepare("SELECT country_code FROM players WHERE player_id=?").get(playerId);
    const account = db.prepare("SELECT email FROM auth_accounts WHERE player_id=?").get(playerId);
    return json(res, 200, {
      ok: true,
      playerId,
      claimedCountryCode: player ? player.country_code : null,
      email: account ? account.email : null
    });
  }
  if (req.method === "POST" && url.pathname === "/api/auth/logout") {
    const playerId = authenticatedPlayerId(req);
    if (!playerId || !revokeRequestSession(req))
      return json(res, 401, { error: "Session invalide ou déjà fermée." });

    for (const client of playerWss.clients) {
      if (client.playerId === playerId && client.readyState === WebSocket.OPEN)
        client.close(4001, "Session revoked");
    }
    return json(res, 200, { ok: true });
  }
  if (req.method === "POST" && url.pathname === "/api/auth/login") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        if (authRateLimited(req)) return json(res, 429, { error: "Trop de tentatives. Réessayez dans 15 minutes." });
        const input = JSON.parse(body || "{}");
        const email = String(input.email || "").trim().toLowerCase();
        const password = String(input.password || "");
        const account = db.prepare("SELECT * FROM auth_accounts WHERE email=? COLLATE NOCASE").get(email);
        const salt = account ? Buffer.from(account.password_salt, "hex") : Buffer.alloc(16);
        const expected = account ? Buffer.from(account.password_hash, "hex") : Buffer.alloc(64);
        const actual = crypto.scryptSync(password.slice(0, 200), salt, 64);
        if (!account || !crypto.timingSafeEqual(actual, expected)) return json(res, 401, { error: "E-mail ou mot de passe incorrect." });
        const session = issueSession(account.player_id);
        const player = db.prepare("SELECT country_code FROM players WHERE player_id=?").get(account.player_id);
        return json(res, 200, { ok: true, email: account.email, playerId: account.player_id, claimedCountryCode: player ? player.country_code : null, ...session });
      } catch (error) { return json(res, 400, { error: error.message || "Invalid JSON" }); }
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/auth/guest") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        if (authRateLimited(req)) return json(res, 429, { error: "Trop de tentatives. Réessayez dans 15 minutes." });
        const input = JSON.parse(body || "{}");
        const playerId = typeof input.playerId === "string" ? input.playerId : "";
        if (!/^guest-[a-f0-9-]{36}$/i.test(playerId)) return json(res, 400, { error: "Identifiant de session invalide" });
        if (db.prepare("SELECT 1 FROM players WHERE player_id=?").get(playerId) ||
            db.prepare("SELECT 1 FROM auth_accounts WHERE player_id=?").get(playerId)) {
          return json(res, 409, { error: "Cette progression nécessite une connexion au compte associé." });
        }
        return json(res, 201, { ok: true, ...issueSession(playerId) });
      } catch (error) { return json(res, 400, { error: error.message || "Invalid JSON" }); }
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/war-goals") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input = JSON.parse(body || "{}");
        const playerId = authenticatedPlayerId(req);
        const owner = playerId ? db.prepare("SELECT country_code FROM players WHERE player_id=?").get(playerId) : null;
        const targetCountry = String(input.targetCountry || "");
        const goalType = String(input.goalType || "");
        if (!owner || !countries.some(country => country.code === targetCountry) || targetCountry === owner.country_code)
          return json(res,403,{error:"Pays cible ou session invalide."});
        const atWar = db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) LIMIT 1")
          .get(owner.country_code,targetCountry,targetCountry,owner.country_code);
        if (!atWar) return json(res,409,{error:"Un objectif ne peut être fixé qu'après le début d'une guerre active."});
        if (!["capture_territory","eliminate_army"].includes(goalType))
          return json(res,400,{error:"Type d'objectif invalide."});
        let targetTerritoryId = null;
        let baselineQuantity = 0;
        if (goalType === "capture_territory") {
          targetTerritoryId = String(input.targetTerritoryId || "");
          const territory = db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(targetTerritoryId);
          if (!territory || territory.owner_country !== targetCountry)
            return json(res,400,{error:"Le territoire choisi doit actuellement appartenir au pays ennemi."});
        } else {
          baselineQuantity = db.prepare("SELECT COALESCE(SUM(quantity),0) AS total FROM unit_groups WHERE country_code=?").get(targetCountry).total;
          if (baselineQuantity <= 0)
            return json(res,409,{error:"Le pays cible ne possède plus d'armée de campagne à éliminer."});
        }
        const activeCount = db.prepare("SELECT COUNT(*) AS total FROM war_goals WHERE country_code=? AND target_country=? AND status='active'").get(owner.country_code,targetCountry).total;
        if (activeCount >= 3) return json(res,409,{error:"Trois objectifs de guerre actifs maximum par adversaire."});
        const id=crypto.randomUUID(), now=Date.now();
        db.prepare("INSERT INTO war_goals(id,country_code,target_country,goal_type,target_territory_id,baseline_quantity,created_at) VALUES(?,?,?,?,?,?,?)")
          .run(id,owner.country_code,targetCountry,goalType,targetTerritoryId,baselineQuantity,now);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('war_goal.created',?,?)")
          .run(JSON.stringify({goalId:id,countryCode:owner.country_code,targetCountry,goalType,targetTerritoryId}),now);
        const snapshot=advanceWorld();
        broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,goalId:id,snapshot});
      } catch(error) {
        return json(res,400,{error:error.message || "Objectif invalide."});
      }
    });
    return;
  }

  if (req.method === "DELETE" && url.pathname.startsWith("/api/war-goals/")) {
    const playerId = authenticatedPlayerId(req);
    const owner = playerId ? db.prepare("SELECT country_code FROM players WHERE player_id=?").get(playerId) : null;
    const goalId = decodeURIComponent(url.pathname.slice("/api/war-goals/".length));
    if (!owner) return json(res,401,{error:"Session invalide."});
    if (!goalId || goalId.length > 100) return json(res,400,{error:"Identifiant d'objectif invalide."});
    const goal = db.prepare("SELECT * FROM war_goals WHERE id=?").get(goalId);
    if (!goal || goal.country_code !== owner.country_code)
      return json(res,404,{error:"Objectif introuvable."});
    if (goal.status !== "active")
      return json(res,409,{error:"Seul un objectif encore actif peut être annulé."});
    const now = Date.now();
    db.prepare("UPDATE war_goals SET status='cancelled' WHERE id=? AND country_code=? AND status='active'")
      .run(goalId,owner.country_code);
    db.prepare("INSERT INTO events(type,payload,created_at) VALUES('war_goal.cancelled',?,?)")
      .run(JSON.stringify({goalId,countryCode:owner.country_code,targetCountry:goal.target_country}),now);
    const snapshot=advanceWorld();
    broadcast({type:"world:update",snapshot});
    return json(res,200,{ok:true,cancelled:true,snapshot});
  }
  if (req.method === "POST" && url.pathname === "/api/diplomacy") {
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const target=String(input.targetCountry||"");
        const allowed=["alliance","non_aggression","war","peace","capitulation"];
        if(!owner||!countries.some(c=>c.code===target)||owner.country_code===target||!allowed.includes(input.relation))
          return json(res,400,{error:"Demande diplomatique invalide"});
        const reparationsGold = input.relation === "peace" ? Number(input.reparationsGold ?? 0) : 0;
        if (!Number.isInteger(reparationsGold) || reparationsGold < 0 || reparationsGold > 10000)
          return json(res,400,{error:"Les réparations doivent être un montant entier entre 0 et 10 000 pièces d'or."});
        const concessionTerritoryId = input.relation === "peace" ? String(input.concessionTerritoryId || "") : "";
        if (concessionTerritoryId) {
          if (concessionTerritoryId.length > 160) return json(res,400,{error:"Identifiant de territoire invalide."});
          const concession = db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(concessionTerritoryId);
          if (!concession || concession.owner_country !== target)
            return json(res,400,{error:"Le territoire proposé doit appartenir au pays destinataire."});
        }
        const ai=db.prepare("SELECT country_code FROM ai_countries WHERE country_code=?").get(target);
        const targetPlayer=db.prepare("SELECT player_id FROM players WHERE country_code=?").get(target);
        const id=crypto.randomUUID(),createdAt=Date.now();
        const activePeace = db.prepare("SELECT expires_at FROM diplomacy WHERE status='active' AND relation IN ('peace','capitulation') AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) AND (expires_at IS NULL OR expires_at>?) LIMIT 1")
          .get(owner.country_code,target,target,owner.country_code,createdAt);
        if(input.relation==="war" && activePeace)
          return json(res,409,{error:"Un traité de paix est encore en vigueur. La guerre ne peut pas reprendre avant son expiration."});
        const activeProtectorate = db.prepare("SELECT 1 FROM diplomacy WHERE relation='capitulation' AND status='active' AND from_country=? AND (expires_at IS NULL OR expires_at>?) LIMIT 1")
          .get(owner.country_code,createdAt);
        if(input.relation==="war" && activeProtectorate)
          return json(res,409,{error:"Votre pays est sous protectorat après capitulation et ne peut pas déclarer de guerre pour le moment."});
        if(input.relation==="capitulation" && activeProtectorate)
          return json(res,409,{error:"Votre pays est déjà sous protectorat."});
        if(!ai&&!targetPlayer)return json(res,409,{error:"Ce pays n'est actuellement contrôlé par aucun joueur ni aucune IA"});
        if(input.relation==="peace" || input.relation==="capitulation") {
          const activeWar = db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) LIMIT 1")
            .get(owner.country_code,target,target,owner.country_code);
          if(!activeWar) return json(res,409,{error:input.relation==="capitulation" ? "Une capitulation exige une guerre active." : "Une proposition de paix exige une guerre active."});
        }
        if(targetPlayer){
          db.prepare("INSERT INTO diplomacy(id,from_country,to_country,relation,status,created_at,reparations_gold,concession_territory_id) VALUES(?,?,?,?, 'pending',?,?,?)")
            .run(id,owner.country_code,target,input.relation,createdAt,reparationsGold,concessionTerritoryId||null);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.proposed',?,?)")
            .run(JSON.stringify({id,from:owner.country_code,to:target,relation:input.relation}),createdAt);
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,202,{ok:true,pending:true,proposalId:id,snapshot});
        }
        const aiProfile=db.prepare("SELECT personality FROM ai_countries WHERE country_code=?").get(target);
        const personality=aiProfile?.personality||"balanced";
        const atWarWithSender=Boolean(db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?))").get(owner.country_code,target,target,owner.country_code));

        const sharedEnemy=Boolean(db.prepare("SELECT 1 FROM diplomacy a JOIN diplomacy b ON a.status='active' AND b.status='active' AND a.relation='war' AND b.relation='war' AND ((a.from_country=? AND a.to_country=b.to_country) OR (a.to_country=? AND a.from_country=b.from_country) OR (a.from_country=? AND a.to_country=b.from_country) OR (a.to_country=? AND a.from_country=b.to_country)) WHERE (b.from_country=? OR b.to_country=?) LIMIT 1")
          .get(owner.country_code,owner.country_code,owner.country_code,owner.country_code,target,target));
        const requesterStrength = db.prepare("SELECT COALESCE(SUM(quantity * CASE unit_type WHEN 'tank' THEN 16 WHEN 'trebuchet' THEN 12 WHEN 'knight' THEN 10 WHEN 'siege' THEN 9 WHEN 'musket' THEN 8 WHEN 'cavalry' THEN 7 WHEN 'infantry' THEN 5 WHEN 'archer' THEN 4 WHEN 'scout' THEN 2 ELSE 1 END),0) AS total FROM unit_groups WHERE country_code=?").get(owner.country_code).total;
        const defenderStrength = db.prepare("SELECT COALESCE(SUM(quantity * CASE unit_type WHEN 'tank' THEN 16 WHEN 'trebuchet' THEN 12 WHEN 'knight' THEN 10 WHEN 'siege' THEN 9 WHEN 'musket' THEN 8 WHEN 'cavalry' THEN 7 WHEN 'infantry' THEN 5 WHEN 'archer' THEN 4 WHEN 'scout' THEN 2 ELSE 1 END),0) AS total FROM unit_groups WHERE country_code=?").get(target).total;
        const defenderGold = db.prepare("SELECT gold FROM country_economy WHERE country_code=?").get(target)?.gold ?? 0;
        const requesterTerritories = db.prepare("SELECT COUNT(*) AS total FROM territory_control WHERE owner_country=?").get(owner.country_code).total;
        const defenderTerritories = db.prepare("SELECT COUNT(*) AS total FROM territory_control WHERE owner_country=?").get(target).total;
        const accepted=input.relation==="war"||(
          input.relation==="non_aggression"&&!atWarWithSender&&personality!=="military"
        )||(
          input.relation==="alliance"&&!atWarWithSender&&(personality!=="military"||sharedEnemy)
        )||(
          input.relation==="peace"&&atWarWithSender&&reparationsGold<=defenderGold&&shouldAIGrantPeace({personality,requesterStrength,defenderStrength})
        )||(
          input.relation==="capitulation"&&atWarWithSender&&shouldAIGrantCapitulation({requesterStrength,defenderStrength,requesterTerritories,defenderTerritories})
        );
        if(!accepted){
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.ai_rejected',?,?)")
            .run(JSON.stringify({id,from:owner.country_code,to:target,relation:input.relation,personality}),createdAt);
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,409,{error:"Le gouvernement de "+target+" a refusé cette proposition diplomatique.",rejected:true,snapshot});
        }
        const settleAIProposal = db.transaction(() => {
          if (input.relation === "capitulation") {
            applyCapitulation(owner.country_code,target,createdAt,id);
            return true;
          }
          if (concessionTerritoryId) {
            const currentOwner = db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(concessionTerritoryId);
            if (!currentOwner || currentOwner.owner_country !== target) return false;
          }
          if (input.relation === "peace" && reparationsGold > 0) {
            const payer = db.prepare("SELECT gold FROM country_economy WHERE country_code=?").get(target);
            const receiver = db.prepare("SELECT 1 FROM country_economy WHERE country_code=?").get(owner.country_code);
            if (!payer || payer.gold < reparationsGold || !receiver) return false;
          }
          if (concessionTerritoryId) {
            const transfer = db.prepare("UPDATE territory_control SET previous_owner=owner_country,owner_country=?,updated_at=? WHERE territory_id=? AND owner_country=?")
              .run(owner.country_code,createdAt,concessionTerritoryId,target);
            if (transfer.changes !== 1) return false;
            db.prepare("UPDATE cities SET country_code=?,prosperity=MAX(0,prosperity-15) WHERE territory_id=? AND country_code=?")
              .run(owner.country_code,concessionTerritoryId,target);
            db.prepare("UPDATE buildings SET country_code=?,durability=MAX(10,durability-20) WHERE territory_id=? AND country_code=?")
              .run(owner.country_code,concessionTerritoryId,target);
            db.prepare("DELETE FROM garrisons WHERE territory_id=? AND owner_country=?").run(concessionTerritoryId,target);
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES('territory.ceded',?,?)")
              .run(JSON.stringify({territoryId:concessionTerritoryId,from:target,to:owner.country_code,peaceTreatyId:id}),createdAt);
          }
          if (input.relation === "peace" && reparationsGold > 0) {
            db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=?").run(reparationsGold,target);
            db.prepare("UPDATE country_economy SET gold=gold+? WHERE country_code=?").run(reparationsGold,owner.country_code);
          }
          db.prepare("UPDATE diplomacy SET status='ended' WHERE status='active' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?))")
            .run(owner.country_code,target,target,owner.country_code);
          const treatyExpiry = input.relation === "peace" ? peaceTreatyExpiry(createdAt) : null;
          db.prepare("INSERT INTO diplomacy(id,from_country,to_country,relation,status,created_at,expires_at,reparations_gold,concession_territory_id) VALUES(?,?,?,?, 'active',?,?,?,?)")
            .run(id,owner.country_code,target,input.relation,createdAt,treatyExpiry,reparationsGold,concessionTerritoryId||null);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.ai_accepted',?,?)")
            .run(JSON.stringify({id,from:owner.country_code,to:target,relation:input.relation,personality,reparationsGold}),createdAt);
          return true;
        });
        if (!settleAIProposal())
          return json(res,409,{error:input.relation==="capitulation" ? "La capitulation ne peut plus être appliquée à cet état du territoire." : "Le pays ciblé ne dispose plus de l'or demandé pour les réparations."});
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,relation:input.relation,acceptedByAI:true,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }
  if (req.method === "POST" && url.pathname === "/api/diplomacy/resolve") {
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        if(typeof input.proposalId!=="string"||typeof input.accept!=="boolean")return json(res,400,{error:"Décision diplomatique invalide"});
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,403,{error:"Joueur introuvable"});
        const proposal=db.prepare("SELECT * FROM diplomacy WHERE id=? AND status='pending'").get(input.proposalId);
        if(!proposal||proposal.to_country!==owner.country_code)return json(res,403,{error:"Proposition introuvable ou non destinée à votre pays"});
        let insufficientReparations = false;
        let invalidConcession = false;
        const resolve=db.transaction(()=>{
          const pending=db.prepare("SELECT id FROM diplomacy WHERE id=? AND status='pending'").get(proposal.id);
          if(!pending)return false;
          if(input.accept===true){
            if (proposal.relation === "capitulation") {
              applyCapitulation(proposal.from_country,proposal.to_country,Date.now(),proposal.id);
              return true;
            }
            if (proposal.relation === "peace" && proposal.concession_territory_id) {
              const currentOwner = db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(proposal.concession_territory_id);
              if (!currentOwner || currentOwner.owner_country !== proposal.to_country) {
                invalidConcession = true;
                return false;
              }
            }
            if (proposal.relation === "peace" && proposal.reparations_gold > 0) {
              const payer = db.prepare("SELECT gold FROM country_economy WHERE country_code=?").get(proposal.to_country);
              const receiver = db.prepare("SELECT 1 FROM country_economy WHERE country_code=?").get(proposal.from_country);
              if (!payer || payer.gold < proposal.reparations_gold || !receiver) {
                insufficientReparations = true;
                return false;
              }
            }
            if (proposal.relation === "peace" && proposal.concession_territory_id) {
              const transfer = db.prepare("UPDATE territory_control SET previous_owner=owner_country,owner_country=?,updated_at=? WHERE territory_id=? AND owner_country=?")
                .run(proposal.from_country,Date.now(),proposal.concession_territory_id,proposal.to_country);
              if (transfer.changes !== 1) {
                invalidConcession = true;
                return false;
              }
              db.prepare("UPDATE cities SET country_code=?,prosperity=MAX(0,prosperity-15) WHERE territory_id=? AND country_code=?")
                .run(proposal.from_country,proposal.concession_territory_id,proposal.to_country);
              db.prepare("UPDATE buildings SET country_code=?,durability=MAX(10,durability-20) WHERE territory_id=? AND country_code=?")
                .run(proposal.from_country,proposal.concession_territory_id,proposal.to_country);
              db.prepare("DELETE FROM garrisons WHERE territory_id=? AND owner_country=?")
                .run(proposal.concession_territory_id,proposal.to_country);
              db.prepare("INSERT INTO events(type,payload,created_at) VALUES('territory.ceded',?,?)")
                .run(JSON.stringify({territoryId:proposal.concession_territory_id,from:proposal.to_country,to:proposal.from_country,peaceTreatyId:proposal.id}),Date.now());
            }
            if (proposal.relation === "peace" && proposal.reparations_gold > 0) {
              db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=?")
                .run(proposal.reparations_gold,proposal.to_country);
              db.prepare("UPDATE country_economy SET gold=gold+? WHERE country_code=?")
                .run(proposal.reparations_gold,proposal.from_country);
            }
            db.prepare("UPDATE diplomacy SET status='ended' WHERE status='active' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?))")
              .run(proposal.from_country,proposal.to_country,proposal.to_country,proposal.from_country);
            const resolvedAt = Date.now();
            const treatyExpiry = proposal.relation === "peace" ? peaceTreatyExpiry(resolvedAt) : null;
            db.prepare("UPDATE diplomacy SET status='active',resolved_at=?,expires_at=? WHERE id=? AND status='pending'")
              .run(resolvedAt,treatyExpiry,proposal.id);
          }else{
            db.prepare("UPDATE diplomacy SET status='rejected',resolved_at=? WHERE id=? AND status='pending'").run(Date.now(),proposal.id);
          }
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)")
            .run(input.accept===true?"diplomacy.accepted":"diplomacy.rejected",JSON.stringify({id:proposal.id,from:proposal.from_country,to:proposal.to_country,relation:proposal.relation,reparationsGold:proposal.reparations_gold||0,concessionTerritoryId:proposal.concession_territory_id||null}),Date.now());
          return true;
        });
        if(!resolve())return json(res,409,{error:insufficientReparations ? "Votre pays ne possède pas assez d'or pour payer les réparations." : invalidConcession ? "Le territoire proposé n'appartient plus à votre pays." : "Cette proposition a déjà été traitée"});
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,accepted:input.accept,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }
  if (req.method === "POST" && url.pathname === "/api/trade") {
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const target=String(input.targetCountry||"");
        const resources=["food","wood","stone","gold","iron","coal","oil"];
        const offer=Number(input.offerAmount),request=Number(input.requestAmount);
        const targetExists=db.prepare("SELECT 1 FROM ai_countries WHERE country_code=? UNION SELECT 1 FROM players WHERE country_code=? LIMIT 1").get(target,target);
        if(!owner||!targetExists||target===owner.country_code||
          !resources.includes(input.offerResource)||!resources.includes(input.requestResource)||
          !Number.isInteger(offer)||!Number.isInteger(request)||offer<1||request<1||offer>100000||request>100000)
          return json(res,400,{error:"Offre commerciale invalide"});
        ensureEconomy(owner.country_code);
        const id=crypto.randomUUID(),createdAt=Date.now();
        const createOffer=db.transaction(()=>{
          const debit=db.prepare("UPDATE country_economy SET "+input.offerResource+"="+input.offerResource+"-? WHERE country_code=? AND "+input.offerResource+">=?")
            .run(offer,owner.country_code,offer);
          if(debit.changes!==1)return false;
          db.prepare("INSERT INTO trades(id,from_country,to_country,offer_resource,offer_amount,request_resource,request_amount,status,created_at) VALUES(?,?,?,?,?,?,?,'pending',?)")
            .run(id,owner.country_code,target,input.offerResource,offer,input.requestResource,request,createdAt);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('trade.offered',?,?)")
            .run(JSON.stringify({id,from:owner.country_code,to:target}),createdAt);
          return true;
        });
        if(!createOffer())return json(res,409,{error:"Stock insuffisant pour proposer cet échange"});
        return json(res,201,{ok:true,tradeId:id,snapshot:advanceWorld()});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }
  if (req.method === "POST" && url.pathname === "/api/trade/resolve") {
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        if(typeof input.tradeId!=="string"||typeof input.accept!=="boolean")return json(res,400,{error:"Décision commerciale invalide"});
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,403,{error:"Joueur introuvable"});
        const trade=db.prepare("SELECT * FROM trades WHERE id=? AND status='pending'").get(input.tradeId);
        if(!trade||trade.to_country!==owner.country_code)return json(res,403,{error:"Offre introuvable ou non destinée à votre pays"});
        const resources=["food","wood","stone","gold","iron","coal","oil"];
        if(!resources.includes(trade.offer_resource)||!resources.includes(trade.request_resource)||
          !Number.isInteger(trade.offer_amount)||!Number.isInteger(trade.request_amount)||
          trade.offer_amount<1||trade.request_amount<1)return json(res,409,{error:"Données de l'offre invalides"});
        ensureEconomy(owner.country_code);
        ensureEconomy(trade.from_country);
        const resolve=db.transaction(()=>{
          const pending=db.prepare("SELECT id FROM trades WHERE id=? AND status='pending'").get(trade.id);
          if(!pending)return {error:"Cette offre a déjà été traitée"};
          if(input.accept===true){
            const debit=db.prepare("UPDATE country_economy SET "+trade.request_resource+"="+trade.request_resource+"-? WHERE country_code=? AND "+trade.request_resource+">=?")
              .run(trade.request_amount,owner.country_code,trade.request_amount);
            if(debit.changes!==1)return {error:"Stock insuffisant pour accepter l'offre"};
            db.prepare("UPDATE country_economy SET "+trade.offer_resource+"="+trade.offer_resource+"+? WHERE country_code=?").run(trade.offer_amount,owner.country_code);
            db.prepare("UPDATE country_economy SET "+trade.request_resource+"="+trade.request_resource+"+? WHERE country_code=?").run(trade.request_amount,trade.from_country);
          }else{
            db.prepare("UPDATE country_economy SET "+trade.offer_resource+"="+trade.offer_resource+"+? WHERE country_code=?").run(trade.offer_amount,trade.from_country);
          }
          db.prepare("UPDATE trades SET status=?,resolved_at=? WHERE id=? AND status='pending'").run(input.accept===true?"accepted":"rejected",Date.now(),trade.id);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)")
            .run("trade."+ (input.accept===true?"accepted":"rejected"),JSON.stringify({id:trade.id,from:trade.from_country,to:trade.to_country}),Date.now());
          return {ok:true};
        });
        const result=resolve();
        if(result.error)return json(res,409,{error:result.error});
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/battle/urban-building-order"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),playerId=authenticatedPlayerId(req);
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(playerId);
        const battle=db.prepare("SELECT * FROM battles WHERE id=? AND status='active'").get(input.battleId);
        const entry=battle?db.prepare("SELECT status FROM battle_city_entries WHERE battle_id=?").get(battle.id):null;
        const group=db.prepare("SELECT * FROM unit_groups WHERE id=?").get(input.groupId);
        const building=battle?db.prepare("SELECT * FROM buildings WHERE id=? AND territory_id=?").get(input.buildingId,battle.territory_id):null;
        const action=String(input.action||"");
        if(group&&db.prepare("SELECT 1 FROM military_convoys WHERE escort_group_id=? AND status='in_transit'").get(group.id))
          return json(res,409,{error:"Cette unité escorte un convoi et ne peut pas participer à une autre bataille."});
        if(!owner||!battle||entry?.status!=="inside_city"||!group||group.country_code!==owner.country_code||![battle.attacker_group_id,battle.defender_group_id].includes(group.id)||!building||!["attack","defend"].includes(action))
          return json(res,403,{error:"Ordre urbain non autorisé ou cible indisponible"});
        if((action==="attack"&&building.country_code===owner.country_code)||(action==="defend"&&building.country_code!==owner.country_code))
          return json(res,403,{error:"Choisissez un bâtiment ennemi à attaquer ou un bâtiment allié à défendre"});
        const timestamp=Date.now();
        db.prepare("INSERT INTO battle_urban_building_orders(battle_id,building_id,group_id,country_code,action,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(battle_id,building_id,group_id) DO UPDATE SET action=excluded.action,updated_at=excluded.updated_at").run(battle.id,building.id,group.id,owner.country_code,action,timestamp);
        if(action==="attack"&&building.durability>0){
          const baseDamage=Math.max(1,Math.floor(group.quantity*(({infantry:1.2,archer:.45,cavalry:.7,siege:3,trebuchet:3.8,knight:1.8,musket:1.5,tank:4.5,scout:.25,villager:.1}[group.unit_type])||.5)));
          const guarded=building.country_code===battle.defender_country&&db.prepare("SELECT 1 FROM battle_urban_building_orders WHERE battle_id=? AND building_id=? AND country_code=? AND action='defend'").get(battle.id,building.id,battle.defender_country);
          const damage=Math.min(building.durability,guarded?Math.max(1,Math.floor(baseDamage*.5)):baseDamage);
          db.prepare("UPDATE buildings SET durability=MAX(0,durability-?) WHERE id=?").run(damage,building.id);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('battle.urban_building_damaged',?,?)").run(JSON.stringify({battleId:battle.id,buildingId:building.id,buildingType:building.building_type,groupId:group.id,countryCode:owner.country_code,damage,durability:Math.max(0,building.durability-damage),destroyed:building.durability-damage<=0}),timestamp);
        }else{
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('battle.urban_building_defended',?,?)").run(JSON.stringify({battleId:battle.id,buildingId:building.id,groupId:group.id,countryCode:owner.country_code}),timestamp);
        }
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,action,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/battle/urban-building-garrison"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),playerId=authenticatedPlayerId(req);
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(playerId);
        const battle=db.prepare("SELECT * FROM battles WHERE id=? AND status='active'").get(input.battleId);
        const entry=battle?db.prepare("SELECT status FROM battle_city_entries WHERE battle_id=?").get(battle.id):null;
        const building=battle?db.prepare("SELECT * FROM buildings WHERE id=? AND territory_id=?").get(input.buildingId,battle.territory_id):null;
        const garrison=db.prepare("SELECT * FROM garrisons WHERE id=?").get(input.garrisonId);
        const quantity=Math.floor(Number(input.quantity));
        if(!owner||!battle||battle.defender_country!==owner.country_code||entry?.status!=="inside_city"||!building||building.country_code!==owner.country_code||building.durability<=0||!garrison||garrison.owner_country!==owner.country_code||garrison.territory_id!==battle.territory_id)
          return json(res,403,{error:"Garnison urbaine non autorisée ou bâtiment indisponible"});
        if(!Number.isInteger(quantity)||quantity<1||quantity>garrison.quantity)
          return json(res,400,{error:"Effectif de garnison invalide"});
        const profile=urbanBuildingGarrisonProfile(building.building_type);
        if(!profile.allowed.includes(garrison.unit_type))
          return json(res,400,{error:"Cette structure n'accepte pas ce type d'unité"});
        const stationed=db.prepare("SELECT COALESCE(SUM(quantity),0) AS total FROM battle_urban_building_garrisons WHERE battle_id=? AND building_id=?").get(battle.id,building.id).total;
        if(stationed+quantity>profile.capacity)
          return json(res,409,{error:"Capacité dépassée : "+profile.capacity+" soldats maximum dans cette structure"});
        const timestamp=Date.now();
        db.transaction(()=>{
          db.prepare("UPDATE garrisons SET quantity=quantity-? WHERE id=?").run(quantity,garrison.id);
          db.prepare("DELETE FROM garrisons WHERE id=? AND quantity<=0").run(garrison.id);
          db.prepare("INSERT INTO battle_urban_building_garrisons(battle_id,building_id,garrison_id,country_code,unit_type,quantity,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(battle_id,building_id,unit_type) DO UPDATE SET quantity=quantity+excluded.quantity,garrison_id=excluded.garrison_id,updated_at=excluded.updated_at")
            .run(battle.id,building.id,garrison.id,owner.country_code,garrison.unit_type,quantity,timestamp);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('battle.urban_garrison_deployed',?,?)")
            .run(JSON.stringify({battleId:battle.id,buildingId:building.id,unitType:garrison.unit_type,quantity,countryCode:owner.country_code}),timestamp);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/battle/urban-move"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),playerId=authenticatedPlayerId(req);
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(playerId);
        const battle=db.prepare("SELECT * FROM battles WHERE id=? AND status='active'").get(input.battleId);
        const entry=battle?db.prepare("SELECT status FROM battle_city_entries WHERE battle_id=?").get(battle.id):null;
        const group=db.prepare("SELECT * FROM unit_groups WHERE id=?").get(input.groupId);
        if(!owner||!battle||entry?.status!=="inside_city"||!group||group.country_code!==owner.country_code||![battle.attacker_group_id,battle.defender_group_id].includes(group.id))
          return json(res,403,{error:"Groupe ou phase urbaine non autorisé"});
        const graph=createUrbanStreetGraph(battle.id);
        const position=db.prepare("SELECT * FROM battle_urban_positions WHERE battle_id=? AND group_id=?").get(battle.id,group.id);
        if(!position)return json(res,409,{error:"La position urbaine de ce groupe n'est pas initialisée"});
        if(typeof input.targetNodeId!=="string"||!graph.nodes.some(node=>node.id===input.targetNodeId))
          return json(res,400,{error:"Intersection urbaine invalide"});
        const route=findUrbanRoute(graph,position.current_node,input.targetNodeId);
        if(!route)return json(res,409,{error:"Aucune rue praticable vers cette destination"});
        const timestamp=Date.now();
        db.prepare("UPDATE battle_urban_positions SET target_node=?,path_json=?,path_progress=0,updated_at=? WHERE battle_id=? AND group_id=?").run(input.targetNodeId,JSON.stringify(route),timestamp,battle.id,group.id);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('battle.urban_order',?,?)").run(JSON.stringify({battleId:battle.id,groupId:group.id,countryCode:owner.country_code,targetNodeId:input.targetNodeId,path:route}),timestamp);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,path:route,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/battle-command"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),playerId=authenticatedPlayerId(req);
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(playerId);
        const battle=db.prepare("SELECT * FROM battles WHERE id=? AND status='active'").get(input.battleId);
        const group=db.prepare("SELECT * FROM unit_groups WHERE id=?").get(input.groupId);
        const action=String(input.action||"");
        if(group&&db.prepare("SELECT 1 FROM military_convoys WHERE escort_group_id=? AND status='in_transit'").get(group.id))
          return json(res,409,{error:"Cette unité escorte un convoi et ne peut pas recevoir d’ordre de combat."});
        if(!owner||!battle||!group||group.country_code!==owner.country_code||
          ![battle.attacker_group_id,battle.defender_group_id].includes(group.id))
          return json(res,403,{error:"Groupe ou bataille non autorisé"});
        const allowedActions={infantry:["attack","defend","hold","brace","retreat"],archer:["attack","defend","hold","volley","retreat"],cavalry:["attack","defend","hold","charge","retreat"],siege:["attack","defend","hold","bombard","retreat"],scout:["attack","defend","hold","retreat"],knight:["attack","defend","hold","charge","retreat"],trebuchet:["attack","defend","hold","bombard","retreat"],musket:["attack","defend","hold","volley","retreat"],tank:["attack","defend","hold","bombard","retreat"],artillery:["attack","defend","hold","bombard","retreat"]};
        if(["ladder","breach"].includes(action)){
          if(group.id!==battle.attacker_group_id)return json(res,403,{error:"Seul le groupe attaquant peut lancer un assaut urbain"});
          const valid=(action==="ladder"&&group.unit_type==="infantry")||(action==="breach"&&["siege","trebuchet"].includes(group.unit_type));
          if(!valid)return json(res,400,{error:action==="ladder"?"Les échelles nécessitent de l'infanterie":"La brèche nécessite des machines de siège"});
          if(!battle.territory_id)return json(res,409,{error:"Bataille sans province fortifiée"});
          const timestamp=Date.now();
          db.prepare("INSERT INTO battle_assault_orders(group_id,battle_id,country_code,method,progress,updated_at) VALUES(?,?,?,?,0,?) ON CONFLICT(group_id) DO UPDATE SET battle_id=excluded.battle_id,country_code=excluded.country_code,method=excluded.method,progress=0,updated_at=excluded.updated_at").run(group.id,battle.id,owner.country_code,action,timestamp);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('siege.assault_order',?,?)").run(JSON.stringify({battleId:battle.id,groupId:group.id,countryCode:owner.country_code,method:action}),timestamp);
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});return json(res,200,{ok:true,action,snapshot});
        }
        if(!(allowedActions[group.unit_type]||[]).includes(action))
          return json(res,400,{error:"Cette unité ne peut pas utiliser cette capacité spéciale"});
        const timestamp=Date.now();
        if(action==="retreat"){
          const safe=db.prepare("SELECT territory_id FROM territory_control WHERE owner_country=?").all(owner.country_code)
            .map(item=>({id:item.territory_id,center:provinceCenter(item.territory_id)}))
            .filter(item=>item.center)
            .map(item=>({...item,distance:Math.hypot(item.center.x-group.x,item.center.y-group.y)}))
            .sort((a,b)=>a.distance-b.distance)[0];
          if(!safe)return json(res,409,{error:"Aucune province sûre disponible pour la retraite"});
          const route=landRouter.buildRoute({x:group.x,y:group.y},safe.center);
          if(!route)return json(res,409,{error:"Aucun itinéraire praticable pour la retraite"});
          db.transaction(()=>{
            db.prepare("UPDATE unit_orders SET status='replaced' WHERE group_id=? AND status='moving'").run(group.id);
            db.prepare("INSERT INTO unit_orders(id,group_id,country_code,order_type,target_x,target_y,issued_at,last_update_at,path_json,path_progress) VALUES(?,?,?,'retreat',?,?,?,?,?,0)")
              .run(crypto.randomUUID(),group.id,owner.country_code,safe.center.x,safe.center.y,timestamp,timestamp,JSON.stringify(route));
            db.prepare("DELETE FROM battle_group_orders WHERE group_id=?").run(group.id);
            db.prepare("DELETE FROM battle_special_orders WHERE group_id=?").run(group.id);
            db.prepare("UPDATE battles SET status='resolved',resolved_at=? WHERE id=? AND status='active'").run(timestamp,battle.id);
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES('battle.player_retreat',?,?)")
              .run(JSON.stringify({battleId:battle.id,groupId:group.id,countryCode:owner.country_code,territoryId:safe.id}),timestamp);
          })();
        }else{
          const special=["charge","volley","brace","bombard"].includes(action);
          if(special){
            db.prepare("INSERT INTO battle_special_orders(group_id,battle_id,country_code,ability,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(group_id) DO UPDATE SET battle_id=excluded.battle_id,country_code=excluded.country_code,ability=excluded.ability,updated_at=excluded.updated_at")
              .run(group.id,battle.id,owner.country_code,action,timestamp);
          }else{
            db.prepare("INSERT INTO battle_group_orders(group_id,battle_id,country_code,order_type,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(group_id) DO UPDATE SET battle_id=excluded.battle_id,country_code=excluded.country_code,order_type=excluded.order_type,updated_at=excluded.updated_at")
              .run(group.id,battle.id,owner.country_code,action,timestamp);
            db.prepare("DELETE FROM battle_special_orders WHERE group_id=?").run(group.id);
          }
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('battle.player_order',?,?)")
            .run(JSON.stringify({battleId:battle.id,groupId:group.id,countryCode:owner.country_code,order:action}),timestamp);
        }
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,action,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/battle-reinforce"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const battle=db.prepare("SELECT * FROM battles WHERE id=? AND status='active'").get(input.battleId);
        const support=db.prepare("SELECT * FROM unit_groups WHERE id=?").get(input.groupId);
        if(support&&db.prepare("SELECT 1 FROM military_convoys WHERE escort_group_id=? AND status='in_transit'").get(support.id))
          return json(res,409,{error:"Cette unité escorte un convoi et ne peut pas le quitter pour renforcer une bataille."});
        if(!owner||!battle||!support||support.country_code!==owner.country_code)
          return json(res,403,{error:"Bataille ou groupe de renfort non autorisé"});
        const isAttacker=battle.attacker_country===owner.country_code;
        if(!isAttacker&&battle.defender_country!==owner.country_code)
          return json(res,403,{error:"Votre pays ne participe pas à cette bataille"});
        const engagedId=isAttacker?battle.attacker_group_id:battle.defender_group_id;
        const engaged=db.prepare("SELECT * FROM unit_groups WHERE id=? AND country_code=? AND quantity>0").get(engagedId,owner.country_code);
        if(!engaged)return json(res,409,{error:"Le groupe engagé n'est plus disponible"});
        if(support.id===engaged.id)return json(res,409,{error:"Ce groupe combat déjà"});
        if(support.unit_type!==engaged.unit_type)
          return json(res,409,{error:"Les renforts doivent être du même type que le groupe engagé"});
        if(support.quantity<1)return json(res,409,{error:"Aucun soldat disponible dans ce groupe"});
        if(db.prepare("SELECT 1 FROM battles WHERE status='active' AND (attacker_group_id=? OR defender_group_id=?)").get(support.id,support.id))
          return json(res,409,{error:"Ce groupe est déjà engagé dans une autre bataille"});
        if(db.prepare("SELECT 1 FROM unit_orders WHERE group_id=? AND status='moving'").get(support.id)||
           db.prepare("SELECT 1 FROM worker_orders WHERE group_id=?").get(support.id))
          return json(res,409,{error:"Le groupe doit être libre de tout ordre avant de renforcer la bataille"});
        const distance=Math.hypot(support.x-battle.x,support.y-battle.y);
        if(distance>2.5)return json(res,409,{error:"Le groupe de renfort est trop éloigné du champ de bataille"});
        const quantity=support.quantity,timestamp=Date.now();
        db.transaction(()=>{
          db.prepare("UPDATE unit_groups SET quantity=quantity+? WHERE id=?").run(quantity,engaged.id);
          db.prepare("DELETE FROM unit_groups WHERE id=?").run(support.id);
          db.prepare("DELETE FROM battle_group_orders WHERE group_id=?").run(support.id);
          db.prepare("DELETE FROM battle_special_orders WHERE group_id=?").run(support.id);
          db.prepare("DELETE FROM battle_assault_orders WHERE group_id=?").run(support.id);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('battle.reinforced',?,?)")
            .run(JSON.stringify({battleId:battle.id,countryCode:owner.country_code,unitType:support.unit_type,quantity,engagedGroupId:engaged.id}),timestamp);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,reinforced:quantity,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }
  if (req.method === "POST" && url.pathname === "/api/attack") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const attacker=db.prepare("SELECT * FROM unit_groups WHERE id=?").get(input.groupId);
        const defender=db.prepare("SELECT * FROM unit_groups WHERE id=?").get(input.targetGroupId);
        if(!owner||!attacker||attacker.country_code!==owner.country_code)return json(res,403,{error:"Armée attaquante non autorisée"});
        if(!defender||defender.country_code===owner.country_code)return json(res,400,{error:"Cible ennemie invalide"});
        const battleTerritory=db.prepare("SELECT * FROM territory_control WHERE territory_id=? AND owner_country=?").get(input.territoryId,defender.country_code);
        if(!battleTerritory)return json(res,400,{error:"Choisissez une province appartenant au défenseur pour engager l'assaut"});
        const relation=db.prepare("SELECT relation FROM diplomacy WHERE status='active' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) ORDER BY created_at DESC LIMIT 1")
          .get(owner.country_code,defender.country_code,defender.country_code,owner.country_code);
        if(relation?.relation==="alliance"||relation?.relation==="non_aggression")
          return json(res,409,{error:"Un accord diplomatique interdit cette attaque"});
        if(relation?.relation!=="war")
          return json(res,409,{error:"Déclarez la guerre avant d'attaquer ce pays"});
        if(attacker.quantity<=0||defender.quantity<=0)return json(res,409,{error:"Groupe militaire vide"});
        const engagementDistance=Math.hypot(attacker.x-defender.x,attacker.y-defender.y);
        const maxRange=attacker.unit_type==='archer'?120:attacker.unit_type==='siege'?150:attacker.unit_type==='cavalry'?45:35;
        if(engagementDistance>maxRange)return json(res,409,{error:"L'ennemi est hors de portée pour ce type d'unité"});
        const existing=db.prepare("SELECT id FROM battles WHERE status='active' AND ((attacker_group_id=? AND defender_group_id=?) OR (attacker_group_id=? AND defender_group_id=?))").get(attacker.id,defender.id,defender.id,attacker.id);
        if(existing)return json(res,409,{error:"Un combat est déjà engagé"});
        const id=crypto.randomUUID(),startedAt=Date.now();
        db.prepare("INSERT INTO battles(id,attacker_group_id,defender_group_id,attacker_country,defender_country,territory_id,x,y,started_at) VALUES(?,?,?,?,?,?,?,?,?)").run(id,attacker.id,defender.id,attacker.country_code,defender.country_code,battleTerritory.territory_id,(attacker.x+defender.x)/2,(attacker.y+defender.y)/2,startedAt);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('battle.started',?,?)").run(JSON.stringify({battleId:id,attackerGroupId:attacker.id,defenderGroupId:defender.id}),startedAt);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,battleId:id,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });
    return;
  }



  if(req.method==="POST"&&url.pathname==="/api/air/build"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const spec=getAircraft(input.aircraftType);
        const city=owner?(input.cityId?db.prepare("SELECT * FROM cities WHERE id=? AND country_code=?").get(input.cityId,owner.country_code):db.prepare("SELECT c.* FROM cities c JOIN buildings b ON b.country_code=c.country_code AND b.territory_id=c.territory_id AND b.building_type='airbase' AND b.durability>0 WHERE c.country_code=? ORDER BY c.population DESC LIMIT 1").get(owner.country_code)):null;
        if(!owner||!spec||!city)return json(res,400,{error:"Base ou aéronef invalide"});
        const protectorate=db.prepare("SELECT 1 FROM diplomacy WHERE relation='capitulation' AND status='active' AND from_country=? AND (expires_at IS NULL OR expires_at>?) LIMIT 1").get(owner.country_code,Date.now());
        if(protectorate)return json(res,403,{error:"Votre pays est sous protectorat : les opérations aériennes militaires sont suspendues."});
        const base=db.prepare("SELECT 1 FROM buildings WHERE country_code=? AND territory_id=? AND building_type='airbase' AND durability>0").get(owner.country_code,city.territory_id);
        if(!base)return json(res,409,{error:"Une base aérienne opérationnelle est requise dans cette ville"});
        if(!getCompletedTechIds(owner.country_code).includes(spec.requiredTech))
          return json(res,403,{error:"Technologie requise : "+(getTech(spec.requiredTech)?.name||spec.requiredTech),requiredTech:spec.requiredTech});
        const quantity=Math.max(1,Math.min(6,Math.floor(Number(input.quantity)||1)));
        const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        for(const [resource,cost] of Object.entries(spec.cost))
          if(!economy||Number(economy[resource]||0)<cost*quantity)return json(res,409,{error:"Ressources insuffisantes : "+resource});
        if(db.prepare("SELECT COUNT(*) AS n FROM air_wings WHERE country_code=?").get(owner.country_code).n>=12)
          return json(res,409,{error:"Limite de 12 escadrilles atteinte"});
        const id=crypto.randomUUID(),now=Date.now();
        db.transaction(()=>{
          for(const [resource,cost] of Object.entries(spec.cost))
            db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(cost*quantity,owner.country_code);
          db.prepare("INSERT INTO air_wings(id,country_code,city_id,aircraft_type,quantity,health,fuel,created_at) VALUES(?,?,?,?,?,100,100,?)")
            .run(id,owner.country_code,city.id,input.aircraftType,quantity,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('air.wing_built',?,?)")
            .run(JSON.stringify({wingId:id,countryCode:owner.country_code,cityId:city.id,aircraftType:input.aircraftType,quantity}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,wingId:id,aircraftType:input.aircraftType,quantity,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }

  if(req.method==="POST"&&url.pathname==="/api/air/mission"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const wing=db.prepare("SELECT * FROM air_wings WHERE id=?").get(input.wingId);
        if(!owner||!wing||wing.country_code!==owner.country_code)return json(res,403,{error:"Escadrille introuvable ou non autorisée"});
        if(db.prepare("SELECT 1 FROM air_orders WHERE wing_id=? AND status='active'").get(wing.id))
          return json(res,409,{error:"Cette escadrille est déjà en mission"});
        if(wing.fuel<20)return json(res,409,{error:"Carburant insuffisant pour décoller"});
        const spec=getAircraft(wing.aircraft_type),originCity=db.prepare("SELECT * FROM cities WHERE id=?").get(wing.city_id);
        const originCenter=originCity&&provinceCenter(originCity.territory_id);
        if(!originCenter)return json(res,409,{error:"Position de la base aérienne indisponible"});
        const mission=String(input.mission||"");
        if(!["strike","intercept","recon"].includes(mission))return json(res,400,{error:"Mission aérienne invalide"});
        let target=null,targetCountry=null,targetPosition=null,targetType=input.targetType;
        if(mission==="strike"&&targetType==="unit"){
          target=db.prepare("SELECT * FROM unit_groups WHERE id=? AND quantity>0").get(input.targetId);
          if(target){targetCountry=target.country_code;targetPosition={x:target.x,y:target.y};}
        }else if(mission==="strike"&&targetType==="fleet"){
          target=db.prepare("SELECT * FROM naval_fleets WHERE id=? AND quantity>0").get(input.targetId);
          if(target){targetCountry=target.country_code;const pos=fleetPosition(target);targetPosition=pos?{x:pos.lon,y:pos.lat}:null;}
        }else if(mission==="strike"&&targetType==="battle"){
          target=db.prepare("SELECT * FROM battles WHERE id=? AND status='active'").get(input.targetId);
          if(target){
            const enemyCountry=target.attacker_country===owner.country_code?target.defender_country:target.defender_country===owner.country_code?target.attacker_country:null;
            if(enemyCountry){targetCountry=enemyCountry;targetPosition={x:target.x,y:target.y};}
          }
        }else if(mission==="intercept"&&targetType==="airwing"){
          target=db.prepare("SELECT * FROM air_wings WHERE id=? AND quantity>0").get(input.targetId);
          if(target){targetCountry=target.country_code;const city=db.prepare("SELECT * FROM cities WHERE id=?").get(target.city_id);const center=city&&provinceCenter(city.territory_id);targetPosition=center?{x:center.x,y:center.y}:null;}
        }else if(mission==="recon"){
          const x=Number(input.x),y=Number(input.y);
          if(Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x)<=180&&Math.abs(y)<=90)targetPosition={x,y};
        }
        if(!targetPosition)return json(res,404,{error:"Cible aérienne introuvable"});
        if(targetCountry===owner.country_code)return json(res,403,{error:"Une mission hostile ne peut pas viser vos propres forces"});
        if(mission!=="recon"&&(!targetCountry||!db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?))").get(owner.country_code,targetCountry,targetCountry,owner.country_code)))
          return json(res,403,{error:"Une déclaration de guerre active est nécessaire"});
        const distance=distanceKm(originCenter,targetPosition);
        if(distance>spec.rangeKm)return json(res,409,{error:"La cible est hors de portée ("+Math.round(distance)+" km / "+spec.rangeKm+" km)"});
        const now=Date.now(),id=crypto.randomUUID(),duration=Math.max(30000,Math.round(distance/Math.max(100,spec.speed)*3600000));
        db.prepare("INSERT INTO air_orders(id,wing_id,country_code,mission,target_type,target_id,target_x,target_y,started_at,completes_at,status) VALUES(?,?,?,?,?,?,?,?,?,?, 'active')")
          .run(id,wing.id,owner.country_code,mission,targetType||null,input.targetId||null,targetPosition.x,targetPosition.y,now,now+duration);
        db.prepare("UPDATE air_wings SET fuel=MAX(0,fuel-20) WHERE id=?").run(wing.id);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('air.mission_started',?,?)")
          .run(JSON.stringify({orderId:id,wingId:wing.id,countryCode:owner.country_code,mission,targetType,targetId:input.targetId||null}),now);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,orderId:id,completesAt:now+duration,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }

  if(req.method==="POST"&&url.pathname==="/api/naval/build"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const spec=NAVAL_SHIPS[input.shipType];
        const city=db.prepare("SELECT * FROM cities WHERE id=? AND country_code=?").get(input.cityId,owner?.country_code);
        if(!owner||!spec||!city)return json(res,400,{error:"Port ou navire invalide"});
        const protectorate=db.prepare("SELECT 1 FROM diplomacy WHERE relation='capitulation' AND status='active' AND from_country=? AND (expires_at IS NULL OR expires_at>?) LIMIT 1").get(owner.country_code,Date.now());
        if(protectorate)return json(res,403,{error:"Votre pays est sous protectorat : la construction de flottes militaires est suspendue jusqu'à la fin du traité."});
        const shipyard=db.prepare("SELECT 1 FROM buildings WHERE country_code=? AND territory_id=? AND building_type='shipyard' AND durability>0").get(owner.country_code,city.territory_id);
        if(!shipyard)return json(res,409,{error:"Un chantier naval opérationnel est requis dans cette ville"});
        if(spec.requiredTech&&!getCompletedTechIds(owner.country_code).includes(spec.requiredTech))
          return json(res,403,{error:"Technologie requise : "+(getTech(spec.requiredTech)?.name||spec.requiredTech),requiredTech:spec.requiredTech});
        const quantity=Math.max(1,Math.min(5,Math.floor(Number(input.quantity)||1)));
        const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        for(const [resource,cost] of Object.entries(spec.cost))
          if(!economy||Number(economy[resource]||0)<cost*quantity)return json(res,409,{error:"Ressources insuffisantes : "+resource});
        const active=db.prepare("SELECT COUNT(*) AS n FROM naval_fleets WHERE country_code=?").get(owner.country_code).n;
        if(active>=12)return json(res,409,{error:"Limite de 12 flottes atteinte"});
        const now=Date.now(),id=crypto.randomUUID();
        db.transaction(()=>{
          for(const [resource,cost] of Object.entries(spec.cost))
            db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(cost*quantity,owner.country_code);
          db.prepare("INSERT INTO naval_fleets(id,country_code,city_id,ship_type,quantity,health,created_at) VALUES(?,?,?,?,?,100,?)")
            .run(id,owner.country_code,city.id,input.shipType,quantity,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('naval.fleet_built',?,?)")
            .run(JSON.stringify({fleetId:id,countryCode:owner.country_code,cityId:city.id,shipType:input.shipType,quantity}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,fleetId:id,shipType:input.shipType,quantity,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }

  if(req.method==="POST"&&url.pathname==="/api/naval/move"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const fleet=db.prepare("SELECT * FROM naval_fleets WHERE id=? AND country_code=?").get(input.fleetId,owner?.country_code);
        const target=db.prepare("SELECT * FROM cities WHERE id=?").get(input.targetCityId);
        if(!owner||!fleet||!target)return json(res,403,{error:"Flotte ou port de destination invalide"});
        const busy=db.prepare("SELECT 1 FROM naval_orders WHERE fleet_id=? AND status='sailing'").get(fleet.id);
        if(busy)return json(res,409,{error:"Cette flotte est déjà en déplacement"});
        const activeBattle=db.prepare("SELECT 1 FROM naval_battles WHERE status='active' AND (attacker_fleet_id=? OR defender_fleet_id=?)").get(fleet.id,fleet.id);
        if(activeBattle)return json(res,409,{error:"Cette flotte est engagée dans une bataille navale"});
        const escortReservation=db.prepare("SELECT COALESCE(SUM(escort_quantity),0) AS quantity FROM shipments WHERE escort_fleet_id=? AND status='in_transit'").get(fleet.id);
        if(escortReservation.quantity>0)return json(res,409,{error:"Cette flotte est engagée dans l'escorte d'un convoi et ne peut pas partir"});
        const origin=db.prepare("SELECT * FROM cities WHERE id=?").get(fleet.city_id);
        const originPort=origin&&db.prepare("SELECT 1 FROM buildings WHERE country_code=? AND territory_id=? AND building_type='port' AND durability>0").get(fleet.country_code,origin.territory_id);
        const targetPort=db.prepare("SELECT 1 FROM buildings WHERE country_code=? AND territory_id=? AND building_type='port' AND durability>0").get(target.country_code,target.territory_id);
        if(!originPort||!targetPort)return json(res,409,{error:"Un port opérationnel est requis au départ et à destination"});
        const relation=db.prepare("SELECT relation FROM diplomacy WHERE status='active' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) ORDER BY created_at DESC LIMIT 1").get(owner.country_code,target.country_code,target.country_code,owner.country_code);
        if(target.country_code!==owner.country_code&&(!relation||!["alliance","non_aggression","war"].includes(relation.relation)))return json(res,409,{error:"Aucun accès maritime diplomatique avec ce pays"});
        const a=provinceCenter(origin.territory_id),b=provinceCenter(target.territory_id);
        if(!a||!b)return json(res,409,{error:"Coordonnées des ports indisponibles"});
        const route=buildSeaRoute(a,b);
        if(!route)return json(res,409,{error:"Aucune route maritime navigable trouvée entre ces ports"});
        const distance=routeDistance(route);
        const now=Date.now(),duration=Math.max(60,Math.ceil(distance*(getNavalShipSpeed(fleet.ship_type))));
        const id=crypto.randomUUID();
        db.prepare("INSERT INTO naval_orders(id,fleet_id,country_code,from_city_id,target_city_id,path_json,started_at,arrives_at) VALUES(?,?,?,?,?,?,?,?)").run(id,fleet.id,owner.country_code,origin.id,target.id,JSON.stringify(route),now,now+duration*1000);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('naval.fleet_departed',?,?)").run(JSON.stringify({fleetId:fleet.id,targetCityId:target.id,duration}),now);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,orderId:id,duration,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/naval/intercept"){
    let body="";req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{try{
      const input=JSON.parse(body||"{}");
      const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
      const attacker=db.prepare("SELECT * FROM naval_fleets WHERE id=? AND country_code=?").get(input.attackerFleetId,owner?.country_code);
      const defender=db.prepare("SELECT * FROM naval_fleets WHERE id=? AND ship_type IN ('warship','frigate','destroyer','submarine','carrier')").get(input.defenderFleetId);
      if(!owner||!attacker||!defender||defender.country_code===owner.country_code)return json(res,400,{error:"Flottes de guerre invalides"});
      const relation=db.prepare("SELECT relation FROM diplomacy WHERE status='active' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) ORDER BY created_at DESC LIMIT 1").get(owner.country_code,defender.country_code,defender.country_code,owner.country_code);
      if(relation?.relation!=="war")return json(res,409,{error:"Déclarez la guerre avant une interception"});
      const enemyOrder=db.prepare("SELECT * FROM naval_orders WHERE fleet_id=? AND status='sailing'").get(defender.id);
      if(!enemyOrder)return json(res,409,{error:"La flotte ennemie doit être en déplacement"});
      const attackerBusy=db.prepare("SELECT 1 FROM naval_orders WHERE fleet_id=? AND status='sailing'").get(attacker.id);
      if(attackerBusy)return json(res,409,{error:"Votre flotte doit être au port pour intercepter"});
      const ap=fleetPosition(attacker),dp=fleetPosition(defender);
      if(!ap||!dp||Math.hypot((ap.lon-dp.lon)*Math.cos((ap.lat+dp.lat)*Math.PI/360),ap.lat-dp.lat)>5)return json(res,409,{error:"La flotte ennemie est trop éloignée (portée maximale : environ 550 km)"});
      const existing=db.prepare("SELECT id FROM naval_battles WHERE status='active' AND ((attacker_fleet_id=? AND defender_fleet_id=?) OR (attacker_fleet_id=? AND defender_fleet_id=?))").get(attacker.id,defender.id,defender.id,attacker.id);
      if(existing)return json(res,409,{error:"Une bataille navale est déjà engagée"});
      const now=Date.now(),id=crypto.randomUUID();
      db.prepare("UPDATE naval_orders SET status='intercepted' WHERE fleet_id=? AND status='sailing'").run(defender.id);
      db.prepare("INSERT INTO naval_battles(id,attacker_fleet_id,defender_fleet_id,attacker_country,defender_country,started_at) VALUES(?,?,?,?,?,?)").run(id,attacker.id,defender.id,owner.country_code,defender.country_code,now);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('naval.open_water_interception',?,?)").run(JSON.stringify({battleId:id,attackerFleetId:attacker.id,defenderFleetId:defender.id}),now);
      const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});return json(res,201,{ok:true,battleId:id,snapshot});
    }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}});return;
  }
  if(req.method==="POST"&&url.pathname==="/api/naval/battle-command"){
    let body="";req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{try{
      const input=JSON.parse(body||"{}");
      const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
      const battle=db.prepare("SELECT * FROM naval_battles WHERE id=? AND status='active'").get(input.battleId);
      const fleet=db.prepare("SELECT * FROM naval_fleets WHERE id=? AND country_code=?").get(input.fleetId,owner?.country_code);
      const allowed=["aggressive","balanced","defensive","evasive"];
      if(!owner||!battle||!fleet||!allowed.includes(input.stance))return json(res,400,{error:"Ordre naval ou flotte invalide"});
      if(!((battle.attacker_fleet_id===fleet.id&&battle.attacker_country===owner.country_code)||(battle.defender_fleet_id===fleet.id&&battle.defender_country===owner.country_code)))
        return json(res,403,{error:"Cette flotte ne participe pas à votre bataille navale"});
      const now=Date.now();
      db.prepare("INSERT INTO naval_battle_orders(fleet_id,battle_id,country_code,stance,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(fleet_id) DO UPDATE SET battle_id=excluded.battle_id,country_code=excluded.country_code,stance=excluded.stance,updated_at=excluded.updated_at")
        .run(fleet.id,battle.id,owner.country_code,input.stance,now);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('naval.battle_stance',?,?)")
        .run(JSON.stringify({battleId:battle.id,fleetId:fleet.id,countryCode:owner.country_code,stance:input.stance}),now);
      const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
      return json(res,200,{ok:true,battleId:battle.id,fleetId:fleet.id,stance:input.stance,snapshot});
    }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}});return;
  }
  if(req.method==="POST"&&url.pathname==="/api/naval/attack"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const attacker=db.prepare("SELECT * FROM naval_fleets WHERE id=? AND country_code=? AND ship_type IN ('warship','frigate','destroyer','submarine','carrier')").get(input.attackerFleetId,owner?.country_code);
        const defender=db.prepare("SELECT * FROM naval_fleets WHERE id=?").get(input.defenderFleetId);
        if(!owner||!attacker||!defender||defender.country_code===owner.country_code||!["warship","frigate","destroyer","submarine","carrier"].includes(defender.ship_type))return json(res,400,{error:"Cibles navales invalides : seuls les navires de guerre peuvent engager un combat"});
        const relation=db.prepare("SELECT relation FROM diplomacy WHERE status='active' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) ORDER BY created_at DESC LIMIT 1").get(owner.country_code,defender.country_code,defender.country_code,owner.country_code);
        if(relation?.relation!=="war")return json(res,409,{error:"Déclarez la guerre avant d'engager une bataille navale"});
        const escortCommitment=db.prepare("SELECT 1 FROM shipments WHERE status='in_transit' AND escort_fleet_id IN (?,?) LIMIT 1").get(attacker.id,defender.id);
        if(escortCommitment)return json(res,409,{error:"Une flotte affectée à l'escorte d'un convoi ne peut pas être engagée dans une autre bataille"});
        const a=db.prepare("SELECT 1 FROM naval_orders WHERE fleet_id=? AND status='sailing'").get(attacker.id);
        const d=db.prepare("SELECT 1 FROM naval_orders WHERE fleet_id=? AND status='sailing'").get(defender.id);
        if(a||d||attacker.city_id!==defender.city_id)return json(res,409,{error:"Les flottes doivent se trouver dans le même port pour engager le combat dans cette première version"});
        const existing=db.prepare("SELECT id FROM naval_battles WHERE status='active' AND ((attacker_fleet_id=? AND defender_fleet_id=?) OR (attacker_fleet_id=? AND defender_fleet_id=?))").get(attacker.id,defender.id,defender.id,attacker.id);
        if(existing)return json(res,409,{error:"Une bataille navale est déjà engagée"});
        const id=crypto.randomUUID(),now=Date.now();
        db.prepare("INSERT INTO naval_battles(id,attacker_fleet_id,defender_fleet_id,attacker_country,defender_country,started_at) VALUES(?,?,?,?,?,?)").run(id,attacker.id,defender.id,owner.country_code,defender.country_code,now);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('naval.battle_started',?,?)").run(JSON.stringify({battleId:id,attackerFleetId:attacker.id,defenderFleetId:defender.id}),now);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,battleId:id,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/naval/build"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const city=db.prepare("SELECT * FROM cities WHERE id=? AND country_code=?").get(input.cityId,owner?.country_code);
        const shipType=String(input.shipType||"merchant_ship"),quantity=Number(input.quantity);
        const protectorate = owner ? db.prepare("SELECT 1 FROM diplomacy WHERE relation='capitulation' AND status='active' AND from_country=? AND (expires_at IS NULL OR expires_at>?) LIMIT 1").get(owner.country_code,Date.now()) : null;
        if (protectorate && shipType === "warship")
          return json(res,403,{error:"Votre pays est sous protectorat : la construction de navires de guerre est suspendue jusqu'à la fin du traité."});
        const specs={merchant_ship:{wood:120,iron:20,gold:25},warship:{wood:180,iron:60,gold:50}};
        const cost=specs[shipType];
        if(!owner||!city||!cost||!Number.isInteger(quantity)||quantity<1||quantity>5)return json(res,400,{error:"Construction de flotte invalide"});
        const shipyard=db.prepare("SELECT 1 FROM buildings WHERE country_code=? AND territory_id=? AND building_type='shipyard' AND durability>0").get(owner.country_code,city.territory_id);
        if(!shipyard)return json(res,409,{error:"Un chantier naval opérationnel est nécessaire dans cette ville"});
        ensureEconomy(owner.country_code);
        const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        for(const [resource,amount] of Object.entries(cost))if(economy[resource]<amount*quantity)return json(res,409,{error:"Stock insuffisant : "+resource});
        const now=Date.now(),id=crypto.randomUUID();
        db.transaction(()=>{
          for(const [resource,amount] of Object.entries(cost))db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(amount*quantity,owner.country_code);
          db.prepare("INSERT INTO naval_fleets(id,country_code,city_id,ship_type,quantity,health,created_at) VALUES(?,?,?,?,?,100,?)").run(id,owner.country_code,city.id,shipType,quantity,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('naval.fleet_built',?,?)").run(JSON.stringify({fleetId:id,countryCode:owner.country_code,cityId:city.id,shipType,quantity}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,fleetId:id,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/dispatch-sea"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const origin=db.prepare("SELECT * FROM cities WHERE id=? AND country_code=?").get(input.fromCityId,owner?.country_code);
        const destination=db.prepare("SELECT * FROM cities WHERE id=?").get(input.toCityId);
        const resource=String(input.resource||""),amount=Number(input.amount);
        const resources=["food","wood","stone","gold","iron","coal","oil"];
        if(!owner||!origin||!destination||origin.id===destination.id||!resources.includes(resource)||!Number.isInteger(amount)||amount<1||amount>100000)
          return json(res,400,{error:"Expédition maritime invalide"});
        const relation=db.prepare("SELECT relation FROM diplomacy WHERE status='active' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) ORDER BY created_at DESC LIMIT 1")
          .get(owner.country_code,destination.country_code,destination.country_code,owner.country_code);
        if(destination.country_code!==owner.country_code&&(!relation||!["alliance","non_aggression"].includes(relation.relation)))
          return json(res,409,{error:"Une alliance ou un pacte de non-agression est nécessaire"});
        let escortFleetId=String(input.escortFleetId||"");
        let escort=null;
        if(!escortFleetId&&input.autoEscort===true){
          const candidates=db.prepare("SELECT f.* FROM naval_fleets f WHERE f.country_code=? AND f.city_id=? undefined AND f.health>0 AND f.quantity>0 AND NOT EXISTS(SELECT 1 FROM naval_orders o WHERE o.fleet_id=f.id AND o.status='sailing') AND NOT EXISTS(SELECT 1 FROM naval_battles b WHERE b.status='active' AND (b.attacker_fleet_id=f.id OR b.defender_fleet_id=f.id)) ORDER BY f.quantity DESC").all(owner.country_code,origin.id);
          escort=candidates.find(fleet=>{const reserved=db.prepare("SELECT COALESCE(SUM(escort_quantity),0) AS n FROM shipments WHERE escort_fleet_id=? AND status='in_transit'").get(fleet.id).n;return fleet.quantity-reserved>0;})||null;
          if(escort)escortFleetId=escort.id;
        }
        if(escortFleetId&&!escort){
          escort=escort||db.prepare("SELECT * FROM naval_fleets WHERE id=? AND country_code=? AND city_id=? AND ship_type IN ('warship','frigate','destroyer','submarine','carrier') AND health>0 AND quantity>0").get(escortFleetId,owner.country_code,origin.id);
          if(!escort||escort.city_id!==origin.id)return json(res,409,{error:"La flotte d'escorte doit être présente dans le port de départ"});
          if(db.prepare("SELECT 1 FROM naval_orders WHERE fleet_id=? AND status='sailing'").get(escort.id)||db.prepare("SELECT 1 FROM naval_battles WHERE status='active' AND (attacker_fleet_id=? OR defender_fleet_id=?)").get(escort.id,escort.id))return json(res,409,{error:"La flotte d'escorte est déjà engagée"});
          const reserved=db.prepare("SELECT COALESCE(SUM(escort_quantity),0) AS n FROM shipments WHERE escort_fleet_id=? AND status='in_transit'").get(escort.id).n;
          const escortQuantity=Number(input.escortQuantity||1);
          if(!Number.isInteger(escortQuantity)||escortQuantity<1||escortQuantity>escort.quantity-reserved)return json(res,409,{error:"Nombre de navires d'escorte indisponible"});
          input.escortQuantity=escortQuantity;
        }
        const originPort=db.prepare("SELECT 1 FROM buildings WHERE country_code=? AND territory_id=? AND building_type='port' AND durability>0").get(owner.country_code,origin.territory_id);
        const originYard=db.prepare("SELECT 1 FROM buildings WHERE country_code=? AND territory_id=? AND building_type='shipyard' AND durability>0").get(owner.country_code,origin.territory_id);
        const destinationPort=db.prepare("SELECT 1 FROM buildings WHERE country_code=? AND territory_id=? AND building_type='port' AND durability>0").get(destination.country_code,destination.territory_id);
        if(!originPort||!originYard||!destinationPort)return json(res,409,{error:"Il faut un port et un chantier naval au départ, ainsi qu'un port à destination"});
        const a=provinceCenter(origin.territory_id),b=provinceCenter(destination.territory_id);
        const distance=a&&b?Math.hypot((a.x-b.x)*Math.cos((a.y+b.y)*Math.PI/360),a.y-b.y)*111:100;
        const duration=Math.max(60,Math.ceil(distance*7));
        ensureEconomy(owner.country_code);
        const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        if(economy[resource]<amount)return json(res,409,{error:"Stock insuffisant pour charger le navire"});
        const now=Date.now(),id=crypto.randomUUID();
        db.transaction(()=>{
          db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(amount,owner.country_code);
          db.prepare("INSERT INTO shipments(id,from_country,to_country,from_city_id,to_city_id,resource,amount,transport,distance,dispatched_at,arrives_at,escort_fleet_id,escort_quantity) VALUES(?,?,?,?,?,?,?,'ship',?,?,?,?,?)")
            .run(id,owner.country_code,destination.country_code,origin.id,destination.id,resource,amount,distance,now,now+duration*1000,escort?.id||null,escort?input.escortQuantity:0);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('shipment.dispatched',?,?)")
            .run(JSON.stringify({shipmentId:id,fromCountry:owner.country_code,toCountry:destination.country_code,fromCity:origin.name,toCity:destination.name,resource,amount,distance,transport:"ship"}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,shipmentId:id,duration,distance,transport:"ship",escortFleetId:escort?.id||null,escortQuantity:escort?input.escortQuantity:0,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/military-convoy"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const origin=db.prepare("SELECT * FROM cities WHERE id=? AND country_code=?").get(input.originCityId,owner?.country_code);
        const destinationId=String(input.destinationTerritoryId||"");
        const destination=db.prepare("SELECT * FROM territory_control WHERE territory_id=? AND owner_country=?").get(destinationId,owner?.country_code);
        const amount=Number(input.amount);
        const cargoType=String(input.cargoType||"food");
        const cargo=getConvoyResource(cargoType);
        const originCenter=origin?provinceCenter(origin.territory_id):null;
        const escortGroupId=String(input.escortGroupId||"");
        const escortGroup=escortGroupId?db.prepare("SELECT * FROM unit_groups WHERE id=? AND country_code=? AND quantity>0").get(escortGroupId,owner?.country_code):null;
        if(escortGroupId&&!escortGroup)return json(res,403,{error:"Groupe d'escorte introuvable ou non autorisé."});
        if(escortGroupId&&(!originCenter||!escortGroup||Math.hypot(escortGroup.x-originCenter.x,escortGroup.y-originCenter.y)>2.5))
          return json(res,409,{error:"Le groupe d'escorte doit rejoindre la ville de départ."});
        if(escortGroupId&&(db.prepare("SELECT 1 FROM battles WHERE status='active' AND (attacker_group_id=? OR defender_group_id=?)").get(escortGroupId,escortGroupId)||db.prepare("SELECT 1 FROM unit_orders WHERE group_id=? AND status='moving'").get(escortGroupId)||db.prepare("SELECT 1 FROM worker_orders WHERE group_id=? AND status='gathering'").get(escortGroupId)||db.prepare("SELECT 1 FROM military_convoys WHERE escort_group_id=? AND status='in_transit'").get(escortGroupId)))
          return json(res,409,{error:"Ce groupe est déjà engagé, en déplacement, au travail ou affecté à un autre convoi."});
        if(!owner||!origin||!destination||!cargo||!Number.isInteger(amount)||amount<10||amount>100000)
          return json(res,400,{error:"Convoi invalide : choisissez une ville de départ, une province alliée et une cargaison de 10 à 100 000 unités."});
        const start=originCenter,end=provinceCenter(destinationId);
        if(!start||!end)return json(res,400,{error:"Coordonnées de route indisponibles pour cette province."});
        if(origin.territory_id===destinationId)return json(res,400,{error:"Le convoi doit rejoindre une autre province."});
        ensureEconomy(owner.country_code);
        const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        if(!economy||Number(economy[cargo.economy]||0)<amount)return json(res,409,{error:"Réserves nationales insuffisantes pour cette cargaison."});
        const distance=distanceKm(start,end);
        const duration=Math.max(60,Math.ceil(distance*8));
        const now=Date.now(),id=crypto.randomUUID();
        db.transaction(()=>{
          db.prepare("UPDATE country_economy SET "+cargo.economy+"="+cargo.economy+"-? WHERE country_code=?").run(amount,owner.country_code);
          db.prepare("INSERT INTO military_convoys(id,country_code,origin_city_id,destination_territory_id,amount,start_x,start_y,end_x,end_y,dispatched_at,arrives_at,escort_group_id,cargo_type) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
            .run(id,owner.country_code,origin.id,destinationId,amount,start.x,start.y,end.x,end.y,now,now+duration*1000,escortGroupId||null,cargoType);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military_convoy.dispatched',?,?)")
            .run(JSON.stringify({convoyId:id,countryCode:owner.country_code,originCityId:origin.id,destinationTerritoryId:destinationId,amount,cargoType,distanceKm:Math.round(distance),durationSeconds:duration}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,convoyId:id,cargoType,distanceKm:Math.round(distance),durationSeconds:duration,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/dispatch"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const origin=db.prepare("SELECT * FROM cities WHERE id=? AND country_code=?").get(input.fromCityId,owner?.country_code);
        const destination=db.prepare("SELECT * FROM cities WHERE id=?").get(input.toCityId);
        const resource=String(input.resource||"");
        const amount=Number(input.amount);
        const resources=["food","wood","stone","gold","iron","coal","oil"];
        if(!owner||!origin||!destination||origin.id===destination.id||!resources.includes(resource)||!Number.isInteger(amount)||amount<1||amount>100000)
          return json(res,400,{error:"Expédition invalide"});
        const relation=db.prepare("SELECT relation FROM diplomacy WHERE status='active' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) ORDER BY created_at DESC LIMIT 1")
          .get(owner.country_code,destination.country_code,destination.country_code,owner.country_code);
        if(destination.country_code!==owner.country_code&&(!relation||!["alliance","non_aggression"].includes(relation.relation)))
          return json(res,409,{error:"Un pacte de non-agression ou une alliance est nécessaire pour commercer avec ce pays"});
        const a=provinceCenter(origin.territory_id),b=provinceCenter(destination.territory_id);
        const distance=a&&b?Math.hypot((a.x-b.x)*Math.cos((a.y+b.y)*Math.PI/360),a.y-b.y)*111:100;
        const duration=Math.max(60,Math.ceil(distance*12));
        ensureEconomy(owner.country_code);
        const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        if(economy[resource]<amount)return json(res,409,{error:"Stock insuffisant pour charger la caravane"});
        const now=Date.now(),id=crypto.randomUUID();
        db.transaction(()=>{
          db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(amount,owner.country_code);
          db.prepare("INSERT INTO shipments(id,from_country,to_country,from_city_id,to_city_id,resource,amount,transport,distance,dispatched_at,arrives_at) VALUES(?,?,?,?,?,?,?,'caravan',?,?,?)")
            .run(id,owner.country_code,destination.country_code,origin.id,destination.id,resource,amount,distance,now,now+duration*1000);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('shipment.dispatched',?,?)")
            .run(JSON.stringify({shipmentId:id,fromCountry:owner.country_code,toCountry:destination.country_code,fromCity:origin.name,toCity:destination.name,resource,amount,distance,transport:"caravan"}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,shipmentId:id,duration,distance,transport:"caravan",snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/road"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10_000)req.destroy();});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,403,{error:"Joueur non autorisé"});
        const from=db.prepare("SELECT * FROM cities WHERE id=? AND country_code=?").get(input.fromCityId,owner.country_code);
        const to=db.prepare("SELECT * FROM cities WHERE id=? AND country_code=?").get(input.toCityId,owner.country_code);
        if(!from||!to||from.id===to.id)return json(res,400,{error:"Sélectionnez deux villes différentes de votre pays"});
        const fromOwner=db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(from.territory_id);
        const toOwner=db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(to.territory_id);
        if(fromOwner?.owner_country!==owner.country_code||toOwner?.owner_country!==owner.country_code)
          return json(res,409,{error:"Les deux villes doivent se trouver sur des provinces contrôlées"});
        const existing=db.prepare("SELECT id FROM roads WHERE (from_city_id=? AND to_city_id=?) OR (from_city_id=? AND to_city_id=?)").get(from.id,to.id,to.id,from.id);
        if(existing)return json(res,409,{error:"Une route relie déjà ces deux villes"});
        const a=provinceCenter(from.territory_id),b=provinceCenter(to.territory_id);
        const distance=a&&b?Math.hypot((a.x-b.x)*Math.cos((a.y+b.y)*Math.PI/360),a.y-b.y)*111:100;
        const woodCost=Math.max(20,Math.ceil(distance*1.5));
        const stoneCost=Math.max(10,Math.ceil(distance*.7));
        const duration=Math.max(60,Math.ceil(distance*12));
        ensureEconomy(owner.country_code);
        const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        if(economy.wood<woodCost||economy.stone<stoneCost)return json(res,409,{error:"Ressources insuffisantes pour cette route",woodRequired:woodCost,stoneRequired:stoneCost});
        const now=Date.now(),id=crypto.randomUUID();
        db.transaction(()=>{
          db.prepare("UPDATE country_economy SET wood=wood-?,stone=stone-? WHERE country_code=?").run(woodCost,stoneCost,owner.country_code);
          db.prepare("INSERT INTO roads(id,country_code,from_city_id,to_city_id,length,cost_gold,started_at,completes_at,last_income_at) VALUES(?,?,?,?,?,0,?,?,?)")
            .run(id,owner.country_code,from.id,to.id,distance,now,now+duration*1000,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('road.started',?,?)")
            .run(JSON.stringify({roadId:id,countryCode:owner.country_code,fromCity:from.name,toCity:to.name,distance,woodCost,stoneCost}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,roadId:id,woodCost,stoneCost,duration,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }
  if (req.method === "POST" && url.pathname === "/api/garrison") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input = JSON.parse(body || "{}");
        const owner = db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const group = db.prepare("SELECT * FROM unit_groups WHERE id=?").get(input.groupId);
        const territory = db.prepare("SELECT * FROM territory_control WHERE territory_id=?").get(input.territoryId);
        const quantity = Math.floor(Number(input.quantity));
        if (!owner || !group || group.country_code !== owner.country_code)
          return json(res,403,{error:"Groupe militaire non autorisé"});
        if (!territory || territory.owner_country !== owner.country_code)
          return json(res,403,{error:"Cette province n'est pas sous votre contrôle"});
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > group.quantity)
          return json(res,400,{error:"Effectif de garnison invalide"});
        const existing = db.prepare("SELECT id FROM garrisons WHERE territory_id=? AND unit_type=?").get(territory.territory_id,group.unit_type);
        db.transaction(() => {
          db.prepare("UPDATE unit_groups SET quantity=quantity-? WHERE id=?").run(quantity,group.id);
          db.prepare("DELETE FROM unit_groups WHERE id=? AND quantity<=0").run(group.id);
          if(existing) db.prepare("UPDATE garrisons SET quantity=quantity+? WHERE id=?").run(quantity,existing.id);
          else db.prepare("INSERT INTO garrisons(id,territory_id,owner_country,unit_type,quantity,created_at) VALUES(?,?,?,?,?,?)")
            .run(crypto.randomUUID(),territory.territory_id,owner.country_code,group.unit_type,quantity,Date.now());
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('garrison.deployed',?,?)")
            .run(JSON.stringify({territoryId:territory.territory_id,countryCode:owner.country_code,unitType:group.unit_type,quantity}),Date.now());
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,snapshot});
      } catch(error) { return json(res,400,{error:error.message||"Invalid JSON"}); }
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/garrison/release") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input = JSON.parse(body || "{}");
        const owner = db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const garrison = db.prepare("SELECT * FROM garrisons WHERE id=?").get(input.garrisonId);
        const quantity = Math.floor(Number(input.quantity));
        if (!owner || !garrison || garrison.owner_country !== owner.country_code)
          return json(res,403,{error:"Garnison non autorisée"});
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > garrison.quantity)
          return json(res,400,{error:"Effectif invalide"});
        const releasePoint=provinceCenter(garrison.territory_id);
        if(!releasePoint)return json(res,409,{error:"Centre de province indisponible pour libérer cette garnison"});
        db.transaction(() => {
          db.prepare("UPDATE garrisons SET quantity=quantity-? WHERE id=?").run(quantity,garrison.id);
          db.prepare("DELETE FROM garrisons WHERE id=? AND quantity<=0").run(garrison.id);
          db.prepare("INSERT INTO unit_groups(id,country_code,unit_type,quantity,x,y,created_at) VALUES(?,?,?,?,?,?,?)")
            .run(crypto.randomUUID(),owner.country_code,garrison.unit_type,quantity,releasePoint.x,releasePoint.y,Date.now());
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('garrison.released',?,?)")
            .run(JSON.stringify({territoryId:garrison.territory_id,countryCode:owner.country_code,unitType:garrison.unit_type,quantity}),Date.now());
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,snapshot});
      } catch(error) { return json(res,400,{error:error.message||"Invalid JSON"}); }
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/front/assign") {
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy();});
    req.on("end",()=>{try{
      const input=JSON.parse(body||"{}");
      const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
      const army=db.prepare("SELECT * FROM military_armies WHERE id=?").get(input.armyId);
      const enemyCountry=String(input.enemyCountry||"").trim().toUpperCase();
      const assignmentType=String(input.assignmentType||"frontline");
      const posture=String(input.posture||"defensive");
      const territoryId=input.territoryId==null?"":String(input.territoryId);
      if(!owner||!army||army.country_code!==owner.country_code)return json(res,403,{error:"Armée introuvable ou non autorisée"});
      if(!/^[A-Z]{2}$/.test(enemyCountry)||enemyCountry===owner.country_code)return json(res,400,{error:"Pays adverse invalide"});
      if(!["frontline","reserve"].includes(assignmentType)||!["defensive","balanced","offensive"].includes(posture))return json(res,400,{error:"Affectation ou posture invalide"});
      if(assignmentType==="frontline"&&!territoryId)return json(res,400,{error:"Une province nationale est nécessaire pour tenir un secteur"});
      if(assignmentType==="reserve"&&territoryId)return json(res,400,{error:"Une armée de réserve ne peut pas occuper un secteur de front"});
      const atWar=db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) LIMIT 1").get(owner.country_code,enemyCountry,enemyCountry,owner.country_code);
      if(!atWar)return json(res,409,{error:"Un état de guerre actif est nécessaire"});
      if(assignmentType==="frontline"){
        const territory=db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(territoryId);
        if(!territory||territory.owner_country!==owner.country_code)return json(res,403,{error:"Le secteur doit être une province contrôlée par votre pays"});
        const center=provinceCenter(territoryId);
        const groups=db.prepare("SELECT DISTINCT u.x,u.y FROM military_army_members am JOIN military_division_members dm ON dm.division_id=am.division_id JOIN military_formation_members fm ON fm.formation_id=dm.formation_id JOIN unit_groups u ON u.id=fm.group_id WHERE am.army_id=? AND u.country_code=? AND u.quantity>0").all(army.id,owner.country_code);
        if(groups.length<2)return json(res,409,{error:"Cette armée ne possède pas assez de groupes actifs"});
        if(!center||groups.every(group=>Math.hypot(group.x-center.x,group.y-center.y)>8))return json(res,409,{error:"L'armée doit être déployée à proximité du secteur choisi"});
      }
      const existing=db.prepare("SELECT * FROM military_front_assignments WHERE army_id=?").get(army.id);
      if(assignmentType==="frontline"){
        const occupied=db.prepare("SELECT army_id FROM military_front_assignments WHERE country_code=? AND enemy_country=? AND territory_id=? AND assignment_type='frontline' AND army_id<>?").get(owner.country_code,enemyCountry,territoryId,army.id);
        if(occupied)return json(res,409,{error:"Ce secteur est déjà tenu par une autre armée"});
      }
      const now=Date.now(),id=existing?.id||crypto.randomUUID();
      db.prepare("INSERT INTO military_front_assignments(id,army_id,country_code,enemy_country,territory_id,assignment_type,posture,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(army_id) DO UPDATE SET country_code=excluded.country_code,enemy_country=excluded.enemy_country,territory_id=excluded.territory_id,assignment_type=excluded.assignment_type,posture=excluded.posture,updated_at=excluded.updated_at").run(id,army.id,owner.country_code,enemyCountry,assignmentType==="reserve"?null:territoryId,assignmentType,posture,existing?.created_at||now,now);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.front_assignment_changed',?,?)").run(JSON.stringify({armyId:army.id,countryCode:owner.country_code,enemyCountry,territoryId:assignmentType==="reserve"?null:territoryId,assignmentType,posture}),now);
      const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
      return json(res,200,{ok:true,assignmentId:id,snapshot});
    }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}});
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/army/operation/start") {
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy();});
    req.on("end",()=>{try{
      const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
      const army=db.prepare("SELECT * FROM military_armies WHERE id=?").get(input.armyId),territoryId=String(input.targetTerritoryId||"");
      if(!owner||!army||army.country_code!==owner.country_code)return json(res,403,{error:"Armée introuvable ou non autorisée"});
      const territory=db.prepare("SELECT * FROM territory_control WHERE territory_id=?").get(territoryId);
      if(!territory||territory.owner_country===owner.country_code)return json(res,400,{error:"La cible doit être une province contrôlée par un autre pays"});
      const atWar=db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) LIMIT 1").get(owner.country_code,territory.owner_country,territory.owner_country,owner.country_code);
      if(!atWar)return json(res,409,{error:"Une guerre active est nécessaire contre le propriétaire de la province"});
      if(db.prepare("SELECT 1 FROM military_operations WHERE army_id=? AND status='in_progress'").get(army.id))return json(res,409,{error:"Cette armée mène déjà une opération"});
      const target=provinceCenter(territoryId);if(!target)return json(res,400,{error:"Centre géographique de la province indisponible"});
      const groups=db.prepare("SELECT DISTINCT u.* FROM military_army_members am JOIN military_division_members dm ON dm.division_id=am.division_id JOIN military_formation_members fm ON fm.formation_id=dm.formation_id JOIN unit_groups u ON u.id=fm.group_id WHERE am.army_id=? AND u.country_code=? AND u.quantity>0 ORDER BY u.id").all(army.id,owner.country_code);
      if(groups.length<2)return json(res,409,{error:"Cette armée ne possède pas assez de groupes actifs"});
      const orders=[];
      for(const group of groups){
        if(db.prepare("SELECT 1 FROM battles WHERE status='active' AND (attacker_group_id=? OR defender_group_id=?)").get(group.id,group.id))return json(res,409,{error:"Une unité de l'armée combat actuellement"});
        if(db.prepare("SELECT 1 FROM worker_orders WHERE group_id=? AND status='gathering'").get(group.id)||db.prepare("SELECT 1 FROM construction_workers WHERE group_id=? AND status='working'").get(group.id)||db.prepare("SELECT 1 FROM military_convoys WHERE escort_group_id=? AND status='in_transit'").get(group.id))return json(res,409,{error:"Une unité de l'armée est affectée à une mission incompatible"});
        const route=landRouter.buildRoute({x:group.x,y:group.y},{x:target.x,y:target.y});if(!route)return json(res,409,{error:"Aucun itinéraire terrestre praticable pour toute l'armée"});
        orders.push({group,route,id:crypto.randomUUID()});
      }
      const now=Date.now(),operationId=crypto.randomUUID();
      db.transaction(()=>{
        db.prepare("INSERT INTO military_operations(id,army_id,country_code,target_country,target_territory_id,operation_type,status,progress,created_at) VALUES(?,?,?,?,?,'capture_territory','in_progress',0,?)").run(operationId,army.id,owner.country_code,territory.owner_country,territoryId,now);
        for(const item of orders){db.prepare("UPDATE unit_orders SET status='replaced' WHERE group_id=? AND status='moving'").run(item.group.id);db.prepare("INSERT INTO unit_orders(id,group_id,country_code,order_type,target_x,target_y,issued_at,last_update_at,path_json,path_progress) VALUES(?,?,?,'move',?,?,?,?,?,0)").run(item.id,item.group.id,owner.country_code,target.x,target.y,now,now,JSON.stringify(item.route));}
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.operation_started',?,?)").run(JSON.stringify({operationId,armyId:army.id,countryCode:owner.country_code,targetCountry:territory.owner_country,targetTerritoryId:territoryId,groupIds:orders.map(item=>item.group.id)}),now);
      })();
      const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});return json(res,201,{ok:true,operationId,orderedGroups:orders.length,snapshot});
    }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}});return;
  }
  if (req.method === "POST" && url.pathname === "/api/army/create") {
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy();});
    req.on("end",()=>{
      try {
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const ids=Array.isArray(input.divisionIds)?[...new Set(input.divisionIds.map(id=>String(id)))]:[];
        const name=String(input.name||"").trim().replace(/\s+/g," ").slice(0,40);
        if(!owner)return json(res,401,{error:"Connexion requise"});
        if(name.length<3)return json(res,400,{error:"Le nom de l'armée doit contenir au moins trois caractères"});
        if(ids.length<2||ids.length>4)return json(res,400,{error:"Une armée doit réunir entre 2 et 4 divisions"});
        const marks=ids.map(()=>"?").join(",");
        const divisions=db.prepare("SELECT * FROM military_divisions WHERE id IN ("+marks+") AND country_code=?").all(...ids,owner.country_code);
        if(divisions.length!==ids.length)return json(res,403,{error:"Toutes les divisions doivent appartenir à votre pays"});
        let center=null;
        for(const division of divisions){
          if(db.prepare("SELECT 1 FROM military_army_members WHERE division_id=?").get(division.id))return json(res,409,{error:"Une division appartient déjà à une armée"});
          const groups=db.prepare("SELECT u.* FROM military_division_members dm JOIN military_formation_members fm ON fm.formation_id=dm.formation_id JOIN unit_groups u ON u.id=fm.group_id WHERE dm.division_id=? AND u.quantity>0").all(division.id);
          if(groups.length<2)return json(res,409,{error:"Chaque division doit contenir des groupes actifs"});
          const point={x:groups.reduce((n,g)=>n+g.x,0)/groups.length,y:groups.reduce((n,g)=>n+g.y,0)/groups.length};
          if(center&&Math.hypot(point.x-center.x,point.y-center.y)>3)return json(res,409,{error:"Les divisions doivent être rassemblées à moins de 3 unités de carte"});
          if(!center)center=point;
          for(const group of groups){
            if(db.prepare("SELECT 1 FROM battles WHERE status='active' AND (attacker_group_id=? OR defender_group_id=?)").get(group.id,group.id))return json(res,409,{error:"Une unité de l'armée combat actuellement"});
            if(db.prepare("SELECT 1 FROM unit_orders WHERE group_id=? AND status='moving'").get(group.id))return json(res,409,{error:"Arrêtez les déplacements avant de créer l'armée"});
            if(db.prepare("SELECT 1 FROM worker_orders WHERE group_id=? AND status='gathering'").get(group.id)||db.prepare("SELECT 1 FROM construction_workers WHERE group_id=? AND status='working'").get(group.id)||db.prepare("SELECT 1 FROM military_convoys WHERE escort_group_id=? AND status='in_transit'").get(group.id))return json(res,409,{error:"Une unité de l'armée est affectée à une mission incompatible"});
          }
        }
        const id=crypto.randomUUID(),now=Date.now();
        db.transaction(()=>{db.prepare("INSERT INTO military_armies(id,country_code,name,created_at) VALUES(?,?,?,?)").run(id,owner.country_code,name,now);const insert=db.prepare("INSERT INTO military_army_members(army_id,division_id,assigned_at) VALUES(?,?,?)");for(const divisionId of ids)insert.run(id,divisionId,now);db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.army_created',?,?)").run(JSON.stringify({armyId:id,countryCode:owner.country_code,name,divisionIds:ids}),now);})();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});return json(res,201,{ok:true,armyId:id,divisionCount:ids.length,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }
  if (req.method === "POST" && url.pathname === "/api/army/general/appoint") {
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy();});
    req.on("end",()=>{try{
      const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
      const army=db.prepare("SELECT * FROM military_armies WHERE id=?").get(input.armyId),name=String(input.name||"").trim().replace(/\s+/g," ").slice(0,40),specialty=String(input.specialty||"command");
      if(!owner||!army||army.country_code!==owner.country_code)return json(res,403,{error:"Armée introuvable ou non autorisée"});
      if(name.length<3)return json(res,400,{error:"Le nom du général doit contenir au moins trois caractères"});
      if(!["command","assault","defense","logistics"].includes(specialty))return json(res,400,{error:"Spécialisation invalide"});
      if(db.prepare("SELECT 1 FROM military_army_generals WHERE army_id=?").get(army.id))return json(res,409,{error:"Cette armée possède déjà un général en chef"});
      const id=crypto.randomUUID(),now=Date.now();
      db.prepare("INSERT INTO military_army_generals(id,army_id,country_code,name,specialty,level,experience,command_rating,created_at) VALUES(?,?,?,?,?,1,0,1,?)").run(id,army.id,owner.country_code,name,specialty,now);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.army_general_appointed',?,?)").run(JSON.stringify({generalId:id,armyId:army.id,countryCode:owner.country_code,name,specialty}),now);
      const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});return json(res,201,{ok:true,generalId:id,snapshot});
    }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}});return;
  }
  if (req.method === "POST" && url.pathname === "/api/division/general/appoint") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const division=db.prepare("SELECT * FROM military_divisions WHERE id=?").get(input.divisionId);
        const name=String(input.name||"").trim().replace(/\s+/g," ").slice(0,40);
        const specialty=String(input.specialty||"command");
        if(!owner||!division||division.country_code!==owner.country_code) return json(res,403,{error:"Division introuvable ou non autorisée"});
        if(name.length<3) return json(res,400,{error:"Le nom du général doit contenir au moins 3 caractères"});
        if(!["command","assault","defense","logistics"].includes(specialty)) return json(res,400,{error:"Spécialisation invalide"});
        if(db.prepare("SELECT 1 FROM military_division_generals WHERE division_id=?").get(division.id)) return json(res,409,{error:"Cette division possède déjà un général"});
        const id=crypto.randomUUID(),timestamp=Date.now();
        db.prepare("INSERT INTO military_division_generals(id,division_id,country_code,name,specialty,level,experience,command_rating,created_at) VALUES(?,?,?,?,?,1,0,1,?)").run(id,division.id,owner.country_code,name,specialty,timestamp);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.division_general_appointed',?,?)").run(JSON.stringify({generalId:id,divisionId:division.id,countryCode:owner.country_code,name,specialty}),timestamp);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,generalId:id,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/division/create") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const ids=Array.isArray(input.formationIds)?[...new Set(input.formationIds.map(id=>String(id)))]:[];
        const name=String(input.name||"").trim().replace(/\s+/g," ").slice(0,40);
        if(!owner)return json(res,401,{error:"Connexion requise"});
        if(name.length<3)return json(res,400,{error:"Le nom de la division doit contenir au moins 3 caractères"});
        if(ids.length<2||ids.length>6)return json(res,400,{error:"Une division doit réunir entre 2 et 6 corps"});
        const placeholders=ids.map(()=>"?").join(",");
        const formations=db.prepare("SELECT * FROM military_formations WHERE id IN ("+placeholders+") AND country_code=?").all(...ids,owner.country_code);
        if(formations.length!==ids.length)return json(res,403,{error:"Tous les corps doivent appartenir à votre pays"});
        let referenceCenter=null;
        for(const formation of formations){
          if(db.prepare("SELECT 1 FROM military_division_members WHERE formation_id=?").get(formation.id))
            return json(res,409,{error:"Un corps appartient déjà à une division"});
          const groups=db.prepare("SELECT u.* FROM military_formation_members m JOIN unit_groups u ON u.id=m.group_id WHERE m.formation_id=? AND u.quantity>0").all(formation.id);
          if(groups.length<2)return json(res,409,{error:"Chaque corps doit contenir au moins deux groupes actifs"});
          const center={x:groups.reduce((sum,g)=>sum+g.x,0)/groups.length,y:groups.reduce((sum,g)=>sum+g.y,0)/groups.length};
          if(referenceCenter&&Math.hypot(center.x-referenceCenter.x,center.y-referenceCenter.y)>2.5)
            return json(res,409,{error:"Les corps doivent être rassemblés à moins de 2,5 unités de carte"});
          if(!referenceCenter)referenceCenter=center;
          for(const group of groups){
            if(db.prepare("SELECT 1 FROM battles WHERE status='active' AND (attacker_group_id=? OR defender_group_id=?)").get(group.id,group.id))
              return json(res,409,{error:"Un groupe d'un corps sélectionné combat actuellement"});
            if(db.prepare("SELECT 1 FROM unit_orders WHERE group_id=? AND status='moving'").get(group.id))
              return json(res,409,{error:"Arrêtez les déplacements avant de créer la division"});
            if(db.prepare("SELECT 1 FROM worker_orders WHERE group_id=? AND status='gathering'").get(group.id) ||
               db.prepare("SELECT 1 FROM construction_workers WHERE group_id=? AND status='working'").get(group.id) ||
               db.prepare("SELECT 1 FROM military_convoys WHERE escort_group_id=? AND status='in_transit'").get(group.id))
              return json(res,409,{error:"Un groupe d'un corps sélectionné est affecté à une mission incompatible"});
          }
        }
        const id=crypto.randomUUID(),timestamp=Date.now();
        db.transaction(()=>{
          db.prepare("INSERT INTO military_divisions(id,country_code,name,created_at) VALUES(?,?,?,?)").run(id,owner.country_code,name,timestamp);
          const insert=db.prepare("INSERT INTO military_division_members(division_id,formation_id,assigned_at) VALUES(?,?,?)");
          for(const formationId of ids)insert.run(id,formationId,timestamp);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.division_created',?,?)")
            .run(JSON.stringify({divisionId:id,countryCode:owner.country_code,name,formationIds:ids}),timestamp);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,divisionId:id,formationCount:ids.length,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/general/appoint") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const formation=db.prepare("SELECT * FROM military_formations WHERE id=?").get(input.formationId);
        const name=String(input.name||"").trim().replace(/\s+/g," ").slice(0,40);
        const specialty=String(input.specialty||"command");
        if(!owner||!formation||formation.country_code!==owner.country_code)
          return json(res,403,{error:"Corps d'armée introuvable ou non autorisé"});
        if(name.length<3)return json(res,400,{error:"Le nom du général doit contenir au moins 3 caractères"});
        if(!["command","assault","defense","logistics"].includes(specialty))
          return json(res,400,{error:"Spécialisation de général invalide"});
        if(db.prepare("SELECT 1 FROM military_generals WHERE formation_id=?").get(formation.id))
          return json(res,409,{error:"Ce corps possède déjà un général"});
        const id=crypto.randomUUID(),timestamp=Date.now();
        db.prepare("INSERT INTO military_generals(id,formation_id,country_code,name,specialty,level,experience,command_rating,created_at) VALUES(?,?,?,?,?,1,0,1,?)")
          .run(id,formation.id,owner.country_code,name,specialty,timestamp);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.general_appointed',?,?)")
          .run(JSON.stringify({generalId:id,formationId:formation.id,countryCode:owner.country_code,name,specialty}),timestamp);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,generalId:id,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/army/order") {
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy();});
    req.on("end",()=>{
      try {
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const army=db.prepare("SELECT * FROM military_armies WHERE id=?").get(input.armyId);
        const x=Number(input.x),y=Number(input.y);
        if(!owner||!army||army.country_code!==owner.country_code)return json(res,403,{error:"Armée introuvable ou non autorisée"});
        if(!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>100000||Math.abs(y)>100000)return json(res,400,{error:"Coordonnées invalides"});
        const groups=db.prepare("SELECT DISTINCT u.* FROM military_army_members am JOIN military_division_members dm ON dm.division_id=am.division_id JOIN military_formation_members fm ON fm.formation_id=dm.formation_id JOIN unit_groups u ON u.id=fm.group_id WHERE am.army_id=? AND u.country_code=? AND u.quantity>0 ORDER BY u.id").all(army.id,owner.country_code);
        if(groups.length<2)return json(res,409,{error:"Cette armée ne possède pas assez de groupes actifs"});
        const orders=[];
        for(const group of groups){
          if(db.prepare("SELECT 1 FROM battles WHERE status='active' AND (attacker_group_id=? OR defender_group_id=?)").get(group.id,group.id))return json(res,409,{error:"Une unité de l'armée est engagée dans une bataille"});
          if(db.prepare("SELECT 1 FROM worker_orders WHERE group_id=? AND status='gathering'").get(group.id)||db.prepare("SELECT 1 FROM construction_workers WHERE group_id=? AND status='working'").get(group.id)||db.prepare("SELECT 1 FROM military_convoys WHERE escort_group_id=? AND status='in_transit'").get(group.id))return json(res,409,{error:"Une unité de l'armée est affectée à une mission incompatible"});
          const route=landRouter.buildRoute({x:group.x,y:group.y},{x,y});
          if(!route)return json(res,409,{error:"Aucun itinéraire terrestre praticable pour tous les groupes"});
          orders.push({group,route,id:crypto.randomUUID()});
        }
        const now=Date.now();db.transaction(()=>{for(const item of orders){db.prepare("UPDATE unit_orders SET status='replaced' WHERE group_id=? AND status='moving'").run(item.group.id);db.prepare("INSERT INTO unit_orders(id,group_id,country_code,order_type,target_x,target_y,issued_at,last_update_at,path_json,path_progress) VALUES(?,?,?,'move',?,?,?,?,?,0)").run(item.id,item.group.id,owner.country_code,x,y,now,now,JSON.stringify(item.route));}db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.army_order',?,?)").run(JSON.stringify({armyId:army.id,countryCode:owner.country_code,groupIds:orders.map(v=>v.group.id),x,y}),now);})();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});return json(res,201,{ok:true,armyId:army.id,orderedGroups:orders.length,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }
  if (req.method === "POST" && url.pathname === "/api/formation/order") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const formation=db.prepare("SELECT * FROM military_formations WHERE id=?").get(input.formationId);
        const x=Number(input.x),y=Number(input.y);
        if(!owner||!formation||formation.country_code!==owner.country_code)
          return json(res,403,{error:"Corps d'armée introuvable ou non autorisé"});
        if(!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>100000||Math.abs(y)>100000)
          return json(res,400,{error:"Coordonnées invalides"});
        const groups=db.prepare("SELECT u.* FROM military_formation_members m JOIN unit_groups u ON u.id=m.group_id WHERE m.formation_id=? AND u.country_code=? AND u.quantity>0 ORDER BY u.id").all(formation.id,owner.country_code);
        if(groups.length<2)return json(res,409,{error:"Ce corps ne possède pas assez de groupes actifs"});
        const orders=[];
        for(const group of groups){
          if(db.prepare("SELECT 1 FROM battles WHERE status='active' AND (attacker_group_id=? OR defender_group_id=?)").get(group.id,group.id))
            return json(res,409,{error:"Un groupe du corps est engagé dans une bataille"});
          if(db.prepare("SELECT 1 FROM worker_orders WHERE group_id=? AND status='gathering'").get(group.id) ||
             db.prepare("SELECT 1 FROM construction_workers WHERE group_id=? AND status='working'").get(group.id) ||
             db.prepare("SELECT 1 FROM military_convoys WHERE escort_group_id=? AND status='in_transit'").get(group.id))
            return json(res,409,{error:"Un groupe du corps est affecté à une mission incompatible"});
          const route=landRouter.buildRoute({x:group.x,y:group.y},{x,y});
          if(!route)return json(res,409,{error:"Aucun itinéraire terrestre praticable pour tous les groupes du corps"});
          orders.push({group,route,id:crypto.randomUUID()});
        }
        const timestamp=Date.now();
        db.transaction(()=>{
          for(const item of orders){
            db.prepare("UPDATE unit_orders SET status='replaced' WHERE group_id=? AND status='moving'").run(item.group.id);
            db.prepare("INSERT INTO unit_orders(id,group_id,country_code,order_type,target_x,target_y,issued_at,last_update_at,path_json,path_progress) VALUES(?,?,?,'move',?,?,?,?,?,0)")
              .run(item.id,item.group.id,owner.country_code,x,y,timestamp,timestamp,JSON.stringify(item.route));
          }
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.formation_order',?,?)")
            .run(JSON.stringify({formationId:formation.id,countryCode:owner.country_code,groupIds:orders.map(item=>item.group.id),x,y}),timestamp);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,formationId:formation.id,orderedGroups:orders.length,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/formation/create") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const ids=Array.isArray(input.groupIds)?[...new Set(input.groupIds.map(id=>String(id)))]:[];
        const name=String(input.name||"").trim().replace(/\s+/g," ").slice(0,40);
        if(!owner)return json(res,401,{error:"Connexion requise"});
        if(name.length<3)return json(res,400,{error:"Le nom du corps doit contenir au moins 3 caractères"});
        if(ids.length<2||ids.length>12)return json(res,400,{error:"Un corps d'armée doit contenir entre 2 et 12 groupes"});
        const placeholders=ids.map(()=>"?").join(",");
        const groups=db.prepare("SELECT * FROM unit_groups WHERE id IN ("+placeholders+") AND country_code=? AND quantity>0").all(...ids,owner.country_code);
        if(groups.length!==ids.length)return json(res,403,{error:"Tous les groupes doivent appartenir à votre pays et être actifs"});
        for(const group of groups){
          if(db.prepare("SELECT 1 FROM military_formation_members WHERE group_id=?").get(group.id))
            return json(res,409,{error:"Un groupe appartient déjà à un corps d'armée"});
          if(db.prepare("SELECT 1 FROM battles WHERE status='active' AND (attacker_group_id=? OR defender_group_id=?)").get(group.id,group.id))
            return json(res,409,{error:"Une armée engagée dans une bataille ne peut pas rejoindre un corps"});
          if(db.prepare("SELECT 1 FROM unit_orders WHERE group_id=? AND status='moving'").get(group.id))
            return json(res,409,{error:"Arrêtez les déplacements avant de former un corps"});
          if(db.prepare("SELECT 1 FROM worker_orders WHERE group_id=? AND status='gathering'").get(group.id) ||
             db.prepare("SELECT 1 FROM construction_workers WHERE group_id=? AND status='working'").get(group.id))
            return json(res,409,{error:"Une unité affectée à un travail ne peut pas rejoindre un corps"});
          if(db.prepare("SELECT 1 FROM military_convoys WHERE escort_group_id=? AND status='in_transit'").get(group.id))
            return json(res,409,{error:"Une escorte de convoi ne peut pas rejoindre un corps"});
        }
        const origin=groups[0];
        if(groups.some(group=>Math.hypot(group.x-origin.x,group.y-origin.y)>2.5))
          return json(res,409,{error:"Rassemblez les groupes à moins de 2,5 unités de carte"});
        const types=new Set(groups.map(group=>group.unit_type));
        const formationType=types.size===1&&types.has("infantry")?"infantry":
          types.size===1&&types.has("cavalry")?"armored":
          types.size===1&&types.has("siege")?"mechanized":"mixed";
        const id=crypto.randomUUID(),timestamp=Date.now();
        db.transaction(()=>{
          db.prepare("INSERT INTO military_formations(id,country_code,name,formation_type,created_at) VALUES(?,?,?,?,?)")
            .run(id,owner.country_code,name,formationType,timestamp);
          const insert=db.prepare("INSERT INTO military_formation_members(formation_id,group_id,assigned_at) VALUES(?,?,?)");
          for(const group of groups)insert.run(id,group.id,timestamp);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.formation_created',?,?)")
            .run(JSON.stringify({formationId:id,countryCode:owner.country_code,name,formationType,groupIds:ids}),timestamp);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,formationId:id,formationType,memberCount:groups.length,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/unit-merge") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input = JSON.parse(body || "{}");
        const owner = db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const target = db.prepare("SELECT * FROM unit_groups WHERE id=?").get(input.targetGroupId);
        const source = db.prepare("SELECT * FROM unit_groups WHERE id=?").get(input.sourceGroupId);
        if (!owner || !target || !source || target.id === source.id ||
            target.country_code !== owner.country_code || source.country_code !== owner.country_code)
          return json(res,403,{error:"Les deux armées doivent appartenir à votre pays"});
        if (target.unit_type !== source.unit_type)
          return json(res,409,{error:"Seules deux armées du même type peuvent être regroupées"});
        if (target.quantity + source.quantity > 10000)
          return json(res,400,{error:"Le groupe dépasserait la limite de 10 000 soldats"});
        const distance=Math.hypot(target.x-source.x,target.y-source.y);
        if (distance > 1)
          return json(res,409,{error:"Les deux armées doivent être à moins d'une unité de carte l'une de l'autre"});
        for (const group of [target,source]) {
          if (db.prepare("SELECT 1 FROM battles WHERE status='active' AND (attacker_group_id=? OR defender_group_id=?) LIMIT 1").get(group.id,group.id))
            return json(res,409,{error:"Une armée engagée dans une bataille ne peut pas être regroupée"});
          if (db.prepare("SELECT 1 FROM unit_orders WHERE group_id=? AND status='moving' LIMIT 1").get(group.id))
            return json(res,409,{error:"Les deux armées doivent être à l'arrêt"});
          if (db.prepare("SELECT 1 FROM worker_orders WHERE group_id=? AND status='gathering' LIMIT 1").get(group.id))
            return json(res,409,{error:"Une armée affectée au travail ne peut pas être regroupée"});
          if (db.prepare("SELECT 1 FROM military_convoys WHERE escort_group_id=? AND status='in_transit' LIMIT 1").get(group.id))
            return json(res,409,{error:"Une armée escortant un convoi ne peut pas être regroupée"});
        }
        const total=target.quantity+source.quantity;
        const morale=(target.morale*target.quantity+source.morale*source.quantity)/total;
        const x=(target.x*target.quantity+source.x*source.quantity)/total;
        const y=(target.y*target.quantity+source.y*source.quantity)/total;
        const timestamp=Date.now();
        db.transaction(()=>{
          db.prepare("UPDATE unit_groups SET quantity=?,morale=?,x=?,y=? WHERE id=?")
            .run(total,morale,x,y,target.id);
          db.prepare("DELETE FROM unit_groups WHERE id=?").run(source.id);
          db.prepare("DELETE FROM battle_group_orders WHERE group_id=?").run(source.id);
          db.prepare("DELETE FROM battle_special_orders WHERE group_id=?").run(source.id);
          db.prepare("DELETE FROM battle_assault_orders WHERE group_id=?").run(source.id);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('unit.groups_merged',?,?)")
            .run(JSON.stringify({countryCode:owner.country_code,targetGroupId:target.id,removedGroupId:source.id,unitType:target.unit_type,quantity:total,sourceQuantity:source.quantity,targetQuantity:target.quantity}),timestamp);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,groupId:target.id,quantity:total,snapshot});
      } catch(error) { return json(res,400,{error:error.message||"Invalid JSON"}); }
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/unit-split") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input = JSON.parse(body || "{}");
        const owner = db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const group = db.prepare("SELECT * FROM unit_groups WHERE id=?").get(input.groupId);
        const quantity = Math.floor(Number(input.quantity));
        if (!owner || !group || group.country_code !== owner.country_code)
          return json(res,403,{error:"Groupe militaire introuvable ou non autorisé"});
        if (!Number.isInteger(quantity) || quantity < 1 || quantity >= group.quantity)
          return json(res,400,{error:"La division doit laisser au moins un soldat dans chaque groupe"});
        if (db.prepare("SELECT 1 FROM battles WHERE status='active' AND (attacker_group_id=? OR defender_group_id=?) LIMIT 1").get(group.id,group.id))
          return json(res,409,{error:"Une armée engagée dans une bataille ne peut pas être divisée"});
        if (db.prepare("SELECT 1 FROM unit_orders WHERE group_id=? AND status='moving' LIMIT 1").get(group.id))
          return json(res,409,{error:"Arrêtez le déplacement avant de diviser cette armée"});
        if (db.prepare("SELECT 1 FROM worker_orders WHERE group_id=? AND status='gathering' LIMIT 1").get(group.id))
          return json(res,409,{error:"Retirez d'abord cette unité de son travail"});
        if (db.prepare("SELECT 1 FROM military_convoys WHERE escort_group_id=? AND status='in_transit' LIMIT 1").get(group.id))
          return json(res,409,{error:"Une armée escortant un convoi ne peut pas être divisée"});
        const newGroupId=crypto.randomUUID(),timestamp=Date.now();
        db.transaction(()=>{
          db.prepare("UPDATE unit_groups SET quantity=quantity-? WHERE id=?").run(quantity,group.id);
          db.prepare("INSERT INTO unit_groups(id,country_code,unit_type,quantity,x,y,morale,created_at) VALUES(?,?,?,?,?,?,?,?)")
            .run(newGroupId,group.country_code,group.unit_type,quantity,group.x,group.y,group.morale,timestamp);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('unit.group_split',?,?)")
            .run(JSON.stringify({sourceGroupId:group.id,newGroupId,countryCode:group.country_code,unitType:group.unit_type,quantity,remainingQuantity:group.quantity-quantity}),timestamp);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,newGroupId,remainingQuantity:group.quantity-quantity,snapshot});
      } catch(error) { return json(res,400,{error:error.message||"Invalid JSON"}); }
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/unit-order") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input = JSON.parse(body || "{}");
        const owner = db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const group = db.prepare("SELECT * FROM unit_groups WHERE id=?").get(input.groupId);
        const x = Number(input.x), y = Number(input.y);
        if (!owner || !group || group.country_code !== owner.country_code)
          return json(res, 403, { error: "Groupe militaire introuvable ou non autorisé" });
        if(db.prepare("SELECT 1 FROM military_convoys WHERE escort_group_id=? AND status='in_transit'").get(group.id))
          return json(res,409,{error:"Ce groupe escorte actuellement un convoi et ne peut pas recevoir d’autre ordre."});
        if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x)>100000 || Math.abs(y)>100000)
          return json(res, 400, { error: "Coordonnées invalides" });
        const route=landRouter.buildRoute({x:group.x,y:group.y},{x,y});
        if(!route)return json(res,409,{error:"Aucun itinéraire terrestre praticable vers cette destination."});
        const id=crypto.randomUUID(), issuedAt=Date.now();
        db.transaction(() => {
          db.prepare("UPDATE unit_orders SET status='replaced' WHERE group_id=? AND status='moving'").run(group.id);
          db.prepare("INSERT INTO unit_orders(id,group_id,country_code,order_type,target_x,target_y,issued_at,last_update_at,path_json,path_progress) VALUES(?,?,?,'move',?,?,?,?,?,0)")
            .run(id,group.id,owner.country_code,x,y,issuedAt,issuedAt,JSON.stringify(route));
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)")
            .run("unit.move_order",JSON.stringify({id,groupId:group.id,countryCode:owner.country_code,x,y}),issuedAt);
        })();
        const snapshot=advanceWorld(); broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,orderId:id,snapshot});
      } catch(error) { return json(res,400,{error:error.message||"Invalid JSON"}); }
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/worker-order") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input = JSON.parse(body || "{}");
        const owner = db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const group = db.prepare("SELECT * FROM unit_groups WHERE id=?").get(input.groupId);
        if(group&&db.prepare("SELECT 1 FROM military_convoys WHERE escort_group_id=? AND status='in_transit'").get(group.id))
          return json(res,409,{error:"Cette unité escorte un convoi et ne peut pas recevoir de travail."});
        if (!owner || !group || group.country_code !== owner.country_code || group.unit_type !== "villager")
          return json(res, 403, { error: "Seul un groupe de villageois de votre pays peut recevoir un ordre de travail." });
        if (input.action === "stop") {
          const stopped = db.prepare("UPDATE worker_orders SET status='stopped' WHERE group_id=? AND country_code=? AND status='gathering'")
            .run(group.id, owner.country_code);
          if (!stopped.changes) return json(res, 404, { error: "Ce groupe n'a aucun travail en cours." });
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('worker.order_stopped',?,?)")
            .run(JSON.stringify({ groupId: group.id, countryCode: owner.country_code }), Date.now());
          const snapshot = advanceWorld(); broadcast({ type: "world:update", snapshot });
          return json(res, 200, { ok: true, stopped: true, snapshot });
        }
        const resource = String(input.resource || "");
        const territoryId = String(input.territoryId || "");
        if (!["food", "wood", "stone"].includes(resource))
          return json(res, 400, { error: "Ressource invalide. Choisissez food, wood ou stone." });
        const territory = db.prepare("SELECT territory_id FROM territory_control WHERE territory_id=? AND owner_country=?")
          .get(territoryId, owner.country_code);
        const center = territory && provinceCenter(territoryId);
        if (!territory || !center)
          return json(res, 403, { error: "Les villageois doivent travailler dans une province contrôlée par votre pays." });
        const dx = ((center.x - group.x + 540) % 360) - 180;
        const distance = Math.hypot(dx * Math.cos((center.y + group.y) * Math.PI / 360), center.y - group.y);
        if (distance > 8)
          return json(res, 409, { error: "Le groupe doit d'abord rejoindre la province choisie avant de commencer à récolter." });
        const now = Date.now(), id = crypto.randomUUID();
        db.transaction(() => {
          db.prepare("UPDATE worker_orders SET status='stopped' WHERE group_id=? AND status='gathering'").run(group.id);
          db.prepare("INSERT INTO worker_orders(id,group_id,country_code,territory_id,resource,assigned_at,last_gather_at,status) VALUES(?,?,?,?,?,?,?,'gathering')")
            .run(id, group.id, owner.country_code, territoryId, resource, now, now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('worker.order_started',?,?)")
            .run(JSON.stringify({ orderId: id, groupId: group.id, countryCode: owner.country_code, territoryId, resource, workers: group.quantity }), now);
        })();
        const snapshot = advanceWorld(); broadcast({ type: "world:update", snapshot });
        return json(res, 201, { ok: true, orderId: id, resource, workers: group.quantity, gatherRatePerMinute: group.quantity * 2, snapshot });
      } catch (error) { return json(res, 400, { error: error.message || "Invalid JSON" }); }
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/research") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input = JSON.parse(body || "{}");
        const playerId = authenticatedPlayerId(req);
        if (!playerId) return json(res, 401, { error: "Session invalide ou expirée." });
        const owner = db.prepare("SELECT country_code FROM players WHERE player_id=?").get(playerId);
        const tech = getTech(input.techId);
        if (!owner || !tech) return json(res, 400, { error: "Joueur ou technologie inconnue." });
        const completedTechIds = getCompletedTechIds(owner.country_code);
        if (completedTechIds.includes(tech.id))
          return json(res, 409, { error: "Cette technologie est déjà maîtrisée." });
        if (!isTechUnlocked(tech.id, completedTechIds))
          return json(res, 409, { error: "Les prérequis de cette technologie ne sont pas encore maîtrisés.", prerequisites: tech.prerequisites });
        if (db.prepare("SELECT 1 FROM country_research WHERE country_code=? AND completed=0").get(owner.country_code))
          return json(res, 409, { error: "Une recherche est déjà en cours." });
        ensureEconomy(owner.country_code);
        const economy = db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        for (const [resource, cost] of Object.entries(tech.cost)) {
          if (!Number.isFinite(economy[resource]) || economy[resource] < cost)
            return json(res, 409, { error: "Ressources insuffisantes : " + resource, required: tech.cost, economy });
        }
        const now = Date.now(), id = crypto.randomUUID();
        db.transaction(() => {
          for (const [resource, cost] of Object.entries(tech.cost))
            db.prepare("UPDATE country_economy SET " + resource + "=" + resource + "-? WHERE country_code=?").run(cost, owner.country_code);
          db.prepare("INSERT INTO country_research(id,country_code,tech_id,started_at,completes_at) VALUES(?,?,?,?,?)")
            .run(id, owner.country_code, tech.id, now, now + tech.durationSeconds * 1000);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('research.started',?,?)")
            .run(JSON.stringify({ countryCode: owner.country_code, techId: tech.id, name: tech.name, completesAt: now + tech.durationSeconds * 1000 }), now);
        })();
        const snapshot = advanceWorld();
        broadcast({ type: "world:update", snapshot });
        return json(res, 201, { ok: true, researchId: id, techId: tech.id, completesAt: now + tech.durationSeconds * 1000, snapshot });
      } catch (error) { return json(res, 400, { error: error.message || "Invalid JSON" }); }
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/recruit") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input = JSON.parse(body || "{}");
        const owner = db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const spec = UNITS[input.unitType];
        const quantity = Math.max(1, Math.min(20, Math.floor(Number(input.quantity) || 1)));
        if (!owner || !spec) return json(res, 400, { error: "Joueur ou unité inconnue" });
        if (spec.requiredTech && !getCompletedTechIds(owner.country_code).includes(spec.requiredTech))
          return json(res, 403, { error: "Technologie requise : " + (getTech(spec.requiredTech)?.name || spec.requiredTech), requiredTech: spec.requiredTech });
        const protectorate = db.prepare("SELECT 1 FROM diplomacy WHERE relation='capitulation' AND status='active' AND from_country=? AND (expires_at IS NULL OR expires_at>?) LIMIT 1")
          .get(owner.country_code,Date.now());
        if (protectorate && input.unitType !== "villager")
          return json(res,403,{error:"Votre pays est sous protectorat : le recrutement militaire est suspendu jusqu'à la fin du traité."});
        ensureEconomy(owner.country_code); ensurePopulation(owner.country_code);
        const economy = db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        const population = db.prepare("SELECT * FROM country_population WHERE country_code=?").get(owner.country_code);
        if (population.population < spec.population * quantity) return json(res, 409, { error: "Population insuffisante" });
        for (const [resource, cost] of Object.entries(spec.cost)) {
          if (economy[resource] < cost * quantity) return json(res, 409, { error: "Ressources insuffisantes : " + resource });
        }
        const id=crypto.randomUUID(), startedAt=Date.now();
        db.transaction(() => {
          for (const [resource,cost] of Object.entries(spec.cost))
            db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(cost*quantity,owner.country_code);
          db.prepare("UPDATE country_population SET population=population-? WHERE country_code=?").run(spec.population*quantity,owner.country_code);
          db.prepare("INSERT INTO recruitment(id,country_code,unit_type,quantity,started_at,completes_at) VALUES(?,?,?,?,?,?)")
            .run(id,owner.country_code,input.unitType,quantity,startedAt,startedAt+spec.duration*quantity*1000);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)")
            .run("recruitment.started",JSON.stringify({id,countryCode:owner.country_code,unitType:input.unitType,quantity}),startedAt);
        })();
        const snapshot=advanceWorld(); broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,recruitmentId:id,snapshot});
      } catch(error) { return json(res,400,{error:error.message||"Invalid JSON"}); }
    });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/countries") {
    const claimed = new Set([...db.prepare("SELECT country_code FROM players").all(),...db.prepare("SELECT country_code FROM ai_countries").all()].map(x => x.country_code));
    return json(res, 200, countries.map(c => ({ ...c, available: !claimed.has(c.code) })));
  }
  if (req.method === "POST" && url.pathname === "/api/claim-country") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input = JSON.parse(body || "{}");
        const country = countries.find(c => c.code === input.countryCode);
        const playerId = authenticatedPlayerId(req);
        if (!playerId) return json(res, 401, { error: "Session expirée ou invalide. Reconnectez-vous." });
        if (!country) return json(res, 400, { error: "countryCode invalid" });
        const existing = db.prepare("SELECT country_code FROM players WHERE player_id=?").get(playerId);
        if (existing) return json(res, 409, { error: "This demo player already has a country", countryCode: existing.country_code });
        try {
          db.prepare("INSERT INTO players(player_id,country_code,created_at) VALUES(?,?,?)")
            .run(playerId, country.code, Date.now());
          ensureEconomy(country.code);
          ensurePopulation(country.code);
          const spawn=countrySpawnPoint(country.code);
          const startedAt=Date.now();
          if(spawn){
            let city=null;
            if(spawn.territoryId){
              const cityId=crypto.randomUUID();
              db.prepare("INSERT OR IGNORE INTO cities(id,country_code,territory_id,name,population,level,prosperity,era,founded_at,last_growth_at) VALUES(?,?,?,?,500,1,65,'Antiquité',?,?)")
                .run(cityId,country.code,spawn.territoryId,spawn.cityName,startedAt,startedAt);
              city=db.prepare("SELECT id FROM cities WHERE territory_id=?").get(spawn.territoryId);
            }
            const starterForces=[
              {unitType:"villager",quantity:5},
              {unitType:"infantry",quantity:5},
              {unitType:"scout",quantity:1}
            ];
            for(const force of starterForces){
              db.prepare("INSERT INTO unit_groups(id,country_code,unit_type,quantity,x,y,morale,created_at) VALUES(?,?,?,?,?,?,100,?)")
                .run(crypto.randomUUID(),country.code,force.unitType,force.quantity,spawn.x,spawn.y,startedAt);
            }
            db.prepare("UPDATE country_population SET population=MAX(0,population-11) WHERE country_code=?").run(country.code);
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)")
              .run("country.starting_forces_created",JSON.stringify({countryCode:country.code,territoryId:spawn.territoryId,cityId:city?.id||null,forces:starterForces}),startedAt);
          }
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)")
            .run("country.claimed", JSON.stringify({ playerId, countryCode: country.code }), startedAt);
        } catch (error) {
          if (String(error.code).includes("CONSTRAINT")) return json(res, 409, { error: "Country already claimed" });
          throw error;
        }
        const snapshot = advanceWorld();
        broadcast({ type: "world:update", snapshot });
        return json(res, 201, { ok: true, country, snapshot });
      } catch (error) {
        return json(res, 400, { error: error.message || "Invalid JSON" });
      }
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/construction-workers") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input = JSON.parse(body || "{}");
        const owner = db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const group = db.prepare("SELECT * FROM unit_groups WHERE id=?").get(input.groupId);
        if(group&&db.prepare("SELECT 1 FROM military_convoys WHERE escort_group_id=? AND status='in_transit'").get(group.id))
          return json(res,409,{error:"Cette unité escorte un convoi et ne peut pas être affectée à un chantier."});
        if (!owner || !group || group.country_code !== owner.country_code || group.unit_type !== "villager")
          return json(res, 403, { error: "Seul un groupe de villageois de votre pays peut travailler sur un chantier." });
        if (input.action === "stop") {
          const stopped = db.prepare("UPDATE construction_workers SET status='stopped' WHERE group_id=? AND country_code=? AND status='working'").run(group.id, owner.country_code);
          if (!stopped.changes) return json(res, 404, { error: "Ce groupe ne travaille sur aucun chantier." });
          const snapshot = advanceWorld(); broadcast({ type: "world:update", snapshot });
          return json(res, 200, { ok: true, stopped: true, snapshot });
        }
        const project = db.prepare("SELECT * FROM construction WHERE id=? AND country_code=? AND completed=0").get(input.constructionId, owner.country_code);
        if (!project) return json(res, 404, { error: "Chantier actif introuvable dans votre pays." });
        if (db.prepare("SELECT 1 FROM worker_orders WHERE group_id=? AND status='gathering'").get(group.id))
          return json(res, 409, { error: "Arrêtez d'abord la récolte de ce groupe avant de l'affecter au chantier." });
        const territoryId = project.territory_id || db.prepare("SELECT territory_id FROM cities WHERE country_code=? ORDER BY founded_at LIMIT 1").get(owner.country_code)?.territory_id;
        const center = territoryId && provinceCenter(territoryId);
        if (!center) return json(res, 409, { error: "Ce chantier n'a pas encore de lieu de travail défini." });
        const dx = ((center.x - group.x + 540) % 360) - 180;
        const distance = Math.hypot(dx * Math.cos((center.y + group.y) * Math.PI / 360), center.y - group.y);
        if (distance > 8) return json(res, 409, { error: "Le groupe doit rejoindre la province du chantier avant de travailler." });
        const now = Date.now(), id = crypto.randomUUID();
        db.transaction(() => {
          db.prepare("UPDATE construction_workers SET status='stopped' WHERE group_id=? AND status='working'").run(group.id);
          db.prepare("INSERT INTO construction_workers(id,construction_id,group_id,country_code,assigned_at,last_work_at,status) VALUES(?,?,?,?,?,?,'working')")
            .run(id, project.id, group.id, owner.country_code, now, now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('construction.worker_assigned',?,?)")
            .run(JSON.stringify({ constructionId: project.id, groupId: group.id, countryCode: owner.country_code, workers: group.quantity }), now);
        })();
        const snapshot = advanceWorld(); broadcast({ type: "world:update", snapshot });
        return json(res, 201, { ok: true, assignmentId: id, constructionId: project.id, workers: group.quantity, speedBonus: Math.min(80, group.quantity * 10), snapshot });
      } catch (error) { return json(res, 400, { error: error.message || "Invalid JSON" }); }
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/construction") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input = JSON.parse(body || "{}");
        const owner = db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const spec = BUILDINGS[input.buildingType];
        if (!owner || !spec) return json(res, 400, { error: "Joueur ou bâtiment inconnu" });
        if (spec.requiredTech && !getCompletedTechIds(owner.country_code).includes(spec.requiredTech))
          return json(res, 403, { error: "Technologie requise : " + (getTech(spec.requiredTech)?.name || spec.requiredTech), requiredTech: spec.requiredTech });
        let territoryId=null;
        if(spec.requiresTerritory){
          const territory=db.prepare("SELECT * FROM territory_control WHERE territory_id=? AND owner_country=?").get(input.territoryId,owner.country_code);
          if(!territory)return json(res,403,{error:"Choisissez une province que vous contrôlez pour construire cette défense"});
          territoryId=territory.territory_id;
        }
        ensureEconomy(owner.country_code);
        const economy = db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        for (const [resource, cost] of Object.entries(spec.cost)) {
          if (economy[resource] < cost) return json(res, 409, { error: "Ressources insuffisantes : " + resource, required: spec.cost, economy });
        }
        const id = crypto.randomUUID(), startedAt = Date.now();
        const create = db.transaction(() => {
          for (const [resource, cost] of Object.entries(spec.cost))
            db.prepare("UPDATE country_economy SET " + resource + "=" + resource + "-? WHERE country_code=?").run(cost, owner.country_code);
          db.prepare("INSERT INTO construction(id,country_code,building_type,territory_id,started_at,completes_at) VALUES(?,?,?,?,?,?)")
            .run(id, owner.country_code, input.buildingType, territoryId, startedAt, startedAt + spec.duration * 1000);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)")
            .run("construction.started", JSON.stringify({ id, countryCode: owner.country_code, buildingType: input.buildingType }), startedAt);
        });
        create();
        const snapshot = advanceWorld();
        broadcast({ type: "world:update", snapshot });
        return json(res, 201, { ok: true, constructionId: id, snapshot });
      } catch (error) { return json(res, 400, { error: error.message || "Invalid JSON" }); }
    });
    return;
  }
  if (req.method === "GET" && url.pathname === "/") {
    res.writeHead(302, { location: "/prototype/index.html" });
    return res.end();
  }
  const requested = path.resolve(ROOT, "." + decodeURIComponent(url.pathname));
  if (!requested.startsWith(ROOT + path.sep) || !fs.existsSync(requested) || !fs.statSync(requested).isFile()) {
    return json(res, 404, { error: "Not found" });
  }
  const ext = path.extname(requested);
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8" };
  res.writeHead(200, { "content-type": types[ext] || "application/octet-stream" });
  fs.createReadStream(requested).pipe(res);
});

// Both WebSocket endpoints share the HTTP server through explicit upgrade
// routing. Attaching two WebSocketServer instances directly to one HTTP server
// lets each instance intercept the other's upgrade requests.
const wss = new WebSocketServer({ noServer: true });
// Dedicated authenticated stream for native game clients. The legacy /ws endpoint
// remains available to the browser prototype during the transition.
const playerWss = new WebSocketServer({
  noServer: true,
  verifyClient: (info, done) => {
    const playerId = authenticatedPlayerId(info.req);
    done(Boolean(playerId), playerId ? 200 : 401, playerId ? "OK" : "Authentication required");
  }
});
server.on("upgrade", (request, socket, head) => {
  const pathname = new URL(request.url, "http://localhost").pathname;
  const target = pathname === "/ws" ? wss : pathname === "/ws/player" ? playerWss : null;
  if (!target) {
    socket.destroy();
    return;
  }
  target.handleUpgrade(request, socket, head, client => target.emit("connection", client, request));
});

function broadcast(message) {
  const data = JSON.stringify(message);
  for (const client of wss.clients) {
    if (client.readyState !== WebSocket.OPEN) continue;
    const publicMessage = message.snapshot
      ? { ...message, snapshot: createPublicWorldSnapshot(message.snapshot) }
      : message;
    client.send(JSON.stringify(publicMessage));
  }
  for (const client of playerWss.clients) {
    if (client.readyState !== WebSocket.OPEN) continue;
    const session = client.sessionTokenHash
      ? db.prepare("SELECT expires_at,revoked_at FROM auth_sessions WHERE token_hash=?").get(client.sessionTokenHash)
      : null;
    if (!session || session.revoked_at || session.expires_at <= Date.now()) {
      client.close(4001, "Session expired or revoked");
      continue;
    }
    const country = db.prepare("SELECT country_code FROM players WHERE player_id=?").get(client.playerId);
    if (!country) {
      client.close(4001, "Player country unavailable");
      continue;
    }
    const personalized = message.snapshot
      ? { ...message, snapshot: filterWorldSnapshotForPlayer(message.snapshot, country.country_code) }
      : message;
    client.send(JSON.stringify(personalized));
  }
}

function handleWorldSocket(socket, request) {
  socket.playerId = request ? authenticatedPlayerId(request) : null;
  const tokenMatch = request
    ? String(request.headers.authorization || "").match(/^Bearer ([A-Za-z0-9_-]{40,100})$/)
    : null;
  socket.sessionTokenHash = tokenMatch
    ? crypto.createHash("sha256").update(tokenMatch[1]).digest("hex")
    : null;
  const snapshot = advanceWorld();
  const country = socket.playerId
    ? db.prepare("SELECT country_code FROM players WHERE player_id=?").get(socket.playerId)
    : null;
  socket.send(JSON.stringify({
    type: "world:snapshot",
    snapshot: country
      ? filterWorldSnapshotForPlayer(snapshot, country.country_code)
      : createPublicWorldSnapshot(snapshot)
  }));
  socket.on("message", raw => {
    try {
      const message = JSON.parse(raw.toString());
      if (message.type === "ping") socket.send(JSON.stringify({ type: "pong", serverTime: Date.now() }));
    } catch { socket.close(1003, "Invalid message"); }
  });
}

wss.on("connection", handleWorldSocket);
playerWss.on("connection", handleWorldSocket);

setInterval(() => {
  const snapshot = advanceWorld();
  broadcast({ type: "world:update", snapshot });
}, 5_000).unref();

server.listen(PORT, HOST, () => {
  console.log(`IMPERION dev server listening at http://${HOST}:${PORT}`);
  console.log("Development only: authentication is enabled, but production hardening is incomplete; do not expose this server to the public internet.");
});
process.on("SIGINT", () => { server.close(); wss.close(); db.close(); process.exit(0); });
