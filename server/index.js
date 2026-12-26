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
const { resolveUrbanContact } = require("./urban-combat");
const { assessPoliticalCrisis, assessPoliticalUpheaval, resolveCivilWarFront, assessPeaceOffer } = require("./political-stability");

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "127.0.0.1";
const ROOT = path.resolve(__dirname, "..");
const db = new Database(process.env.IMPERION_DB || path.join(__dirname, "imperion.sqlite"));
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
  CREATE TABLE IF NOT EXISTS country_governments (
    country_code TEXT PRIMARY KEY,
    government_type TEXT NOT NULL DEFAULT 'transitional' CHECK(government_type IN ('presidential_republic','parliamentary_republic','constitutional_monarchy','absolute_monarchy','federation','one_party_state','transitional')),
    head_of_state TEXT NOT NULL DEFAULT '',
    head_of_government TEXT NOT NULL DEFAULT '',
    legitimacy INTEGER NOT NULL DEFAULT 50 CHECK(legitimacy BETWEEN 0 AND 100),
    stability INTEGER NOT NULL DEFAULT 50 CHECK(stability BETWEEN 0 AND 100),
    founded_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS territory_administration (
    territory_id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    administrative_model TEXT NOT NULL DEFAULT 'centralized' CHECK(administrative_model IN ('centralized','decentralized','autonomous')),
    administration_level INTEGER NOT NULL DEFAULT 1 CHECK(administration_level BETWEEN 1 AND 5),
    governor_name TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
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
  CREATE TABLE IF NOT EXISTS natural_disasters (
    id TEXT PRIMARY KEY,
    disaster_type TEXT NOT NULL CHECK(disaster_type IN ('earthquake','volcanic_eruption','major_flood','wildfire','cyclone')),
    territory_id TEXT NOT NULL,
    city_id TEXT,
    severity INTEGER NOT NULL CHECK(severity BETWEEN 1 AND 5),
    started_at INTEGER NOT NULL,
    resolved_at INTEGER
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
  CREATE TABLE IF NOT EXISTS siege_operations (
    id TEXT PRIMARY KEY,
    battle_id TEXT NOT NULL UNIQUE,
    city_id TEXT NOT NULL,
    territory_id TEXT NOT NULL,
    besieger_country TEXT NOT NULL,
    defender_country TEXT NOT NULL,
    besieger_group_id TEXT NOT NULL,
    pressure INTEGER NOT NULL DEFAULT 0 CHECK(pressure BETWEEN 0 AND 100),
    blockade INTEGER NOT NULL DEFAULT 0 CHECK(blockade BETWEEN 0 AND 100),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','terms_offered','capitulated','lifted')),
    started_at INTEGER NOT NULL,
    last_tick_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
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
  CREATE TABLE IF NOT EXISTS private_companies (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    name TEXT NOT NULL,
    sector TEXT NOT NULL CHECK(sector IN ('agriculture','industry','energy','transport','technology','finance','retail')),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','insolvent','closed')),
    share_count INTEGER NOT NULL DEFAULT 1000 CHECK(share_count BETWEEN 100 AND 100000000),
    share_price INTEGER NOT NULL DEFAULT 10 CHECK(share_price > 0),
    cash_reserves INTEGER NOT NULL DEFAULT 0 CHECK(cash_reserves >= 0),
    daily_revenue INTEGER NOT NULL DEFAULT 0 CHECK(daily_revenue >= 0),
    daily_expenses INTEGER NOT NULL DEFAULT 0 CHECK(daily_expenses >= 0),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS company_shareholders (
    company_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    shares INTEGER NOT NULL DEFAULT 0 CHECK(shares >= 0),
    invested_gold INTEGER NOT NULL DEFAULT 0 CHECK(invested_gold >= 0),
    updated_at INTEGER NOT NULL,
    PRIMARY KEY(company_id,country_code)
  );
  CREATE TABLE IF NOT EXISTS company_transactions (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL,
    actor_country TEXT NOT NULL,
    transaction_type TEXT NOT NULL CHECK(transaction_type IN ('share_purchase','share_sale','capital_injection','dividend','operating_cycle','bankruptcy')),
    shares INTEGER NOT NULL DEFAULT 0,
    amount INTEGER NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS foreign_investments (
    id TEXT PRIMARY KEY,
    investor_country TEXT NOT NULL,
    target_country TEXT NOT NULL,
    company_id TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK(amount > 0),
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS national_currencies (
    country_code TEXT PRIMARY KEY,
    currency_name TEXT NOT NULL,
    currency_code TEXT NOT NULL UNIQUE,
    central_bank_rate INTEGER NOT NULL DEFAULT 5 CHECK(central_bank_rate BETWEEN 0 AND 25),
    foreign_reserves INTEGER NOT NULL DEFAULT 0 CHECK(foreign_reserves >= 0),
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS external_sovereign_debt (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    principal INTEGER NOT NULL CHECK(principal > 0),
    outstanding INTEGER NOT NULL CHECK(outstanding >= 0),
    interest_rate INTEGER NOT NULL CHECK(interest_rate BETWEEN 1 AND 25),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','repaid')),
    issued_at INTEGER NOT NULL,
    repaid_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS global_economic_crises (
    id TEXT PRIMARY KEY,
    crisis_type TEXT NOT NULL CHECK(crisis_type IN ('market_crash','energy_shock','recession','debt_crisis')),
    severity INTEGER NOT NULL CHECK(severity BETWEEN 1 AND 5),
    description TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','resolved')),
    started_at INTEGER NOT NULL,
    ends_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS national_finance (
    country_code TEXT PRIMARY KEY,
    treasury INTEGER NOT NULL DEFAULT 5000 CHECK(treasury >= 0),
    tax_rate INTEGER NOT NULL DEFAULT 15 CHECK(tax_rate BETWEEN 0 AND 40),
    public_services INTEGER NOT NULL DEFAULT 30 CHECK(public_services BETWEEN 0 AND 100),
    infrastructure INTEGER NOT NULL DEFAULT 25 CHECK(infrastructure BETWEEN 0 AND 100),
    defense_budget INTEGER NOT NULL DEFAULT 20 CHECK(defense_budget BETWEEN 0 AND 100),
    debt INTEGER NOT NULL DEFAULT 0 CHECK(debt >= 0),
    interest_rate INTEGER NOT NULL DEFAULT 5 CHECK(interest_rate BETWEEN 1 AND 20),
    inflation INTEGER NOT NULL DEFAULT 3 CHECK(inflation BETWEEN 0 AND 100),
    unemployment INTEGER NOT NULL DEFAULT 8 CHECK(unemployment BETWEEN 0 AND 100),
    gdp INTEGER NOT NULL DEFAULT 10000 CHECK(gdp >= 0),
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS national_finance_ledger (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    entry_type TEXT NOT NULL CHECK(entry_type IN ('tax_revenue','public_spending','borrowing','debt_repayment','monetary_policy')),
    amount INTEGER NOT NULL,
    description TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS national_loans (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    principal INTEGER NOT NULL CHECK(principal > 0),
    outstanding INTEGER NOT NULL CHECK(outstanding >= 0),
    interest_rate INTEGER NOT NULL CHECK(interest_rate BETWEEN 1 AND 20),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','repaid')),
    borrowed_at INTEGER NOT NULL,
    repaid_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS global_market_prices (
    resource TEXT PRIMARY KEY CHECK(resource IN ('food','wood','stone','iron','coal','oil')),
    base_price INTEGER NOT NULL CHECK(base_price > 0),
    current_price INTEGER NOT NULL CHECK(current_price > 0),
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS economic_sanctions (
    id TEXT PRIMARY KEY,
    issuer_country TEXT NOT NULL,
    target_country TEXT NOT NULL,
    resource TEXT NOT NULL CHECK(resource IN ('all','food','wood','stone','iron','coal','oil')),
    severity INTEGER NOT NULL CHECK(severity BETWEEN 1 AND 3),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','lifted','expired')),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    UNIQUE(issuer_country,target_country,resource,status)
  );
  CREATE TABLE IF NOT EXISTS market_transactions (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    resource TEXT NOT NULL,
    side TEXT NOT NULL CHECK(side IN ('buy','sell')),
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    unit_price INTEGER NOT NULL,
    total_gold INTEGER NOT NULL,
    created_at INTEGER NOT NULL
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
  CREATE TABLE IF NOT EXISTS country_industry (
    country_code TEXT PRIMARY KEY,
    electricity INTEGER NOT NULL DEFAULT 0 CHECK(electricity >= 0),
    steel INTEGER NOT NULL DEFAULT 0 CHECK(steel >= 0),
    fuel INTEGER NOT NULL DEFAULT 0 CHECK(fuel >= 0),
    machinery INTEGER NOT NULL DEFAULT 0 CHECK(machinery >= 0),
    energy_demand INTEGER NOT NULL DEFAULT 0 CHECK(energy_demand >= 0),
    energy_production INTEGER NOT NULL DEFAULT 0 CHECK(energy_production >= 0),
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS industrial_facilities (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    territory_id TEXT NOT NULL,
    facility_type TEXT NOT NULL CHECK(facility_type IN ('factory','mine','refinery','coal_power','oil_power','renewable_power')),
    level INTEGER NOT NULL DEFAULT 1 CHECK(level BETWEEN 1 AND 5),
    active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS industrial_production_log (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    facility_id TEXT NOT NULL,
    facility_type TEXT NOT NULL,
    input_json TEXT NOT NULL,
    output_json TEXT NOT NULL,
    energy_used INTEGER NOT NULL,
    created_at INTEGER NOT NULL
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
  CREATE TABLE IF NOT EXISTS national_demographics (
    country_code TEXT PRIMARY KEY,
    employment_rate INTEGER NOT NULL DEFAULT 82 CHECK(employment_rate BETWEEN 0 AND 100),
    health INTEGER NOT NULL DEFAULT 65 CHECK(health BETWEEN 0 AND 100),
    education INTEGER NOT NULL DEFAULT 40 CHECK(education BETWEEN 0 AND 100),
    housing_quality INTEGER NOT NULL DEFAULT 55 CHECK(housing_quality BETWEEN 0 AND 100),
    migration_policy TEXT NOT NULL DEFAULT 'balanced' CHECK(migration_policy IN ('open','balanced','restricted')),
    last_population_cycle_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS population_migration_records (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    migration_type TEXT NOT NULL CHECK(migration_type IN ('immigration','emigration','internal_displacement')),
    population INTEGER NOT NULL CHECK(population > 0),
    cause TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS social_investments (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    sector TEXT NOT NULL CHECK(sector IN ('health','education','housing','employment')),
    amount INTEGER NOT NULL CHECK(amount > 0),
    effect INTEGER NOT NULL,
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
  CREATE TABLE IF NOT EXISTS city_demographics (
    city_id TEXT PRIMARY KEY,
    employed INTEGER NOT NULL DEFAULT 0 CHECK(employed >= 0),
    unemployed INTEGER NOT NULL DEFAULT 0 CHECK(unemployed >= 0),
    births_total INTEGER NOT NULL DEFAULT 0,
    deaths_total INTEGER NOT NULL DEFAULT 0,
    immigration_total INTEGER NOT NULL DEFAULT 0,
    emigration_total INTEGER NOT NULL DEFAULT 0,
    health INTEGER NOT NULL DEFAULT 65 CHECK(health BETWEEN 0 AND 100),
    education INTEGER NOT NULL DEFAULT 10 CHECK(education BETWEEN 0 AND 100),
    last_tick_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS city_districts (
    id TEXT PRIMARY KEY,
    city_id TEXT NOT NULL,
    district_type TEXT NOT NULL CHECK(district_type IN ('residential','commercial','industrial','agricultural')),
    level INTEGER NOT NULL DEFAULT 1 CHECK(level BETWEEN 1 AND 10),
    created_at INTEGER NOT NULL,
    UNIQUE(city_id,district_type)
  );
  CREATE TABLE IF NOT EXISTS city_district_buildings (
    id TEXT PRIMARY KEY,
    district_id TEXT NOT NULL,
    building_type TEXT NOT NULL,
    level INTEGER NOT NULL DEFAULT 1 CHECK(level BETWEEN 1 AND 10),
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS city_transport_hubs (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    city_id TEXT NOT NULL,
    hub_type TEXT NOT NULL CHECK(hub_type IN ('rail_station','airport')),
    level INTEGER NOT NULL DEFAULT 1 CHECK(level BETWEEN 1 AND 5),
    created_at INTEGER NOT NULL,
    UNIQUE(city_id,hub_type)
  );
  CREATE TABLE IF NOT EXISTS railway_links (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    from_city_id TEXT NOT NULL,
    to_city_id TEXT NOT NULL,
    distance REAL NOT NULL,
    level INTEGER NOT NULL DEFAULT 1 CHECK(level BETWEEN 1 AND 5),
    created_at INTEGER NOT NULL,
    UNIQUE(from_city_id,to_city_id)
  );
  CREATE TABLE IF NOT EXISTS infrastructure_projects (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    city_id TEXT NOT NULL,
    project_type TEXT NOT NULL CHECK(project_type IN ('rail_station','airport','railway')),
    status TEXT NOT NULL DEFAULT 'completed',
    cost_gold INTEGER NOT NULL,
    created_at INTEGER NOT NULL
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
  CREATE TABLE IF NOT EXISTS country_military_industry (
    country_code TEXT PRIMARY KEY,
    weapons INTEGER NOT NULL DEFAULT 0,
    armor INTEGER NOT NULL DEFAULT 0,
    artillery INTEGER NOT NULL DEFAULT 0,
    vehicles INTEGER NOT NULL DEFAULT 0,
    last_tick_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS military_technologies (
    country_code TEXT NOT NULL,
    technology TEXT NOT NULL CHECK(technology IN ('metallurgy','tactics','engineering')),
    level INTEGER NOT NULL DEFAULT 0 CHECK(level BETWEEN 0 AND 3),
    updated_at INTEGER NOT NULL,
    PRIMARY KEY(country_code,technology)
  );
  CREATE TABLE IF NOT EXISTS scientific_research (
    country_code TEXT NOT NULL,
    technology TEXT NOT NULL,
    level INTEGER NOT NULL DEFAULT 0 CHECK(level BETWEEN 0 AND 5),
    updated_at INTEGER NOT NULL,
    PRIMARY KEY(country_code,technology)
  );
  CREATE TABLE IF NOT EXISTS research_labs (
    country_code TEXT PRIMARY KEY,
    science_points REAL NOT NULL DEFAULT 0 CHECK(science_points >= 0),
    last_tick_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS country_eras (
    country_code TEXT PRIMARY KEY,
    era INTEGER NOT NULL DEFAULT 0 CHECK(era BETWEEN 0 AND 6),
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS military_commanders (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    name TEXT NOT NULL,
    rank TEXT NOT NULL CHECK(rank IN ('general','marshal')),
    experience INTEGER NOT NULL DEFAULT 0 CHECK(experience>=0),
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS unit_groups (
    id TEXT PRIMARY KEY, country_code TEXT NOT NULL, unit_type TEXT NOT NULL,
    quantity INTEGER NOT NULL DEFAULT 1, x REAL NOT NULL DEFAULT 0,
    y REAL NOT NULL DEFAULT 0, morale REAL NOT NULL DEFAULT 100, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS recruitment (
    id TEXT PRIMARY KEY, country_code TEXT NOT NULL, unit_type TEXT NOT NULL,
    quantity INTEGER NOT NULL, started_at INTEGER NOT NULL,
    completes_at INTEGER NOT NULL, completed INTEGER NOT NULL DEFAULT 0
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
  CREATE TABLE IF NOT EXISTS military_campaign_fronts (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    enemy_country TEXT NOT NULL,
    target_territory TEXT NOT NULL,
    objective TEXT NOT NULL CHECK(objective IN ('advance','defend','recapture','capital')),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','completed','cancelled')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS military_campaign_groups (
    front_id TEXT NOT NULL,
    group_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'assigned' CHECK(status IN ('assigned','advancing','engaged','withdrawn','arrived')),
    assigned_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY(front_id,group_id)
  );
  CREATE TABLE IF NOT EXISTS unit_group_formations (
    group_id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    formation TEXT NOT NULL CHECK(formation IN ('line','wedge','square','dispersed','shield_wall')),
    updated_at INTEGER NOT NULL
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
  CREATE TABLE IF NOT EXISTS international_organizations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    founder_country TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS world_summits (
    id TEXT PRIMARY KEY,
    host_country TEXT NOT NULL,
    title TEXT NOT NULL,
    agenda TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','active','completed','cancelled')),
    starts_at INTEGER NOT NULL,
    ends_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS world_summit_attendees (
    summit_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    joined_at INTEGER NOT NULL,
    PRIMARY KEY(summit_id,country_code)
  );
  CREATE TABLE IF NOT EXISTS diplomatic_crises (
    id TEXT PRIMARY KEY,
    initiator_country TEXT NOT NULL,
    target_country TEXT NOT NULL,
    subject TEXT NOT NULL,
    severity INTEGER NOT NULL CHECK(severity BETWEEN 1 AND 3),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','deescalated','escalated','expired')),
    created_at INTEGER NOT NULL,
    resolved_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS diplomatic_trade_agreements (
    id TEXT PRIMARY KEY,
    proposer_country TEXT NOT NULL,
    partner_country TEXT NOT NULL,
    proposer_role TEXT NOT NULL CHECK(proposer_role IN ('exporter','importer')),
    resource TEXT NOT NULL CHECK(resource IN ('food','wood','stone','iron','coal','oil')),
    unit_price INTEGER NOT NULL CHECK(unit_price BETWEEN 1 AND 100000),
    daily_limit INTEGER NOT NULL CHECK(daily_limit BETWEEN 1 AND 100000),
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','active','rejected','cancelled','expired')),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    resolved_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS diplomatic_trade_transactions (
    id TEXT PRIMARY KEY,
    agreement_id TEXT NOT NULL,
    seller_country TEXT NOT NULL,
    buyer_country TEXT NOT NULL,
    resource TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    unit_price INTEGER NOT NULL,
    total_gold INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS organization_members (
    organization_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    joined_at INTEGER NOT NULL,
    PRIMARY KEY(organization_id,country_code)
  );
  CREATE TABLE IF NOT EXISTS intelligence_networks (
    id TEXT PRIMARY KEY,
    sending_country TEXT NOT NULL,
    target_country TEXT NOT NULL,
    level INTEGER NOT NULL DEFAULT 1 CHECK(level BETWEEN 1 AND 3),
    exposure INTEGER NOT NULL DEFAULT 0 CHECK(exposure BETWEEN 0 AND 100),
    established_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(sending_country,target_country),
    CHECK(sending_country<>target_country)
  );
  CREATE TABLE IF NOT EXISTS covert_operations (
    id TEXT PRIMARY KEY,
    network_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    target_country TEXT NOT NULL,
    operation_type TEXT NOT NULL CHECK(operation_type IN ('sabotage','disinformation')),
    status TEXT NOT NULL CHECK(status IN ('successful','detected')),
    gold_cost INTEGER NOT NULL,
    effect_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS political_parties (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    name TEXT NOT NULL,
    ideology TEXT NOT NULL CHECK(ideology IN ('liberal','conservative','social_democratic','green','nationalist','centrist')),
    support INTEGER NOT NULL DEFAULT 10 CHECK(support BETWEEN 0 AND 100),
    created_at INTEGER NOT NULL,
    UNIQUE(country_code,name)
  );
  CREATE TABLE IF NOT EXISTS election_candidates (
    id TEXT PRIMARY KEY,
    election_id TEXT NOT NULL,
    party_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    name TEXT NOT NULL,
    manifesto TEXT NOT NULL DEFAULT '',
    campaign_points INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE(election_id,party_id)
  );
  CREATE TABLE IF NOT EXISTS national_elections (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'campaign' CHECK(status IN ('campaign','voting','finished','contested')),
    campaign_ends_at INTEGER NOT NULL,
    voting_ends_at INTEGER NOT NULL,
    winner_candidate_id TEXT,
    winner_party_id TEXT,
    turnout INTEGER NOT NULL DEFAULT 0 CHECK(turnout BETWEEN 0 AND 100),
    created_at INTEGER NOT NULL,
    resolved_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS national_election_votes (
    election_id TEXT NOT NULL,
    voter_country TEXT NOT NULL,
    candidate_id TEXT NOT NULL,
    voted_at INTEGER NOT NULL,
    PRIMARY KEY(election_id,voter_country)
  );
  CREATE TABLE IF NOT EXISTS national_election_results (
    id TEXT PRIMARY KEY,
    election_id TEXT NOT NULL,
    candidate_id TEXT NOT NULL,
    party_id TEXT NOT NULL,
    votes INTEGER NOT NULL,
    vote_share REAL NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE(election_id,candidate_id)
  );
  CREATE TABLE IF NOT EXISTS national_society (
    country_code TEXT PRIMARY KEY,
    public_approval INTEGER NOT NULL DEFAULT 50 CHECK(public_approval BETWEEN 0 AND 100),
    corruption INTEGER NOT NULL DEFAULT 25 CHECK(corruption BETWEEN 0 AND 100),
    unrest INTEGER NOT NULL DEFAULT 10 CHECK(unrest BETWEEN 0 AND 100),
    reform_momentum INTEGER NOT NULL DEFAULT 0 CHECK(reform_momentum BETWEEN 0 AND 100),
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS public_demonstrations (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    cause TEXT NOT NULL CHECK(cause IN ('cost_of_living','corruption','political_freedom','labor','general')),
    size INTEGER NOT NULL CHECK(size BETWEEN 1 AND 5),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','addressed','dispersed','escalated')),
    started_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    resolved_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS national_reforms (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    reform_type TEXT NOT NULL CHECK(reform_type IN ('anti_corruption','social_support','political_opening','labor_protection')),
    approval_change INTEGER NOT NULL,
    stability_change INTEGER NOT NULL,
    gold_cost INTEGER NOT NULL,
    enacted_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS national_security_services (
    country_code TEXT PRIMARY KEY,
    level INTEGER NOT NULL DEFAULT 1 CHECK(level BETWEEN 1 AND 3),
    alert_level INTEGER NOT NULL DEFAULT 0 CHECK(alert_level BETWEEN 0 AND 3),
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS security_incidents (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    source_country TEXT NOT NULL,
    incident_type TEXT NOT NULL CHECK(incident_type IN ('espionage','sabotage','disinformation')),
    source_operation_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'uninvestigated' CHECK(status IN ('uninvestigated','investigated','agents_detained','network_dismantled')),
    created_at INTEGER NOT NULL,
    resolved_at INTEGER,
    UNIQUE(country_code,source_operation_id)
  );
  CREATE TABLE IF NOT EXISTS security_investigations (
    id TEXT PRIMARY KEY,
    incident_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    action TEXT NOT NULL CHECK(action IN ('investigate','detain','dismantle')),
    outcome TEXT NOT NULL,
    gold_cost INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS intelligence_agents (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    network_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('operative','analyst')),
    skill INTEGER NOT NULL DEFAULT 1 CHECK(skill BETWEEN 1 AND 3),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','captured','dismissed')),
    hired_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS intelligence_operations (
    id TEXT PRIMARY KEY,
    network_id TEXT,
    country_code TEXT NOT NULL,
    target_country TEXT NOT NULL,
    operation_type TEXT NOT NULL CHECK(operation_type IN ('reconnaissance','counterintelligence','sabotage','disinformation')),
    status TEXT NOT NULL CHECK(status IN ('successful','detected','failed')),
    gold_cost INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS intelligence_reports (
    id TEXT PRIMARY KEY,
    operation_id TEXT NOT NULL,
    source_country TEXT NOT NULL,
    target_country TEXT NOT NULL,
    report_type TEXT NOT NULL,
    report_data TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS national_counterintelligence (
    country_code TEXT PRIMARY KEY,
    level INTEGER NOT NULL DEFAULT 0 CHECK(level BETWEEN 0 AND 3),
    expires_at INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS diplomatic_embassies (
    id TEXT PRIMARY KEY,
    sending_country TEXT NOT NULL,
    host_country TEXT NOT NULL,
    level INTEGER NOT NULL DEFAULT 1 CHECK(level BETWEEN 1 AND 3),
    influence INTEGER NOT NULL DEFAULT 0 CHECK(influence BETWEEN 0 AND 100),
    established_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(sending_country,host_country),
    CHECK(sending_country<>host_country)
  );
  CREATE TABLE IF NOT EXISTS diplomatic_missions (
    id TEXT PRIMARY KEY,
    embassy_id TEXT NOT NULL,
    mission_type TEXT NOT NULL CHECK(mission_type IN ('trade','cultural','mediation')),
    influence_gained INTEGER NOT NULL,
    gold_cost INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS geopolitical_blocs (
    organization_id TEXT PRIMARY KEY,
    doctrine TEXT NOT NULL CHECK(doctrine IN ('economic','defensive','cultural','non_aligned','strategic')),
    public_statement TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS secret_diplomatic_proposals (
    id TEXT PRIMARY KEY,
    proposer_country TEXT NOT NULL,
    recipient_country TEXT NOT NULL,
    agreement_type TEXT NOT NULL CHECK(agreement_type IN ('non_aggression','strategic_partnership','mediation')),
    terms TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected','expired')),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    resolved_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS organization_resolutions (
    id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL,
    proposer_country TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    resolution_type TEXT NOT NULL CHECK(resolution_type IN ('statement','sanctions','defense_pact')),
    target_country TEXT,
    duration_days INTEGER NOT NULL DEFAULT 7 CHECK(duration_days BETWEEN 1 AND 30),
    status TEXT NOT NULL DEFAULT 'voting' CHECK(status IN ('voting','approved','rejected')),
    created_at INTEGER NOT NULL,
    resolved_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS organization_resolution_votes (
    resolution_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    vote TEXT NOT NULL CHECK(vote IN ('yes','no','abstain')),
    voted_at INTEGER NOT NULL,
    PRIMARY KEY(resolution_id,country_code)
  );
  CREATE TABLE IF NOT EXISTS organization_veto_rights (
    organization_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    granted_by TEXT NOT NULL,
    granted_at INTEGER NOT NULL,
    PRIMARY KEY(organization_id,country_code)
  );
  CREATE TABLE IF NOT EXISTS peacekeeping_missions (
    id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL,
    proposer_country TEXT NOT NULL,
    target_country TEXT NOT NULL,
    mandate TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'voting' CHECK(status IN ('voting','authorized','deployed','completed','rejected')),
    duration_days INTEGER NOT NULL DEFAULT 7 CHECK(duration_days BETWEEN 1 AND 30),
    created_at INTEGER NOT NULL,
    resolved_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS peacekeeping_mission_votes (
    mission_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    vote TEXT NOT NULL CHECK(vote IN ('yes','no','abstain')),
    voted_at INTEGER NOT NULL,
    PRIMARY KEY(mission_id,country_code)
  );
  CREATE TABLE IF NOT EXISTS peacekeeping_contributions (
    mission_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    gold_contributed INTEGER NOT NULL DEFAULT 0 CHECK(gold_contributed>=0),
    contributed_at INTEGER NOT NULL,
    PRIMARY KEY(mission_id,country_code)
  );

  CREATE TABLE IF NOT EXISTS organization_defense_pacts (
    id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS organization_sanctions (
    id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL,
    target_country TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'active'
  );
  CREATE TABLE IF NOT EXISTS diplomacy (
    id TEXT PRIMARY KEY,
    from_country TEXT NOT NULL,
    to_country TEXT NOT NULL,
    relation TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    created_at INTEGER NOT NULL,
    expires_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS peace_treaties (
    id TEXT PRIMARY KEY,
    proposer_country TEXT NOT NULL,
    recipient_country TEXT NOT NULL,
    treaty_type TEXT NOT NULL CHECK(treaty_type IN ('armistice','capitulation')),
    reparations_resource TEXT NOT NULL DEFAULT '',
    reparations_amount INTEGER NOT NULL DEFAULT 0 CHECK(reparations_amount>=0),
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected')),
    created_at INTEGER NOT NULL,
    resolved_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS foreign_aid_transfers (
    id TEXT PRIMARY KEY,
    sender_country TEXT NOT NULL,
    recipient_country TEXT NOT NULL,
    resource TEXT NOT NULL CHECK(resource IN ('food','wood','stone','gold','iron','coal','oil')),
    amount INTEGER NOT NULL CHECK(amount > 0),
    purpose TEXT NOT NULL CHECK(purpose IN ('civilian','reconstruction','military_supply')),
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS trade_embargoes (
    id TEXT PRIMARY KEY,
    issuer_country TEXT NOT NULL,
    target_country TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    UNIQUE(issuer_country,target_country,status)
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
  CREATE TABLE IF NOT EXISTS natural_resource_deposits (
    id TEXT PRIMARY KEY,
    resource_type TEXT NOT NULL,
    name TEXT NOT NULL,
    lon REAL NOT NULL,
    lat REAL NOT NULL,
    territory_id TEXT,
    initial_amount INTEGER NOT NULL CHECK(initial_amount >= 0),
    remaining_amount INTEGER NOT NULL CHECK(remaining_amount >= 0),
    renewable INTEGER NOT NULL DEFAULT 0 CHECK(renewable IN (0,1)),
    last_regenerated_at INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS province_economy (
    territory_id TEXT PRIMARY KEY,
    population INTEGER NOT NULL DEFAULT 0 CHECK(population >= 0),
    agriculture_level INTEGER NOT NULL DEFAULT 1 CHECK(agriculture_level >= 1),
    forestry_level INTEGER NOT NULL DEFAULT 1 CHECK(forestry_level >= 1),
    mining_level INTEGER NOT NULL DEFAULT 1 CHECK(mining_level >= 1),
    development INTEGER NOT NULL DEFAULT 10 CHECK(development BETWEEN 0 AND 100),
    prosperity INTEGER NOT NULL DEFAULT 50 CHECK(prosperity BETWEEN 0 AND 100),
    tax_rate INTEGER NOT NULL DEFAULT 10 CHECK(tax_rate BETWEEN 0 AND 30),
    food_remainder INTEGER NOT NULL DEFAULT 0,
    wood_remainder INTEGER NOT NULL DEFAULT 0,
    stone_remainder INTEGER NOT NULL DEFAULT 0,
    tax_remainder INTEGER NOT NULL DEFAULT 0,
    last_tick_at INTEGER NOT NULL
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
  CREATE TABLE IF NOT EXISTS territory_occupations (
    territory_id TEXT PRIMARY KEY,
    former_owner TEXT NOT NULL,
    occupying_country TEXT NOT NULL,
    stability INTEGER NOT NULL DEFAULT 20 CHECK(stability BETWEEN 0 AND 100),
    started_at INTEGER NOT NULL,
    last_tick_at INTEGER NOT NULL,
    integrated_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS territory_revolts (
    id TEXT PRIMARY KEY,
    territory_id TEXT NOT NULL,
    former_owner TEXT NOT NULL,
    occupying_country TEXT NOT NULL,
    severity INTEGER NOT NULL CHECK(severity BETWEEN 1 AND 5),
    stability_loss INTEGER NOT NULL,
    started_at INTEGER NOT NULL,
    resolved_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS occupation_reconstruction_projects (
    id TEXT PRIMARY KEY,
    territory_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    sector TEXT NOT NULL CHECK(sector IN ('housing','economy','health','infrastructure')),
    investment INTEGER NOT NULL CHECK(investment IN (100,200,300)),
    progress INTEGER NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 100),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','completed','cancelled')),
    started_at INTEGER NOT NULL,
    last_tick_at INTEGER NOT NULL,
    completed_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS territory_governance (
    territory_id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    policy TEXT NOT NULL DEFAULT 'autonomy' CHECK(policy IN ('autonomy','integration','military')),
    administration_level INTEGER NOT NULL DEFAULT 1 CHECK(administration_level BETWEEN 1 AND 5),
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS resistance_movements (
    territory_id TEXT PRIMARY KEY,
    former_owner TEXT NOT NULL,
    occupying_country TEXT NOT NULL,
    strength INTEGER NOT NULL DEFAULT 0 CHECK(strength BETWEEN 0 AND 100),
    supporters INTEGER NOT NULL DEFAULT 0 CHECK(supporters >= 0),
    last_supported_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS resistance_forces (
    territory_id TEXT PRIMARY KEY,
    former_owner TEXT NOT NULL,
    occupying_country TEXT NOT NULL,
    fighters INTEGER NOT NULL DEFAULT 0 CHECK(fighters >= 0),
    morale INTEGER NOT NULL DEFAULT 60 CHECK(morale BETWEEN 0 AND 100),
    last_battle_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS liberated_governments (
    territory_id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    institution_level INTEGER NOT NULL DEFAULT 1 CHECK(institution_level BETWEEN 1 AND 5),
    autonomy INTEGER NOT NULL DEFAULT 50 CHECK(autonomy BETWEEN 0 AND 100),
    local_treasury INTEGER NOT NULL DEFAULT 0 CHECK(local_treasury >= 0),
    founded_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS regional_councils (
    territory_id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    council_type TEXT NOT NULL DEFAULT 'transitional' CHECK(council_type IN ('transitional','civic','autonomous')),
    legitimacy INTEGER NOT NULL DEFAULT 50 CHECK(legitimacy BETWEEN 0 AND 100),
    local_tax_rate INTEGER NOT NULL DEFAULT 5 CHECK(local_tax_rate BETWEEN 0 AND 15),
    founded_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS regional_elections (
    id TEXT PRIMARY KEY,
    territory_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    held_at INTEGER NOT NULL,
    turnout INTEGER NOT NULL CHECK(turnout BETWEEN 0 AND 100),
    approval INTEGER NOT NULL CHECK(approval BETWEEN 0 AND 100),
    result TEXT NOT NULL CHECK(result IN ('renewed','contested')),
    next_election_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS national_political_crises (
    id TEXT PRIMARY KEY,
    country_code TEXT NOT NULL,
    severity TEXT NOT NULL CHECK(severity IN ('moderate','severe')),
    cause TEXT NOT NULL CHECK(cause IN ('legitimacy','stability')),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','resolved')),
    started_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    resolved_at INTEGER
  );
  CREATE UNIQUE INDEX IF NOT EXISTS one_active_political_crisis_per_country
    ON national_political_crises(country_code) WHERE status='active';
  CREATE TABLE IF NOT EXISTS political_upheavals (
    id TEXT PRIMARY KEY,
    crisis_id TEXT NOT NULL UNIQUE,
    country_code TEXT NOT NULL,
    upheaval_type TEXT NOT NULL CHECK(upheaval_type IN ('revolution','coup','civil_war')),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','resolved')),
    previous_government_type TEXT NOT NULL,
    resulting_government_type TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    resolved_at INTEGER
  );
  CREATE UNIQUE INDEX IF NOT EXISTS one_active_upheaval_per_country
    ON political_upheavals(country_code) WHERE status='active';
  CREATE TABLE IF NOT EXISTS civil_war_factions (
    id TEXT PRIMARY KEY,
    upheaval_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    faction_type TEXT NOT NULL CHECK(faction_type IN ('government','rebel')),
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE(upheaval_id,faction_type)
  );
  CREATE TABLE IF NOT EXISTS civil_war_forces (
    id TEXT PRIMARY KEY,
    faction_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    territory_id TEXT NOT NULL,
    unit_type TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity >= 0),
    morale INTEGER NOT NULL DEFAULT 60 CHECK(morale BETWEEN 0 AND 100),
    updated_at INTEGER NOT NULL,
    UNIQUE(faction_id,territory_id,unit_type)
  );
  CREATE TABLE IF NOT EXISTS civil_war_fronts (
    id TEXT PRIMARY KEY,
    upheaval_id TEXT NOT NULL,
    country_code TEXT NOT NULL,
    territory_id TEXT NOT NULL,
    government_faction_id TEXT NOT NULL,
    rebel_faction_id TEXT NOT NULL,
    control_faction_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    last_battle_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(upheaval_id,territory_id)
  );
  CREATE TABLE IF NOT EXISTS civil_war_interventions (
    id TEXT PRIMARY KEY,
    upheaval_id TEXT NOT NULL,
    target_country TEXT NOT NULL,
    supporting_country TEXT NOT NULL,
    faction_id TEXT NOT NULL,
    territory_id TEXT NOT NULL,
    unit_group_id TEXT NOT NULL,
    unit_type TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    created_at INTEGER NOT NULL
  );
`);


const provinceEconomyColumns=db.prepare("PRAGMA table_info(province_economy)").all().map(column=>column.name);
for(const [column,definition] of [
  ["food_remainder","INTEGER NOT NULL DEFAULT 0"],
  ["wood_remainder","INTEGER NOT NULL DEFAULT 0"],
  ["stone_remainder","INTEGER NOT NULL DEFAULT 0"],
  ["tax_remainder","INTEGER NOT NULL DEFAULT 0"]
]){
  if(!provinceEconomyColumns.includes(column)){
    db.exec("ALTER TABLE province_economy ADD COLUMN "+column+" "+definition);
  }
}

const cityColumns=db.prepare("PRAGMA table_info(cities)").all().map(column=>column.name);
if(!cityColumns.includes("happiness"))db.exec("ALTER TABLE cities ADD COLUMN happiness INTEGER NOT NULL DEFAULT 65 CHECK(happiness BETWEEN 0 AND 100)");

const diplomacyColumns = db.prepare("PRAGMA table_info(diplomacy)").all().map(column => column.name);
if (!diplomacyColumns.includes("resolved_at")) {
  db.exec("ALTER TABLE diplomacy ADD COLUMN resolved_at INTEGER");
}

const orderColumns = db.prepare("PRAGMA table_info(unit_orders)").all().map(column => column.name);
if (!orderColumns.includes("last_update_at")) {
  db.exec("ALTER TABLE unit_orders ADD COLUMN last_update_at INTEGER NOT NULL DEFAULT 0");
  db.exec("UPDATE unit_orders SET last_update_at=issued_at WHERE last_update_at=0");
}
if (!orderColumns.includes("path_json")) db.exec("ALTER TABLE unit_orders ADD COLUMN path_json TEXT NOT NULL DEFAULT '[]'");
if (!orderColumns.includes("path_progress")) db.exec("ALTER TABLE unit_orders ADD COLUMN path_progress REAL NOT NULL DEFAULT 0");

const unitGroupColumns=db.prepare("PRAGMA table_info(unit_groups)").all().map(column=>column.name);
if(!unitGroupColumns.includes("commander_id"))db.exec("ALTER TABLE unit_groups ADD COLUMN commander_id TEXT");
if(!unitGroupColumns.includes("supply_days"))db.exec("ALTER TABLE unit_groups ADD COLUMN supply_days REAL NOT NULL DEFAULT 3");
if(!unitGroupColumns.includes("last_supply_at"))db.exec("ALTER TABLE unit_groups ADD COLUMN last_supply_at INTEGER NOT NULL DEFAULT 0");
db.exec("UPDATE unit_groups SET last_supply_at=created_at WHERE last_supply_at=0");

if(!unitGroupColumns.includes("morale"))db.exec("ALTER TABLE unit_groups ADD COLUMN morale REAL NOT NULL DEFAULT 100");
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
const geographyPath = path.join(ROOT, "data", "countries-110m.geojson");
const geography = JSON.parse(fs.readFileSync(geographyPath, "utf8"));
// Natural Earth admin-1 coverage is intentionally incomplete at this scale.
// For countries without any admin-1 feature, expose the real national polygon
// as one playable national territory instead of leaving the country unplayable.
// The protected source GeoJSON files remain untouched.
const representedCountryCodes = new Set(provinceGeo.features
  .map(feature => feature.properties && feature.properties.iso_a2)
  .filter(code => code && code !== "-99"));
const nationalTerritories = geography.features
  .filter(feature => {
    const code = feature.properties && feature.properties["ISO3166-1-Alpha-2"];
    return code && code !== "-99" && !representedCountryCodes.has(code) && feature.geometry;
  })
  .map(feature => {
    const code = feature.properties["ISO3166-1-Alpha-2"];
    return {
      type: "Feature",
      properties: { adm1_code: "NAT-" + code, iso_a2: code, name: feature.properties.name },
      geometry: feature.geometry
    };
  });
const provinceFeatures = provinceGeo.features.concat(nationalTerritories);
const provinces = provinceFeatures.map(feature => ({
  id: feature.properties.adm1_code,
  countryCode: feature.properties.iso_a2,
  name: feature.properties.name_fr || feature.properties.name
})).filter(province => province.id && province.countryCode && province.countryCode !== "-99");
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
  const seededAt = Date.now();
  const seedEconomy = db.prepare("INSERT OR IGNORE INTO province_economy(territory_id,last_tick_at) VALUES(?,?)");
  for (const province of provinces) {
    db.prepare("INSERT OR IGNORE INTO territory_control(territory_id,owner_country,updated_at) VALUES(?,?,?)")
      .run(province.id, province.countryCode, seededAt);
    // Initial levels are neutral gameplay defaults, not real-world economic data.
    seedEconomy.run(province.id, seededAt);
  }
});
seedTerritories();
db.prepare("INSERT OR IGNORE INTO territory_administration(territory_id,country_code,administrative_model,administration_level,governor_name,updated_at) SELECT territory_id,owner_country,'centralized',1,'',? FROM territory_control").run(Date.now());
const seedCountryGovernments=db.transaction(()=>{
  const now=Date.now();
  const insert=db.prepare("INSERT OR IGNORE INTO country_governments(country_code,government_type,head_of_state,head_of_government,legitimacy,stability,founded_at,updated_at) VALUES(?,'transitional','','',50,50,?,?)");
  for(const country of countries)insert.run(country.code,now,now);
});
seedCountryGovernments();

const provinceCenterCache=new Map();
function provinceCenter(territoryId){
  if(provinceCenterCache.has(territoryId))return provinceCenterCache.get(territoryId);
  const feature=provinceFeatures.find(item=>item.properties.adm1_code===territoryId);
  if(!feature||!feature.geometry){provinceCenterCache.set(territoryId,null);return null;}
  const geometry=feature.geometry;
  const polygons=geometry.type==="Polygon"?[geometry.coordinates]:geometry.type==="MultiPolygon"?geometry.coordinates:[];
  let largestRing=null,largestArea=-1;
  for(const polygon of polygons){
    const ring=polygon&&polygon[0];
    if(!ring||ring.length<3)continue;
    let area=0;
    for(let i=0,j=ring.length-1;i<ring.length;j=i++)area+=ring[j][0]*ring[i][1]-ring[i][0]*ring[j][1];
    area=Math.abs(area);
    if(area>largestArea){largestArea=area;largestRing=ring;}
  }
  if(!largestRing){provinceCenterCache.set(territoryId,null);return null;}
  const points=largestRing;
  const center={x:points.reduce((sum,p)=>sum+p[0],0)/points.length,y:points.reduce((sum,p)=>sum+p[1],0)/points.length};
  provinceCenterCache.set(territoryId,center);return center;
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

const HISTORICAL_ERAS = [
  {id:0,name:"Antiquité",cost:{food:0,wood:0,stone:0,gold:0,iron:0}},
  {id:1,name:"Moyen Âge",cost:{food:250,wood:250,stone:200,gold:150,iron:50}},
  {id:2,name:"Renaissance",cost:{food:500,wood:450,stone:400,gold:350,iron:150}},
  {id:3,name:"Révolution industrielle",cost:{food:900,wood:700,stone:650,gold:700,iron:400}},
  {id:4,name:"Époque moderne",cost:{food:1400,wood:900,stone:900,gold:1200,iron:900}},
  {id:5,name:"Ère contemporaine",cost:{food:2000,wood:1200,stone:1200,gold:1800,iron:1500}},
  {id:6,name:"Ère futuriste",cost:{food:3000,wood:1800,stone:1800,gold:3000,iron:2500}}
];
const BUILDING_ERA_REQUIREMENTS = {barracks:1,military_academy:2,armory:2,foundry:3,motor_works:4,oil_well:3,shipyard:2,port:1};
const SCIENTIFIC_TECHNOLOGIES = [
 {id:"agriculture",name:"Agriculture avancée",category:"Économie",era:0,max:5,cost:{food:80,wood:40,gold:25}},
 {id:"medicine",name:"Médecine",category:"Société",era:1,max:5,cost:{food:100,gold:60}},
 {id:"mathematics",name:"Mathématiques",category:"Sciences",era:0,max:5,cost:{wood:60,gold:40}},
 {id:"architecture",name:"Architecture",category:"Industrie",era:1,max:5,cost:{wood:100,stone:100,gold:50}},
 {id:"navigation",name:"Navigation",category:"Exploration",era:1,max:5,cost:{wood:120,stone:30,gold:70}},
 {id:"mechanics",name:"Mécanique",category:"Industrie",era:2,max:5,cost:{wood:120,iron:80,gold:100}},
 {id:"chemistry",name:"Chimie",category:"Sciences",era:3,max:5,cost:{wood:100,iron:120,gold:160}},
 {id:"electricity",name:"Électricité",category:"Énergie",era:4,max:5,cost:{iron:180,coal:100,gold:220}},
 {id:"computing",name:"Informatique",category:"Numérique",era:5,max:5,cost:{iron:200,gold:350}},
 {id:"aerospace",name:"Aérospatiale",category:"Exploration",era:6,max:5,cost:{iron:300,oil:200,gold:500}}
];
const BUILDINGS = {
  farm: { label: "Ferme", cost: { wood: 30, stone: 5 }, duration: 60, production: { food: 12 } },
  lumber_mill: { label: "Camp de bûcherons", cost: { wood: 20, stone: 10 }, duration: 75, production: { wood: 10 } },
  quarry: { label: "Carrière", cost: { wood: 25, stone: 15 }, duration: 90, production: { stone: 8 } },
  mine: { label: "Mine de fer", cost: { wood: 40, stone: 35 }, duration: 120, production: { iron: 5 } },
  coal_mine: { label: "Mine de charbon", cost: { wood: 45, stone: 35 }, duration: 120, production: { coal: 5 } },
  oil_well: { label: "Puits de pétrole", cost: { wood: 60, stone: 60, gold: 25 }, duration: 180, production: { oil: 3 } },
  market: { label: "Marché", cost: { wood: 50, stone: 30 }, duration: 120, production: { gold: 2 } },
  house: { label: "Maison", cost: { wood: 35, stone: 5 }, duration: 50, production: {}, housing: 2500, requiresTerritory: true },
  town_center: { label: "Centre-ville", cost: { wood: 100, stone: 80, gold: 25 }, duration: 240, production: {}, housing: 10000, requiresTerritory: true },
  school: { label: "École", cost: { wood: 70, stone: 55, gold: 20 }, duration: 180, production: {}, requiresTerritory: true, cityHappiness: 2 },
  hospital: { label: "Hôpital", cost: { wood: 90, stone: 80, gold: 35 }, duration: 240, production: {}, requiresTerritory: true, cityHappiness: 3 },
  civic_hall: { label: "Administration urbaine", cost: { wood: 80, stone: 100, gold: 50 }, duration: 210, production: {}, requiresTerritory: true, cityHappiness: 1 },
  workshop: { label: "Atelier artisanal", cost: { wood: 65, stone: 45, gold: 15 }, duration: 150, production: { gold: 1 }, requiresTerritory: true },
  university: { label: "Université", cost: { wood: 180, stone: 140, gold: 100 }, duration: 360, production: {}, requiresTerritory: true },
  research_center: { label: "Centre de recherche", cost: { wood: 260, stone: 220, gold: 220, iron: 100 }, duration: 540, production: {}, requiresTerritory: true },
  barracks: { label: "Caserne militaire", cost: { wood: 110, stone: 90, gold: 35 }, duration: 210, production: {}, requiresTerritory: true },
  military_academy: { label: "Académie militaire", cost: { wood: 140, stone: 120, gold: 90 }, duration: 300, production: {}, requiresTerritory: true },
  armory: { label: "Arsenal", cost: { wood: 120, stone: 100, iron: 35 }, duration: 240, production: {}, requiresTerritory: true },
  foundry: { label: "Fonderie d'artillerie", cost: { wood: 160, stone: 160, iron: 90 }, duration: 360, production: {}, requiresTerritory: true },
  motor_works: { label: "Usine de véhicules", cost: { wood: 200, stone: 180, iron: 120, oil: 50 }, duration: 480, production: {}, requiresTerritory: true },
  palisade: { label: "Palissade", cost: { wood: 90, stone: 10 }, duration: 90, production: {}, defense: 15, requiresTerritory: true },
  stone_wall: { label: "Muraille de pierre", cost: { wood: 60, stone: 140 }, duration: 180, production: {}, defense: 35, requiresTerritory: true },
  watchtower: { label: "Tour de guet", cost: { wood: 80, stone: 70, gold: 15 }, duration: 150, production: {}, defense: 20, towerDamage: 2, requiresTerritory: true },
  fortress: { label: "Forteresse", cost: { wood: 180, stone: 260, gold: 100, iron: 60 }, duration: 360, production: {}, defense: 80, towerDamage: 5, requiresTerritory: true },
  gatehouse: { label: "Porte fortifiée", cost: { wood: 100, stone: 180, gold: 35 }, duration: 210, production: {}, defense: 45, towerDamage: 2, requiresTerritory: true },
  curtain_wall: { label: "Rempart de ville", cost: { wood: 90, stone: 220, gold: 25 }, duration: 240, production: {}, defense: 55, requiresTerritory: true },
  bastion: { label: "Bastion", cost: { wood: 120, stone: 240, gold: 55, iron: 25 }, duration: 300, production: {}, defense: 65, towerDamage: 4, requiresTerritory: true },
  fire_station: { label: "Caserne de pompiers", cost: { wood: 90, stone: 65, gold: 25 }, duration: 180, production: {}, requiresTerritory: true },
  ambulance_depot: { label: "Centre médical et ambulances", cost: { wood: 100, stone: 85, gold: 40 }, duration: 210, production: {}, requiresTerritory: true },
  flood_pump: { label: "Station de pompage anti-inondation", cost: { wood: 75, stone: 110, gold: 30 }, duration: 190, production: {}, requiresTerritory: true },
  emergency_barracks: { label: "Caserne de protection civile", cost: { wood: 110, stone: 90, gold: 45 }, duration: 240, production: {}, requiresTerritory: true },
  evacuation_center: { label: "Centre d'évacuation", cost: { wood: 85, stone: 75, gold: 30 }, duration: 180, production: {}, requiresTerritory: true },
  command_center: { label: "Centre de commandement des secours", cost: { wood: 140, stone: 130, gold: 70 }, duration: 300, production: {}, requiresTerritory: true },
  trade_post: { label: "Comptoir commercial", cost: { wood: 80, stone: 55, gold: 30 }, duration: 150, production: {}, requiresTerritory: true },
  port: { label: "Port commercial", cost: { wood: 120, stone: 80, gold: 25 }, duration: 240, production: {}, requiresTerritory: true },
  shipyard: { label: "Chantier naval", cost: { wood: 180, stone: 120, gold: 60 }, duration: 360, production: {}, requiresTerritory: true }
};
function urbanBuildingGarrisonProfile(type){
  const profiles={
    watchtower:{capacity:12,allowed:["archer"],powerMultiplier:1.35,archerDamage:3},
    palisade:{capacity:12,allowed:["infantry"],powerMultiplier:1.1,archerDamage:0},
    stone_wall:{capacity:20,allowed:["infantry"],powerMultiplier:1.2,archerDamage:0},
    curtain_wall:{capacity:24,allowed:["infantry"],powerMultiplier:1.25,archerDamage:0},
    gatehouse:{capacity:16,allowed:["infantry"],powerMultiplier:1.3,archerDamage:0},
    fortress:{capacity:50,allowed:["infantry","archer","cavalry","scout"],powerMultiplier:1.25,archerDamage:2},
    bastion:{capacity:24,allowed:["infantry","archer"],powerMultiplier:1.3,archerDamage:4}
  };
  return profiles[type]||{capacity:0,allowed:[],powerMultiplier:1,archerDamage:0};
}
const UNITS = {
  villager: { label: "Villageois", cost: { food: 50 }, population: 1, duration: 20 },
  infantry: { label: "Fantassin", cost: { food: 60, gold: 15 }, population: 1, duration: 30 },
  archer: { label: "Archer", cost: { food: 45, wood: 25, gold: 10 }, population: 1, duration: 35 },
  cavalry: { label: "Cavalier", cost: { food: 80, gold: 35 }, population: 2, duration: 50 },
  scout: { label: "Éclaireur", cost: { food: 35, gold: 10 }, population: 1, duration: 20 }
};
function ensureEconomy(code, timestamp = Date.now()) {
  db.prepare("INSERT OR IGNORE INTO country_economy(country_code,last_tick_at) VALUES(?,?)").run(code,timestamp);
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
    // AI governments negotiate limited pacts with other AI states. They never
    // create wars autonomously through this routine.
    const aiNeighbours=db.prepare("SELECT country_code,personality FROM ai_countries WHERE country_code<>? ORDER BY country_code").all(ai.country_code);
    const ownProvinces=db.prepare("SELECT territory_id FROM territory_control WHERE owner_country=?").all(ai.country_code);
    const ownCenters=ownProvinces.map(row=>provinceCenter(row.territory_id)).filter(Boolean);
    const diplomaticCandidates=aiNeighbours.map(candidate=>{
      const existing=db.prepare("SELECT relation FROM diplomacy WHERE status='active' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) ORDER BY created_at DESC LIMIT 1")
        .get(ai.country_code,candidate.country_code,candidate.country_code,ai.country_code);
      if(existing)return null;
      const atWarWithCandidate=Boolean(db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) LIMIT 1")
        .get(ai.country_code,candidate.country_code,candidate.country_code,ai.country_code));
      if(atWarWithCandidate)return null;
      const candidateProvinces=db.prepare("SELECT territory_id FROM territory_control WHERE owner_country=?").all(candidate.country_code);
      const candidateCenters=candidateProvinces.map(row=>provinceCenter(row.territory_id)).filter(Boolean);
      let distance=Infinity;
      for(const a of ownCenters)for(const b of candidateCenters){
        const d=Math.hypot((a.x-b.x)*Math.cos((a.y+b.y)*Math.PI/360),a.y-b.y);
        if(d<distance)distance=d;
      }
      const sharedEnemy=Boolean(db.prepare("SELECT 1 FROM diplomacy a JOIN diplomacy b ON a.status='active' AND b.status='active' AND a.relation='war' AND b.relation='war' AND ((a.from_country=? AND a.to_country=b.to_country) OR (a.to_country=? AND a.from_country=b.from_country) OR (a.from_country=? AND a.to_country=b.from_country) OR (a.to_country=? AND a.from_country=b.to_country)) WHERE (b.from_country=? OR b.to_country=?) LIMIT 1")
        .get(ai.country_code,ai.country_code,ai.country_code,ai.country_code,candidate.country_code,candidate.country_code));
      return {candidate,distance,sharedEnemy};
    }).filter(Boolean).sort((a,b)=>(b.sharedEnemy?1:0)-(a.sharedEnemy?1:0)||a.distance-b.distance);
    const diplomaticTarget=diplomaticCandidates.find(item=>item.sharedEnemy||ai.personality!=="military");
    if(diplomaticTarget&&diplomaticTarget.distance<90){
      const relation=diplomaticTarget.sharedEnemy?"alliance":"non_aggression";
      const now=timestamp;
      const relationId=crypto.randomUUID();
      db.prepare("INSERT INTO diplomacy(id,from_country,to_country,relation,status,created_at) VALUES(?,?,?,?, 'active',?)")
        .run(relationId,ai.country_code,diplomaticTarget.candidate.country_code,relation,now);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.ai_pact',?,?)")
        .run(JSON.stringify({id:relationId,from:ai.country_code,to:diplomaticTarget.candidate.country_code,relation,sharedEnemy:diplomaticTarget.sharedEnemy}),now);
    }
    ensureEconomy(ai.country_code,timestamp);ensurePopulation(ai.country_code,timestamp);
    const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(ai.country_code);
    const population=db.prepare("SELECT * FROM country_population WHERE country_code=?").get(ai.country_code);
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
        const hasFortress=defenses.some(item=>item.building_type==="fortress");
        const hasTower=defenses.some(item=>item.building_type==="watchtower");
        const hasWall=defenses.some(item=>item.building_type==="stone_wall");
        if(!hasFortress&&canAfford("fortress")){buildingType="fortress";buildTerritory=aiCity.territory_id;}
        else if(!hasTower&&canAfford("watchtower")){buildingType="watchtower";buildTerritory=aiCity.territory_id;}
        else if(!hasWall&&canAfford("stone_wall")){buildingType="stone_wall";buildTerritory=aiCity.territory_id;}
      }
      const aiAtWarForIndustry=Boolean(db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND (from_country=? OR to_country=?) LIMIT 1").get(ai.country_code,ai.country_code));
      const hasBarracks=db.prepare("SELECT 1 FROM construction WHERE country_code=? AND building_type='barracks' AND completed=1 LIMIT 1").get(ai.country_code);
      const hasArmory=db.prepare("SELECT 1 FROM construction WHERE country_code=? AND building_type='armory' AND completed=1 LIMIT 1").get(ai.country_code);
      if(aiCity&&!hasBarracks&&(aiAtWarForIndustry||infantry<3)&&canAfford("barracks")){
        buildingType="barracks";buildTerritory=aiCity.territory_id;
      }else if(aiCity&&hasBarracks&&!hasArmory&&aiAtWarForIndustry&&canAfford("armory")){
        const aiEra=db.prepare("SELECT era FROM country_eras WHERE country_code=?").get(ai.country_code)?.era||0;
        if(aiEra>=2){buildingType="armory";buildTerritory=aiCity.territory_id;}
      }
      if(buildingType){
        const spec=BUILDINGS[buildingType];
        if(Object.entries(spec.cost).every(([resource,cost])=>economy[resource]>=cost)){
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
      const enemies=db.prepare("SELECT CASE WHEN from_country=? THEN to_country ELSE from_country END AS country_code FROM diplomacy WHERE status='active' AND relation='war' AND (from_country=? OR to_country=?)").all(ai.country_code,ai.country_code,ai.country_code);
      const enemyCodes=enemies.map(item=>item.country_code);
      const enemyGroups=enemyCodes.length?db.prepare("SELECT * FROM unit_groups WHERE country_code IN ("+enemyCodes.map(()=>"?").join(",")+") AND quantity>0").all(...enemyCodes)
        .filter(enemy=>!db.prepare("SELECT 1 FROM battles WHERE status='active' AND (attacker_group_id=? OR defender_group_id=?)").get(enemy.id,enemy.id)):[];
      const aiGroups=db.prepare("SELECT * FROM unit_groups WHERE country_code=? AND quantity>0").all(ai.country_code);
      const assignedEnemyGroups=new Set();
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
        const unitPower={villager:1,infantry:5,archer:4,cavalry:7,scout:2};
        const ownStrength=(unitPower[group.unit_type]||1)*group.quantity;
        const target=enemyGroups.filter(enemy=>!assignedEnemyGroups.has(enemy.id)).map(enemy=>{
          const distance=Math.hypot(group.x-enemy.x,group.y-enemy.y);
          const enemyStrength=(unitPower[enemy.unit_type]||1)*enemy.quantity;
          const strengthPenalty=Math.max(0,enemyStrength-ownStrength)*0.08;
          return {enemy,distance,enemyStrength,score:distance+strengthPenalty};
        }).sort((a,b)=>a.score-b.score)[0];
        if(!target)continue;
        assignedEnemyGroups.add(target.enemy.id);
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
          const garrisonPower=garrison.reduce((sum,unit)=>sum+({villager:1,infantry:5,archer:4,cavalry:7,scout:2}[unit.unit_type]||1)*unit.quantity,0);
          const defenses=db.prepare("SELECT building_type,durability FROM buildings WHERE territory_id=? AND country_code=? AND durability>0")
            .all(item.territory_id,target.enemy.country_code);
          const defensePower=defenses.reduce((sum,building)=>sum+({palisade:15,stone_wall:35,watchtower:20,fortress:80}[building.building_type]||0)*(building.durability/100),0);
          const city=db.prepare("SELECT id,population FROM cities WHERE territory_id=? AND country_code=? LIMIT 1")
            .get(item.territory_id,target.enemy.country_code);
          const deposits=db.prepare("SELECT COUNT(*) AS n FROM natural_resource_deposits WHERE territory_id=? AND remaining_amount>0")
            .get(item.territory_id).n;
          const alreadyTargeted=Boolean(db.prepare("SELECT 1 FROM battles WHERE status='active' AND territory_id=? LIMIT 1").get(item.territory_id));
          return {id:item.territory_id,center:provinceCenter(item.territory_id),isCapital:item.territory_id===enemyCapital?.territory_id,
            hasCity:Boolean(city),cityPopulation:city?.population||0,depositCount:deposits,alreadyTargeted,
            defenseScore:garrisonPower+defensePower};
        }).filter(item=>item.center&&!item.alreadyTargeted).sort((a,b)=>{
          const score=item=>Math.hypot(item.center.x-target.enemy.x,item.center.y-target.enemy.y)
            +item.defenseScore*0.12-(item.isCapital?4:0)
            -(item.hasCity?Math.min(3,1+Math.log10(Math.max(1,item.cityPopulation))/4):0)
            -Math.min(2,item.depositCount*0.5);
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
      }
    }
    if(!atWar){
      // Secure every city, not only the capital, while keeping a mobile reserve.
      const defensiveCities=db.prepare("SELECT c.territory_id,c.population FROM cities c JOIN territory_control t ON t.territory_id=c.territory_id AND t.owner_country=c.country_code WHERE c.country_code=? ORDER BY c.population DESC,c.founded_at")
        .all(ai.country_code);
      const defensiveGroups=db.prepare("SELECT * FROM unit_groups WHERE country_code=? AND quantity>=3 AND unit_type<>'villager' ORDER BY CASE unit_type WHEN 'infantry' THEN 0 WHEN 'archer' THEN 1 WHEN 'cavalry' THEN 2 ELSE 3 END,created_at")
        .all(ai.country_code);
      for(const city of defensiveCities){
        for(const group of defensiveGroups){
          const current=db.prepare("SELECT quantity FROM garrisons WHERE territory_id=? AND owner_country=? AND unit_type=?")
            .get(city.territory_id,ai.country_code,group.unit_type);
          const missing=4-(current?.quantity||0);
          if(missing<=0)continue;
          const liveGroup=db.prepare("SELECT quantity FROM unit_groups WHERE id=? AND country_code=?").get(group.id,ai.country_code);
          if(!liveGroup||liveGroup.quantity<=2)continue;
          const quantity=Math.min(missing,Math.max(1,Math.floor(liveGroup.quantity/3)),liveGroup.quantity-2);
          if(quantity<=0)continue;
          db.transaction(()=>{
            const debit=db.prepare("UPDATE unit_groups SET quantity=quantity-? WHERE id=? AND quantity>=?")
              .run(quantity,group.id,quantity+2);
            if(debit.changes!==1)return;
            if(current){
              db.prepare("UPDATE garrisons SET quantity=quantity+? WHERE id=?").run(quantity,
                db.prepare("SELECT id FROM garrisons WHERE territory_id=? AND owner_country=? AND unit_type=?")
                  .get(city.territory_id,ai.country_code,group.unit_type).id);
            }else{
              db.prepare("INSERT INTO garrisons(id,territory_id,owner_country,unit_type,quantity,created_at) VALUES(?,?,?,?,?,?)")
                .run(crypto.randomUUID(),city.territory_id,ai.country_code,group.unit_type,quantity,timestampNow);
            }
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES('ai.garrison_deployed',?,?)")
              .run(JSON.stringify({countryCode:ai.country_code,territoryId:city.territory_id,unitType:group.unit_type,quantity,cityDefense:true}),timestampNow);
          })();
        }
      }
    }
    db.prepare("INSERT OR IGNORE INTO country_military_industry(country_code,last_tick_at) VALUES(?,?)").run(ai.country_code,timestampNow);
    const aiIndustry=db.prepare("SELECT * FROM country_military_industry WHERE country_code=?").get(ai.country_code);
    const aiIndustryHours=Math.max(0,Math.floor((timestampNow-aiIndustry.last_tick_at)/3_600_000));
    if(aiIndustryHours>0){
      const factories=db.prepare("SELECT building_type,COUNT(*) AS count FROM construction WHERE country_code=? AND completed=1 AND building_type IN ('armory','foundry','motor_works') GROUP BY building_type").all(ai.country_code);
      const factoryCounts=Object.fromEntries(factories.map(row=>[row.building_type,row.count]));
      const metallurgy=db.prepare("SELECT level FROM military_technologies WHERE country_code=? AND technology='metallurgy'").get(ai.country_code)?.level||0;
      const engineering=db.prepare("SELECT level FROM military_technologies WHERE country_code=? AND technology='engineering'").get(ai.country_code)?.level||0;
      const weapons=(factoryCounts.armory||0)*(2+metallurgy)*aiIndustryHours;
      const armor=(factoryCounts.armory||0)*(1+Math.floor(metallurgy/2))*aiIndustryHours;
      const artillery=Math.floor((factoryCounts.foundry||0)*aiIndustryHours*(1+engineering)/5);
      const vehicles=Math.floor((factoryCounts.motor_works||0)*aiIndustryHours*(1+engineering)/4);
      db.prepare("UPDATE country_military_industry SET weapons=weapons+?,armor=armor+?,artillery=artillery+?,vehicles=vehicles+?,last_tick_at=? WHERE country_code=?")
        .run(weapons,armor,artillery,vehicles,aiIndustry.last_tick_at+aiIndustryHours*3_600_000,ai.country_code);
    }
    const army=db.prepare("SELECT unit_type,SUM(quantity) AS quantity FROM unit_groups WHERE country_code=? GROUP BY unit_type").all(ai.country_code);
    const armyCounts=Object.fromEntries(army.map(unit=>[unit.unit_type,unit.quantity]));
    const personality=ai.personality||"balanced";
    const preferredUnit=atWar&&personality==="military"&&economy.gold>=100?"cavalry":
      personality==="industrial"&&economy.wood>=100?"archer":
      personality==="balanced"&&economy.wood>=80?"archer":"infantry";
    const unitSpec=UNITS[preferredUnit];
    const unitTarget=atWar?24:12;
    const preferredCount=armyCounts[preferredUnit]||0;
    const currentEra=db.prepare("SELECT era FROM country_eras WHERE country_code=?").get(ai.country_code)?.era||0;
    const requiredEra={villager:0,infantry:0,archer:0,cavalry:1,scout:0}[preferredUnit]||0;
    const hasMilitaryBarracks=Boolean(db.prepare("SELECT 1 FROM construction WHERE country_code=? AND building_type='barracks' AND completed=1 LIMIT 1").get(ai.country_code));
    const militaryIndustry=db.prepare("SELECT weapons,armor FROM country_military_industry WHERE country_code=?").get(ai.country_code)||{weapons:0,armor:0};
    const equipmentPerUnit=preferredUnit==="infantry"||preferredUnit==="archer"?{weapons:1,armor:0}:preferredUnit==="cavalry"?{weapons:0,armor:2}:{weapons:0,armor:0};
    const equipmentCapacity=Math.min(
      equipmentPerUnit.weapons?Math.floor(militaryIndustry.weapons/equipmentPerUnit.weapons):Infinity,
      equipmentPerUnit.armor?Math.floor(militaryIndustry.armor/equipmentPerUnit.armor):Infinity
    );
    const recruitAllowed=preferredUnit==="villager"||(hasMilitaryBarracks&&currentEra>=requiredEra);
    const affordableCount=Math.min(3,unitTarget-preferredCount,
      ...Object.entries(unitSpec.cost).map(([resource,cost])=>Math.floor(economy[resource]/cost)),
      equipmentCapacity);
    if(activeRecruit===0&&preferredCount<unitTarget&&population.population>100&&affordableCount>0&&recruitAllowed){
      const count=affordableCount,id=crypto.randomUUID();
      db.prepare("INSERT INTO recruitment(id,country_code,unit_type,quantity,started_at,completes_at) VALUES(?,?,?,?,?,?)")
        .run(id,ai.country_code,preferredUnit,count,timestampNow,timestampNow+unitSpec.duration*1000*count);
      for(const [resource,cost] of Object.entries(unitSpec.cost))
        db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(cost*count,ai.country_code);
      if(preferredUnit!=="villager"){
        db.prepare("UPDATE country_military_industry SET weapons=weapons-?,armor=armor-? WHERE country_code=?")
          .run(equipmentPerUnit.weapons*count,equipmentPerUnit.armor*count,ai.country_code);
      }
      db.prepare("UPDATE country_population SET population=population-? WHERE country_code=?").run(count*unitSpec.population,ai.country_code);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('ai.recruitment',?,?)")
        .run(JSON.stringify({countryCode:ai.country_code,unitType:preferredUnit,quantity:count,atWar,personality}),timestampNow);
    }
    const navalCity=db.prepare("SELECT c.* FROM cities c JOIN buildings b ON b.country_code=c.country_code AND b.territory_id=c.territory_id AND b.building_type='shipyard' AND b.durability>0 WHERE c.country_code=? LIMIT 1").get(ai.country_code);
    if(navalCity){
      const fleetCount=db.prepare("SELECT COUNT(*) AS n FROM naval_fleets WHERE country_code=? AND ship_type='warship'").get(ai.country_code).n;
      if(fleetCount<2&&economy.wood>=180&&economy.iron>=60&&economy.gold>=50){
        const id=crypto.randomUUID();
        db.prepare("INSERT INTO naval_fleets(id,country_code,city_id,ship_type,quantity,health,created_at) VALUES(?,?,?,'warship',1,100,?)").run(id,ai.country_code,navalCity.id,timestampNow);
        db.prepare("UPDATE country_economy SET wood=wood-180,iron=iron-60,gold=gold-50 WHERE country_code=?").run(ai.country_code);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('ai.naval_fleet_built',?,?)").run(JSON.stringify({countryCode:ai.country_code,cityId:navalCity.id,fleetId:id}),timestampNow);
      }
    }
        db.prepare("UPDATE ai_countries SET last_action_at=? WHERE country_code=?").run(timestampNow,ai.country_code);
  }
}
// Climat de jeu déterministe : mêmes conditions après redémarrage du serveur.
function getWorldClimate(timestamp=Date.now()){
  const seasonIndex=Math.floor(timestamp/(7*24*60*60*1000))%4;
  const season=['printemps','été','automne','hiver'][seasonIndex];
  const weatherSlot=Math.floor(timestamp/(30*60*1000));
  const weatherTypes=['clear','rain','fog','snow','storm','drought','flood'];
  const seed=Math.abs(Math.sin(weatherSlot*12.9898)*43758.5453);
  let weather=weatherTypes[Math.floor((seed%1)*weatherTypes.length)];
  if(season==='été'&&weather==='snow')weather='drought';
  if(season==='hiver'&&weather==='drought')weather='snow';
  const production={clear:1000,rain:1200,fog:1000,snow:700,storm:750,drought:550,flood:650};
  const labels={clear:'Dégagé',rain:'Pluie',fog:'Brouillard',snow:'Neige',storm:'Orage',drought:'Sécheresse',flood:'Inondation'};
  return {season,weather,label:labels[weather],agriculturePermille:production[weather],updatedAt:weatherSlot*30*60*1000};
}

function disasterForSlot(slot){
  const seed=Math.abs(Math.sin(slot*78.233+19.19)*43758.5453);
  const roll=seed%1;
  if(roll>.34)return null;
  const types=['earthquake','volcanic_eruption','major_flood','wildfire','cyclone'];
  const type=types[Math.floor((seed*17)%types.length)];
  const severity=1+Math.floor((seed*31)%5);
  return {type,severity};
}
function applyNaturalDisasters(timestamp){
  const slot=Math.floor(timestamp/(12*60*60*1000));
  const planned=disasterForSlot(slot);
  if(!planned)return;
  const disasterId='disaster-'+slot;
  if(db.prepare('SELECT 1 FROM natural_disasters WHERE id=?').get(disasterId))return;
  const targets=db.prepare("SELECT c.id AS city_id,c.territory_id,c.country_code FROM cities c JOIN territory_control tc ON tc.territory_id=c.territory_id AND tc.owner_country=c.country_code ORDER BY c.id").all();
  if(!targets.length)return;
  const pick=Math.abs(Math.sin(slot*11.71)*100000)%targets.length;
  const target=targets[Math.floor(pick)];
  const protection=db.prepare("SELECT building_type FROM buildings WHERE territory_id=?").all(target.territory_id).map(row=>row.building_type);
  const has=type=>protection.includes(type);
  let mitigation=0;
  if(planned.type==='wildfire'&&has('fire_station'))mitigation+=25;
  if(planned.type==='major_flood'&&has('flood_pump'))mitigation+=35;
  if(['cyclone','major_flood','earthquake'].includes(planned.type)&&has('evacuation_center'))mitigation+=10;
  if(has('emergency_barracks'))mitigation+=10;
  if(has('command_center'))mitigation+=15;
  if(['earthquake','volcanic_eruption','cyclone'].includes(planned.type)&&has('ambulance_depot'))mitigation+=5;
  mitigation=Math.min(70,mitigation);
  const damage=Math.max(0,Math.ceil(planned.severity*9*(100-mitigation)/100));
  const prosperityLoss=Math.max(0,Math.ceil(planned.severity*3*(100-mitigation)/100));
  const disaster=db.transaction(()=>{
    db.prepare('INSERT INTO natural_disasters(id,disaster_type,territory_id,city_id,severity,started_at) VALUES(?,?,?,?,?,?)').run(disasterId,planned.type,target.territory_id,target.city_id,planned.severity,timestamp);
    db.prepare('UPDATE buildings SET durability=MAX(0,durability-?) WHERE territory_id=?').run(damage,target.territory_id);
    db.prepare('UPDATE cities SET prosperity=MAX(0,prosperity-?) WHERE id=?').run(prosperityLoss,target.city_id);
    db.prepare("INSERT INTO events(type,payload,created_at) VALUES('natural_disaster',?,?)").run(JSON.stringify({disasterId,disasterType:planned.type,territoryId:target.territory_id,cityId:target.city_id,severity:planned.severity,damage,prosperityLoss,mitigation,protectionBuildings:protection}),timestamp);
  });
  disaster();
}

function initializeCivilWar(countryCode,upheavalId,timestamp){
  const governmentId=crypto.randomUUID();
  const rebelId=crypto.randomUUID();
  db.prepare("INSERT INTO civil_war_factions(id,upheaval_id,country_code,faction_type,name,created_at) VALUES(?,?,?,'government',?,?)")
    .run(governmentId,upheavalId,countryCode,"Forces gouvernementales",timestamp);
  db.prepare("INSERT INTO civil_war_factions(id,upheaval_id,country_code,faction_type,name,created_at) VALUES(?,?,?,'rebel',?,?)")
    .run(rebelId,upheavalId,countryCode,"Forces de résistance",timestamp);
  const territories=db.prepare("SELECT territory_id FROM territory_control WHERE owner_country=? ORDER BY territory_id").all(countryCode);
  const insertForce=db.prepare("INSERT INTO civil_war_forces(id,faction_id,country_code,territory_id,unit_type,quantity,morale,updated_at) VALUES(?,?,?,?,?,?,?,?)");
  let frontCount=0;
  const insertFront=db.prepare("INSERT INTO civil_war_fronts(id,upheaval_id,country_code,territory_id,government_faction_id,rebel_faction_id,control_faction_id,status,last_battle_at,updated_at) VALUES(?,?,?,?,?,?,?,'active',?,?)");
  for(const territory of territories){
    const territoryId=territory.territory_id;
    const garrisons=db.prepare("SELECT * FROM garrisons WHERE territory_id=? AND owner_country=?").all(territoryId,countryCode);
    for(const garrison of garrisons){
      let rebelQuantity=Math.floor(garrison.quantity*0.25);
      if(garrison.quantity>=2&&rebelQuantity===0)rebelQuantity=1;
      const governmentQuantity=garrison.quantity-rebelQuantity;
      if(governmentQuantity>0){
        db.prepare("UPDATE garrisons SET quantity=? WHERE id=?").run(governmentQuantity,garrison.id);
        insertForce.run(crypto.randomUUID(),governmentId,countryCode,territoryId,garrison.unit_type,governmentQuantity,65,timestamp);
      }else{
        db.prepare("DELETE FROM garrisons WHERE id=?").run(garrison.id);
      }
      if(rebelQuantity>0)insertForce.run(crypto.randomUUID(),rebelId,countryCode,territoryId,garrison.unit_type,rebelQuantity,55,timestamp);
    }
    const population=db.prepare("SELECT population FROM province_economy WHERE territory_id=?").get(territoryId)?.population||0;
    const governmentMilitia=Math.min(5000,Math.floor(population*0.006));
    const rebelMilitia=Math.min(5000,Math.floor(population*0.004));
    if(governmentMilitia>0)insertForce.run(crypto.randomUUID(),governmentId,countryCode,territoryId,"local_militia",governmentMilitia,60,timestamp);
    if(rebelMilitia>0)insertForce.run(crypto.randomUUID(),rebelId,countryCode,territoryId,"local_militia",rebelMilitia,50,timestamp);
    const governmentStrength=db.prepare("SELECT COALESCE(SUM(quantity),0) AS n FROM civil_war_forces WHERE faction_id=? AND territory_id=?").get(governmentId,territoryId).n;
    const rebelStrength=db.prepare("SELECT COALESCE(SUM(quantity),0) AS n FROM civil_war_forces WHERE faction_id=? AND territory_id=?").get(rebelId,territoryId).n;
    if(governmentStrength>0||rebelStrength>0){
      insertFront.run(crypto.randomUUID(),upheavalId,countryCode,territoryId,governmentId,rebelId,governmentId,timestamp,timestamp);
      frontCount++;
    }
  }
  db.prepare("INSERT INTO events(type,payload,created_at) VALUES('civil_war.factions_created',?,?)")
    .run(JSON.stringify({upheavalId,countryCode,governmentFactionId:governmentId,rebelFactionId:rebelId,fronts:frontCount}),timestamp);
}

function applyCivilWarLosses(factionId,territoryId,totalLosses,timestamp){
  if(totalLosses<=0)return;
  const forces=db.prepare("SELECT id,quantity FROM civil_war_forces WHERE faction_id=? AND territory_id=? AND quantity>0 ORDER BY quantity DESC").all(factionId,territoryId);
  let remaining=totalLosses;
  const total=forces.reduce((sum,row)=>sum+row.quantity,0);
  for(let i=0;i<forces.length;i++){
    const row=forces[i];
    const share=i===forces.length-1?remaining:Math.min(remaining,Math.floor(totalLosses*row.quantity/Math.max(1,total)));
    const loss=Math.min(row.quantity,share);
    remaining-=loss;
    db.prepare("UPDATE civil_war_forces SET quantity=MAX(0,quantity-?),morale=MAX(0,morale-?),updated_at=? WHERE id=?")
      .run(loss,loss>0?Math.max(1,Math.floor(loss*0.5)):0,timestamp,row.id);
  }
}

function advanceCivilWarFronts(timestamp){
  const fronts=db.prepare("SELECT * FROM civil_war_fronts WHERE status NOT IN ('government_victory','rebel_victory','abandoned') AND last_battle_at<=?").all(timestamp-6*60*60*1000);
  for(const front of fronts){
    const government=db.prepare("SELECT COALESCE(SUM(quantity),0) AS n FROM civil_war_forces WHERE faction_id=? AND territory_id=?").get(front.government_faction_id,front.territory_id).n;
    const rebels=db.prepare("SELECT COALESCE(SUM(quantity),0) AS n FROM civil_war_forces WHERE faction_id=? AND territory_id=?").get(front.rebel_faction_id,front.territory_id).n;
    const outcome=resolveCivilWarFront(government,rebels);
    applyCivilWarLosses(front.government_faction_id,front.territory_id,outcome.governmentLosses,timestamp);
    applyCivilWarLosses(front.rebel_faction_id,front.territory_id,outcome.rebelLosses,timestamp);
    const nextGovernment=government-outcome.governmentLosses;
    const nextRebels=rebels-outcome.rebelLosses;
    let control=front.control_faction_id;
    let status=outcome.status;
    if(nextRebels<=0&&nextGovernment>0){control=front.government_faction_id;status="government_victory";}
    else if(nextGovernment<=0&&nextRebels>0){control=front.rebel_faction_id;status="rebel_victory";}
    else if(nextGovernment<=0&&nextRebels<=0){status="abandoned";}
    else if(outcome.controller==="rebel")control=front.rebel_faction_id;
    else if(outcome.controller==="government")control=front.government_faction_id;
    if(control!==front.control_faction_id){
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('civil_war.territory_control_changed',?,?)")
        .run(JSON.stringify({upheavalId:front.upheaval_id,countryCode:front.country_code,territoryId:front.territory_id,controller:control===front.rebel_faction_id?"rebel":"government"}),timestamp);
    }
    db.prepare("UPDATE civil_war_fronts SET control_faction_id=?,status=?,last_battle_at=?,updated_at=? WHERE id=?")
      .run(control,status,timestamp,timestamp,front.id);
    db.prepare("INSERT INTO events(type,payload,created_at) VALUES('civil_war.front_battle',?,?)")
      .run(JSON.stringify({upheavalId:front.upheaval_id,territoryId:front.territory_id,governmentLosses:outcome.governmentLosses,rebelLosses:outcome.rebelLosses,status}),timestamp);
  }
}

function advanceWorld() {
  const timestamp = Date.now();
  advanceAI(timestamp);
  // Post-conquest integration: garrisons help stabilize a province over time.
  const occupationRows=db.prepare("SELECT * FROM territory_occupations WHERE integrated_at IS NULL").all();
  for(const occupation of occupationRows){
    const hours=Math.floor(Math.max(0,timestamp-occupation.last_tick_at)/3_600_000);
    if(hours<1)continue;
    const garrison=db.prepare("SELECT COALESCE(SUM(quantity),0) AS n FROM garrisons WHERE territory_id=? AND owner_country=?")
      .get(occupation.territory_id,occupation.occupying_country).n;
    const governance=db.prepare("SELECT policy,administration_level FROM territory_governance WHERE territory_id=? AND country_code=?")
      .get(occupation.territory_id,occupation.occupying_country)||{policy:"autonomy",administration_level:1};
    const policyBonus={autonomy:2,integration:1,military:3}[governance.policy]||0;
    const reconstruction=db.prepare("SELECT * FROM occupation_reconstruction_projects WHERE territory_id=? AND country_code=? AND status='active'").all(occupation.territory_id,occupation.occupying_country);
    let reconstructionStability=0;
    for(const project of reconstruction){
      const rate=Math.max(1,Math.floor((governance.administration_level||1)*(governance.policy==="autonomy"?1.25:1)));
      const progress=Math.min(100,project.progress+rate*hours);
      db.prepare("UPDATE occupation_reconstruction_projects SET progress=?,last_tick_at=last_tick_at+? WHERE id=?")
        .run(progress,hours*3_600_000,project.id);
      if(progress>=100){
        const city=db.prepare("SELECT id FROM cities WHERE territory_id=? LIMIT 1").get(occupation.territory_id);
        if(project.sector==="housing"&&city){
          db.prepare("UPDATE cities SET prosperity=MIN(100,prosperity+8) WHERE id=?").run(city.id);
        }else if(project.sector==="health"&&city){
          db.prepare("UPDATE cities SET prosperity=MIN(100,prosperity+12) WHERE id=?").run(city.id);
        }else if(project.sector==="economy"){
          db.prepare("UPDATE province_economy SET development=MIN(100,development+8),prosperity=MIN(100,prosperity+8) WHERE territory_id=?").run(occupation.territory_id);
        }else if(project.sector==="infrastructure"){
          db.prepare("UPDATE province_economy SET development=MIN(100,development+12) WHERE territory_id=?").run(occupation.territory_id);
        }
        db.prepare("UPDATE occupation_reconstruction_projects SET status='completed',completed_at=? WHERE id=?").run(timestamp,project.id);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('occupation.reconstruction_completed',?,?)")
          .run(JSON.stringify({projectId:project.id,territoryId:occupation.territory_id,countryCode:occupation.occupying_country,sector:project.sector}),timestamp);
        reconstructionStability+=2;
      }
    }
    const administrationBonus=Math.max(0,governance.administration_level-1);
    let stability=Math.max(0,Math.min(100,occupation.stability+hours*((garrison>=5?4:garrison>0?2:-1)+policyBonus+administrationBonus)+reconstructionStability));
    // Resistance can flare up in weakly secured occupied provinces, at most once per 24h.
    if(stability<=35){
      const lastRevolt=db.prepare("SELECT started_at FROM territory_revolts WHERE territory_id=? ORDER BY started_at DESC LIMIT 1")
        .get(occupation.territory_id);
      const cooldownPassed=!lastRevolt||timestamp-lastRevolt.started_at>=86_400_000;
      if(cooldownPassed){
        const hourSlot=Math.floor(timestamp/3_600_000);
        const seed=String(occupation.territory_id).split("").reduce((sum,ch)=>sum+ch.charCodeAt(0),0);
        const roll=(seed*31+hourSlot*17)%100;
        const policyRisk={autonomy:0.65,integration:0.85,military:1.15}[governance.policy]||1;
        const administrationRisk=Math.max(0.5,1-(governance.administration_level-1)*0.1);
        const resistance=db.prepare("SELECT strength FROM resistance_movements WHERE territory_id=? AND former_owner=?").get(occupation.territory_id,occupation.former_owner);
        const resistanceBonus=Math.min(25,Math.floor((resistance?.strength||0)/4));
        const revoltChance=Math.max(1,Math.round((garrison>=5?5:garrison>0?15:35)*policyRisk*administrationRisk)+resistanceBonus);
        if(roll<revoltChance){
          const loss= Math.min(stability,8+(roll%13));
          stability=Math.max(0,stability-loss);
          const severity=Math.max(1,Math.min(5,Math.ceil(loss/4)));
          db.prepare("INSERT INTO territory_revolts(id,territory_id,former_owner,occupying_country,severity,stability_loss,started_at) VALUES(?,?,?,?,?,?,?)")
            .run(crypto.randomUUID(),occupation.territory_id,occupation.former_owner,occupation.occupying_country,severity,loss,timestamp);
          db.prepare("UPDATE province_economy SET prosperity=MAX(0,prosperity-?) WHERE territory_id=?").run(severity*2,occupation.territory_id);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('territory.revolt',?,?)")
            .run(JSON.stringify({territoryId:occupation.territory_id,formerOwner:occupation.former_owner,occupyingCountry:occupation.occupying_country,severity,stabilityLoss:loss,garrison}),timestamp);
        }
      }
    }
    const latestUnresolvedRevolt=db.prepare("SELECT * FROM territory_revolts WHERE territory_id=? AND resolved_at IS NULL ORDER BY started_at DESC LIMIT 1")
      .get(occupation.territory_id);
    const revoltMatures=latestUnresolvedRevolt&&timestamp-latestUnresolvedRevolt.started_at>=6*3_600_000;
    // A revolt can restore the former owner only after six hours without an occupying garrison.
    const resistanceStrength=db.prepare("SELECT strength FROM resistance_movements WHERE territory_id=? AND former_owner=?").get(occupation.territory_id,occupation.former_owner)?.strength||0;
    const resistanceForce=db.prepare("SELECT * FROM resistance_forces WHERE territory_id=? AND former_owner=?").get(occupation.territory_id,occupation.former_owner);
    // Liberation fighters engage occupying garrisons in periodic local skirmishes.
    if(resistanceForce&&resistanceForce.fighters>0&&garrison>0&&timestamp-resistanceForce.last_battle_at>=3_600_000){
      const attack=Math.max(1,Math.floor(resistanceForce.fighters*(resistanceForce.morale/100)*0.08));
      const defense=Math.max(1,Math.floor(garrison*0.06));
      const fighterLoss=Math.min(resistanceForce.fighters,Math.max(1,Math.floor(defense*0.45)));
      const garrisonLoss=Math.min(garrison,attack);
      const remainingFighters=resistanceForce.fighters-fighterLoss;
      const remainingGarrison=garrison-garrisonLoss;
      db.transaction(()=>{
        let lossesToApply=garrisonLoss;
        const garrisonRows=db.prepare("SELECT * FROM garrisons WHERE territory_id=? AND owner_country=? ORDER BY quantity DESC")
          .all(occupation.territory_id,occupation.occupying_country);
        for(const row of garrisonRows){
          if(lossesToApply<=0)break;
          const loss=Math.min(row.quantity,lossesToApply);
          const remaining=row.quantity-loss;
          if(remaining>0)db.prepare("UPDATE garrisons SET quantity=? WHERE id=?").run(remaining,row.id);
          else db.prepare("DELETE FROM garrisons WHERE id=?").run(row.id);
          lossesToApply-=loss;
        }
        db.prepare("UPDATE resistance_forces SET fighters=?,morale=MAX(0,MIN(100,morale+?)),last_battle_at=?,updated_at=? WHERE territory_id=?")
          .run(remainingFighters,remainingGarrison===0?8:-Math.max(1,fighterLoss),timestamp,timestamp,occupation.territory_id);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('resistance.skirmish',?,?)")
          .run(JSON.stringify({territoryId:occupation.territory_id,formerOwner:occupation.former_owner,occupyingCountry:occupation.occupying_country,fighters:remainingFighters,garrison:remainingGarrison,fighterLoss,garrisonLoss:garrisonLoss}),timestamp);
      })();
    }
    const currentGarrison=db.prepare("SELECT COALESCE(SUM(quantity),0) AS n FROM garrisons WHERE territory_id=? AND owner_country=?")
      .get(occupation.territory_id,occupation.occupying_country).n;
    if(currentGarrison===0&&resistanceForce?.fighters>0){
      db.prepare("UPDATE territory_revolts SET resolved_at=? WHERE territory_id=? AND resolved_at IS NULL").run(timestamp,occupation.territory_id);
      db.prepare("INSERT INTO territory_revolts(id,territory_id,former_owner,occupying_country,severity,stability_loss,started_at) VALUES(?,?,?,?,5,0,?)")
        .run(crypto.randomUUID(),occupation.territory_id,occupation.former_owner,occupation.occupying_country,timestamp);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('resistance.uprising',?,?)")
        .run(JSON.stringify({territoryId:occupation.territory_id,formerOwner:occupation.former_owner,occupyingCountry:occupation.occupying_country,fighters:resistanceForce.fighters}),timestamp);
      stability=Math.min(stability,15);
    }
    if(currentGarrison===0&&stability<=20&&revoltMatures&&resistanceStrength>=50&&resistanceForce?.fighters>0){
      db.prepare("UPDATE territory_control SET owner_country=? WHERE territory_id=? AND owner_country=?")
        .run(occupation.former_owner,occupation.territory_id,occupation.occupying_country);
      db.prepare("INSERT INTO territory_administration(territory_id,country_code,administrative_model,administration_level,governor_name,updated_at) VALUES(?,?,'centralized',1,'',?) ON CONFLICT(territory_id) DO UPDATE SET country_code=excluded.country_code,administrative_model='centralized',administration_level=1,governor_name='',updated_at=excluded.updated_at")
        .run(occupation.territory_id,occupation.former_owner,timestamp);
      db.prepare("UPDATE cities SET country_code=?,prosperity=MAX(0,prosperity-10) WHERE territory_id=?")
        .run(occupation.former_owner,occupation.territory_id);
      db.prepare("UPDATE buildings SET country_code=?,durability=MAX(10,durability-10) WHERE territory_id=?")
        .run(occupation.former_owner,occupation.territory_id);
      db.prepare("UPDATE province_economy SET prosperity=MAX(0,prosperity-10),development=MAX(0,development-3) WHERE territory_id=?")
        .run(occupation.territory_id);
      db.prepare("UPDATE territory_revolts SET resolved_at=? WHERE territory_id=? AND resolved_at IS NULL")
        .run(timestamp,occupation.territory_id);
      db.prepare("DELETE FROM territory_governance WHERE territory_id=?").run(occupation.territory_id);
      db.prepare("DELETE FROM resistance_movements WHERE territory_id=?").run(occupation.territory_id);
      db.prepare("DELETE FROM resistance_forces WHERE territory_id=?").run(occupation.territory_id);
      db.prepare("DELETE FROM territory_occupations WHERE territory_id=?").run(occupation.territory_id);
      db.prepare("INSERT INTO liberated_governments(territory_id,country_code,institution_level,autonomy,local_treasury,founded_at,updated_at) VALUES(?,?,1,50,0,?,?) ON CONFLICT(territory_id) DO UPDATE SET country_code=excluded.country_code,institution_level=1,autonomy=50,local_treasury=0,founded_at=excluded.founded_at,updated_at=excluded.updated_at")
        .run(occupation.territory_id,occupation.former_owner,timestamp,timestamp);
      db.prepare("INSERT INTO regional_councils(territory_id,country_code,council_type,legitimacy,local_tax_rate,founded_at,updated_at) VALUES(?,?,'transitional',50,5,?,?) ON CONFLICT(territory_id) DO NOTHING")
        .run(occupation.territory_id,occupation.former_owner,timestamp,timestamp);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('territory.liberated',?,?)")
        .run(JSON.stringify({territoryId:occupation.territory_id,formerOwner:occupation.former_owner,occupyingCountry:occupation.occupying_country,revoltId:latestUnresolvedRevolt.id}),timestamp);
      continue;
    }
    const integrated=stability>=100;
    db.prepare("UPDATE territory_occupations SET stability=?,last_tick_at=?,integrated_at=? WHERE territory_id=? AND integrated_at IS NULL")
      .run(stability,occupation.last_tick_at+hours*3_600_000,integrated?timestamp:null,occupation.territory_id);
    if(integrated){
      db.prepare("UPDATE province_economy SET prosperity=MIN(100,prosperity+5) WHERE territory_id=?").run(occupation.territory_id);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('territory.integrated',?,?)")
        .run(JSON.stringify({territoryId:occupation.territory_id,formerOwner:occupation.former_owner,occupyingCountry:occupation.occupying_country}),timestamp);
    }
  }
  // Autonomous regional elections run every 30 simulated days.
  const dueCouncils=db.prepare("SELECT c.*,g.institution_level,g.autonomy FROM regional_councils c JOIN liberated_governments g ON g.territory_id=c.territory_id WHERE c.country_code=g.country_code").all();
  for(const council of dueCouncils){
    const previous=db.prepare("SELECT * FROM regional_elections WHERE territory_id=? ORDER BY held_at DESC LIMIT 1").get(council.territory_id);
    const dueAt=previous?previous.next_election_at:council.founded_at+30*24*3_600_000;
    if(timestamp<dueAt)continue;
    const city=db.prepare("SELECT COALESCE(AVG(happiness),60) AS happiness,COALESCE(AVG(prosperity),50) AS prosperity FROM cities WHERE territory_id=?").get(council.territory_id);
    const approval=Math.max(5,Math.min(95,Math.round(city.happiness*0.55+city.prosperity*0.25+council.legitimacy*0.2)));
    const turnout=Math.max(20,Math.min(90,Math.round(35+council.institution_level*7+(100-council.autonomy)*0.08)));
    const result=approval>=50?"renewed":"contested";
    const nextElection=timestamp+30*24*3_600_000;
    db.transaction(()=>{
      db.prepare("INSERT INTO regional_elections(id,territory_id,country_code,held_at,turnout,approval,result,next_election_at) VALUES(?,?,?,?,?,?,?,?)")
        .run(crypto.randomUUID(),council.territory_id,council.country_code,timestamp,turnout,approval,result,nextElection);
      const legitimacy=Math.max(0,Math.min(100,council.legitimacy+(approval>=60?4:approval>=50?1:-5)));
      db.prepare("UPDATE regional_councils SET legitimacy=?,updated_at=? WHERE territory_id=?").run(legitimacy,timestamp,council.territory_id);
      db.prepare("UPDATE liberated_governments SET autonomy=MIN(100,MAX(0,autonomy+?)),updated_at=? WHERE territory_id=?")
        .run(approval>=65?2:approval<40?-2:0,timestamp,council.territory_id);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('regional.election',?,?)")
        .run(JSON.stringify({territoryId:council.territory_id,countryCode:council.country_code,turnout,approval,result}),timestamp);
    })();
  }
  const world = db.prepare("SELECT * FROM world WHERE world_id=1").get();
  const elapsedSeconds = Math.max(0, Math.floor((timestamp - world.last_tick_at) / 10_000));
  if (elapsedSeconds > 0) db.prepare("UPDATE world SET food=food+?,last_tick_at=? WHERE world_id=1")
    .run(elapsedSeconds,world.last_tick_at+elapsedSeconds*10_000);
  const aiWarships=db.prepare("SELECT f.* FROM naval_fleets f JOIN ai_countries a ON a.country_code=f.country_code WHERE f.ship_type='warship' AND f.quantity>0 AND f.health>0").all();
  const sailingEnemies=db.prepare("SELECT f.* FROM naval_fleets f JOIN naval_orders o ON o.fleet_id=f.id AND o.status='sailing' WHERE f.ship_type='warship' AND f.quantity>0 AND f.health>0").all();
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
  const idleAIPatrols=db.prepare("SELECT f.* FROM naval_fleets f JOIN ai_countries a ON a.country_code=f.country_code WHERE f.ship_type='warship' AND f.quantity>0 AND f.health>0 AND NOT EXISTS(SELECT 1 FROM naval_orders o WHERE o.fleet_id=f.id AND o.status='sailing') AND NOT EXISTS(SELECT 1 FROM naval_battles b WHERE b.status='active' AND (b.attacker_fleet_id=f.id OR b.defender_fleet_id=f.id)) ORDER BY f.country_code,f.city_id").all();
  const dispatchedWings=new Set();
  for(const fleet of idleAIPatrols){
    const wingKey=`${fleet.country_code}:${fleet.city_id}`;
    if(dispatchedWings.has(wingKey))continue;
    dispatchedWings.add(wingKey);
    const origin=db.prepare("SELECT * FROM cities WHERE id=?").get(fleet.city_id);if(!origin)continue;
    const originPoint=provinceCenter(origin.territory_id);if(!originPoint)continue;
    const wing=db.prepare("SELECT f.* FROM naval_fleets f WHERE f.country_code=? AND f.city_id=? AND f.ship_type='warship' AND f.quantity>0 AND f.health>0 AND NOT EXISTS(SELECT 1 FROM naval_orders o WHERE o.fleet_id=f.id AND o.status='sailing') AND NOT EXISTS(SELECT 1 FROM naval_battles b WHERE b.status='active' AND (b.attacker_fleet_id=f.id OR b.defender_fleet_id=f.id))").all(fleet.country_code,origin.id);
    if(!wing.length)continue;
    const ports=db.prepare("SELECT c.* FROM cities c JOIN buildings b ON b.country_code=c.country_code AND b.territory_id=c.territory_id AND b.building_type='port' AND b.durability>0 WHERE c.country_code=? AND c.id<>? ORDER BY c.population DESC").all(fleet.country_code,fleet.city_id);
    if(!ports.length)continue;
    const previousPatrol=db.prepare("SELECT from_city_id FROM naval_orders WHERE country_code=? AND target_city_id=? AND status='arrived' ORDER BY arrives_at DESC LIMIT 1").get(fleet.country_code,origin.id);
    const previousPortId=previousPatrol?.from_city_id||null;
    const hostileFleets=db.prepare("SELECT f.* FROM naval_fleets f WHERE f.country_code<>? AND f.ship_type='warship' AND f.quantity>0 AND f.health>0").all(fleet.country_code);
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
      db.prepare("UPDATE naval_battles SET status='resolved',resolved_at=? WHERE id=?").run(timestamp,battle.id);
      continue;
    }
    const lastRound=db.prepare("SELECT MAX(created_at) AS t FROM events WHERE type='naval.battle_round' AND json_extract(payload,'$.battleId')=?").get(battle.id)?.t||battle.started_at;
    if(timestamp-lastRound<15000)continue;
    const attackerPower=attacker.quantity*(attacker.ship_type==='warship'?8:2)*(attacker.health/100);
    const defenderPower=defender.quantity*(defender.ship_type==='warship'?8:2)*(defender.health/100);
    const attackerLoss=Math.min(attacker.quantity,Math.max(0,Math.floor(defenderPower/Math.max(1,attackerPower)*Math.random()*2)));
    const defenderLoss=Math.min(defender.quantity,Math.max(0,Math.floor(attackerPower/Math.max(1,defenderPower)*Math.random()*2)));
    db.transaction(()=>{
      db.prepare("UPDATE naval_fleets SET quantity=MAX(0,quantity-?),health=MAX(0,health-?) WHERE id=?").run(attackerLoss,attackerLoss*8,battle.attacker_fleet_id);
      db.prepare("UPDATE naval_fleets SET quantity=MAX(0,quantity-?),health=MAX(0,health-?) WHERE id=?").run(defenderLoss,defenderLoss*8,battle.defender_fleet_id);
      db.prepare("DELETE FROM naval_fleets WHERE quantity<=0 OR health<=0").run();
      db.prepare("UPDATE naval_battles SET attacker_losses=attacker_losses+?,defender_losses=defender_losses+? WHERE id=?").run(attackerLoss,defenderLoss,battle.id);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('naval.battle_round',?,?)").run(JSON.stringify({battleId:battle.id,attackerLoss,defenderLoss}),timestamp);
      const a=db.prepare("SELECT id,quantity,health FROM naval_fleets WHERE id=?").get(battle.attacker_fleet_id);
      const d=db.prepare("SELECT id,quantity,health FROM naval_fleets WHERE id=?").get(battle.defender_fleet_id);
      if(!a||!d){
        db.prepare("UPDATE naval_battles SET status='resolved',resolved_at=? WHERE id=?").run(timestamp,battle.id);
        const winnerCountry=a?battle.attacker_country:d?battle.defender_country:null;
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('naval.battle_resolved',?,?)").run(JSON.stringify({battleId:battle.id,winnerCountry,attackerFleetId:battle.attacker_fleet_id,defenderFleetId:battle.defender_fleet_id,attackerLosses:battle.attacker_losses+attackerLoss,defenderLosses:battle.defender_losses+defenderLoss}),timestamp);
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
          db.prepare("INSERT INTO cities(id,country_code,territory_id,name,population,level,prosperity,era,founded_at,last_growth_at) VALUES(?,?,?,?,500,1,50,'Antiquité',?,?)")
            .run(crypto.randomUUID(),project.country_code,project.territory_id,cityName,timestamp,timestamp);
          const cityId=db.prepare("SELECT id FROM cities WHERE territory_id=?").get(project.territory_id).id;
          db.prepare("INSERT OR IGNORE INTO city_demographics(city_id,last_tick_at) VALUES(?,?)").run(cityId,timestamp);
          const addDistrict=db.prepare("INSERT OR IGNORE INTO city_districts(id,city_id,district_type,level,created_at) VALUES(?,?,?,1,?)");
          for(const districtType of ["residential","commercial","industrial","agricultural"])
            addDistrict.run(crypto.randomUUID(),cityId,districtType,timestamp);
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
  // Les sièges prolongés isolent une ville, épuisent progressivement ses réserves locales et ouvrent une fenêtre de capitulation.
  const activeSieges=db.prepare("SELECT so.*,b.status AS battle_status FROM siege_operations so JOIN battles b ON b.id=so.battle_id WHERE so.status IN ('active','terms_offered') AND b.status='active'").all();
  for(const siege of activeSieges){
    const besieger=db.prepare("SELECT * FROM unit_groups WHERE id=? AND country_code=? AND quantity>0").get(siege.besieger_group_id,siege.besieger_country);
    if(!besieger){
      db.prepare("UPDATE siege_operations SET status='lifted',updated_at=? WHERE id=?").run(timestamp,siege.id);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('siege.lifted',?,?)").run(JSON.stringify({siegeId:siege.id,battleId:siege.battle_id,reason:'besieger_unavailable'}),timestamp);
      continue;
    }
    const elapsedHours=Math.floor(Math.max(0,timestamp-siege.last_tick_at)/3_600_000);
    if(elapsedHours<1)continue;
    const defenses=db.prepare("SELECT * FROM buildings WHERE territory_id=? AND country_code=? AND durability>0").all(siege.territory_id,siege.defender_country);
    const defenseScore=defenses.reduce((sum,row)=>sum+(BUILDINGS[row.building_type]?.defense||0)*(row.durability/100),0);
    const garrison=db.prepare("SELECT COALESCE(SUM(quantity),0) AS n FROM garrisons WHERE territory_id=? AND owner_country=?").get(siege.territory_id,siege.defender_country).n;
    const supplyDays=Math.max(0,Number(besieger.supply_days||0));
    const blockade=Math.min(100,Math.max(siege.blockade,Math.round(20+besieger.quantity*.8+(besieger.unit_type==='siege'?20:0))));
    const hourlyPressure=Math.max(1,Math.floor(2+besieger.quantity/35+(besieger.unit_type==='siege'?3:0)-defenseScore/45-garrison/70-(supplyDays<=0?2:0)));
    const pressure=Math.min(100,siege.pressure+hourlyPressure*elapsedHours);
    const city=db.prepare("SELECT * FROM cities WHERE id=? AND territory_id=?").get(siege.city_id,siege.territory_id);
    if(city)db.prepare("UPDATE cities SET prosperity=MAX(0,prosperity-?) WHERE id=?").run(Math.max(1,Math.ceil(elapsedHours*blockade/50)),city.id);
    const status=pressure>=100?'terms_offered':'active';
    db.prepare("UPDATE siege_operations SET pressure=?,blockade=?,status=?,last_tick_at=last_tick_at+?,updated_at=? WHERE id=?")
      .run(pressure,blockade,status,elapsedHours*3_600_000,timestamp,siege.id);
    if(status==='terms_offered'&&siege.status!=='terms_offered'){
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('siege.capitulation_offered',?,?)")
        .run(JSON.stringify({siegeId:siege.id,battleId:siege.battle_id,cityId:siege.city_id,territoryId:siege.territory_id,besiegerCountry:siege.besieger_country,defenderCountry:siege.defender_country,pressure,blockade}),timestamp);
    }else{
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('siege.progress',?,?)")
        .run(JSON.stringify({siegeId:siege.id,battleId:siege.battle_id,cityId:siege.city_id,pressure,blockade,status}),timestamp);
    }
  }
  // Resolve persistent battles in discrete server-side rounds.
  const activeBattles=db.prepare("SELECT * FROM battles WHERE status='active'").all();
  for(const battle of activeBattles){
    const attacker=db.prepare("SELECT * FROM unit_groups WHERE id=?").get(battle.attacker_group_id);
    const defender=db.prepare("SELECT * FROM unit_groups WHERE id=?").get(battle.defender_group_id);
    const survivingGarrisonCount=battle.territory_id?db.prepare("SELECT COALESCE(SUM(quantity),0) AS n FROM garrisons WHERE territory_id=? AND owner_country=?").get(battle.territory_id,battle.defender_country).n:0;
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
    const power={villager:1,infantry:5,archer:4,cavalry:7,scout:2,siege:9};
    const attackerOrder=db.prepare("SELECT order_type FROM unit_orders WHERE group_id=? AND status='moving'").get(attacker.id);
    const attackerMorale=Math.max(0,Math.min(100,Number(attacker.morale??100)));
    const defenderMorale=Math.max(0,Math.min(100,Number(defender?.morale??100)));
    const moraleFactor=value=>.55+(value/100)*.45;
    const attackerTypeBonus=attacker.unit_type==='archer'?1.12:attacker.unit_type==='cavalry'&&attackerOrder?.order_type==='move'?1.35:1;
    const defenderTypeBonus=defender?.unit_type==='archer'?1.08:1;
    const attackerTactic=db.prepare("SELECT order_type FROM battle_group_orders WHERE group_id=? AND battle_id=?").get(attacker.id,battle.id)?.order_type||"attack";
    const defenderTactic=defender?db.prepare("SELECT order_type FROM battle_group_orders WHERE group_id=? AND battle_id=?").get(defender.id,battle.id)?.order_type||"defend":"defend";
    const attackerSpecial=db.prepare("SELECT ability FROM battle_special_orders WHERE group_id=? AND battle_id=?").get(attacker.id,battle.id)?.ability;
    const defenderSpecial=defender?db.prepare("SELECT ability FROM battle_special_orders WHERE group_id=? AND battle_id=?").get(defender.id,battle.id)?.ability:null;
    const tacticFactors={attack:1.12,defend:.9,hold:.96};
    const specialAttackFactors={charge:1.5,volley:1.4,bombard:1.65};
    const attackerTacticFactor=(tacticFactors[attackerTactic]||1)*(specialAttackFactors[attackerSpecial]||1);
    const defenderTacticFactor=(defenderTactic==="defend"?1.12:defenderTactic==="hold"?1.06:1)*(defenderSpecial==="brace"?.88:1);
    const cityEntry=db.prepare("SELECT * FROM battle_city_entries WHERE battle_id=?").get(battle.id);
    if(cityEntry?.status==="crossing"){
      const progress=Math.min(100,Number(cityEntry.progress||0)+20);
      db.prepare("UPDATE battle_city_entries SET progress=?,status=?,updated_at=? WHERE battle_id=?").run(progress,progress>=100?"inside_city":"crossing",timestamp,battle.id);
      if(progress>=100)db.prepare("INSERT INTO events(type,payload,created_at) VALUES('siege.city_entered',?,?)").run(JSON.stringify({battleId:battle.id,attackerCountry:battle.attacker_country,method:cityEntry.method}),timestamp);
    }
    const cityEntryBonus=cityEntry?.status==="inside_city"?1.2:cityEntry?.status==="crossing"?1.08:1;
    const formationProfile=(group)=>{
      const formation=db.prepare("SELECT formation FROM unit_group_formations WHERE group_id=? AND country_code=?").get(group.id,group.country_code)?.formation||"line";
      const profiles={
        line:{infantry:1.04,archer:1.05,cavalry:1,siege:1.04,scout:1},
        wedge:{infantry:1.02,archer:.9,cavalry:1.22,siege:.92,scout:1.08},
        square:{infantry:1.14,archer:.96,cavalry:.72,siege:.92,scout:.9},
        dispersed:{infantry:.94,archer:1.18,cavalry:.9,siege:.88,scout:1.16},
        shield_wall:{infantry:1.2,archer:.92,cavalry:.78,siege:.9,scout:.88}
      };
      return {formation,factor:profiles[formation]?.[group.unit_type]||1};
    };
    const attackerFormation=formationProfile(attacker),defenderFormation=defender?formationProfile(defender):{formation:"line",factor:1};
    const attackPower=(power[attacker.unit_type]||1)*attacker.quantity*moraleFactor(attackerMorale)*attackerTypeBonus*attackerTacticFactor*cityEntryBonus*attackerFormation.factor;
    const defendPower=defender&&defender.quantity>0?(power[defender.unit_type]||1)*defender.quantity*moraleFactor(defenderMorale)*defenderTypeBonus*defenderTacticFactor*defenderFormation.factor:0;
    const urbanDefenseOrders=defender?db.prepare("SELECT building_id FROM battle_urban_building_orders WHERE battle_id=? AND group_id=? AND country_code=? AND action='defend'").all(battle.id,defender.id,battle.defender_country):[];
    const activeUrbanDefense=urbanDefenseOrders.filter(order=>db.prepare("SELECT 1 FROM buildings WHERE id=? AND country_code=? AND durability>0").get(order.building_id,battle.defender_country));
    const urbanBuildingDefenseBonus=activeUrbanDefense.length>0?1.25:1;
    const assaultOrders=db.prepare("SELECT * FROM battle_assault_orders WHERE battle_id=?").all(battle.id);
    for(const assault of assaultOrders){
      const assaultGroup=db.prepare("SELECT * FROM unit_groups WHERE id=? AND quantity>0").get(assault.group_id);
      if(!assaultGroup){db.prepare("DELETE FROM battle_assault_orders WHERE group_id=?").run(assault.group_id);continue;}
      const rate=assault.method==="breach"&&assaultGroup.unit_type==="siege"?Math.max(1,assaultGroup.quantity*.9):assault.method==="ladder"&&assaultGroup.unit_type==="infantry"?Math.max(1,assaultGroup.quantity*.35):0;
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
    const urbanAttackFactor=cityEntry?.status==="inside_city"&&!urbanContact
      ?(attacker.unit_type==="archer"?.55:.15):1;
    const urbanDefendFactor=cityEntry?.status==="inside_city"&&!urbanContact
      ?(defender?.unit_type==="archer"?.55:.15):1;
    const attackerLoss=Math.min(attacker.quantity,Math.max(0,Math.floor(totalDefendPower/Math.max(1,attackPower)*Math.random()*2*urbanDefendFactor)+Math.floor(towerDamage+urbanGarrisonTowerDamage)));
    const defenderLoss=defender&&defender.quantity>0?Math.min(defender.quantity,Math.max(0,Math.floor(attackPower/Math.max(1,totalDefendPower)*Math.random()*2*urbanAttackFactor))):0;
    const attackerMoraleAfter=Math.max(0,attackerMorale-Math.ceil(attackerLoss/Math.max(1,attacker.quantity)*65)-(totalDefendPower>attackPower?4:1));
    const defenderMoraleAfter=defender?Math.max(0,defenderMorale-Math.ceil(defenderLoss/Math.max(1,defender.quantity)*65)-(attackPower>totalDefendPower?4:1)):0;
    let garrisonCasualties=Math.min(defendingGarrisons.reduce((n,g)=>n+g.quantity,0),Math.max(0,Math.floor(attackPower/Math.max(1,totalDefendPower)*Math.random()*2)));
    db.transaction(()=>{
      db.prepare("UPDATE unit_groups SET quantity=MAX(0,quantity-?),morale=? WHERE id=?").run(attackerLoss,attackerMoraleAfter,attacker.id);
      if(defender)db.prepare("UPDATE unit_groups SET quantity=MAX(0,quantity-?),morale=? WHERE id=?").run(defenderLoss,defenderMoraleAfter,defender.id);
      db.prepare("UPDATE battles SET attacker_losses=attacker_losses+?,defender_losses=defender_losses+? WHERE id=?").run(attackerLoss,defenderLoss,battle.id);
      const siegeMultiplier=attacker.unit_type==="siege"?(attackerSpecial==="bombard"?3.2:2.2):attackerSpecial==="bombard"?2.4:.35;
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
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('battle.round',?,?)").run(JSON.stringify({battleId:battle.id,attackerLoss,defenderLoss,attackerMorale:attackerMoraleAfter,defenderMorale:defenderMoraleAfter,attackerBonus:attackerTypeBonus,defenderBonus:defenderTypeBonus,structureDamage}),timestamp);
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
      const garrisonRemaining=db.prepare("SELECT COALESCE(SUM(quantity),0) AS n FROM garrisons WHERE territory_id=? AND owner_country=?").get(battle.territory_id||"",battle.defender_country).n;
      const defenderRemaining=(defender?.quantity||0)-defenderLoss;
      if(attacker.quantity-attackerLoss<=0||(defenderRemaining<=0&&garrisonRemaining<=0)){
        const attackerWon=attacker.quantity-attackerLoss>0&&defenderRemaining<=0&&garrisonRemaining<=0;
        db.prepare("UPDATE battles SET status='resolved',resolved_at=? WHERE id=?").run(timestamp,battle.id);
        if(attackerWon){
          if(battle.territory_id){
            db.prepare("UPDATE territory_control SET previous_owner=owner_country,owner_country=?,updated_at=? WHERE territory_id=? AND owner_country=?")
              .run(battle.attacker_country,timestamp,battle.territory_id,battle.defender_country);
            db.prepare("INSERT INTO territory_administration(territory_id,country_code,administrative_model,administration_level,governor_name,updated_at) VALUES(?,?,'centralized',1,'',?) ON CONFLICT(territory_id) DO UPDATE SET country_code=excluded.country_code,administrative_model='centralized',administration_level=1,governor_name='',updated_at=excluded.updated_at")
              .run(battle.territory_id,battle.attacker_country,timestamp);
            db.prepare("UPDATE cities SET country_code=?,prosperity=MAX(0,prosperity-15) WHERE territory_id=? AND country_code=?")
              .run(battle.attacker_country,battle.territory_id,battle.defender_country);
            db.prepare("UPDATE buildings SET country_code=?,durability=MAX(10,durability-20) WHERE territory_id=? AND country_code=?")
              .run(battle.attacker_country,battle.territory_id,battle.defender_country);
            const abandoned=db.prepare("SELECT id,unit_type,quantity FROM garrisons WHERE territory_id=? AND owner_country=?").all(battle.territory_id,battle.defender_country);
            db.prepare("DELETE FROM garrisons WHERE territory_id=? AND owner_country=?").run(battle.territory_id,battle.defender_country);
            db.prepare("INSERT INTO territory_occupations(territory_id,former_owner,occupying_country,stability,started_at,last_tick_at,integrated_at) VALUES(?,?,?,20,?,?,NULL) ON CONFLICT(territory_id) DO UPDATE SET former_owner=excluded.former_owner,occupying_country=excluded.occupying_country,stability=20,started_at=excluded.started_at,last_tick_at=excluded.last_tick_at,integrated_at=NULL")
              .run(battle.territory_id,battle.defender_country,battle.attacker_country,timestamp,timestamp);
            db.prepare("INSERT INTO resistance_forces(territory_id,former_owner,occupying_country,fighters,morale,last_battle_at,updated_at) VALUES(?,?,?,0,60,?,?) ON CONFLICT(territory_id) DO UPDATE SET former_owner=excluded.former_owner,occupying_country=excluded.occupying_country,fighters=0,morale=60,last_battle_at=excluded.last_battle_at,updated_at=excluded.updated_at")
              .run(battle.territory_id,battle.defender_country,battle.attacker_country,timestamp,timestamp);
            db.prepare("INSERT INTO resistance_movements(territory_id,former_owner,occupying_country,strength,supporters,last_supported_at,updated_at) VALUES(?,?,?,0,0,?,?) ON CONFLICT(territory_id) DO UPDATE SET former_owner=excluded.former_owner,occupying_country=excluded.occupying_country,strength=0,supporters=0,last_supported_at=excluded.last_supported_at,updated_at=excluded.updated_at")
              .run(battle.territory_id,battle.defender_country,battle.attacker_country,timestamp,timestamp);
            db.prepare("INSERT INTO territory_governance(territory_id,country_code,policy,administration_level,updated_at) VALUES(?,?,'autonomy',1,?) ON CONFLICT(territory_id) DO UPDATE SET country_code=excluded.country_code,policy='autonomy',administration_level=1,updated_at=excluded.updated_at")
              .run(battle.territory_id,battle.attacker_country,timestamp);
            db.prepare("UPDATE province_economy SET prosperity=MAX(0,prosperity-15),development=MAX(0,development-5) WHERE territory_id=?")
              .run(battle.territory_id);
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES('territory.captured',?,?)")
              .run(JSON.stringify({territoryId:battle.territory_id,from:battle.defender_country,to:battle.attacker_country,battleId:battle.id,abandonedGarrisons:abandoned,occupationStarted:true}),timestamp);
          }
        }
      }
    })();
    for(const [group,morale,country] of [[attacker,attackerMoraleAfter,battle.attacker_country],[defender,defenderMoraleAfter,battle.defender_country]]){
      if(!group||group.quantity<=0||morale>18)continue;
      const safeTerritory=db.prepare("SELECT territory_id FROM territory_control WHERE owner_country=?").all(country)
        .map(item=>({id:item.territory_id,center:provinceCenter(item.territory_id)}))
        .filter(item=>item.center)
        .map(item=>({...item,distance:Math.hypot(item.center.x-group.x,item.center.y-group.y)}))
        .sort((a,b)=>a.distance-b.distance)[0];
      if(!safeTerritory)continue;
      const route=landRouter.buildRoute({x:group.x,y:group.y},safeTerritory.center);
      if(!route)continue;
      db.prepare("UPDATE unit_orders SET status='replaced' WHERE group_id=? AND status='moving'").run(group.id);
      db.prepare("INSERT INTO unit_orders(id,group_id,country_code,order_type,target_x,target_y,issued_at,last_update_at,path_json,path_progress) VALUES(?,?,?,'retreat',?,?,?,?,?,0)")
        .run(crypto.randomUUID(),group.id,country,safeTerritory.center.x,safeTerritory.center.y,timestamp,timestamp,JSON.stringify(route));
      db.prepare("UPDATE battles SET status='resolved',resolved_at=? WHERE id=? AND status='active'").run(timestamp,battle.id);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('battle.tactical_retreat',?,?)")
        .run(JSON.stringify({battleId:battle.id,groupId:group.id,countryCode:country,territoryId:safeTerritory.id,morale}),timestamp);
      break;
    }
  }
  // Synchronise les unités affectées aux campagnes avec les combats et les objectifs réellement atteints.
  const campaignAssignments=db.prepare("SELECT cg.*,cf.target_territory,cf.objective,cf.status AS front_status FROM military_campaign_groups cg JOIN military_campaign_fronts cf ON cf.id=cg.front_id WHERE cf.status='active'").all();
  for(const assignment of campaignAssignments){
    const group=db.prepare("SELECT * FROM unit_groups WHERE id=? AND country_code=?").get(assignment.group_id,assignment.country_code);
    if(!group||group.quantity<=0){
      db.prepare("UPDATE military_campaign_groups SET status='withdrawn',updated_at=? WHERE front_id=? AND group_id=?").run(timestamp,assignment.front_id,assignment.group_id);
      continue;
    }
    const activeBattle=db.prepare("SELECT id FROM battles WHERE status='active' AND (attacker_group_id=? OR defender_group_id=?) LIMIT 1").get(group.id,group.id);
    if(activeBattle){
      db.prepare("UPDATE military_campaign_groups SET status='engaged',updated_at=? WHERE front_id=? AND group_id=?").run(timestamp,assignment.front_id,group.id);
      continue;
    }
    const targetControl=db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(assignment.target_territory);
    const occupation=db.prepare("SELECT occupying_country FROM territory_occupations WHERE territory_id=?").get(assignment.target_territory);
    const objectiveReached=assignment.objective==="defend"
      ?targetControl?.owner_country===assignment.country_code
      :targetControl?.owner_country===assignment.country_code&&occupation?.occupying_country===assignment.country_code;
    if(objectiveReached){
      db.prepare("UPDATE military_campaign_groups SET status='arrived',updated_at=? WHERE front_id=? AND group_id=?").run(timestamp,assignment.front_id,group.id);
      if(assignment.objective!=="defend"){
        db.prepare("UPDATE military_campaign_fronts SET status='completed',updated_at=? WHERE id=? AND status='active'").run(timestamp,assignment.front_id);
        db.prepare("UPDATE military_campaign_groups SET status='arrived',updated_at=? WHERE front_id=?").run(timestamp,assignment.front_id);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.campaign_objective_completed',?,?)")
          .run(JSON.stringify({frontId:assignment.front_id,groupId:group.id,countryCode:assignment.country_code,territoryId:assignment.target_territory,objective:assignment.objective}),timestamp);
      }
      continue;
    }
    const center=provinceCenter(assignment.target_territory);
    if(center){
      const longitudeDelta=((center.x-group.x+540)%360)-180;
      const distance=Math.hypot(longitudeDelta*Math.cos((center.y+group.y)*Math.PI/360),center.y-group.y);
      if(distance<=1.5){
        db.prepare("UPDATE military_campaign_groups SET status='arrived',updated_at=? WHERE front_id=? AND group_id=?").run(timestamp,assignment.front_id,group.id);
        continue;
      }
    }
    const moving=db.prepare("SELECT 1 FROM unit_orders WHERE group_id=? AND status='moving'").get(group.id);
    db.prepare("UPDATE military_campaign_groups SET status=?,updated_at=? WHERE front_id=? AND group_id=?")
      .run(moving?"advancing":"assigned",timestamp,assignment.front_id,group.id);
  }
  // Les réserves de campagne diminuent avec le temps; sans vivres, le moral baisse.
  const supplyGroups=db.prepare("SELECT * FROM unit_groups WHERE unit_type<>'villager' AND quantity>0").all();
  for(const group of supplyGroups){
    const from=Math.max(group.last_supply_at||group.created_at,timestamp-86_400_000);
    const hours=Math.max(0,(timestamp-from)/3_600_000);
    if(hours<=0)continue;
    const days=Math.max(0,(group.supply_days||0)-hours/24);
    const morale=Math.max(0,Math.min(100,(group.morale||100)+(days>0?Math.min(1,hours*.15):-Math.min(12,hours*2))));
    db.prepare("UPDATE unit_groups SET morale=?,supply_days=?,last_supply_at=? WHERE id=?").run(morale,days,timestamp,group.id);
  }
  const movingOrders=db.prepare("SELECT * FROM unit_orders WHERE status='moving'").all();
  for(const order of movingOrders){
    const group=db.prepare("SELECT * FROM unit_groups WHERE id=?").get(order.group_id);
    if(!group){db.prepare("UPDATE unit_orders SET status='cancelled' WHERE id=?").run(order.id);continue;}
    const elapsed=Math.max(0,Math.min(30_000,timestamp-(order.last_update_at||order.issued_at)));
    const speed=90/60; // degrés de carte par seconde, ralentis par le terrain.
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
    if(group) db.prepare("UPDATE unit_groups SET quantity=quantity+? WHERE id=?").run(order.quantity,group.id);
    else db.prepare("INSERT INTO unit_groups(id,country_code,unit_type,quantity,created_at) VALUES(?,?,?,?,?)").run(crypto.randomUUID(),order.country_code,order.unit_type,order.quantity,timestamp);
    db.prepare("UPDATE recruitment SET completed=1 WHERE id=?").run(order.id);
  }
  for (const player of db.prepare("SELECT country_code FROM players").all()) {
    db.prepare("INSERT OR IGNORE INTO research_labs(country_code,last_tick_at) VALUES(?,?)").run(player.country_code,timestamp);

    db.prepare("INSERT OR IGNORE INTO country_eras(country_code,era,updated_at) VALUES(?,0,?)").run(player.country_code,timestamp);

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
    db.prepare("INSERT OR IGNORE INTO country_military_industry(country_code,last_tick_at) VALUES(?,?)").run(player.country_code,timestamp);
    const industry=db.prepare("SELECT * FROM country_military_industry WHERE country_code=?").get(player.country_code);
    const industryHours=Math.max(0,Math.floor((timestamp-industry.last_tick_at)/3_600_000));
    if(industryHours>0){
      const completedMilitary=db.prepare("SELECT building_type,COUNT(*) AS count FROM construction WHERE country_code=? AND completed=1 AND building_type IN ('armory','foundry','motor_works') GROUP BY building_type").all(player.country_code);
      const factories=Object.fromEntries(completedMilitary.map(row=>[row.building_type,row.count]));
      const metallurgy=db.prepare("SELECT level FROM military_technologies WHERE country_code=? AND technology='metallurgy'").get(player.country_code)?.level||0;
      const engineering=db.prepare("SELECT level FROM military_technologies WHERE country_code=? AND technology='engineering'").get(player.country_code)?.level||0;
      const weapons=(factories.armory||0)*(2+metallurgy)*industryHours;
      const armor=(factories.armory||0)*(1+Math.floor(metallurgy/2))*industryHours;
      const artillery=Math.floor((factories.foundry||0)*industryHours*(1+engineering)/5);
      const vehicles=Math.floor((factories.motor_works||0)*industryHours*(1+engineering)/4);
      db.prepare("UPDATE country_military_industry SET weapons=weapons+?,armor=armor+?,artillery=artillery+?,vehicles=vehicles+?,last_tick_at=? WHERE country_code=?")
        .run(weapons,armor,artillery,vehicles,industry.last_tick_at+industryHours*3_600_000,player.country_code);
    }
    const upkeepSteps=Math.max(0,Math.floor((timestamp-(db.prepare("SELECT last_tick_at FROM country_economy WHERE country_code=?").get(player.country_code).last_tick_at))/3_600_000));
    if(upkeepSteps>0){
      const army=db.prepare("SELECT COALESCE(SUM(quantity),0) AS count FROM unit_groups WHERE country_code=? AND unit_type<>'villager'").get(player.country_code).count;
      const garrison=db.prepare("SELECT COALESCE(SUM(quantity),0) AS count FROM garrisons WHERE owner_country=?").get(player.country_code).count;
      const goldCost=Math.ceil((army+garrison)*0.05*upkeepSteps);
      if(goldCost>0)db.prepare("UPDATE country_economy SET gold=MAX(0,gold-?) WHERE country_code=?").run(goldCost,player.country_code);
    }
    const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(player.country_code);
    const steps=Math.max(0,Math.floor((timestamp-economy.last_tick_at)/60_000));
    if(steps>0){
      const totals={};
      const completed=db.prepare("SELECT building_type,COUNT(*) AS count FROM construction WHERE country_code=? AND completed=1 GROUP BY building_type").all(player.country_code);
      for(const row of completed){const spec=BUILDINGS[row.building_type];if(!spec)continue;for(const [resource,rate] of Object.entries(spec.production))totals[resource]=(totals[resource]||0)+rate*row.count*steps}
      for(const [resource,amount] of Object.entries(totals))db.prepare("UPDATE country_economy SET "+resource+"="+resource+"+? WHERE country_code=?").run(amount,player.country_code);
      db.prepare("UPDATE country_economy SET last_tick_at=? WHERE country_code=?").run(economy.last_tick_at+steps*60_000,player.country_code);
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
    const architectureLevel=db.prepare("SELECT level FROM scientific_research WHERE country_code=? AND technology='architecture'").get(city.country_code)?.level||0;
    const housing=db.prepare(`SELECT COALESCE(SUM(CASE building_type
      WHEN 'house' THEN 2500 WHEN 'town_center' THEN 10000 ELSE 0 END),0) AS capacity
      FROM buildings WHERE territory_id=? AND durability>0`).get(city.territory_id).capacity;
    const capacity=5000+Math.floor(housing*(100+architectureLevel*10)/100);
    const civic=db.prepare("SELECT building_type,COUNT(*) AS count FROM buildings WHERE territory_id=? AND durability>0 AND building_type IN ('school','hospital','civic_hall') GROUP BY building_type").all(city.territory_id);
    const civicBonus=civic.reduce((sum,row)=>sum+(BUILDINGS[row.building_type]?.cityHappiness||0)*row.count,0);
    const consumption=Math.ceil(city.population/1000)*2*hours;
    const fed=(economy?.food||0)>=consumption;
    if(consumption>0)db.prepare("UPDATE country_economy SET food=MAX(0,food-?) WHERE country_code=?").run(consumption,city.country_code);
    const room=Math.max(0,capacity-city.population);
    const rate=fed?Math.max(1,Math.floor(city.population*(0.001+city.prosperity/50000+(city.happiness||65)/50000))):0;
    const growth=Math.min(rate*hours,room);
    const nextPopulation=city.population+growth;
    const nextLevel=nextPopulation>=100000?5:nextPopulation>=25000?4:nextPopulation>=5000?3:nextPopulation>=1500?2:1;
    const nextHappiness=Math.max(10,Math.min(100,(city.happiness||65)+(fed?Math.min(2,hours):-Math.min(4,hours))-(room===0?Math.min(2,hours):0)+Math.min(3,civicBonus)*Math.min(1,hours)));
    const prosperityChange=nextHappiness>=70?Math.min(2,hours):nextHappiness<40?-Math.min(3,hours):0;
    db.prepare("UPDATE cities SET population=?,level=?,happiness=?,prosperity=MAX(0,MIN(100,prosperity+?)),last_growth_at=? WHERE id=?")
      .run(nextPopulation,nextLevel,nextHappiness,prosperityChange,city.last_growth_at+hours*3_600_000,city.id);
    if(nextLevel>city.level)db.prepare("INSERT INTO events(type,payload,created_at) VALUES('city.level_up',?,?)")
      .run(JSON.stringify({cityId:city.id,name:city.name,level:nextLevel,population:nextPopulation}),timestamp);
  }

  // City demographics: natural change, migration, employment, health and education.
  for(const city of db.prepare("SELECT * FROM cities").all()){
    const hours=Math.max(0,Math.floor((timestamp-(db.prepare("SELECT last_tick_at FROM city_demographics WHERE city_id=?").get(city.id)?.last_tick_at||city.founded_at))/3_600_000));
    if(!hours)continue;
    const owner=db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(city.territory_id);
    const buildings=db.prepare("SELECT building_type,COUNT(*) AS count FROM buildings WHERE territory_id=? AND durability>0 GROUP BY building_type").all(city.territory_id);
    const count=type=>buildings.find(row=>row.building_type===type)?.count||0;
    const population=Math.max(0,city.population);
    const housing=5000+count("house")*2500+count("town_center")*10000;
    const food=db.prepare("SELECT food FROM country_economy WHERE country_code=?").get(city.country_code)?.food||0;
    const foodSecure=food>=Math.ceil(population/1000)*2;
    const medicineLevel=db.prepare("SELECT level FROM scientific_research WHERE country_code=? AND technology='medicine'").get(city.country_code)?.level||0;
    const mathematicsLevel=db.prepare("SELECT level FROM scientific_research WHERE country_code=? AND technology='mathematics'").get(city.country_code)?.level||0;
    const healthBase=Math.min(100,45+count("hospital")*12+count("ambulance_depot")*8+medicineLevel*4);
    const educationBase=Math.min(100,10+count("school")*18+mathematicsLevel*3);
    const nextHealth=Math.max(10,Math.min(100,healthBase+(foodSecure?5:-8)));
    const education=educationBase;
    const laborForce=Math.floor(population*0.62);
    const electricityLevel=db.prepare("SELECT level FROM scientific_research WHERE country_code=? AND technology='electricity'").get(city.country_code)?.level||0;
    const computingLevel=db.prepare("SELECT level FROM scientific_research WHERE country_code=? AND technology='computing'").get(city.country_code)?.level||0;
    const industrialJobBonus=1+(electricityLevel*0.04)+(computingLevel*0.06);
    const jobs=Math.floor((count("workshop")*35+count("market")*25+count("farm")*20+count("lumber_mill")*15+count("quarry")*15+count("mine")*20+count("school")*12+count("hospital")*18)*industrialJobBonus);
    const employed=Math.min(laborForce,jobs);
    const unemployed=Math.max(0,laborForce-employed);
    const birthRate=nextHealth>=65?0.0012:0.0007;
    const births=Math.max(0,Math.floor(population*birthRate*hours));
    const deaths=Math.max(0,Math.floor(population*(nextHealth<35?0.0012:0.00035)*hours));
    const room=Math.max(0,housing-population);
    const migration=owner?.owner_country===city.country_code&&foodSecure&&city.happiness>=65&&room>0?Math.min(room,Math.floor(population*0.0008*hours)):0;
    const emigration=(!foodSecure||city.happiness<35||owner?.owner_country!==city.country_code)?Math.floor(population*0.0005*hours):0;
    const net=Math.max(-population,births-deaths+migration-emigration);
    const newPopulation=Math.max(0,population+net);
    db.transaction(()=>{
      db.prepare("UPDATE cities SET population=?,level=CASE WHEN ?>=100000 THEN 5 WHEN ?>=25000 THEN 4 WHEN ?>=5000 THEN 3 WHEN ?>=1500 THEN 2 ELSE 1 END WHERE id=?")
        .run(newPopulation,newPopulation,newPopulation,newPopulation,newPopulation,city.id);
      db.prepare(`INSERT INTO city_demographics(city_id,employed,unemployed,births_total,deaths_total,immigration_total,emigration_total,health,education,last_tick_at)
        VALUES(?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(city_id) DO UPDATE SET employed=excluded.employed,unemployed=excluded.unemployed,
        births_total=city_demographics.births_total+excluded.births_total,
        deaths_total=city_demographics.deaths_total+excluded.deaths_total,
        immigration_total=city_demographics.immigration_total+excluded.immigration_total,
        emigration_total=city_demographics.emigration_total+excluded.emigration_total,
        health=excluded.health,education=excluded.education,last_tick_at=excluded.last_tick_at`)
        .run(city.id,employed,unemployed,births,deaths,migration,emigration,nextHealth,education,
          (db.prepare("SELECT last_tick_at FROM city_demographics WHERE city_id=?").get(city.id)?.last_tick_at||city.founded_at)+hours*3_600_000);
    })();
  }

  // Provincial population belongs to the land and survives changes of controller.
  db.prepare(`UPDATE province_economy
    SET population=COALESCE((SELECT SUM(c.population) FROM cities c WHERE c.territory_id=province_economy.territory_id),0)`).run();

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
  // Extract from the existing strategic gameplay nodes without changing their source file.
  const deposits=db.prepare("SELECT * FROM natural_resource_deposits WHERE territory_id IS NOT NULL").all();
  for(const deposit of deposits){
    const elapsed=Math.max(0,Math.floor((timestamp-(deposit.last_regenerated_at||timestamp))/60_000));
    if(!elapsed)continue;
    const owner=db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(deposit.territory_id);
    const buildings=db.prepare("SELECT building_type,COUNT(*) AS count FROM buildings WHERE territory_id=? AND durability>0").all(deposit.territory_id);
    const count=type=>buildings.find(row=>row.building_type===type)?.count||0;
    const extractor=deposit.resource_type==="timber"?"lumber_mill":
      deposit.resource_type==="stone"?"quarry":
      deposit.resource_type==="fish"?"farm":
      ["iron","coal","gold","uranium","bauxite","copper","rare_earth"].includes(deposit.resource_type)?"mine":
      ["oil","gas"].includes(deposit.resource_type)?"oil_well":null;
    const baseRate=deposit.resource_type==="fish"?2:deposit.resource_type==="timber"?3:2;
    const requested=extractor&&owner?baseRate*count(extractor)*elapsed:0;
    const extracted=Math.min(deposit.remaining_amount,requested);
    const regenerated=deposit.renewable?Math.floor(elapsed/60):0;
    const nextAmount=Math.min(deposit.initial_amount,deposit.remaining_amount-extracted+regenerated);
    if(extracted>0&&owner){
      const resource=deposit.resource_type==="timber"?"wood":
        deposit.resource_type==="stone"?"stone":
        deposit.resource_type==="fish"?"food":
        deposit.resource_type==="oil"||deposit.resource_type==="gas"?"oil":
        deposit.resource_type==="coal"?"coal":
        deposit.resource_type==="iron"?"iron":
        deposit.resource_type==="gold"?"gold":"iron";
      ensureEconomy(owner.owner_country,timestamp);
      db.prepare("UPDATE country_economy SET "+resource+"="+resource+"+? WHERE country_code=?").run(extracted,owner.owner_country);
    }
    db.prepare("UPDATE natural_resource_deposits SET remaining_amount=?,last_regenerated_at=? WHERE id=?")
      .run(nextAmount,deposit.last_regenerated_at+elapsed*60_000,deposit.id);
  }
  // Timber and fishing stocks recover slowly; mineral and fossil deposits remain finite.
  // Provincial production and taxes are calculated from elapsed simulation minutes.
  // Fractional remainders prevent resources and tax from being lost between short ticks.
  const climate=getWorldClimate(timestamp);
  applyNaturalDisasters(timestamp);
  const activeProvinceEconomies=db.prepare(`
    SELECT pe.*,tc.owner_country
    FROM province_economy pe
    JOIN territory_control tc ON tc.territory_id=pe.territory_id
    WHERE tc.owner_country IN (
      SELECT country_code FROM players
      UNION
      SELECT country_code FROM ai_countries
    )
    ORDER BY pe.territory_id
  `).all();
  const updateProvinceEconomy=db.prepare(`
    UPDATE province_economy
    SET food_remainder=?,wood_remainder=?,stone_remainder=?,tax_remainder=?,last_tick_at=?
    WHERE territory_id=?
  `);
  const scienceCache=new Map();
  const scienceLevel=(country,technology)=>{
    if(!scienceCache.has(country)){
      const rows=db.prepare("SELECT technology,level FROM scientific_research WHERE country_code=?").all(country);
      scienceCache.set(country,Object.fromEntries(rows.map(row=>[row.technology,row.level])));
    }
    return scienceCache.get(country)[technology]||0;
  };
  for(const province of activeProvinceEconomies){
    const steps=Math.max(0,Math.floor((timestamp-province.last_tick_at)/60_000));
    if(!steps)continue;
    ensureEconomy(province.owner_country,timestamp);
    const developmentFactor=100+province.development;
    const administration=db.prepare("SELECT administrative_model,administration_level FROM territory_administration WHERE territory_id=? AND country_code=?").get(province.territory_id,province.owner_country)||{administrative_model:"centralized",administration_level:1};
    const adminBonus=Math.max(0,administration.administration_level-1)*3;
    const productionAdminBonus=administration.administrative_model==="centralized"?0:adminBonus;
    const taxAdminBonus=administration.administrative_model==="centralized"?adminBonus:0;
    const localAuthorityBonus=administration.administrative_model==="autonomous"?5:administration.administrative_model==="decentralized"?3:0;
    const agricultureBonus=100+scienceLevel(province.owner_country,"agriculture")*12+productionAdminBonus+localAuthorityBonus;
    const mechanicsBonus=100+scienceLevel(province.owner_country,"mechanics")*8+productionAdminBonus+localAuthorityBonus;
    const chemistryBonus=100+scienceLevel(province.owner_country,"chemistry")*8+productionAdminBonus+localAuthorityBonus;
    const mathematicsBonus=100+scienceLevel(province.owner_country,"mathematics")*5+taxAdminBonus;
    const baseFoodNumerator=province.agriculture_level*12*developmentFactor*steps*agricultureBonus/100;
    const foodNumerator=Math.floor(baseFoodNumerator*climate.agriculturePermille/1000)+province.food_remainder;
    const woodNumerator=Math.floor(province.forestry_level*6*developmentFactor*steps*mechanicsBonus/100)+province.wood_remainder;
    const stoneNumerator=Math.floor(province.mining_level*6*developmentFactor*steps*chemistryBonus/100)+province.stone_remainder;
    const taxNumerator=Math.floor(province.population*province.tax_rate*province.prosperity*steps*mathematicsBonus/100)+province.tax_remainder;
    const food=Math.floor(foodNumerator/6000);
    const wood=Math.floor(woodNumerator/6000);
    const stone=Math.floor(stoneNumerator/6000);
    const gold=Math.floor(taxNumerator/60_000_000);
    if(food||wood||stone||gold){
      db.prepare(`UPDATE country_economy
        SET food=food+?,wood=wood+?,stone=stone+?,gold=gold+?
        WHERE country_code=?`).run(food,wood,stone,gold,province.owner_country);
    }
    updateProvinceEconomy.run(
      foodNumerator%6000,
      woodNumerator%6000,
      stoneNumerator%6000,
      taxNumerator%60_000_000,
      province.last_tick_at+steps*60_000,
      province.territory_id
    );
  }
  const stateRows=db.prepare("SELECT country_code FROM country_governments").all();
  for(const state of stateRows){
    const metrics=db.prepare("SELECT COUNT(*) AS provinces,COALESCE(AVG(pe.prosperity),50) AS prosperity,COALESCE(AVG(pe.development),10) AS development,COALESCE(AVG((SELECT AVG(c.happiness) FROM cities c WHERE c.territory_id=tc.territory_id)),60) AS happiness,COALESCE(AVG(ta.administration_level),1) AS administration FROM territory_control tc LEFT JOIN province_economy pe ON pe.territory_id=tc.territory_id LEFT JOIN territory_administration ta ON ta.territory_id=tc.territory_id AND ta.country_code=tc.owner_country WHERE tc.owner_country=?").get(state.country_code);
    if(!metrics.provinces)continue;
    const legitimacy=Math.max(0,Math.min(100,Math.round(metrics.prosperity*0.35+metrics.happiness*0.35+metrics.development*0.15+metrics.administration*3)));
    const stability=Math.max(0,Math.min(100,Math.round(metrics.prosperity*0.35+metrics.happiness*0.3+metrics.development*0.15+metrics.administration*4+20)));
    db.prepare("UPDATE country_governments SET legitimacy=?,stability=?,updated_at=? WHERE country_code=?").run(legitimacy,stability,timestamp,state.country_code);
    const assessment=assessPoliticalCrisis(legitimacy,stability);
    const activeCrisis=db.prepare("SELECT * FROM national_political_crises WHERE country_code=? AND status='active'").get(state.country_code);
    if(assessment&&!activeCrisis){
      const crisisId=crypto.randomUUID();
      db.prepare("INSERT INTO national_political_crises(id,country_code,severity,cause,status,started_at,updated_at) VALUES(?,?,?,?,'active',?,?)")
        .run(crisisId,state.country_code,assessment.severity,assessment.cause,timestamp,timestamp);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('government.crisis_started',?,?)")
        .run(JSON.stringify({crisisId,countryCode:state.country_code,severity:assessment.severity,cause:assessment.cause}),timestamp);
    }else if(assessment&&activeCrisis){
      if(activeCrisis.severity!==assessment.severity||activeCrisis.cause!==assessment.cause){
        db.prepare("UPDATE national_political_crises SET severity=?,cause=?,updated_at=? WHERE id=?")
          .run(assessment.severity,assessment.cause,timestamp,activeCrisis.id);
      }
    }else if(!assessment&&activeCrisis){
      db.prepare("UPDATE national_political_crises SET status='resolved',updated_at=?,resolved_at=? WHERE id=?")
        .run(timestamp,timestamp,activeCrisis.id);
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('government.crisis_resolved',?,?)")
        .run(JSON.stringify({crisisId:activeCrisis.id,countryCode:state.country_code}),timestamp);
    }

    const currentCrisis=db.prepare("SELECT * FROM national_political_crises WHERE country_code=? AND status='active'").get(state.country_code);
    const activeUpheaval=db.prepare("SELECT * FROM political_upheavals WHERE country_code=? AND status='active'").get(state.country_code);
    if(activeUpheaval&&legitimacy>=35&&stability>=35){
      db.prepare("UPDATE political_upheavals SET status='resolved',updated_at=?,resolved_at=? WHERE id=?")
        .run(timestamp,timestamp,activeUpheaval.id);
      if(activeUpheaval.upheaval_type==="civil_war"){
        db.prepare("UPDATE civil_war_fronts SET control_faction_id=government_faction_id,status='government_victory',updated_at=? WHERE upheaval_id=? AND status NOT IN ('government_victory','rebel_victory','abandoned')")
          .run(timestamp,activeUpheaval.id);
      }
      db.prepare("INSERT INTO events(type,payload,created_at) VALUES('government.upheaval_resolved',?,?)")
        .run(JSON.stringify({upheavalId:activeUpheaval.id,countryCode:state.country_code,upheavalType:activeUpheaval.upheaval_type}),timestamp);
    }else if(!activeUpheaval&&currentCrisis?.severity==="severe"){
      const upheavalType=assessPoliticalUpheaval(legitimacy,stability);
      const existingForCrisis=db.prepare("SELECT id FROM political_upheavals WHERE crisis_id=?").get(currentCrisis.id);
      if(upheavalType&&!existingForCrisis){
        const government=db.prepare("SELECT government_type FROM country_governments WHERE country_code=?").get(state.country_code);
        const previousGovernment=government?.government_type||"transitional";
        const upheavalId=crypto.randomUUID();
        db.prepare("INSERT INTO political_upheavals(id,crisis_id,country_code,upheaval_type,status,previous_government_type,resulting_government_type,started_at,updated_at) VALUES(?,?,?,?,'active',?,'transitional',?,?)")
          .run(upheavalId,currentCrisis.id,state.country_code,upheavalType,previousGovernment,timestamp,timestamp);
        db.prepare("UPDATE country_governments SET government_type='transitional',head_of_state='',head_of_government='',updated_at=? WHERE country_code=?")
          .run(timestamp,state.country_code);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('government.upheaval_started',?,?)")
          .run(JSON.stringify({upheavalId,crisisId:currentCrisis.id,countryCode:state.country_code,upheavalType,previousGovernment,resultingGovernment:"transitional"}),timestamp);
        if(upheavalType==="civil_war")initializeCivilWar(state.country_code,upheavalId,timestamp);
      }
    }
  }
  advanceCivilWarFronts(timestamp);
  return getSnapshot();
}

function seedNaturalResourceDeposits(){
  const file=path.join(ROOT,"data","strategic-resources.json");
  if(!fs.existsSync(file))return;
  const parsed=JSON.parse(fs.readFileSync(file,"utf8"));
  const insert=db.prepare(`INSERT OR IGNORE INTO natural_resource_deposits
    (id,resource_type,name,lon,lat,territory_id,initial_amount,remaining_amount,renewable,last_regenerated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`);
  const transaction=db.transaction(()=>{
    for(const node of parsed.resources||[]){
      const point={x:Number(node.lon),y:Number(node.lat)};
      const candidates=provinces.map(province=>({id:province.id,center:provinceCenter(province.id)}))
        .filter(item=>item.center);
      let nearest=null,distance=Infinity;
      for(const item of candidates){
        const dx=((item.center.x-point.x+540)%360)-180;
        const dy=item.center.y-point.y;
        const d=Math.hypot(dx*Math.cos(point.y*Math.PI/180),dy);
        if(d<distance){distance=d;nearest=item.id;}
      }
      const resourceType=/fish|pêcher/i.test(node.id+" "+node.name)?"fish":
        /timber|bois/i.test(node.id+" "+node.name)?"timber":
        /stone|pierre/i.test(node.id+" "+node.name)?"stone":
        /oil|pétrole/i.test(node.id+" "+node.name)?"oil":
        /gas|gaz/i.test(node.id+" "+node.name)?"gas":
        /coal|charbon/i.test(node.id+" "+node.name)?"coal":
        /iron|fer/i.test(node.id+" "+node.name)?"iron":
        /gold|or/i.test(node.id+" "+node.name)?"gold":
        /uranium/i.test(node.id+" "+node.name)?"uranium":
        /bauxite/i.test(node.id+" "+node.name)?"bauxite":
        /copper|cuivre/i.test(node.id+" "+node.name)?"copper":"rare_earth";
      insert.run(node.id,resourceType,node.name,point.x,point.y,nearest,Math.max(0,Math.floor(node.amount)),Math.max(0,Math.floor(node.amount)),resourceType==="fish"||resourceType==="timber"?1:0,Date.now());
    }
  });
  transaction();
}
seedNaturalResourceDeposits();
function getWorldMarket(){
  const resources=["food","wood","stone","gold","iron","coal","oil"];
  const baseline={food:100,wood:130,stone:120,gold:500,iron:240,coal:180,oil:320};
  const stock=db.prepare("SELECT "+resources.join(",")+" FROM country_economy").all();
  const totals=Object.fromEntries(resources.map(key=>[key,stock.reduce((sum,row)=>sum+Number(row[key]||0),0)]));
  const prices=Object.fromEntries(resources.map(key=>{
    const scarcity=Math.max(0.55,Math.min(2.5,10000/Math.max(4000,totals[key]||0)));
    return [key,Math.max(1,Math.round(baseline[key]*scarcity))];
  }));
  const activeEmbargoes=db.prepare("SELECT issuer_country,target_country,expires_at FROM trade_embargoes WHERE status='active' AND expires_at>?").all(Date.now());
  return {resources:resources.map(resource=>({resource,stock:totals[resource],price:prices[resource]})),embargoes:activeEmbargoes};
}
function getSnapshot() {
  const world = db.prepare("SELECT food,wood,stone,gold,last_tick_at FROM world WHERE world_id=1").get();
  const climate=getWorldClimate(Date.now());
  const worldMarket=getWorldMarket();
  const naturalDisasters=db.prepare('SELECT * FROM natural_disasters ORDER BY started_at DESC LIMIT 50').all();
  const players = db.prepare("SELECT player_id,country_code,created_at FROM players ORDER BY created_at").all();
  const aiPlayers = db.prepare("SELECT country_code,personality FROM ai_countries ORDER BY country_code").all();
  const builds = db.prepare("SELECT id,country_code,building_type,territory_id,started_at,completes_at,completed FROM construction ORDER BY started_at").all().map(project=>{
    const durationMs=Math.max(1000,(BUILDINGS[project.building_type]?.duration||60)*1000);
    const remaining=Math.max(0,project.completes_at-Date.now());
    return {...project,progress:project.completed?1:Math.max(0,Math.min(1,1-remaining/durationMs))};
  });
  const economies=db.prepare("SELECT * FROM country_economy ORDER BY country_code").all();
  const populations=db.prepare("SELECT * FROM country_population ORDER BY country_code").all();
  const units=db.prepare("SELECT * FROM unit_groups ORDER BY created_at").all();
  const militaryCommanders=db.prepare("SELECT * FROM military_commanders ORDER BY created_at").all();
  const militaryIndustry=db.prepare("SELECT * FROM country_military_industry ORDER BY country_code").all();
  const militaryTechnologies=db.prepare("SELECT * FROM military_technologies ORDER BY country_code,technology").all();
  const countryEras=db.prepare("SELECT * FROM country_eras ORDER BY country_code").all();
  const scientificResearch=db.prepare("SELECT * FROM scientific_research ORDER BY country_code,technology").all();
  const researchLabs=db.prepare("SELECT * FROM research_labs ORDER BY country_code").all();

  const recruitment=db.prepare("SELECT * FROM recruitment ORDER BY started_at").all();
  const orders=db.prepare("SELECT * FROM unit_orders WHERE status='moving' ORDER BY issued_at").all();
  const workerOrders=db.prepare("SELECT * FROM worker_orders WHERE status='gathering' ORDER BY assigned_at").all();
  const constructionWorkers=db.prepare("SELECT * FROM construction_workers WHERE status='working' ORDER BY assigned_at").all();
  const battles=db.prepare("SELECT * FROM battles ORDER BY started_at DESC LIMIT 100").all();
  const battleSpecialOrders=db.prepare("SELECT group_id,battle_id,country_code,ability,updated_at FROM battle_special_orders").all();
  const battleAssaultOrders=db.prepare("SELECT group_id,battle_id,country_code,method,progress,updated_at FROM battle_assault_orders").all();
  const battleCityEntries=db.prepare("SELECT battle_id,attacker_country,method,progress,status,updated_at FROM battle_city_entries").all();
  const siegeOperations=db.prepare("SELECT * FROM siege_operations ORDER BY started_at DESC LIMIT 100").all();
  const battleUrbanPositions=db.prepare("SELECT battle_id,group_id,country_code,current_node,target_node,path_json,path_progress,updated_at FROM battle_urban_positions").all();
  const battleUrbanDistricts=db.prepare("SELECT battle_id,district_id,control_country,claimant_country,progress,contested,updated_at FROM battle_urban_districts").all();
  const battleUrbanBuildings=db.prepare("SELECT b.id AS building_id,battle.id AS battle_id,b.country_code,b.building_type,b.durability,b.level,b.territory_id FROM battles battle JOIN battle_city_entries entry ON entry.battle_id=battle.id AND entry.status IN ('crossing','inside_city') JOIN buildings b ON b.territory_id=battle.territory_id AND b.country_code IN (battle.attacker_country,battle.defender_country) WHERE battle.status='active' ORDER BY b.created_at,b.id").all();
  const battleUrbanBuildingOrders=db.prepare("SELECT battle_id,building_id,group_id,country_code,action,updated_at FROM battle_urban_building_orders").all();
  const battleUrbanBuildingGarrisons=db.prepare("SELECT battle_id,building_id,garrison_id,country_code,unit_type,quantity,updated_at FROM battle_urban_building_garrisons").all();
  const relations=db.prepare("SELECT * FROM diplomacy WHERE status IN ('active','pending') ORDER BY created_at DESC").all();
  const peaceTreaties=db.prepare("SELECT * FROM peace_treaties ORDER BY created_at DESC LIMIT 100").all();
  const foreignAidTransfers=db.prepare("SELECT * FROM foreign_aid_transfers ORDER BY created_at DESC LIMIT 200").all();
  const internationalOrganizations=db.prepare("SELECT * FROM international_organizations ORDER BY created_at").all();
  const organizationMembers=db.prepare("SELECT * FROM organization_members ORDER BY organization_id,country_code").all();
  const collectiveDefensePacts=db.prepare("SELECT p.*,o.name AS organization_name,o.founder_country FROM organization_defense_pacts p JOIN international_organizations o ON o.id=p.organization_id ORDER BY p.created_at DESC").all();
  const diplomaticEmbassies=db.prepare("SELECT * FROM diplomatic_embassies ORDER BY established_at DESC").all();
  const diplomaticMissions=db.prepare("SELECT * FROM diplomatic_missions ORDER BY created_at DESC LIMIT 300").all();
  const organizationResolutions=db.prepare("SELECT * FROM organization_resolutions ORDER BY created_at DESC LIMIT 200").all();
  const organizationResolutionVotes=db.prepare("SELECT * FROM organization_resolution_votes ORDER BY voted_at DESC LIMIT 1000").all();
  const organizationSanctions=db.prepare("SELECT * FROM organization_sanctions WHERE status='active' AND expires_at>? ORDER BY created_at DESC").all(Date.now());
  const tradeOffers=db.prepare("SELECT * FROM trades ORDER BY created_at DESC LIMIT 100").all();
  const territories=db.prepare("SELECT * FROM territory_control ORDER BY territory_id").all();
  const territoryOccupations=db.prepare("SELECT * FROM territory_occupations ORDER BY started_at DESC").all();
  const territoryRevolts=db.prepare("SELECT * FROM territory_revolts ORDER BY started_at DESC LIMIT 100").all();
  const territoryGovernance=db.prepare("SELECT * FROM territory_governance ORDER BY territory_id").all();
  const occupationReconstruction=db.prepare("SELECT * FROM occupation_reconstruction_projects WHERE status='active' ORDER BY started_at DESC LIMIT 200").all();
  const resistanceMovements=db.prepare("SELECT * FROM resistance_movements ORDER BY updated_at DESC").all();
  const resistanceForces=db.prepare("SELECT * FROM resistance_forces ORDER BY updated_at DESC").all();
  const countryGovernments=db.prepare("SELECT * FROM country_governments ORDER BY country_code").all();
  const territoryAdministration=db.prepare("SELECT * FROM territory_administration ORDER BY territory_id").all();
  const liberatedGovernments=db.prepare("SELECT * FROM liberated_governments ORDER BY updated_at DESC").all();
  const regionalCouncils=db.prepare("SELECT * FROM regional_councils ORDER BY territory_id").all();
  const regionalElections=db.prepare("SELECT * FROM regional_elections ORDER BY held_at DESC LIMIT 100").all();
  const nationalPoliticalCrises=db.prepare("SELECT * FROM national_political_crises ORDER BY started_at DESC LIMIT 100").all();
  const politicalUpheavals=db.prepare("SELECT * FROM political_upheavals ORDER BY started_at DESC LIMIT 100").all();
  const civilWarFactions=db.prepare("SELECT * FROM civil_war_factions ORDER BY created_at DESC").all();
  const civilWarForces=db.prepare("SELECT * FROM civil_war_forces WHERE quantity>0 ORDER BY territory_id,faction_id").all();
  const civilWarFronts=db.prepare("SELECT * FROM civil_war_fronts ORDER BY updated_at DESC LIMIT 500").all();
  const civilWarInterventions=db.prepare("SELECT * FROM civil_war_interventions ORDER BY created_at DESC LIMIT 200").all();
  const provinceEconomies=db.prepare("SELECT * FROM province_economy ORDER BY territory_id").all();
  const naturalResources=db.prepare("SELECT * FROM natural_resource_deposits ORDER BY resource_type,name").all();
  const garrisons=db.prepare("SELECT * FROM garrisons ORDER BY territory_id,unit_type").all();
  const structures=db.prepare("SELECT * FROM buildings ORDER BY territory_id,created_at").all();
  const cities=db.prepare("SELECT * FROM cities ORDER BY population DESC").all();
  const cityDemographics=db.prepare("SELECT * FROM city_demographics ORDER BY city_id").all();
  const cityDistricts=db.prepare("SELECT * FROM city_districts ORDER BY city_id,district_type").all();
  const cityDistrictBuildings=db.prepare("SELECT * FROM city_district_buildings ORDER BY district_id,created_at").all();
  const roads=db.prepare("SELECT * FROM roads ORDER BY started_at").all();
  const shipments=db.prepare("SELECT * FROM shipments ORDER BY dispatched_at DESC LIMIT 100").all();
  const fleets=db.prepare("SELECT * FROM naval_fleets ORDER BY created_at DESC").all();
  const fleetPositions=fleets.map(fleet=>({fleetId:fleet.id,countryCode:fleet.country_code,shipType:fleet.ship_type,quantity:fleet.quantity,...(fleetPosition(fleet)||{})}));
  const navalOrders=db.prepare("SELECT * FROM naval_orders WHERE status='sailing' ORDER BY started_at").all();
  const navalBattles=db.prepare("SELECT * FROM naval_battles ORDER BY started_at DESC LIMIT 50").all();
  const seaEncounters=db.prepare("SELECT * FROM sea_encounters ORDER BY started_at DESC LIMIT 50").all();
  return { world, climate, worldMarket, naturalDisasters, naturalResources, cityDemographics, players, aiPlayers, construction: builds, constructionWorkers, economies, populations, provinceEconomies, units, militaryCommanders, militaryIndustry, militaryTechnologies, countryEras, historicalEras: HISTORICAL_ERAS, scientificResearch, researchLabs, scientificTechnologies: SCIENTIFIC_TECHNOLOGIES, recruitment, orders, workerOrders, battles, battleSpecialOrders, battleAssaultOrders, battleCityEntries, siegeOperations, battleUrbanPositions,battleUrbanDistricts,battleUrbanBuildings,battleUrbanBuildingOrders,battleUrbanBuildingGarrisons, navalOrders, navalBattles, seaEncounters, fleetPositions, relations, peaceTreaties, foreignAidTransfers, internationalOrganizations, organizationMembers, organizationSanctions, collectiveDefensePacts, organizationResolutions, organizationResolutionVotes, diplomaticEmbassies, diplomaticMissions, tradeOffers, territories, territoryOccupations, territoryRevolts, territoryGovernance, occupationReconstruction, resistanceMovements, resistanceForces, countryGovernments, territoryAdministration, liberatedGovernments, regionalCouncils, regionalElections, nationalPoliticalCrises, politicalUpheavals, civilWarFactions, civilWarForces, civilWarFronts, civilWarInterventions, garrisons, structures, cities, cityDistricts, cityDistrictBuildings, roads, shipments, fleets, buildings: BUILDINGS, unitTypes: UNITS, serverTime: Date.now() };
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
  if (req.method === "GET" && url.pathname === "/api/map/relief") {
    if (!elevationSampler) return json(res, 200, { available: false, message: "Aucune grille altimétrique Copernicus validée n'est configurée." });
    const requestedWidth = Number(url.searchParams.get("width") || 128);
    const requestedHeight = Number(url.searchParams.get("height") || 128);
    const width = Number.isFinite(requestedWidth) ? Math.max(8, Math.min(256, Math.floor(requestedWidth))) : 128;
    const height = Number.isFinite(requestedHeight) ? Math.max(8, Math.min(256, Math.floor(requestedHeight))) : 128;
    const bounds = elevationSampler.bounds;
    const values = new Array(width * height);
    for (let row = 0; row < height; row++) {
      const lat = bounds.north - (bounds.north - bounds.south) * row / (height - 1);
      for (let column = 0; column < width; column++) {
        const lon = bounds.west + (bounds.east - bounds.west) * column / (width - 1);
        const elevation = elevationSampler.sample(lon, lat);
        values[row * width + column] = elevation === null ? -9999 : elevation;
      }
    }
    return json(res, 200, {
      available: true, source: "Copernicus DEM GLO-90", unit: "metres",
      bounds, width, height, noData: -9999, values
    });
  }
  if (req.method === "GET" && url.pathname === "/api/map/geography") {
    const layer=url.searchParams.get("layer")||"countries";
    if(!["countries","provinces"].includes(layer))return json(res,400,{error:"Couche cartographique invalide."});
    if(!globalThis.imperionMapCache)globalThis.imperionMapCache={};
    if(!globalThis.imperionMapCache[layer]){
      const source=layer==="countries"?geography.features:provinceFeatures;
      const features=source.map(feature=>{
        const properties=feature.properties||{};
        const geometry=feature.geometry;
        if(!geometry)return null;
        const rawPolygons=geometry.type==="Polygon"?[geometry.coordinates]:geometry.type==="MultiPolygon"?geometry.coordinates:[];
        const polygons=rawPolygons.map(polygon=>({
          rings:(polygon||[]).map(ring=>({points:(ring||[]).map(point=>({x:Number(point[0]),y:Number(point[1])}))}))
            .filter(ring=>ring.points.length>=4)
        })).filter(polygon=>polygon.rings.length);
        if(!polygons.length)return null;
        if(layer==="countries"){
          const code=properties["ISO3166-1-Alpha-2"];
          return code&&code!=="-99"?{code,name:properties.name||code,polygons}:null;
        }
        const code=properties.adm1_code,countryCode=properties.iso_a2;
        if(!code||!countryCode||countryCode==="-99")return null;
        const center=provinceCenter(code);
        return {code,countryCode,name:properties.name_fr||properties.name||code,center,polygons};
      }).filter(Boolean);
      globalThis.imperionMapCache[layer]=JSON.stringify({type:"FeatureCollection",layer,features});
    }
    res.writeHead(200,{"content-type":"application/geo+json; charset=utf-8","cache-control":"public, max-age=86400"});
    return res.end(globalThis.imperionMapCache[layer]);
  }
  if (req.method === "GET" && url.pathname === "/api/world") {
    return json(res, 200, advanceWorld());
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
  if (req.method === "POST" && url.pathname === "/api/auth/logout") {
    if (!revokeRequestSession(req)) return json(res, 401, { error: "Session invalide ou déjà fermée." });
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
        return json(res, 200, { ok: true, email: account.email, playerId: account.player_id, ...session });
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
  if(req.method==="POST"&&url.pathname==="/api/civil-war/intervention"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const target=String(input.targetCountry||"");
        const side=input.side;
        const territoryId=String(input.territoryId||"");
        const quantity=Math.floor(Number(input.quantity));
        const group=db.prepare("SELECT * FROM unit_groups WHERE id=?").get(input.groupId);
        if(!owner||!group||group.country_code!==owner.country_code||!countries.some(country=>country.code===target)||target===owner.country_code||!["government","rebel"].includes(side)||!Number.isInteger(quantity)||quantity<1||quantity>group.quantity)
          return json(res,400,{error:"Intervention militaire invalide."});
        const alliance=db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='alliance' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) LIMIT 1")
          .get(owner.country_code,target,target,owner.country_code);
        if(!alliance)return json(res,403,{error:"Une alliance active avec le pays concerné est nécessaire."});
        const engaged=db.prepare("SELECT 1 FROM battles WHERE status='active' AND (attacker_group_id=? OR defender_group_id=?) LIMIT 1").get(group.id,group.id);
        if(engaged)return json(res,409,{error:"Ce groupe est déjà engagé dans une bataille."});
        const upheaval=db.prepare("SELECT * FROM political_upheavals WHERE country_code=? AND upheaval_type='civil_war' AND status='active'").get(target);
        if(!upheaval)return json(res,409,{error:"Ce pays ne connaît pas de guerre civile active."});
        const front=db.prepare("SELECT * FROM civil_war_fronts WHERE upheaval_id=? AND territory_id=? AND status NOT IN ('government_victory','rebel_victory','abandoned')").get(upheaval.id,territoryId);
        if(!front)return json(res,404,{error:"Aucun front actif dans cette province."});
        const factionId=side==="government"?front.government_faction_id:front.rebel_faction_id;
        const now=Date.now();
        db.transaction(()=>{
          db.prepare("UPDATE unit_groups SET quantity=quantity-? WHERE id=? AND quantity>=?").run(quantity,group.id,quantity);
          const foreignUnitType="expeditionary:"+owner.country_code+":"+group.unit_type;
          db.prepare("INSERT INTO civil_war_forces(id,faction_id,country_code,territory_id,unit_type,quantity,morale,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(faction_id,territory_id,unit_type) DO UPDATE SET quantity=quantity+excluded.quantity,updated_at=excluded.updated_at")
            .run(crypto.randomUUID(),factionId,owner.country_code,territoryId,foreignUnitType,quantity,75,now);
          db.prepare("INSERT INTO civil_war_interventions(id,upheaval_id,target_country,supporting_country,faction_id,territory_id,unit_group_id,unit_type,quantity,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
            .run(crypto.randomUUID(),upheaval.id,target,owner.country_code,factionId,territoryId,group.id,group.unit_type,quantity,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('civil_war.foreign_intervention',?,?)")
            .run(JSON.stringify({upheavalId:upheaval.id,targetCountry:target,supportingCountry:owner.country_code,side,territoryId,unitType:group.unit_type,quantity}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,side,quantity,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Intervention militaire impossible."});}
    });return;
  }
  if(req.method==="GET"&&url.pathname==="/api/diplomacy/trade-agreements"){
    const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
    if(!owner)return json(res,401,{error:"Connexion requise."});
    const country=owner.country_code,now=Date.now();
    db.prepare("UPDATE diplomatic_trade_agreements SET status='expired' WHERE status='active' AND expires_at<=? AND (proposer_country=? OR partner_country=?)").run(now,country,country);
    const agreements=db.prepare("SELECT * FROM diplomatic_trade_agreements WHERE proposer_country=? OR partner_country=? ORDER BY created_at DESC LIMIT 100").all(country,country);
    const transactions=db.prepare("SELECT * FROM diplomatic_trade_transactions WHERE seller_country=? OR buyer_country=? ORDER BY created_at DESC LIMIT 100").all(country,country);
    return json(res,200,{ok:true,agreements,transactions});
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/trade-agreement/propose"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const target=String(input.targetCountry||"");
        const role=input.role||"exporter";
        const resource=input.resource;
        const price=Number(input.unitPrice),limit=Number(input.dailyLimit);
        const exists=db.prepare("SELECT 1 FROM ai_countries WHERE country_code=? UNION SELECT 1 FROM players WHERE country_code=? LIMIT 1").get(target,target);
        if(!owner||!exists||target===owner.country_code||!["exporter","importer"].includes(role)||!["food","wood","stone","iron","coal","oil"].includes(resource)||!Number.isInteger(price)||price<1||price>100000||!Number.isInteger(limit)||limit<1||limit>100000)
          return json(res,400,{error:"Proposition commerciale invalide."});
        const war=db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) LIMIT 1").get(owner.country_code,target,target,owner.country_code);
        if(war)return json(res,409,{error:"Un accord commercial est impossible entre pays en guerre."});
        const pending=db.prepare("SELECT 1 FROM diplomatic_trade_agreements WHERE status='pending' AND proposer_country=? AND partner_country=? AND resource=?").get(owner.country_code,target,resource);
        if(pending)return json(res,409,{error:"Une proposition similaire est déjà en attente."});
        const now=Date.now(),id=crypto.randomUUID();
        db.prepare("INSERT INTO diplomatic_trade_agreements(id,proposer_country,partner_country,proposer_role,resource,unit_price,daily_limit,status,created_at,expires_at) VALUES(?,?,?,?,?,?,?,'pending',?,?)").run(id,owner.country_code,target,role,resource,price,limit,now,now+30*24*60*60*1000);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.trade_agreement_proposed',?,?)").run(JSON.stringify({agreementId:id,from:owner.country_code,to:target,resource,role}),now);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,agreementId:id,expiresAt:now+30*24*60*60*1000,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Proposition commerciale impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/trade-agreement/resolve"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        if(typeof input.agreementId!=="string"||typeof input.accept!=="boolean")return json(res,400,{error:"Décision commerciale invalide."});
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const agreement=db.prepare("SELECT * FROM diplomatic_trade_agreements WHERE id=? AND status='pending'").get(input.agreementId);
        if(!owner||!agreement||agreement.partner_country!==owner.country_code)return json(res,403,{error:"Proposition introuvable ou non destinée à votre pays."});
        const now=Date.now();
        db.prepare("UPDATE diplomatic_trade_agreements SET status=?,resolved_at=? WHERE id=? AND status='pending'").run(input.accept?"active":"rejected",now,agreement.id);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)").run(input.accept?"diplomacy.trade_agreement_accepted":"diplomacy.trade_agreement_rejected",JSON.stringify({agreementId:agreement.id,by:owner.country_code}),now);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,accepted:input.accept,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Décision commerciale impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/trade-agreement/execute"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const quantity=Number(input.quantity),agreement=db.prepare("SELECT * FROM diplomatic_trade_agreements WHERE id=? AND status='active'").get(String(input.agreementId||""));
        if(!owner||!agreement||!Number.isInteger(quantity)||quantity<1||quantity>100000)return json(res,400,{error:"Transaction commerciale invalide."});
        const country=owner.country_code;
        if(country!==agreement.proposer_country&&country!==agreement.partner_country)return json(res,403,{error:"Vous ne participez pas à cet accord."});
        if(agreement.expires_at<=Date.now()){db.prepare("UPDATE diplomatic_trade_agreements SET status='expired' WHERE id=?").run(agreement.id);return json(res,409,{error:"Cet accord commercial a expiré."});}
        const seller=agreement.proposer_role==="exporter"?agreement.proposer_country:agreement.partner_country;
        const buyer=seller===agreement.proposer_country?agreement.partner_country:agreement.proposer_country;
        if(country!==seller)return json(res,403,{error:"Seul le pays exportateur peut exécuter une livraison."});
        const now=Date.now(),since=now-24*60*60*1000;
        const used=db.prepare("SELECT COALESCE(SUM(quantity),0) AS total FROM diplomatic_trade_transactions WHERE agreement_id=? AND created_at>=?").get(agreement.id,since).total;
        if(used+quantity>agreement.daily_limit)return json(res,409,{error:"Le quota journalier de cet accord serait dépassé.",remaining:Math.max(0,agreement.daily_limit-used)});
        ensureEconomy(seller);ensureEconomy(buyer);
        const sellerStock=db.prepare("SELECT "+agreement.resource+" AS amount FROM country_economy WHERE country_code=?").get(seller).amount;
        const totalGold=quantity*agreement.unit_price;
        const buyerGold=db.prepare("SELECT gold FROM country_economy WHERE country_code=?").get(buyer).gold;
        if(sellerStock<quantity)return json(res,409,{error:"Stock exportable insuffisant."});
        if(buyerGold<totalGold)return json(res,409,{error:"Trésorerie de l'importateur insuffisante."});
        const txId=crypto.randomUUID();
        db.transaction(()=>{
          db.prepare("UPDATE country_economy SET "+agreement.resource+"="+agreement.resource+"-? WHERE country_code=?").run(quantity,seller);
          db.prepare("UPDATE country_economy SET "+agreement.resource+"="+agreement.resource+"+?,gold=gold-? WHERE country_code=?").run(quantity,totalGold,buyer);
          db.prepare("UPDATE country_economy SET gold=gold+? WHERE country_code=?").run(totalGold,seller);
          db.prepare("INSERT INTO diplomatic_trade_transactions(id,agreement_id,seller_country,buyer_country,resource,quantity,unit_price,total_gold,created_at) VALUES(?,?,?,?,?,?,?,?,?)").run(txId,agreement.id,seller,buyer,agreement.resource,quantity,agreement.unit_price,totalGold,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.trade_executed',?,?)").run(JSON.stringify({agreementId:agreement.id,seller,buyer,resource:agreement.resource,quantity,totalGold}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,transactionId:txId,seller,buyer,resource:agreement.resource,quantity,totalGold,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Livraison commerciale impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/aid"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const target=String(input.targetCountry||"");
        const resource=input.resource;
        const amount=Number(input.amount);
        const purpose=input.purpose||"civilian";
        const resources=["food","wood","stone","gold","iron","coal","oil"];
        const exists=db.prepare("SELECT 1 FROM ai_countries WHERE country_code=? UNION SELECT 1 FROM players WHERE country_code=? LIMIT 1").get(target,target);
        if(!owner||!exists||target===owner.country_code||!resources.includes(resource)||!Number.isInteger(amount)||amount<1||amount>100000||!["civilian","reconstruction","military_supply"].includes(purpose))
          return json(res,400,{error:"Transfert d'aide invalide."});
        const alliance=db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='alliance' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) LIMIT 1")
          .get(owner.country_code,target,target,owner.country_code);
        if(!alliance)return json(res,403,{error:"Une alliance active est nécessaire pour envoyer cette aide."});
        ensureEconomy(owner.country_code);
        ensureEconomy(target);
        const now=Date.now();
        const transfer=db.transaction(()=>{
          const balance=db.prepare("SELECT "+resource+" AS amount FROM country_economy WHERE country_code=?").get(owner.country_code).amount;
          if(balance<amount)throw new Error("Votre pays ne possède pas assez de ressources pour cette aide.");
          db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(amount,owner.country_code);
          db.prepare("UPDATE country_economy SET "+resource+"="+resource+"+? WHERE country_code=?").run(amount,target);
          const id=crypto.randomUUID();
          db.prepare("INSERT INTO foreign_aid_transfers(id,sender_country,recipient_country,resource,amount,purpose,created_at) VALUES(?,?,?,?,?,?,?)")
            .run(id,owner.country_code,target,resource,amount,purpose,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.foreign_aid_delivered',?,?)")
            .run(JSON.stringify({transferId:id,from:owner.country_code,to:target,resource,amount,purpose}),now);
          return id;
        });
        const transferId=transfer();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,transferId,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Livraison de l'aide impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/peace/propose"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const target=String(input.targetCountry||"");
        const treatyType=input.treatyType||"armistice";
        const resources=["","food","wood","stone","gold","iron","coal","oil"];
        const resource=input.reparationsResource||"";
        const amount=Number(input.reparationsAmount||0);
        const exists=db.prepare("SELECT 1 FROM ai_countries WHERE country_code=? UNION SELECT 1 FROM players WHERE country_code=? LIMIT 1").get(target,target);
        const atWar=owner&&Boolean(db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?))").get(owner.country_code,target,target,owner.country_code));
        if(!owner||!exists||target===owner.country_code||!atWar||!["armistice","capitulation"].includes(treatyType)||!resources.includes(resource)||!Number.isInteger(amount)||amount<0||amount>100000||(amount>0&&!resource))
          return json(res,400,{error:"Conditions ou termes du traité invalides."});
        const now=Date.now(),id=crypto.randomUUID();
        const targetPlayer=db.prepare("SELECT player_id FROM players WHERE country_code=?").get(target);
        if(targetPlayer){
          db.prepare("INSERT INTO peace_treaties(id,proposer_country,recipient_country,treaty_type,reparations_resource,reparations_amount,status,created_at) VALUES(?,?,?,?,?,?,'pending',?)")
            .run(id,owner.country_code,target,treatyType,resource,amount,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.peace_proposed',?,?)")
            .run(JSON.stringify({treatyId:id,from:owner.country_code,to:target,treatyType,reparationsResource:resource,reparationsAmount:amount}),now);
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,202,{ok:true,pending:true,treatyId:id,snapshot});
        }
        const recipientEconomy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(target);
        const proposerStrength=db.prepare("SELECT COALESCE(SUM(quantity),0) AS n FROM unit_groups WHERE country_code=?").get(owner.country_code).n;
        const recipientStrength=db.prepare("SELECT COALESCE(SUM(quantity),0) AS n FROM unit_groups WHERE country_code=?").get(target).n;
        const recipientResource=resource&&recipientEconomy?Number(recipientEconomy[resource]||0):0;
        const accepts=assessPeaceOffer(treatyType,amount,recipientResource,proposerStrength,recipientStrength);
        if(!accepts){
          db.prepare("INSERT INTO peace_treaties(id,proposer_country,recipient_country,treaty_type,reparations_resource,reparations_amount,status,created_at,resolved_at) VALUES(?,?,?,?,?,?,'rejected',?,?)")
            .run(id,owner.country_code,target,treatyType,resource,amount,now,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.peace_rejected',?,?)")
            .run(JSON.stringify({treatyId:id,from:owner.country_code,to:target,treatyType}),now);
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,409,{error:"Le gouvernement adverse refuse ces conditions de paix.",rejected:true,snapshot});
        }
        const result=db.transaction(()=>{
          if(amount>0){
            ensureEconomy(target);
            ensureEconomy(owner.country_code);
            const balance=db.prepare("SELECT "+resource+" AS amount FROM country_economy WHERE country_code=?").get(target).amount;
            if(balance<amount)throw new Error("Le pays adverse ne dispose plus des ressources promises.");
            db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(amount,target);
            db.prepare("UPDATE country_economy SET "+resource+"="+resource+"+? WHERE country_code=?").run(amount,owner.country_code);
          }
          db.prepare("INSERT INTO peace_treaties(id,proposer_country,recipient_country,treaty_type,reparations_resource,reparations_amount,status,created_at,resolved_at) VALUES(?,?,?,?,?,?,'accepted',?,?)")
            .run(id,owner.country_code,target,treatyType,resource,amount,now,now);
          db.prepare("UPDATE diplomacy SET status='ended' WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?))")
            .run(owner.country_code,target,target,owner.country_code);
          if(treatyType==="capitulation"){
            db.prepare("UPDATE country_governments SET legitimacy=MAX(0,legitimacy-10),stability=MAX(0,stability-15),updated_at=? WHERE country_code=?")
              .run(now,target);
          }
          db.prepare("INSERT INTO diplomacy(id,from_country,to_country,relation,status,created_at) VALUES(?,?,?,'peace','active',?)")
            .run(crypto.randomUUID(),owner.country_code,target,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.peace_accepted',?,?)")
            .run(JSON.stringify({treatyId:id,from:owner.country_code,to:target,treatyType,reparationsResource:resource,reparationsAmount:amount}),now);
        });
        result();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,accepted:true,treatyId:id,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Négociation impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/peace/resolve"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        if(typeof input.treatyId!=="string"||typeof input.accept!=="boolean")return json(res,400,{error:"Décision de paix invalide."});
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const treaty=db.prepare("SELECT * FROM peace_treaties WHERE id=? AND status='pending'").get(input.treatyId);
        if(!owner||!treaty||treaty.recipient_country!==owner.country_code)return json(res,403,{error:"Traité introuvable ou non destiné à votre pays."});
        const now=Date.now();
        db.transaction(()=>{
          const pending=db.prepare("SELECT * FROM peace_treaties WHERE id=? AND status='pending'").get(treaty.id);
          if(!pending)throw new Error("Ce traité a déjà été traité.");
          if(input.accept){
            if(treaty.reparations_amount>0){
              ensureEconomy(owner.country_code);
              ensureEconomy(treaty.proposer_country);
              const balance=db.prepare("SELECT "+treaty.reparations_resource+" AS amount FROM country_economy WHERE country_code=?").get(owner.country_code).amount;
              if(balance<treaty.reparations_amount)throw new Error("Votre pays ne possède pas assez de ressources pour ces réparations.");
              db.prepare("UPDATE country_economy SET "+treaty.reparations_resource+"="+treaty.reparations_resource+"-? WHERE country_code=?").run(treaty.reparations_amount,owner.country_code);
              db.prepare("UPDATE country_economy SET "+treaty.reparations_resource+"="+treaty.reparations_resource+"+? WHERE country_code=?").run(treaty.reparations_amount,treaty.proposer_country);
            }
            db.prepare("UPDATE diplomacy SET status='ended' WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?))")
              .run(treaty.proposer_country,owner.country_code,owner.country_code,treaty.proposer_country);
            if(treaty.treaty_type==="capitulation"){
              db.prepare("UPDATE country_governments SET legitimacy=MAX(0,legitimacy-10),stability=MAX(0,stability-15),updated_at=? WHERE country_code=?")
                .run(now,owner.country_code);
            }
            db.prepare("INSERT INTO diplomacy(id,from_country,to_country,relation,status,created_at) VALUES(?,?,?,'peace','active',?)")
              .run(crypto.randomUUID(),treaty.proposer_country,owner.country_code,now);
          }
          db.prepare("UPDATE peace_treaties SET status=?,resolved_at=? WHERE id=? AND status='pending'")
            .run(input.accept?'accepted':'rejected',now,treaty.id);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?, ?, ?)")
            .run(input.accept?'diplomacy.peace_accepted':'diplomacy.peace_rejected',JSON.stringify({treatyId:treaty.id,from:treaty.proposer_country,to:owner.country_code,treatyType:treaty.treaty_type}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,accepted:input.accept,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Impossible de traiter le traité de paix."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/intelligence/network"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const target=String(input.targetCountry||"");
        const exists=db.prepare("SELECT 1 FROM ai_countries WHERE country_code=? UNION SELECT 1 FROM players WHERE country_code=? LIMIT 1").get(target,target);
        if(!owner||!exists||target===owner.country_code)return json(res,400,{error:"Pays cible invalide ou connexion requise."});
        const action=input.action||"establish";
        if(!["establish","upgrade","close"].includes(action))return json(res,400,{error:"Action de réseau inconnue."});
        const existing=db.prepare("SELECT * FROM intelligence_networks WHERE sending_country=? AND target_country=?").get(owner.country_code,target);
        if(action==="close"){
          if(!existing)return json(res,404,{error:"Aucun réseau à démanteler."});
          db.prepare("DELETE FROM intelligence_networks WHERE id=?").run(existing.id);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('intelligence.network_closed',?,?)").run(JSON.stringify({from:owner.country_code,to:target}),Date.now());
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,200,{ok:true,closed:true,snapshot});
        }
        if(action==="establish"&&existing)return json(res,409,{error:"Un réseau existe déjà. Utilisez upgrade."});
        if(action==="upgrade"&&!existing)return json(res,404,{error:"Aucun réseau à améliorer."});
        if(action==="upgrade"&&existing.level>=3)return json(res,409,{error:"Le réseau a atteint son niveau maximal."});
        const level=action==="establish"?1:existing.level+1,cost=level*180,now=Date.now();
        ensureEconomy(owner.country_code);
        const create=db.transaction(()=>{
          const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(cost,owner.country_code,cost);
          if(debit.changes!==1)throw new Error("Or insuffisant pour financer le réseau.");
          const id=existing?.id||crypto.randomUUID();
          if(existing)db.prepare("UPDATE intelligence_networks SET level=?,updated_at=? WHERE id=?").run(level,now,id);
          else db.prepare("INSERT INTO intelligence_networks(id,sending_country,target_country,level,exposure,established_at,updated_at) VALUES(?,?,?,1,0,?,?)").run(id,owner.country_code,target,now,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)").run(existing?"intelligence.network_upgraded":"intelligence.network_established",JSON.stringify({networkId:id,from:owner.country_code,to:target,level,cost}),now);
          return id;
        });
        const networkId=create();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,existing?200:201,{ok:true,networkId,level,costGold:cost,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Opération de réseau impossible."});}
    });return;
  }

  if(req.method==="GET"&&url.pathname==="/api/population/status"){
    const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
    if(!owner)return json(res,401,{error:"Connexion requise."});
    const country=owner.country_code,now=Date.now();
    ensurePopulation(country,now);
    db.prepare("INSERT OR IGNORE INTO national_demographics(country_code,last_population_cycle_at,updated_at) VALUES(?,?,?)").run(country,now,now);
    const population=db.prepare("SELECT * FROM country_population WHERE country_code=?").get(country);
    const demographics=db.prepare("SELECT * FROM national_demographics WHERE country_code=?").get(country);
    const cities=db.prepare("SELECT c.id,c.name,c.population,c.prosperity,d.employed,d.unemployed,d.health,d.education FROM cities c LEFT JOIN city_demographics d ON d.city_id=c.id WHERE c.country_code=? ORDER BY c.population DESC").all(country);
    const migrations=db.prepare("SELECT migration_type,population,cause,created_at FROM population_migration_records WHERE country_code=? ORDER BY created_at DESC LIMIT 30").all(country);
    const investments=db.prepare("SELECT sector,amount,effect,created_at FROM social_investments WHERE country_code=? ORDER BY created_at DESC LIMIT 20").all(country);
    return json(res,200,{ok:true,countryCode:country,population,demographics,cities,migrations,investments});
  }
  if(req.method==="POST"&&url.pathname==="/api/population/action"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,401,{error:"Connexion requise."});
        const country=owner.country_code,now=Date.now(),action=input.action;
        ensurePopulation(country,now);
        db.prepare("INSERT OR IGNORE INTO national_demographics(country_code,last_population_cycle_at,updated_at) VALUES(?,?,?)").run(country,now,now);
        if(action==="set_migration_policy"){
          const policy=input.policy;
          if(!["open","balanced","restricted"].includes(policy))return json(res,400,{error:"Politique migratoire invalide."});
          db.prepare("UPDATE national_demographics SET migration_policy=?,updated_at=? WHERE country_code=?").run(policy,now,country);
        }else if(action==="invest"){
          const sector=input.sector,amount=Number(input.amount);
          if(!["health","education","housing","employment"].includes(sector)||!Number.isInteger(amount)||amount<100||amount>50000)return json(res,400,{error:"Investissement invalide (100 à 50 000 pièces)."});
          const finance=db.prepare("SELECT treasury FROM national_finance WHERE country_code=?").get(country);
          if(!finance||finance.treasury<amount)return json(res,409,{error:"Trésor public insuffisant."});
          const effect=Math.max(1,Math.min(15,Math.floor(amount/1000)));
          const tx=db.transaction(()=>{
            db.prepare("UPDATE national_finance SET treasury=treasury-?,updated_at=? WHERE country_code=? AND treasury>=?").run(amount,now,country,amount);
            const column={health:"health",education:"education",housing:"housing_quality",employment:"employment_rate"}[sector];
            db.prepare("UPDATE national_demographics SET "+column+"=MIN(100,"+column+"+?),updated_at=? WHERE country_code=?").run(effect,now,country);
            if(sector==="housing")db.prepare("UPDATE country_population SET housing_capacity=housing_capacity+? WHERE country_code=?").run(Math.max(100,amount),country);
            if(sector==="health")db.prepare("UPDATE country_population SET happiness=MIN(100,happiness+?) WHERE country_code=?").run(Math.max(1,Math.floor(effect/3)),country);
            if(sector==="employment")db.prepare("UPDATE national_finance SET unemployment=MAX(0,unemployment-?) WHERE country_code=?").run(effect,country);
            db.prepare("INSERT INTO social_investments(id,country_code,sector,amount,effect,created_at) VALUES(?,?,?,?,?,?)").run(crypto.randomUUID(),country,sector,amount,effect,now);
          });tx();
        }else if(action==="population_cycle"){
          const demo=db.prepare("SELECT * FROM national_demographics WHERE country_code=?").get(country);
          const pop=db.prepare("SELECT * FROM country_population WHERE country_code=?").get(country);
          if(now-demo.last_population_cycle_at<86400000)return json(res,409,{error:"Un cycle démographique ne peut être lancé qu'une fois toutes les 24 heures."});
          const capacity=pop.housing_capacity;
          const birthRate=Math.max(2,Math.round(4+demo.health/20+pop.happiness/25));
          const deathRate=Math.max(1,Math.round(5-demo.health/25));
          const births=Math.max(0,Math.floor(pop.population*birthRate/1000));
          const deaths=Math.max(0,Math.floor(pop.population*deathRate/1000));
          const housingPressure=pop.population>capacity?Math.min(100,Math.round((pop.population-capacity)/Math.max(1,capacity)*100)):0;
          const migrationFactor=demo.migration_policy==="open"?1.5:demo.migration_policy==="restricted"?0.35:0.8;
          const migration=Math.max(-Math.floor(pop.population*.01),Math.floor((demo.housing_quality+demo.employment_rate-100-housingPressure)*migrationFactor));
          const net= births-deaths+migration;
          const next=Math.max(0,pop.population+net);
          const tx=db.transaction(()=>{
            db.prepare("UPDATE country_population SET population=?,happiness=MAX(0,MIN(100,happiness+?)),last_tick_at=? WHERE country_code=?").run(next,housingPressure>25?-2:net>0?1:0,now,country);
            db.prepare("UPDATE national_demographics SET last_population_cycle_at=?,updated_at=? WHERE country_code=?").run(now,now,country);
            if(migration>0)db.prepare("INSERT INTO population_migration_records(id,country_code,migration_type,population,cause,created_at) VALUES(?,?, 'immigration',?,?,?)").run(crypto.randomUUID(),country,migration,"Attractivité économique et sociale",now);
            if(migration<0)db.prepare("INSERT INTO population_migration_records(id,country_code,migration_type,population,cause,created_at) VALUES(?,?, 'emigration',?,?,?)").run(crypto.randomUUID(),country,Math.abs(migration),"Conditions de vie et opportunités",now);
            db.prepare("UPDATE national_finance SET gdp=MAX(0,gdp+?),unemployment=MAX(0,MIN(100,unemployment+?)),updated_at=? WHERE country_code=?").run(Math.floor(net*2),demo.employment_rate<50?1:0,now,country);
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES('population.cycle',?,?)").run(JSON.stringify({countryCode:country,births,deaths,migration,netPopulationChange:net}),now);
          });tx();
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,200,{ok:true,births,deaths,migration,netPopulationChange:net,population:next,snapshot});
        }else return json(res,400,{error:"Action démographique inconnue."});
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,demographics:db.prepare("SELECT * FROM national_demographics WHERE country_code=?").get(country),population:db.prepare("SELECT * FROM country_population WHERE country_code=?").get(country),snapshot});
      }catch(error){return json(res,400,{error:error.message||"Opération démographique impossible."});}
    });return;
  }
  if(req.method==="GET"&&url.pathname==="/api/market/status"){
    const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
    if(!owner)return json(res,401,{error:"Connexion requise."});
    const now=Date.now();
    const defaults=[["food",2],["wood",3],["stone",4],["iron",8],["coal",6],["oil",12]];
    for(const [resource,price] of defaults)db.prepare("INSERT OR IGNORE INTO global_market_prices(resource,base_price,current_price,updated_at) VALUES(?,?,?,?)").run(resource,price,price,now);
    const prices=db.prepare("SELECT * FROM global_market_prices ORDER BY resource").all();
    const stock=db.prepare("SELECT food,wood,stone,iron,coal,oil,gold FROM country_economy WHERE country_code=?").get(owner.country_code)||null;
    const sanctions=db.prepare("SELECT issuer_country,target_country,resource,severity,expires_at FROM economic_sanctions WHERE status='active' AND expires_at>? AND (issuer_country=? OR target_country=?)").all(now,owner.country_code,owner.country_code);
    const history=db.prepare("SELECT resource,side,quantity,unit_price,total_gold,created_at FROM market_transactions WHERE country_code=? ORDER BY created_at DESC LIMIT 30").all(owner.country_code);
    return json(res,200,{ok:true,countryCode:owner.country_code,prices,stock,sanctions,history});
  }
  if(req.method==="POST"&&url.pathname==="/api/market/action"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,401,{error:"Connexion requise."});
        const country=owner.country_code,now=Date.now(),action=input.action;
        const resources=["food","wood","stone","iron","coal","oil"];
        if(action==="trade"){
          const resource=input.resource,side=input.side,quantity=Number(input.quantity);
          if(!resources.includes(resource)||!["buy","sell"].includes(side)||!Number.isInteger(quantity)||quantity<1||quantity>50000)return json(res,400,{error:"Ordre de marché invalide."});
          const defaults={food:2,wood:3,stone:4,iron:8,coal:6,oil:12};
          for(const [key,price] of Object.entries(defaults))db.prepare("INSERT OR IGNORE INTO global_market_prices(resource,base_price,current_price,updated_at) VALUES(?,?,?,?)").run(key,price,price,now);
          ensureEconomy(country,now);
          const market=db.prepare("SELECT * FROM global_market_prices WHERE resource=?").get(resource);
          const price=market.current_price,total=price*quantity,fee=Math.max(1,Math.ceil(total*0.02));
          const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(country);
          const tx=db.transaction(()=>{
            if(side==="buy"){
              const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(total+fee,country,total+fee);
              if(debit.changes!==1)throw new Error("Or insuffisant pour cet achat, frais compris.");
              db.prepare("UPDATE country_economy SET "+resource+"="+resource+"+? WHERE country_code=?").run(quantity,country);
            }else{
              const debit=db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=? AND "+resource+">=?").run(quantity,country,quantity);
              if(debit.changes!==1)throw new Error("Stock insuffisant pour cette vente.");
              db.prepare("UPDATE country_economy SET gold=gold+? WHERE country_code=?").run(Math.max(1,total-fee),country);
            }
            const globalStock=db.prepare("SELECT COALESCE(SUM("+resource+"),0) AS total FROM country_economy").get().total;
            const pressure=Math.max(-30,Math.min(50,Math.round((50000-globalStock)/2500)));
            const next=Math.max(1,Math.round(market.base_price*(100+pressure)/100));
            db.prepare("UPDATE global_market_prices SET current_price=?,updated_at=? WHERE resource=?").run(next,now,resource);
            db.prepare("INSERT INTO market_transactions(id,country_code,resource,side,quantity,unit_price,total_gold,created_at) VALUES(?,?,?,?,?,?,?,?)").run(crypto.randomUUID(),country,resource,side,quantity,price,side==="buy"?total+fee:Math.max(1,total-fee),now);
          });tx();
        }else if(action==="sanction"){
          const target=String(input.targetCountry||""),resource=input.resource||"all",severity=Number(input.severity)||1,duration=Math.max(1,Math.min(30,Number(input.durationDays)||7));
          const exists=db.prepare("SELECT 1 FROM ai_countries WHERE country_code=? UNION SELECT 1 FROM players WHERE country_code=? LIMIT 1").get(target,target);
          if(!exists||target===country||!["all",...resources].includes(resource)||!Number.isInteger(severity)||severity<1||severity>3)return json(res,400,{error:"Sanction économique invalide."});
          const finance=db.prepare("SELECT treasury FROM national_finance WHERE country_code=?").get(country);
          const cost=severity*250;
          if(!finance||finance.treasury<cost)return json(res,409,{error:"Trésor public insuffisant pour imposer cette sanction."});
          const tx=db.transaction(()=>{
            db.prepare("UPDATE national_finance SET treasury=treasury-?,updated_at=? WHERE country_code=?").run(cost,now,country);
            db.prepare("INSERT INTO economic_sanctions(id,issuer_country,target_country,resource,severity,status,created_at,expires_at) VALUES(?,?,?,?,?,'active',?,?) ON CONFLICT(issuer_country,target_country,resource,status) DO UPDATE SET severity=excluded.severity,created_at=excluded.created_at,expires_at=excluded.expires_at")
              .run(crypto.randomUUID(),country,target,resource,severity,now,now+duration*86400000);
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES('economic.sanction',?,?)").run(JSON.stringify({issuer:country,target,resource,severity,durationDays:duration}),now);
          });tx();
        }else if(action==="lift_sanction"){
          const id=String(input.sanctionId||"");
          const result=db.prepare("UPDATE economic_sanctions SET status='lifted' WHERE id=? AND issuer_country=? AND status='active'").run(id,country);
          if(result.changes!==1)return json(res,404,{error:"Sanction active introuvable ou non émise par votre pays."});
        }else return json(res,400,{error:"Action de marché inconnue."});
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,market:db.prepare("SELECT * FROM global_market_prices ORDER BY resource").all(),stock:db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(country),snapshot});
      }catch(error){return json(res,400,{error:error.message||"Opération de marché impossible."});}
    });return;
  }
  if(req.method==="GET"&&url.pathname==="/api/economy/global"){
    const now=Date.now();
    db.prepare("UPDATE global_economic_crises SET status='resolved' WHERE status='active' AND ends_at<=?").run(now);
    const prices=db.prepare("SELECT resource,current_price,base_price,updated_at FROM global_market_prices ORDER BY resource").all();
    const finance=db.prepare("SELECT COUNT(*) AS countries,COALESCE(SUM(gdp),0) AS totalGdp,ROUND(AVG(inflation)) AS averageInflation,ROUND(AVG(debt*100.0/CASE WHEN gdp>0 THEN gdp ELSE 1 END)) AS averageDebtRatio FROM national_finance").get();
    const crises=db.prepare("SELECT * FROM global_economic_crises WHERE status='active' ORDER BY severity DESC,started_at DESC").all();
    const currencies=db.prepare("SELECT c.country_code,c.currency_name,c.currency_code,c.central_bank_rate,c.foreign_reserves,f.inflation,f.gdp FROM national_currencies c JOIN national_finance f ON f.country_code=c.country_code ORDER BY f.gdp DESC LIMIT 50").all();
    return json(res,200,{ok:true,asOf:now,indicators:finance,prices,crises,currencies});
  }
  if(req.method==="GET"&&url.pathname==="/api/economy/currency"){
    const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
    if(!owner)return json(res,401,{error:"Connexion requise."});
    const country=owner.country_code,now=Date.now();
    db.prepare("INSERT OR IGNORE INTO national_finance(country_code,updated_at) VALUES(?,?)").run(country,now);
    db.prepare("INSERT OR IGNORE INTO national_currencies(country_code,currency_name,currency_code,updated_at) VALUES(?,?,?,?)").run(country,"Couronne "+country,country.slice(0,3).toUpperCase(),now);
    const currency=db.prepare("SELECT * FROM national_currencies WHERE country_code=?").get(country);
    const finance=db.prepare("SELECT inflation,gdp,debt,interest_rate FROM national_finance WHERE country_code=?").get(country);
    const debt=db.prepare("SELECT id,principal,outstanding,interest_rate,status,issued_at FROM external_sovereign_debt WHERE country_code=? ORDER BY issued_at DESC LIMIT 20").all(country);
    return json(res,200,{ok:true,countryCode:country,currency,finance,externalDebt:debt});
  }
  if(req.method==="POST"&&url.pathname==="/api/economy/monetary-policy"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,401,{error:"Connexion requise."});
        const country=owner.country_code,now=Date.now(),rate=Number(input.centralBankRate);
        if(!Number.isInteger(rate)||rate<0||rate>25)return json(res,400,{error:"Le taux directeur doit être compris entre 0 et 25 %."});
        const currencyName=String(input.currencyName||"").trim().slice(0,40),currencyCode=String(input.currencyCode||"").trim().toUpperCase();
        if(currencyName.length<2||!/^[A-Z]{3}$/.test(currencyCode))return json(res,400,{error:"Nom de monnaie et code de trois lettres requis."});
        const previous=db.prepare("SELECT currency_code FROM national_currencies WHERE country_code=?").get(country);
        const duplicate=db.prepare("SELECT country_code FROM national_currencies WHERE currency_code=? AND country_code<>?").get(currencyCode,country);
        if(duplicate)return json(res,409,{error:"Ce code monétaire est déjà utilisé."});
        db.transaction(()=>{
          db.prepare("INSERT INTO national_currencies(country_code,currency_name,currency_code,central_bank_rate,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(country_code) DO UPDATE SET currency_name=excluded.currency_name,currency_code=excluded.currency_code,central_bank_rate=excluded.central_bank_rate,updated_at=excluded.updated_at").run(country,currencyName,currencyCode,rate,now);
          db.prepare("INSERT OR IGNORE INTO national_finance(country_code,updated_at) VALUES(?,?)").run(country,now);
          const finance=db.prepare("SELECT inflation,interest_rate FROM national_finance WHERE country_code=?").get(country);
          const inflation=Math.max(0,Math.min(100,finance.inflation+Math.round((rate-finance.interest_rate)*0.35)));
          db.prepare("UPDATE national_finance SET interest_rate=?,inflation=?,updated_at=? WHERE country_code=?").run(Math.max(1,Math.min(20,rate||1)),inflation,now,country);
          db.prepare("INSERT INTO national_finance_ledger(id,country_code,entry_type,amount,description,created_at) VALUES(?,?, 'monetary_policy',0,?,?)").run(crypto.randomUUID(),country,"Banque centrale : taux directeur fixé à "+rate+" %"+(previous&&previous.currency_code!==currencyCode?" ; réforme monétaire":"") ,now);
        })();
        return json(res,200,{ok:true,currency:db.prepare("SELECT * FROM national_currencies WHERE country_code=?").get(country),finance:db.prepare("SELECT inflation,interest_rate FROM national_finance WHERE country_code=?").get(country)});
      }catch(error){return json(res,400,{error:error.message||"Politique monétaire impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/economy/exchange"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,401,{error:"Connexion requise."});
        const country=owner.country_code,now=Date.now(),side=input.side,amount=Number(input.amount);
        if(!["buy","sell"].includes(side)||!Number.isInteger(amount)||amount<10||amount>100000)return json(res,400,{error:"Opération de change invalide (10 à 100 000 unités)."});
        db.prepare("INSERT OR IGNORE INTO national_currencies(country_code,currency_name,currency_code,updated_at) VALUES(?,?,?,?)").run(country,"Couronne "+country,country.slice(0,3).toUpperCase(),now);
        db.prepare("INSERT OR IGNORE INTO national_finance(country_code,updated_at) VALUES(?,?)").run(country,now);
        ensureEconomy(country,now);
        const currency=db.prepare("SELECT * FROM national_currencies WHERE country_code=?").get(country);
        const finance=db.prepare("SELECT inflation FROM national_finance WHERE country_code=?").get(country);
        const rate=Math.max(0.25,Math.min(4,1+(currency.central_bank_rate-5)*0.018-(finance.inflation-3)*0.012));
        const fee=Math.max(1,Math.ceil(amount*0.02));
        if(side==="buy"){
          const cost=Math.ceil(amount/rate)+fee;
          const tx=db.transaction(()=>{
            const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(cost,country,cost);
            if(debit.changes!==1)throw new Error("Or insuffisant pour acheter des réserves de change.");
            db.prepare("UPDATE national_currencies SET foreign_reserves=foreign_reserves+?,updated_at=? WHERE country_code=?").run(amount,now,country);
          });
          tx();
          return json(res,200,{ok:true,side,foreignCurrencyUnits:amount,goldCost:cost,exchangeRate:rate,fee});
        }
        const proceeds=Math.max(0,Math.floor(amount*rate)-fee);
        const tx=db.transaction(()=>{
          const debit=db.prepare("UPDATE national_currencies SET foreign_reserves=foreign_reserves-?,updated_at=? WHERE country_code=? AND foreign_reserves>=?").run(amount,now,country,amount);
          if(debit.changes!==1)throw new Error("Réserves de change insuffisantes.");
          db.prepare("UPDATE country_economy SET gold=gold+? WHERE country_code=?").run(proceeds,country);
        });
        tx();
        return json(res,200,{ok:true,side,goldReceived:proceeds,exchangeRate:rate,fee});
      }catch(error){return json(res,400,{error:error.message||"Change impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/economy/external-debt"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,401,{error:"Connexion requise."});
        const country=owner.country_code,now=Date.now(),action=input.action,amount=Number(input.amount);
        db.prepare("INSERT OR IGNORE INTO national_finance(country_code,updated_at) VALUES(?,?)").run(country,now);
        db.prepare("INSERT OR IGNORE INTO national_currencies(country_code,currency_name,currency_code,updated_at) VALUES(?,?,?,?)").run(country,"Couronne "+country,country.slice(0,3).toUpperCase(),now);
        ensureEconomy(country,now);
        if(action==="borrow"){
          if(!Number.isInteger(amount)||amount<500||amount>100000)return json(res,400,{error:"Emprunt extérieur compris entre 500 et 100 000."});
          const finance=db.prepare("SELECT * FROM national_finance WHERE country_code=?").get(country);
          const externalDebt=db.prepare("SELECT COALESCE(SUM(outstanding),0) AS total FROM external_sovereign_debt WHERE country_code=? AND status='active'").get(country).total;
          if(externalDebt+amount>Math.max(20000,finance.gdp*3))return json(res,409,{error:"Le plafond de dette extérieure serait dépassé."});
          const crisis=db.prepare("SELECT MAX(severity) AS severity FROM global_economic_crises WHERE status='active'").get().severity||0;
          const interest=Math.min(25,Math.max(2,finance.interest_rate+Math.floor(externalDebt/Math.max(1,finance.gdp)*2)+crisis));
          const id=crypto.randomUUID();
          db.transaction(()=>{
            db.prepare("INSERT INTO external_sovereign_debt(id,country_code,principal,outstanding,interest_rate,issued_at) VALUES(?,?,?,?,?,?)").run(id,country,amount,amount,interest,now);
            db.prepare("UPDATE national_currencies SET foreign_reserves=foreign_reserves+?,updated_at=? WHERE country_code=?").run(amount,now,country);
          })();
          return json(res,201,{ok:true,loanId:id,principal:amount,interestRate:interest,externalDebt:externalDebt+amount});
        }
        if(action==="repay"){
          if(!Number.isInteger(amount)||amount<1)return json(res,400,{error:"Montant de remboursement invalide."});
          const loan=db.prepare("SELECT * FROM external_sovereign_debt WHERE id=? AND country_code=? AND status='active'").get(input.loanId,country);
          if(!loan)return json(res,404,{error:"Dette extérieure introuvable."});
          const paid=Math.min(amount,loan.outstanding),goldCost=paid;
          db.transaction(()=>{
            const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(goldCost,country,goldCost);
            if(debit.changes!==1)throw new Error("Or insuffisant pour rembourser la dette extérieure.");
            const remaining=loan.outstanding-paid;
            db.prepare("UPDATE external_sovereign_debt SET outstanding=?,status=?,repaid_at=? WHERE id=?").run(remaining,remaining===0?"repaid":"active",remaining===0?now:null,loan.id);
          })();
          return json(res,200,{ok:true,paid,remaining:loan.outstanding-paid});
        }
        return json(res,400,{error:"Action de dette extérieure inconnue."});
      }catch(error){return json(res,400,{error:error.message||"Opération de dette extérieure impossible."});}
    });return;
  }
  if(req.method==="GET"&&url.pathname==="/api/finance/status"){
    const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
    if(!owner)return json(res,401,{error:"Connexion requise."});
    const country=owner.country_code,now=Date.now();
    db.prepare("INSERT OR IGNORE INTO national_finance(country_code,updated_at) VALUES(?,?)").run(country,now);
    const finance=db.prepare("SELECT * FROM national_finance WHERE country_code=?").get(country);
    const loans=db.prepare("SELECT id,principal,outstanding,interest_rate,status,borrowed_at FROM national_loans WHERE country_code=? ORDER BY borrowed_at DESC LIMIT 20").all(country);
    const ledger=db.prepare("SELECT entry_type,amount,description,created_at FROM national_finance_ledger WHERE country_code=? ORDER BY created_at DESC LIMIT 30").all(country);
    const population=db.prepare("SELECT population,happiness FROM country_population WHERE country_code=?").get(country)||null;
    const economy=db.prepare("SELECT gold FROM country_economy WHERE country_code=?").get(country)||null;
    return json(res,200,{ok:true,countryCode:country,finance,population,economy,loans,ledger});
  }
  if(req.method==="POST"&&url.pathname==="/api/finance/action"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,401,{error:"Connexion requise."});
        const country=owner.country_code,now=Date.now(),action=input.action;
        db.prepare("INSERT OR IGNORE INTO national_finance(country_code,updated_at) VALUES(?,?)").run(country,now);
        ensureEconomy(country,now);
        const amount=Number(input.amount);
        if(action==="set_policy"){
          const tax=Number(input.taxRate),services=Number(input.publicServices),infra=Number(input.infrastructure),defense=Number(input.defenseBudget);
          if(![tax,services,infra,defense].every(Number.isInteger)||tax<0||tax>40||[services,infra,defense].some(v=>v<0||v>100)||services+infra+defense>200)return json(res,400,{error:"Paramètres budgétaires invalides (dépenses cumulées limitées à 200)."});
          db.prepare("UPDATE national_finance SET tax_rate=?,public_services=?,infrastructure=?,defense_budget=?,updated_at=? WHERE country_code=?").run(tax,services,infra,defense,now,country);
          db.prepare("INSERT INTO national_finance_ledger(id,country_code,entry_type,amount,description,created_at) VALUES(?,?, 'monetary_policy',0,?,?)").run(crypto.randomUUID(),country,"Révision de la fiscalité et des priorités budgétaires",now);
        }else if(action==="collect_taxes"){
          const finance=db.prepare("SELECT * FROM national_finance WHERE country_code=?").get(country);
          const pop=db.prepare("SELECT population FROM country_population WHERE country_code=?").get(country)?.population||2500;
          const baseRevenue=Math.max(10,Math.floor(pop*finance.tax_rate/100));
          const revenue=Math.max(1,Math.floor(baseRevenue*(1-Math.max(0,finance.inflation-5)/100)));
          db.prepare("UPDATE national_finance SET treasury=treasury+?,gdp=gdp+?,updated_at=? WHERE country_code=?").run(revenue,revenue*3,now,country);
          db.prepare("INSERT INTO national_finance_ledger(id,country_code,entry_type,amount,description,created_at) VALUES(?,?, 'tax_revenue',?,?,?)").run(crypto.randomUUID(),country,revenue,"Recettes fiscales nationales",now);
        }else if(action==="spend"){
          const category=input.category;
          if(!Number.isInteger(amount)||amount<1||amount>100000||!["public_services","infrastructure","defense"].includes(category))return json(res,400,{error:"Dépense ou catégorie invalide."});
          const finance=db.prepare("SELECT * FROM national_finance WHERE country_code=?").get(country);
          if(finance.treasury<amount)return json(res,409,{error:"Trésorerie insuffisante."});
          const column=category==="defense"?"defense_budget":category;
          const next=Math.min(100,finance[column]+Math.max(1,Math.floor(amount/100)));
          const tx=db.transaction(()=>{
            db.prepare("UPDATE national_finance SET treasury=treasury-?, "+column+"=?,updated_at=? WHERE country_code=? AND treasury>=?").run(amount,next,now,country,amount);
            db.prepare("INSERT INTO national_finance_ledger(id,country_code,entry_type,amount,description,created_at) VALUES(?,?, 'public_spending',?,?,?)").run(crypto.randomUUID(),country,amount,"Dépenses : "+category,now);
            if(category==="infrastructure")db.prepare("UPDATE national_finance SET gdp=gdp+? WHERE country_code=?").run(Math.floor(amount/2),country);
            if(category==="public_services")db.prepare("UPDATE country_population SET happiness=MIN(100,happiness+?) WHERE country_code=?").run(Math.max(1,Math.floor(amount/1000)),country);
          });tx();
        }else if(action==="borrow"){
          if(!Number.isInteger(amount)||amount<100||amount>50000)return json(res,400,{error:"Emprunt compris entre 100 et 50 000 pièces."});
          const finance=db.prepare("SELECT * FROM national_finance WHERE country_code=?").get(country);
          if(finance.debt+amount>Math.max(10000,finance.gdp*2))return json(res,409,{error:"Le plafond d'endettement national serait dépassé."});
          const id=crypto.randomUUID();
          const tx=db.transaction(()=>{
            db.prepare("INSERT INTO national_loans(id,country_code,principal,outstanding,interest_rate,borrowed_at) VALUES(?,?,?,?,?,?)").run(id,country,amount,amount,finance.interest_rate,now);
            db.prepare("UPDATE national_finance SET debt=debt+?,treasury=treasury+?,updated_at=? WHERE country_code=?").run(amount,amount,now,country);
            db.prepare("INSERT INTO national_finance_ledger(id,country_code,entry_type,amount,description,created_at) VALUES(?,?, 'borrowing',?,?,?)").run(crypto.randomUUID(),country,amount,"Emprunt auprès des marchés",now);
          });tx();
        }else if(action==="repay"){
          if(!Number.isInteger(amount)||amount<1)return json(res,400,{error:"Montant de remboursement invalide."});
          const finance=db.prepare("SELECT * FROM national_finance WHERE country_code=?").get(country);
          const loan=db.prepare("SELECT * FROM national_loans WHERE country_code=? AND status='active' ORDER BY borrowed_at LIMIT 1").get(country);
          if(!loan)return json(res,404,{error:"Aucun emprunt actif."});
          const payment=Math.min(amount,loan.outstanding);
          if(finance.treasury<payment)return json(res,409,{error:"Trésorerie insuffisante pour rembourser."});
          const tx=db.transaction(()=>{
            const remaining=loan.outstanding-payment;
            db.prepare("UPDATE national_loans SET outstanding=?,status=?,repaid_at=? WHERE id=?").run(remaining,remaining===0?"repaid":"active",remaining===0?now:null,loan.id);
            db.prepare("UPDATE national_finance SET debt=MAX(0,debt-?),treasury=treasury-?,updated_at=? WHERE country_code=?").run(payment,payment,now,country);
            db.prepare("INSERT INTO national_finance_ledger(id,country_code,entry_type,amount,description,created_at) VALUES(?,?, 'debt_repayment',?,?,?)").run(crypto.randomUUID(),country,payment,"Remboursement de dette",now);
          });tx();
        }else if(action==="set_interest_rate"){
          const rate=Number(input.interestRate);
          if(!Number.isInteger(rate)||rate<1||rate>20)return json(res,400,{error:"Taux directeur compris entre 1 et 20 %."});
          db.prepare("UPDATE national_finance SET interest_rate=?,inflation=MAX(0,MIN(100,inflation+?)),updated_at=? WHERE country_code=?").run(rate,rate<4?-2:rate>8?2:0,now,country);
          db.prepare("INSERT INTO national_finance_ledger(id,country_code,entry_type,amount,description,created_at) VALUES(?,?, 'monetary_policy',?,?,?)").run(crypto.randomUUID(),country,rate,"Modification du taux directeur de la banque centrale",now);
        }else return json(res,400,{error:"Action financière inconnue."});
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,finance:db.prepare("SELECT * FROM national_finance WHERE country_code=?").get(country),snapshot});
      }catch(error){return json(res,400,{error:error.message||"Opération financière impossible."});}
    });return;
  }
  if(req.method==="GET"&&url.pathname==="/api/elections/status"){
    const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
    if(!owner)return json(res,401,{error:"Connexion requise."});
    const country=owner.country_code;
    const parties=db.prepare("SELECT * FROM political_parties WHERE country_code=? ORDER BY support DESC,name").all(country);
    const elections=db.prepare("SELECT * FROM national_elections WHERE country_code=? ORDER BY created_at DESC LIMIT 10").all(country);
    const candidates=db.prepare("SELECT c.*,p.name AS party_name,p.ideology,p.support FROM election_candidates c JOIN political_parties p ON p.id=c.party_id WHERE c.country_code=? ORDER BY c.created_at").all(country);
    const results=db.prepare("SELECT r.*,c.name AS candidate_name,p.name AS party_name FROM national_election_results r JOIN election_candidates c ON c.id=r.candidate_id JOIN political_parties p ON p.id=r.party_id WHERE r.election_id IN (SELECT id FROM national_elections WHERE country_code=?) ORDER BY r.vote_share DESC").all(country);
    const votes=db.prepare("SELECT election_id,candidate_id,voted_at FROM national_election_votes WHERE voter_country=?").all(country);
    return json(res,200,{ok:true,countryCode:country,parties,elections,candidates,results,votes});
  }
  if(req.method==="POST"&&url.pathname==="/api/elections/action"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,401,{error:"Connexion requise."});
        const country=owner.country_code,action=input.action,now=Date.now();
        const active=db.prepare("SELECT * FROM national_elections WHERE country_code=? AND status IN ('campaign','voting') ORDER BY created_at DESC LIMIT 1").get(country);
        if(action==="create_party"){
          const name=String(input.name||"").trim().slice(0,60),ideology=input.ideology;
          if(name.length<3||!["liberal","conservative","social_democratic","green","nationalist","centrist"].includes(ideology))return json(res,400,{error:"Nom ou orientation politique invalide."});
          if(db.prepare("SELECT COUNT(*) AS n FROM political_parties WHERE country_code=?").get(country).n>=8)return json(res,409,{error:"Maximum de huit partis par pays."});
          const id=crypto.randomUUID();
          db.prepare("INSERT INTO political_parties(id,country_code,name,ideology,support,created_at) VALUES(?,?,?,?,10,?)").run(id,country,name,ideology,now);
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,201,{ok:true,partyId:id,snapshot});
        }
        if(action==="call_election"){
          if(active)return json(res,409,{error:"Une élection est déjà en cours."});
          const parties=db.prepare("SELECT COUNT(*) AS n FROM political_parties WHERE country_code=?").get(country).n;
          if(parties<2)return json(res,409,{error:"Créez au moins deux partis avant de convoquer une élection."});
          const id=crypto.randomUUID(),campaignEnds=now+3*86400000,votingEnds=now+5*86400000;
          db.prepare("INSERT INTO national_elections(id,country_code,status,campaign_ends_at,voting_ends_at,created_at) VALUES(?,?,'campaign',?,?,?)").run(id,country,campaignEnds,votingEnds,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('election.called',?,?)").run(JSON.stringify({countryCode:country,electionId:id,campaignEndsAt:campaignEnds,votingEndsAt:votingEnds}),now);
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,201,{ok:true,electionId:id,campaignEndsAt:campaignEnds,votingEndsAt:votingEnds,snapshot});
        }
        if(!active)return json(res,404,{error:"Aucune élection active."});
        if(action==="register_candidate"){
          if(active.status!=="campaign"||now>=active.campaign_ends_at)return json(res,409,{error:"La période de candidature est terminée."});
          const party=db.prepare("SELECT * FROM political_parties WHERE id=? AND country_code=?").get(String(input.partyId||""),country);
          const name=String(input.name||"").trim().slice(0,80),manifesto=String(input.manifesto||"").trim().slice(0,1000);
          if(!party||name.length<2)return json(res,400,{error:"Parti ou nom de candidat invalide."});
          if(db.prepare("SELECT 1 FROM election_candidates WHERE election_id=? AND party_id=?").get(active.id,party.id))return json(res,409,{error:"Ce parti a déjà un candidat."});
          const id=crypto.randomUUID();
          db.prepare("INSERT INTO election_candidates(id,election_id,party_id,country_code,name,manifesto,campaign_points,created_at) VALUES(?,?,?,?,?,?,0,?)").run(id,active.id,party.id,country,name,manifesto,now);
          return json(res,201,{ok:true,candidateId:id});
        }
        if(action==="campaign"){
          if(active.status!=="campaign"||now>=active.campaign_ends_at)return json(res,409,{error:"La campagne électorale est terminée."});
          const candidate=db.prepare("SELECT c.*,p.support FROM election_candidates c JOIN political_parties p ON p.id=c.party_id WHERE c.id=? AND c.election_id=? AND c.country_code=?").get(String(input.candidateId||""),active.id,country);
          if(!candidate)return json(res,404,{error:"Candidat introuvable."});
          const cost=150;ensureEconomy(country);
          const update=db.transaction(()=>{
            const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(cost,country,cost);
            if(debit.changes!==1)throw new Error("Or insuffisant pour financer la campagne.");
            db.prepare("UPDATE election_candidates SET campaign_points=campaign_points+5 WHERE id=?").run(candidate.id);
            db.prepare("UPDATE political_parties SET support=MIN(100,support+3) WHERE id=?").run(candidate.party_id);
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES('election.campaign',?,?)").run(JSON.stringify({countryCode:country,electionId:active.id,candidateId:candidate.id,costGold:cost}),now);
          });
          update();const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,200,{ok:true,costGold:cost,snapshot});
        }
        if(action==="vote"){
          if(now<active.campaign_ends_at)return json(res,409,{error:"Le scrutin n'a pas encore commencé."});
          if(now>=active.voting_ends_at)return json(res,409,{error:"Le scrutin est terminé."});
          const candidate=db.prepare("SELECT id FROM election_candidates WHERE id=? AND election_id=? AND country_code=?").get(String(input.candidateId||""),active.id,country);
          if(!candidate)return json(res,400,{error:"Candidat invalide."});
          if(db.prepare("SELECT 1 FROM national_election_votes WHERE election_id=? AND voter_country=?").get(active.id,country))return json(res,409,{error:"Votre pays a déjà enregistré son vote."});
          db.prepare("INSERT INTO national_election_votes(election_id,voter_country,candidate_id,voted_at) VALUES(?,?,?,?)").run(active.id,country,candidate.id,now);
          if(active.status==="campaign")db.prepare("UPDATE national_elections SET status='voting' WHERE id=?").run(active.id);
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,200,{ok:true,voted:true,snapshot});
        }
        if(action==="resolve"){
          if(now<active.voting_ends_at)return json(res,409,{error:"Le dépouillement n'est possible qu'à la clôture du scrutin."});
          const candidates=db.prepare("SELECT c.*,p.support,p.name AS party_name FROM election_candidates c JOIN political_parties p ON p.id=c.party_id WHERE c.election_id=? AND c.country_code=?").all(active.id,country);
          if(candidates.length<2)return json(res,409,{error:"Il faut au moins deux candidats pour valider l'élection."});
          const totalSupport=candidates.reduce((n,c)=>n+Math.max(1,c.support+c.campaign_points),0);
          const population=db.prepare("SELECT population FROM country_population WHERE country_code=?").get(country)?.population||1000;
          const electorate=Math.max(100,population);
          const results=candidates.map(c=>({candidate:c,share:(c.support+c.campaign_points)/totalSupport}));
          const winner=[...results].sort((a,b)=>b.share-a.share)[0];
          const turnout=Math.max(20,Math.min(95,Math.round(45+results.reduce((n,r)=>n+r.candidate.campaign_points,0)*0.4)));
          const resolve=db.transaction(()=>{
            for(const r of results){
              const votes=Math.round(electorate*turnout/100*r.share);
              db.prepare("INSERT INTO national_election_results(id,election_id,candidate_id,party_id,votes,vote_share,created_at) VALUES(?,?,?,?,?,?,?)")
                .run(crypto.randomUUID(),active.id,r.candidate.id,r.candidate.party_id,votes,r.share*100,now);
            }
            db.prepare("UPDATE national_elections SET status='finished',winner_candidate_id=?,winner_party_id=?,turnout=?,resolved_at=? WHERE id=?").run(winner.candidate.id,winner.candidate.party_id,turnout,now,active.id);
            db.prepare("UPDATE country_governments SET head_of_state=?,head_of_government=?,legitimacy=MIN(100,legitimacy+8),stability=MIN(100,stability+3),updated_at=? WHERE country_code=?").run(winner.candidate.name,winner.candidate.name,now,country);
            db.prepare("UPDATE national_society SET public_approval=MIN(100,public_approval+5),unrest=MAX(0,unrest-8),updated_at=? WHERE country_code=?").run(now,country);
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES('election.results',?,?)").run(JSON.stringify({countryCode:country,electionId:active.id,winner:winner.candidate.name,party:winner.candidate.party_name,turnout}),now);
          });
          resolve();const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,200,{ok:true,winner:winner.candidate.name,party:winner.candidate.party_name,turnout,results:results.map(r=>({candidate:r.candidate.name,party:r.candidate.party_name,voteShare:Number((r.share*100).toFixed(2))})),snapshot});
        }
        return json(res,400,{error:"Action électorale inconnue."});
      }catch(error){return json(res,400,{error:error.message||"Action électorale impossible."});}
    });return;
  }
  if(req.method==="GET"&&url.pathname==="/api/society/status"){
    const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
    if(!owner)return json(res,401,{error:"Connexion requise."});
    const country=owner.country_code;
    const government=db.prepare("SELECT government_type,legitimacy,stability,head_of_state,head_of_government FROM country_governments WHERE country_code=?").get(country)||null;
    const population=db.prepare("SELECT population,happiness FROM country_population WHERE country_code=?").get(country)||null;
    const society=db.prepare("SELECT * FROM national_society WHERE country_code=?").get(country);
    const demonstrations=db.prepare("SELECT id,cause,size,status,started_at,updated_at,resolved_at FROM public_demonstrations WHERE country_code=? ORDER BY started_at DESC LIMIT 50").all(country);
    const reforms=db.prepare("SELECT reform_type,approval_change,stability_change,gold_cost,enacted_at FROM national_reforms WHERE country_code=? ORDER BY enacted_at DESC LIMIT 50").all(country);
    return json(res,200,{ok:true,countryCode:country,government,population,society,demonstrations,reforms});
  }
  if(req.method==="POST"&&url.pathname==="/api/society/action"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,401,{error:"Connexion requise."});
        const country=owner.country_code,action=input.action,now=Date.now();
        const gov=db.prepare("SELECT legitimacy,stability FROM country_governments WHERE country_code=?").get(country);
        const pop=db.prepare("SELECT happiness FROM country_population WHERE country_code=?").get(country);
        if(!gov||!pop)return json(res,409,{error:"Les données politiques et démographiques du pays sont indisponibles."});
        db.prepare("INSERT OR IGNORE INTO national_society(country_code,public_approval,corruption,unrest,reform_momentum,updated_at) VALUES(?,?,25,10,0,?)").run(country,pop.happiness,now);
        const society=db.prepare("SELECT * FROM national_society WHERE country_code=?").get(country);
        if(action==="demonstrate"){
          const cause=["cost_of_living","corruption","political_freedom","labor","general"].includes(input.cause)?input.cause:"general";
          const active=db.prepare("SELECT COUNT(*) AS n FROM public_demonstrations WHERE country_code=? AND status='active'").get(country).n;
          if(active>=3)return json(res,409,{error:"Trois manifestations sont déjà actives dans le pays."});
          const id=crypto.randomUUID(),size=Math.max(1,Math.min(5,Math.round((100-society.public_approval+society.unrest)/25)));
          db.prepare("INSERT INTO public_demonstrations(id,country_code,cause,size,status,started_at,updated_at) VALUES(?,?,?,?,'active',?,?)").run(id,country,cause,size,now,now);
          db.prepare("UPDATE national_society SET unrest=MIN(100,unrest+?),updated_at=? WHERE country_code=?").run(5+size*3,now,country);
          db.prepare("UPDATE country_governments SET stability=MAX(0,stability-?),updated_at=? WHERE country_code=?").run(2+size,now,country);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('society.demonstration',?,?)").run(JSON.stringify({countryCode:country,demonstrationId:id,cause,size}),now);
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,201,{ok:true,demonstrationId:id,size,snapshot});
        }
        const actions=["anti_corruption","social_support","political_opening","labor_protection","dialogue","repression"];
        if(!actions.includes(action))return json(res,400,{error:"Action sociale ou politique inconnue."});
        const costByAction={anti_corruption:300,social_support:450,political_opening:250,labor_protection:350,dialogue:100,repression:180};
        const cost=costByAction[action];ensureEconomy(country);
        const result=db.transaction(()=>{
          const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(cost,country,cost);
          if(debit.changes!==1)throw new Error("Or insuffisant pour cette décision.");
          let approval=0,stability=0,unrest=0,corruption=0,approvalChange=0,stabilityChange=0;
          if(action==="anti_corruption"){
            corruption=-15;approval=8;stability=2;approvalChange=8;stabilityChange=2;
          }else if(action==="social_support"){
            approval=10;stability=3;unrest=-10;approvalChange=10;stabilityChange=3;
          }else if(action==="political_opening"){
            approval=7;stability=-2;unrest=-8;approvalChange=7;stabilityChange=-2;
          }else if(action==="labor_protection"){
            approval=8;stability=2;unrest=-7;approvalChange=8;stabilityChange=2;
          }else if(action==="dialogue"){
            approval=3;stability=2;unrest=-12;approvalChange=3;stabilityChange=2;
          }else{
            approval=-8;stability=-5;unrest=12;approvalChange=-8;stabilityChange=-5;
          }
          db.prepare("UPDATE national_society SET public_approval=MAX(0,MIN(100,public_approval+?)),corruption=MAX(0,MIN(100,corruption+?)),unrest=MAX(0,MIN(100,unrest+?)),reform_momentum=MIN(100,reform_momentum+?),updated_at=? WHERE country_code=?")
            .run(approval,corruption,unrest,action==="repression"?0:5,now,country);
          db.prepare("UPDATE country_governments SET legitimacy=MAX(0,MIN(100,legitimacy+?)),stability=MAX(0,MIN(100,stability+?)),updated_at=? WHERE country_code=?").run(approval,stability,now,country);
          db.prepare("UPDATE country_population SET happiness=MAX(0,MIN(100,happiness+?)) WHERE country_code=?").run(approval,country);
          if(action==="repression"){
            db.prepare("UPDATE public_demonstrations SET status='dispersed',updated_at=?,resolved_at=? WHERE country_code=? AND status='active'").run(now,now,country);
          }else if(action==="dialogue"||action==="social_support"||action==="political_opening"||action==="labor_protection"){
            db.prepare("UPDATE public_demonstrations SET status='addressed',updated_at=?,resolved_at=? WHERE country_code=? AND status='active'").run(now,now,country);
          }
          if(["anti_corruption","social_support","political_opening","labor_protection"].includes(action)){
            db.prepare("INSERT INTO national_reforms(id,country_code,reform_type,approval_change,stability_change,gold_cost,enacted_at) VALUES(?,?,?,?,?,?,?)")
              .run(crypto.randomUUID(),country,action,approvalChange,stabilityChange,cost,now);
          }
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('society.policy_decision',?,?)").run(JSON.stringify({countryCode:country,action,cost,approvalChange,stabilityChange}),now);
          return {action,costGold:cost,approvalChange,stabilityChange};
        });
        const outcome=result(),snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,...outcome,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Décision impossible."});}
    });return;
  }
  if(req.method==="GET"&&url.pathname==="/api/security/status"){
    const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
    if(!owner)return json(res,401,{error:"Connexion requise."});
    const service=db.prepare("SELECT * FROM national_security_services WHERE country_code=?").get(owner.country_code)||{country_code:owner.country_code,level:0,alert_level:0};
    const incidents=db.prepare("SELECT id,source_country,incident_type,status,created_at,resolved_at FROM security_incidents WHERE country_code=? ORDER BY created_at DESC LIMIT 100").all(owner.country_code);
    const investigations=db.prepare("SELECT id,incident_id,action,outcome,gold_cost,created_at FROM security_investigations WHERE country_code=? ORDER BY created_at DESC LIMIT 100").all(owner.country_code);
    return json(res,200,{ok:true,service,incidents,investigations});
  }
  if(req.method==="POST"&&url.pathname==="/api/security/service"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,401,{error:"Connexion requise."});
        const action=input.action||"upgrade",now=Date.now();
        const current=db.prepare("SELECT * FROM national_security_services WHERE country_code=?").get(owner.country_code)||{level:0,alert_level:0};
        if(action==="upgrade"){
          if(current.level>=3)return json(res,409,{error:"Service de sécurité au niveau maximal."});
          const level=current.level+1,cost=level*250;ensureEconomy(owner.country_code);
          const update=db.transaction(()=>{
            const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(cost,owner.country_code,cost);
            if(debit.changes!==1)throw new Error("Or insuffisant.");
            db.prepare("INSERT INTO national_security_services(country_code,level,alert_level,updated_at) VALUES(?,?,0,?) ON CONFLICT(country_code) DO UPDATE SET level=excluded.level,updated_at=excluded.updated_at").run(owner.country_code,level,now);
          });
          update();const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,200,{ok:true,level,costGold:cost,snapshot});
        }
        if(action==="alert"){
          const level=Math.max(0,Math.min(3,Number(input.level)||1));
          if(level<=current.alert_level||level>current.level)return json(res,400,{error:"Niveau d'alerte invalide pour ce service."});
          const cost=level*100;ensureEconomy(owner.country_code);
          const update=db.transaction(()=>{
            const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(cost,owner.country_code,cost);
            if(debit.changes!==1)throw new Error("Or insuffisant.");
            db.prepare("INSERT INTO national_security_services(country_code,level,alert_level,updated_at) VALUES(?,?,?,?) ON CONFLICT(country_code) DO UPDATE SET alert_level=excluded.alert_level,updated_at=excluded.updated_at").run(owner.country_code,Math.max(1,current.level),level,now);
          });
          update();const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,200,{ok:true,alertLevel:level,costGold:cost,snapshot});
        }
        return json(res,400,{error:"Action de sécurité inconnue."});
      }catch(error){return json(res,400,{error:error.message||"Sécurité nationale impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/security/investigate"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const incidentId=String(input.incidentId||""),action=input.action||"investigate";
        if(!owner||!["investigate","detain","dismantle"].includes(action))return json(res,400,{error:"Enquête invalide."});
        const incident=db.prepare("SELECT * FROM security_incidents WHERE id=? AND country_code=?").get(incidentId,owner.country_code);
        if(!incident)return json(res,404,{error:"Incident introuvable."});
        const service=db.prepare("SELECT * FROM national_security_services WHERE country_code=?").get(owner.country_code)||{level:0,alert_level:0};
        if(service.level<1)return json(res,403,{error:"Service national de sécurité niveau 1 requis."});
        if(action==="detain"&&service.level<2)return json(res,403,{error:"Niveau 2 requis pour arrêter les agents."});
        if(action==="dismantle"&&service.level<3)return json(res,403,{error:"Niveau 3 requis pour démanteler le réseau."});
        if(action!=="investigate"&&incident.status!=="investigated")return json(res,409,{error:"Enquête préalable requise."});
        if(action==="detain"&&incident.status==="agents_detained")return json(res,409,{error:"Agents déjà arrêtés."});
        if(action==="dismantle"&&incident.status==="network_dismantled")return json(res,409,{error:"Réseau déjà démantelé."});
        const cost=action==="investigate"?80:action==="detain"?140:220;ensureEconomy(owner.country_code);
        const result=db.transaction(()=>{
          const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(cost,owner.country_code,cost);
          if(debit.changes!==1)throw new Error("Or insuffisant.");
          let outcome="insufficient_evidence",status=incident.status;
          if(action==="investigate"){
            const chance=Math.min(95,45+service.level*12+service.alert_level*8);
            if(Math.random()*100<chance){outcome="network_identified";status="investigated";}
          }else if(action==="detain"){
            const network=db.prepare("SELECT id FROM intelligence_networks WHERE sending_country=? AND target_country=?").get(incident.source_country,owner.country_code);
            const captured=network?db.prepare("UPDATE intelligence_agents SET status='captured',updated_at=? WHERE network_id=? AND status='active'").run(Date.now(),network.id).changes:0;
            outcome=captured?"agents_detained":"agents_already_withdrawn";status="agents_detained";
          }else{
            const network=db.prepare("SELECT id FROM intelligence_networks WHERE sending_country=? AND target_country=?").get(incident.source_country,owner.country_code);
            if(network){
              db.prepare("UPDATE intelligence_networks SET exposure=100,updated_at=? WHERE id=?").run(Date.now(),network.id);
              db.prepare("UPDATE intelligence_agents SET status='captured',updated_at=? WHERE network_id=? AND status='active'").run(Date.now(),network.id);
            }
            outcome=network?"network_dismantled":"network_no_longer_active";status="network_dismantled";
          }
          db.prepare("UPDATE security_incidents SET status=?,resolved_at=? WHERE id=?").run(status,status==="uninvestigated"?null:Date.now(),incident.id);
          db.prepare("INSERT INTO security_investigations(id,incident_id,country_code,action,outcome,gold_cost,created_at) VALUES(?,?,?,?,?,?,?)").run(crypto.randomUUID(),incident.id,owner.country_code,action,outcome,cost,Date.now());
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('security.investigation',?,?)").run(JSON.stringify({countryCode:owner.country_code,incidentId:incident.id,action,outcome}),Date.now());
          return {outcome,status};
        });
        const data=result(),snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,...data,costGold:cost,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Enquête impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/intelligence/agent"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const target=String(input.targetCountry||""),role=input.role,action=input.action||"hire";
        if(!owner||!["operative","analyst"].includes(role))return json(res,400,{error:"Recrutement d'agent invalide."});
        const network=db.prepare("SELECT * FROM intelligence_networks WHERE sending_country=? AND target_country=?").get(owner.country_code,target);
        if(!network)return json(res,403,{error:"Un réseau doit exister dans ce pays avant d'y affecter un agent."});
        const now=Date.now();
        if(action==="dismiss"){
          const agent=db.prepare("SELECT * FROM intelligence_agents WHERE id=? AND country_code=? AND network_id=? AND status='active'").get(String(input.agentId||""),owner.country_code,network.id);
          if(!agent)return json(res,404,{error:"Agent actif introuvable."});
          db.prepare("UPDATE intelligence_agents SET status='dismissed',updated_at=? WHERE id=?").run(now,agent.id);
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,200,{ok:true,dismissed:true,snapshot});
        }
        if(action==="hire"){
          const active=db.prepare("SELECT COUNT(*) AS n FROM intelligence_agents WHERE network_id=? AND status='active'").get(network.id).n;
          if(active>=network.level*2)return json(res,409,{error:"Capacité maximale d'agents atteinte."});
          const cost=role==="operative"?220:180;ensureEconomy(owner.country_code);
          const create=db.transaction(()=>{
            const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(cost,owner.country_code,cost);
            if(debit.changes!==1)throw new Error("Or insuffisant pour recruter cet agent.");
            const id=crypto.randomUUID();
            db.prepare("INSERT INTO intelligence_agents(id,country_code,network_id,role,skill,status,hired_at,updated_at) VALUES(?,?,?,?,1,'active',?,?)").run(id,owner.country_code,network.id,role,now,now);
            return id;
          });
          const agentId=create(),snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,201,{ok:true,agentId,role,skill:1,costGold:cost,snapshot});
        }
        if(action==="train"){
          const agent=db.prepare("SELECT * FROM intelligence_agents WHERE id=? AND country_code=? AND network_id=? AND status='active'").get(String(input.agentId||""),owner.country_code,network.id);
          if(!agent||agent.skill>=3)return json(res,404,{error:"Agent introuvable ou niveau maximal atteint."});
          const skill=agent.skill+1,cost=skill*160;ensureEconomy(owner.country_code);
          const train=db.transaction(()=>{
            const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(cost,owner.country_code,cost);
            if(debit.changes!==1)throw new Error("Or insuffisant pour former cet agent.");
            db.prepare("UPDATE intelligence_agents SET skill=?,updated_at=? WHERE id=?").run(skill,now,agent.id);
          });
          train();const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,200,{ok:true,agentId:agent.id,skill,costGold:cost,snapshot});
        }
        return json(res,400,{error:"Action d'agent inconnue."});
      }catch(error){return json(res,400,{error:error.message||"Gestion de l'agent impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/intelligence/operation"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const type=input.operationType,target=String(input.targetCountry||"");
        if(!owner||!["reconnaissance","counterintelligence","sabotage","disinformation"].includes(type))return json(res,400,{error:"Opération de renseignement invalide."});
        const now=Date.now();
        if(type==="sabotage"||type==="disinformation"){
          const exists=db.prepare("SELECT 1 FROM ai_countries WHERE country_code=? UNION SELECT 1 FROM players WHERE country_code=? LIMIT 1").get(target,target);
          if(!exists||target===owner.country_code)return json(res,400,{error:"Pays cible invalide."});
          const network=db.prepare("SELECT * FROM intelligence_networks WHERE sending_country=? AND target_country=?").get(owner.country_code,target);
          if(!network)return json(res,403,{error:"Un réseau doit exister dans le pays cible."});
          const previous=db.prepare("SELECT created_at FROM covert_operations WHERE network_id=? AND operation_type=? ORDER BY created_at DESC LIMIT 1").get(network.id,type);
          if(previous&&now-previous.created_at<72*60*60*1000)return json(res,429,{error:"Cette opération est disponible une fois toutes les 72 heures."});
          const agents=db.prepare("SELECT role,skill FROM intelligence_agents WHERE network_id=? AND status='active'").all(network.id);
          const operative=agents.filter(a=>a.role==="operative").reduce((n,a)=>n+a.skill,0);
          const analyst=agents.filter(a=>a.role==="analyst").reduce((n,a)=>n+a.skill,0);
          if(operative<1)return json(res,403,{error:"Il faut au moins un agent opérationnel actif."});
          const defense=db.prepare("SELECT level FROM national_counterintelligence WHERE country_code=? AND expires_at>?").get(target,now);
          const cost=type==="sabotage"?350:260;ensureEconomy(owner.country_code);
          const chance=Math.max(10,Math.min(80,35+network.level*8+operative*5+analyst*2-(defense?.level||0)*14-network.exposure*.2));
          const detected=Math.random()*100>chance;
          const operation=db.transaction(()=>{
            const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(cost,owner.country_code,cost);
            if(debit.changes!==1)throw new Error("Or insuffisant pour financer l'opération.");
            const id=crypto.randomUUID();
            let effect={kind:"none"};
            if(!detected&&type==="sabotage"){
              const targetEconomy=db.prepare("SELECT gold FROM country_economy WHERE country_code=?").get(target);
              const loss=Math.max(0,Math.min(500,Math.floor((targetEconomy?.gold||0)*0.02)));
              if(loss>0)db.prepare("UPDATE country_economy SET gold=MAX(0,gold-?) WHERE country_code=?").run(loss,target);
              effect={kind:"economic_disruption",resource:"gold",loss};
            }else if(!detected&&type==="disinformation"){
              const embassy=db.prepare("SELECT id FROM diplomatic_embassies WHERE sending_country=? AND host_country=?").get(target,owner.country_code);
              if(embassy)db.prepare("UPDATE diplomatic_embassies SET influence=MAX(0,influence-12),updated_at=? WHERE id=?").run(now,embassy.id);
              effect={kind:"diplomatic_disinformation",influenceReduced:embassy?12:0};
            }
            db.prepare("INSERT INTO covert_operations(id,network_id,country_code,target_country,operation_type,status,gold_cost,effect_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
              .run(id,network.id,owner.country_code,target,type,detected?"detected":"successful",cost,JSON.stringify(effect),now);
            db.prepare("UPDATE intelligence_networks SET exposure=MIN(100,exposure+?),updated_at=? WHERE id=?").run(detected?30:15,now,network.id);
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)").run(detected?"intelligence.operation_detected":"intelligence.covert_operation",JSON.stringify({operationId:id,from:owner.country_code,to:target,operationType:type,detected,effect}),now);
            if(detected)db.prepare("INSERT INTO events(type,payload,created_at) VALUES('intelligence.agent_compromised',?,?)").run(JSON.stringify({countryCode:target,sourceCountry:owner.country_code,operationId:id}),now);
            if(detected)db.prepare("INSERT OR IGNORE INTO security_incidents(id,country_code,source_country,incident_type,source_operation_id,status,created_at) VALUES(?,?,?,?,?,'uninvestigated',?)").run(crypto.randomUUID(),target,owner.country_code,type,id,now);
            if(detected)db.prepare("INSERT OR IGNORE INTO security_incidents(id,country_code,source_country,incident_type,source_operation_id,status,created_at) VALUES(?,?,?,'espionage',?,'uninvestigated',?)").run(crypto.randomUUID(),target,owner.country_code,id,now);
            return {id,status:detected?"detected":"successful",successChance:chance,effect};
          });
          const result=operation(),snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,200,{ok:true,...result,snapshot});
        }
        if(type==="counterintelligence"){
          const level=Math.max(1,Math.min(3,Number(input.level)||1));
          const cost=level*140;ensureEconomy(owner.country_code);
          const action=db.transaction(()=>{
            const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(cost,owner.country_code,cost);
            if(debit.changes!==1)throw new Error("Or insuffisant pour financer le contre-espionnage.");
            db.prepare("INSERT INTO national_counterintelligence(country_code,level,expires_at,updated_at) VALUES(?,?,?,?) ON CONFLICT(country_code) DO UPDATE SET level=MAX(level,excluded.level),expires_at=excluded.expires_at,updated_at=excluded.updated_at")
              .run(owner.country_code,level,now+7*86400000,now);
            const id=crypto.randomUUID();
            db.prepare("INSERT INTO intelligence_operations(id,network_id,country_code,target_country,operation_type,status,gold_cost,created_at) VALUES(?,NULL,?,?,?,'successful',?,?)")
              .run(id,owner.country_code,owner.country_code,type,cost,now);
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES('intelligence.counterintelligence_activated',?,?)")
              .run(JSON.stringify({countryCode:owner.country_code,level,durationDays:7,costGold:cost}),now);
          });
          action();
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,200,{ok:true,level,durationDays:7,costGold:cost,snapshot});
        }
        const exists=db.prepare("SELECT 1 FROM ai_countries WHERE country_code=? UNION SELECT 1 FROM players WHERE country_code=? LIMIT 1").get(target,target);
        if(!exists||target===owner.country_code)return json(res,400,{error:"Pays cible invalide."});
        const network=db.prepare("SELECT * FROM intelligence_networks WHERE sending_country=? AND target_country=?").get(owner.country_code,target);
        if(!network)return json(res,403,{error:"Un réseau de renseignement doit être établi dans ce pays."});
        const previous=db.prepare("SELECT created_at FROM intelligence_operations WHERE network_id=? AND operation_type='reconnaissance' ORDER BY created_at DESC LIMIT 1").get(network.id);
        if(previous&&now-previous.created_at<24*60*60*1000)return json(res,429,{error:"Ce réseau doit attendre 24 heures avant une nouvelle reconnaissance."});
        const cost=100*network.level;ensureEconomy(owner.country_code);
        const targetDefense=db.prepare("SELECT level FROM national_counterintelligence WHERE country_code=? AND expires_at>?").get(target,now);
        const roll=Math.random()*100;
        const successChance=Math.max(15,Math.min(90,65+network.level*8-(targetDefense?.level||0)*15-network.exposure*.25));
        const detected=roll>successChance;
        const result=db.transaction(()=>{
          const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(cost,owner.country_code,cost);
          if(debit.changes!==1)throw new Error("Or insuffisant pour financer la reconnaissance.");
          const id=crypto.randomUUID(),status=detected?"detected":"successful";
          db.prepare("INSERT INTO intelligence_operations(id,network_id,country_code,target_country,operation_type,status,gold_cost,created_at) VALUES(?,?,?,?,?,?,?,?)").run(id,network.id,owner.country_code,target,type,status,cost,now);
          db.prepare("UPDATE intelligence_networks SET exposure=MIN(100,exposure+?),updated_at=? WHERE id=?").run(detected?25:8,now,network.id);
          if(!detected){
            const economy=db.prepare("SELECT food,wood,stone,gold,iron,coal,oil FROM country_economy WHERE country_code=?").get(target);
            const forces=db.prepare("SELECT unit_type,SUM(quantity) AS quantity FROM unit_groups WHERE country_code=? GROUP BY unit_type").all(target);
            const report={economy:Object.fromEntries(Object.entries(economy||{}).map(([key,value])=>[key,Math.floor(value/100)*100])),forces,generatedAt:now};
            db.prepare("INSERT INTO intelligence_reports(id,operation_id,source_country,target_country,report_type,report_data,created_at,expires_at) VALUES(?,?,?,?,'military_economic',?,?,?)")
              .run(crypto.randomUUID(),id,owner.country_code,target,JSON.stringify(report),now,now+7*86400000);
          }else{
            db.prepare("UPDATE intelligence_networks SET exposure=MIN(100,exposure+20) WHERE id=?").run(network.id);
          }
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)").run(detected?"intelligence.operation_detected":"intelligence.report_obtained",JSON.stringify({operationId:id,from:owner.country_code,to:target,successChance,detected,costGold:cost}),now);
          return {id,status,successChance};
        });
        const operation=result();
        const report=db.prepare("SELECT report_data,expires_at FROM intelligence_reports WHERE operation_id=? AND source_country=?").get(operation.id,owner.country_code);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,...operation,report:report?JSON.parse(report.report_data):null,reportExpiresAt:report?.expires_at||null,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Opération de renseignement impossible."});}
    });return;
  }
  if(req.method==="GET"&&url.pathname==="/api/world/powers"){
    const rows=db.prepare(`SELECT country_code FROM players UNION SELECT country_code FROM ai_countries UNION SELECT country_code FROM country_economy UNION SELECT country_code FROM country_population`).all();
    const powers=rows.map(({country_code})=>{
      const eco=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(country_code)||{};
      const pop=db.prepare("SELECT population FROM country_population WHERE country_code=?").get(country_code)?.population||0;
      const military=db.prepare("SELECT COALESCE(SUM(quantity),0) AS units FROM unit_groups WHERE country_code=?").get(country_code).units;
      const industry=db.prepare("SELECT COALESCE(electricity,0)+COALESCE(steel,0)*2+COALESCE(fuel,0)+COALESCE(machinery,0)*2 AS score FROM country_industry WHERE country_code=?").get(country_code)?.score||0;
      const tech=db.prepare("SELECT COALESCE(SUM(level),0) AS score FROM military_technologies WHERE country_code=?").get(country_code).score+
        db.prepare("SELECT COALESCE(SUM(level),0) AS score FROM scientific_research WHERE country_code=?").get(country_code).score;
      const emb=db.prepare("SELECT COALESCE(SUM(level*20+influence),0) AS score FROM diplomatic_embassies WHERE sending_country=?").get(country_code).score;
      const allies=db.prepare("SELECT COUNT(*) AS n FROM diplomacy WHERE status='active' AND relation='alliance' AND (from_country=? OR to_country=?)").get(country_code,country_code).n;
      const economyScore=Math.max(0,(eco.food||0)+(eco.wood||0)+(eco.stone||0)+(eco.gold||0)*2+(eco.iron||0)*2+(eco.coal||0)+(eco.oil||0)*2);
      const militaryScore=military*8+tech*18;
      const diplomaticScore=emb+allies*35+db.prepare("SELECT COUNT(*) AS n FROM organization_members WHERE country_code=?").get(country_code).n*25;
      const score=Math.round(Math.sqrt(Math.max(0,pop))*2+economyScore*.08+industry*.5+militaryScore+diplomaticScore);
      return {countryCode:country_code,population:pop,score,economyScore:Math.round(economyScore),militaryScore:Math.round(militaryScore),diplomaticScore:Math.round(diplomaticScore)};
    }).sort((a,b)=>b.score-a.score).map((item,index)=>({...item,rank:index+1,status:index<3?"Grande puissance mondiale":index<8?"Puissance régionale":"Puissance émergente"}));
    return json(res,200,{ok:true,powers});
  }
  if(req.method==="GET"&&url.pathname==="/api/diplomacy/summits"){
    const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
    if(!owner)return json(res,401,{error:"Connexion requise."});
    const now=Date.now();
    db.prepare("UPDATE world_summits SET status='completed' WHERE status IN ('open','active') AND ends_at<=?").run(now);
    const summits=db.prepare("SELECT s.*,COUNT(a.country_code) AS attendee_count,MAX(CASE WHEN a.country_code=? THEN 1 ELSE 0 END) AS joined FROM world_summits s LEFT JOIN world_summit_attendees a ON a.summit_id=s.id WHERE s.status IN ('open','active') OR s.host_country=? OR EXISTS(SELECT 1 FROM world_summit_attendees mine WHERE mine.summit_id=s.id AND mine.country_code=?) GROUP BY s.id ORDER BY s.starts_at LIMIT 100").all(owner.country_code,owner.country_code,owner.country_code);
    const crises=db.prepare("SELECT * FROM diplomatic_crises WHERE status='active' AND (initiator_country=? OR target_country=?) ORDER BY created_at DESC").all(owner.country_code,owner.country_code);
    return json(res,200,{ok:true,summits,crises});
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/summit"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const title=String(input.title||"").trim().slice(0,100),agenda=String(input.agenda||"").trim().slice(0,1000);
        const startsAt=Number(input.startsAt||Date.now()+60*60*1000),duration=Number(input.durationHours||24);
        if(!owner||title.length<5||agenda.length<10||!Number.isFinite(startsAt)||startsAt<Date.now()||!Number.isInteger(duration)||duration<1||duration>168)return json(res,400,{error:"Sommet invalide : titre, ordre du jour et dates requis."});
        const now=Date.now(),id=crypto.randomUUID();
        db.transaction(()=>{
          db.prepare("INSERT INTO world_summits(id,host_country,title,agenda,status,starts_at,ends_at,created_at) VALUES(?,?,?,?,'open',?,?,?)").run(id,owner.country_code,title,agenda,startsAt,startsAt+duration*3600000,now);
          db.prepare("INSERT INTO world_summit_attendees(summit_id,country_code,joined_at) VALUES(?,?,?)").run(id,owner.country_code,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.world_summit_created',?,?)").run(JSON.stringify({summitId:id,host:owner.country_code,title}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,summitId:id,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Création du sommet impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/summit/join"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const summit=db.prepare("SELECT * FROM world_summits WHERE id=? AND status='open' AND starts_at>? AND ends_at>?").get(input.summitId,Date.now()-1,Date.now());
        if(!owner||!summit)return json(res,404,{error:"Sommet indisponible ou connexion requise."});
        db.prepare("INSERT OR IGNORE INTO world_summit_attendees(summit_id,country_code,joined_at) VALUES(?,?,?)").run(summit.id,owner.country_code,Date.now());
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,summitId:summit.id,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Inscription au sommet impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/crisis"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const target=String(input.targetCountry||""),subject=String(input.subject||"").trim().slice(0,180),severity=Number(input.severity||1);
        const exists=db.prepare("SELECT 1 FROM ai_countries WHERE country_code=? UNION SELECT 1 FROM players WHERE country_code=? LIMIT 1").get(target,target);
        if(!owner||!exists||target===owner.country_code||subject.length<8||![1,2,3].includes(severity))return json(res,400,{error:"Crise diplomatique invalide."});
        const active=db.prepare("SELECT COUNT(*) AS n FROM diplomatic_crises WHERE status='active' AND (initiator_country=? OR target_country=?)").get(owner.country_code,owner.country_code).n;
        if(active>=3)return json(res,409,{error:"Votre pays est déjà impliqué dans trois crises actives."});
        const goldCost=severity*150;ensureEconomy(owner.country_code);
        const id=crypto.randomUUID(),now=Date.now();
        const result=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(goldCost,owner.country_code,goldCost);
        if(result.changes!==1)return json(res,409,{error:"Or insuffisant pour soutenir cette initiative diplomatique.",requiredGold:goldCost});
        db.prepare("INSERT INTO diplomatic_crises(id,initiator_country,target_country,subject,severity,status,created_at) VALUES(?,?,?,?,?,'active',?)").run(id,owner.country_code,target,subject,severity,now);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.crisis_opened',?,?)").run(JSON.stringify({crisisId:id,from:owner.country_code,to:target,severity}),now);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,crisisId:id,goldCost,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Ouverture de crise impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/crisis/respond"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const crisis=db.prepare("SELECT * FROM diplomatic_crises WHERE id=? AND status='active'").get(input.crisisId);
        if(!owner||!crisis||crisis.target_country!==owner.country_code)return json(res,403,{error:"Crise introuvable ou accès refusé."});
        if(!["deescalate","escalate"].includes(input.decision))return json(res,400,{error:"Décision attendue : deescalate ou escalate."});
        const now=Date.now(),status=input.decision==="deescalate"?"deescalated":"escalated";
        db.prepare("UPDATE diplomatic_crises SET status=?,resolved_at=? WHERE id=? AND status='active'").run(status,now,crisis.id);
        if(status==="escalated"){
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.crisis_escalated',?,?)").run(JSON.stringify({crisisId:crisis.id,from:crisis.initiator_country,to:crisis.target_country,severity:Math.min(3,crisis.severity+1)}),now);
        }else{
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.crisis_deescalated',?,?)").run(JSON.stringify({crisisId:crisis.id,by:owner.country_code}),now);
        }
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,status,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Réponse à la crise impossible."});}
    });return;
  }
  if(req.method==="GET"&&url.pathname==="/api/world/blocs"){
    const blocs=db.prepare("SELECT b.*,o.name,o.founder_country,(SELECT COUNT(*) FROM organization_members m WHERE m.organization_id=b.organization_id) AS members FROM geopolitical_blocs b JOIN international_organizations o ON o.id=b.organization_id ORDER BY members DESC,b.created_at").all();
    return json(res,200,{ok:true,blocs});
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/bloc"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const organization=db.prepare("SELECT * FROM international_organizations WHERE id=?").get(input.organizationId);
        const doctrine=input.doctrine,statement=String(input.publicStatement||"").trim().slice(0,500);
        if(!owner||!organization||organization.founder_country!==owner.country_code||!["economic","defensive","cultural","non_aligned","strategic"].includes(doctrine))return json(res,403,{error:"Seul le fondateur peut définir la doctrine du bloc."});
        const now=Date.now();
        db.prepare("INSERT INTO geopolitical_blocs(organization_id,doctrine,public_statement,created_at,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(organization_id) DO UPDATE SET doctrine=excluded.doctrine,public_statement=excluded.public_statement,updated_at=excluded.updated_at").run(organization.id,doctrine,statement,now,now);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.bloc_updated',?,?)").run(JSON.stringify({organizationId:organization.id,doctrine}),now);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,organizationId:organization.id,doctrine,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Mise à jour du bloc impossible."});}
    });return;
  }
  if(req.method==="GET"&&url.pathname==="/api/diplomacy/secret"){
    const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
    if(!owner)return json(res,401,{error:"Connexion requise."});
    const country=owner.country_code,now=Date.now();
    db.prepare("UPDATE secret_diplomatic_proposals SET status='expired' WHERE status='pending' AND expires_at<=? AND (proposer_country=? OR recipient_country=?)").run(now,country,country);
    const proposals=db.prepare("SELECT * FROM secret_diplomatic_proposals WHERE proposer_country=? OR recipient_country=? ORDER BY created_at DESC LIMIT 100").all(country,country);
    return json(res,200,{ok:true,proposals});
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/secret/propose"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const target=String(input.targetCountry||""),type=input.agreementType,terms=String(input.terms||"").trim().slice(0,1000);
        const exists=db.prepare("SELECT 1 FROM ai_countries WHERE country_code=? UNION SELECT 1 FROM players WHERE country_code=? LIMIT 1").get(target,target);
        if(!owner||!exists||target===owner.country_code||!["non_aggression","strategic_partnership","mediation"].includes(type)||terms.length<10)return json(res,400,{error:"Proposition diplomatique confidentielle invalide."});
        const war=db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?))").get(owner.country_code,target,target,owner.country_code);
        if(type==="strategic_partnership"&&war)return json(res,409,{error:"Un partenariat stratégique exige la fin du conflit."});
        const embassy=db.prepare("SELECT 1 FROM diplomatic_embassies WHERE sending_country=? AND host_country=?").get(owner.country_code,target);
        if(!embassy)return json(res,403,{error:"Une ambassade est nécessaire pour ouvrir un canal diplomatique confidentiel."});
        const id=crypto.randomUUID(),now=Date.now();
        db.prepare("INSERT INTO secret_diplomatic_proposals(id,proposer_country,recipient_country,agreement_type,terms,status,created_at,expires_at) VALUES(?,?,?,?,?,'pending',?,?)").run(id,owner.country_code,target,type,terms,now,now+7*86400000);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.secret_proposal_sent',?,?)").run(JSON.stringify({proposalId:id,from:owner.country_code,to:target,type}),now);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,proposalId:id,expiresAt:now+7*86400000,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Envoi de la proposition impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/secret/resolve"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(typeof input.accept!=="boolean")return json(res,400,{error:"Décision invalide."});
        const proposal=db.prepare("SELECT * FROM secret_diplomatic_proposals WHERE id=? AND status='pending'").get(input.proposalId);
        if(!owner||!proposal||proposal.recipient_country!==owner.country_code)return json(res,403,{error:"Proposition introuvable ou accès refusé."});
        const now=Date.now();
        db.transaction(()=>{
          db.prepare("UPDATE secret_diplomatic_proposals SET status=?,resolved_at=? WHERE id=? AND status='pending'").run(input.accept?"accepted":"rejected",now,proposal.id);
          if(input.accept&&proposal.agreement_type==="non_aggression"){
            db.prepare("UPDATE diplomacy SET status='ended' WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?))").run(proposal.proposer_country,proposal.recipient_country,proposal.recipient_country,proposal.proposer_country);
            db.prepare("INSERT INTO diplomacy(id,from_country,to_country,relation,status,created_at,expires_at) VALUES(?,?,?,'non_aggression','active',?,?)").run(crypto.randomUUID(),proposal.proposer_country,proposal.recipient_country,now,now+90*86400000);
          }
          if(input.accept&&proposal.agreement_type==="strategic_partnership"){
            db.prepare("INSERT INTO diplomacy(id,from_country,to_country,relation,status,created_at,expires_at) VALUES(?,?,?,'alliance','active',?,?)").run(crypto.randomUUID(),proposal.proposer_country,proposal.recipient_country,now,now+90*86400000);
          }
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)").run(input.accept?"diplomacy.secret_proposal_accepted":"diplomacy.secret_proposal_rejected",JSON.stringify({proposalId:proposal.id,by:owner.country_code,type:proposal.agreement_type}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,accepted:input.accept,agreementType:proposal.agreement_type,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Décision diplomatique impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/cultural-influence"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const target=String(input.targetCountry||""),campaign=String(input.campaign||"").trim().slice(0,120);
        const embassy=db.prepare("SELECT * FROM diplomatic_embassies WHERE sending_country=? AND host_country=?").get(owner?.country_code||"",target);
        if(!owner||!embassy||campaign.length<5)return json(res,400,{error:"Campagne culturelle invalide : une ambassade et un nom de campagne sont requis."});
        const war=db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?))").get(owner.country_code,target,target,owner.country_code);
        if(war)return json(res,409,{error:"L'influence culturelle est suspendue entre pays en guerre."});
        const previous=db.prepare("SELECT created_at FROM diplomatic_missions WHERE embassy_id=? AND mission_type='cultural' ORDER BY created_at DESC LIMIT 1").get(embassy.id);
        const now=Date.now();
        if(previous&&now-previous.created_at<48*3600000)return json(res,429,{error:"Une campagne culturelle par ambassade est possible toutes les 48 heures."});
        const cost=180;
        ensureEconomy(owner.country_code);
        const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(cost,owner.country_code,cost);
        if(debit.changes!==1)return json(res,409,{error:"Or insuffisant pour financer la campagne culturelle.",requiredGold:cost});
        const education=db.prepare("SELECT education FROM national_demographics WHERE country_code=?").get(owner.country_code)?.education||40;
        const gained=Math.min(30,8+Math.floor(education/15)+embassy.level*2);
        db.prepare("UPDATE diplomatic_embassies SET influence=MIN(100,influence+?),updated_at=? WHERE id=?").run(gained,now,embassy.id);
        db.prepare("INSERT INTO diplomatic_missions(id,embassy_id,mission_type,influence_gained,gold_cost,created_at) VALUES(?,?,'cultural',?,?,?)").run(crypto.randomUUID(),embassy.id,gained,cost,now);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.cultural_campaign',?,?)").run(JSON.stringify({from:owner.country_code,to:target,campaign,influenceGained:gained}),now);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,campaign,influenceGained:gained,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Campagne culturelle impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/embassy"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const target=String(input.targetCountry||"");
        const targetExists=db.prepare("SELECT 1 FROM ai_countries WHERE country_code=? UNION SELECT 1 FROM players WHERE country_code=? LIMIT 1").get(target,target);
        if(!owner||!targetExists||target===owner.country_code)return json(res,400,{error:"Pays hôte invalide ou connexion requise."});
        const atWar=db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) LIMIT 1").get(owner.country_code,target,target,owner.country_code);
        if(atWar)return json(res,409,{error:"Impossible d'ouvrir une ambassade pendant une guerre."});
        const existing=db.prepare("SELECT * FROM diplomatic_embassies WHERE sending_country=? AND host_country=?").get(owner.country_code,target);
        const action=input.action||"establish";
        if(!["establish","upgrade","close"].includes(action))return json(res,400,{error:"Action diplomatique inconnue."});
        if(action==="close"){
          if(!existing)return json(res,404,{error:"Aucune ambassade à fermer."});
          db.prepare("DELETE FROM diplomatic_embassies WHERE id=?").run(existing.id);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.embassy_closed',?,?)").run(JSON.stringify({from:owner.country_code,to:target}),Date.now());
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,200,{ok:true,closed:true,snapshot});
        }
        if(action==="establish"&&existing)return json(res,409,{error:"Une ambassade existe déjà. Utilisez upgrade pour l'améliorer."});
        if(action==="upgrade"&&!existing)return json(res,404,{error:"Aucune ambassade à améliorer."});
        if(action==="upgrade"&&existing.level>=3)return json(res,409,{error:"L'ambassade a déjà atteint le niveau maximal."});
        const nextLevel=action==="establish"?1:existing.level+1;
        const cost=nextLevel*120;
        ensureEconomy(owner.country_code);
        const economy=db.prepare("SELECT gold FROM country_economy WHERE country_code=?").get(owner.country_code);
        if(economy.gold<cost)return json(res,409,{error:"Or insuffisant pour financer cette ambassade.",requiredGold:cost});
        const now=Date.now(),id=existing?.id||crypto.randomUUID();
        db.transaction(()=>{
          const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(cost,owner.country_code,cost);
          if(debit.changes!==1)throw new Error("Or insuffisant.");
          if(existing)db.prepare("UPDATE diplomatic_embassies SET level=?,updated_at=? WHERE id=?").run(nextLevel,now,id);
          else db.prepare("INSERT INTO diplomatic_embassies(id,sending_country,host_country,level,influence,established_at,updated_at) VALUES(?,?,?,1,0,?,?)").run(id,owner.country_code,target,now,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)").run(existing?"diplomacy.embassy_upgraded":"diplomacy.embassy_established",JSON.stringify({embassyId:id,from:owner.country_code,to:target,level:nextLevel,costGold:cost}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,existing?200:201,{ok:true,embassyId:id,level:nextLevel,costGold:cost,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Opération d'ambassade impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/mission"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const target=String(input.targetCountry||"");
        const type=input.missionType||"trade";
        const gains={trade:12,cultural:10,mediation:16};
        if(!owner||!Object.hasOwn(gains,type)||target===owner.country_code)return json(res,400,{error:"Mission diplomatique invalide."});
        const embassy=db.prepare("SELECT * FROM diplomatic_embassies WHERE sending_country=? AND host_country=?").get(owner.country_code,target);
        if(!embassy)return json(res,403,{error:"Une ambassade doit être établie avant d'envoyer une mission."});
        const atWar=db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) LIMIT 1").get(owner.country_code,target,target,owner.country_code);
        if(atWar)return json(res,409,{error:"Les missions diplomatiques sont suspendues entre pays en guerre."});
        const now=Date.now();
        const cooldown= db.prepare("SELECT created_at FROM diplomatic_missions WHERE embassy_id=? ORDER BY created_at DESC LIMIT 1").get(embassy.id);
        if(cooldown&&now-cooldown.created_at<24*60*60*1000)return json(res,429,{error:"Cette ambassade doit attendre 24 heures avant une nouvelle mission."});
        const goldCost=50*embassy.level;
        ensureEconomy(owner.country_code);
        const mission=db.transaction(()=>{
          const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(goldCost,owner.country_code,goldCost);
          if(debit.changes!==1)throw new Error("Or insuffisant pour financer la mission.");
          const influenceGained=Math.min(gains[type]*embassy.level,100-embassy.influence);
          db.prepare("UPDATE diplomatic_embassies SET influence=MIN(100,influence+?),updated_at=? WHERE id=?").run(influenceGained,now,embassy.id);
          const id=crypto.randomUUID();
          db.prepare("INSERT INTO diplomatic_missions(id,embassy_id,mission_type,influence_gained,gold_cost,created_at) VALUES(?,?,?,?,?,?)").run(id,embassy.id,type,influenceGained,goldCost,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.mission_completed',?,?)").run(JSON.stringify({missionId:id,embassyId:embassy.id,from:owner.country_code,to:target,type,influenceGained,goldCost}),now);
          return {id,influenceGained};
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,missionId:mission.id,influenceGained:mission.influenceGained,influence:Math.min(100,embassy.influence+mission.influenceGained),snapshot});
      }catch(error){return json(res,400,{error:error.message||"Mission diplomatique impossible."});}
    });return;
  }
  if (req.method === "POST" && url.pathname === "/api/diplomacy") {
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const target=String(input.targetCountry||"");
        const allowed=["alliance","non_aggression","war","peace"];
        if(!owner||!countries.some(c=>c.code===target)||owner.country_code===target||!allowed.includes(input.relation))
          return json(res,400,{error:"Demande diplomatique invalide"});
        const ai=db.prepare("SELECT country_code FROM ai_countries WHERE country_code=?").get(target);
        const targetPlayer=db.prepare("SELECT player_id FROM players WHERE country_code=?").get(target);
        if(!ai&&!targetPlayer)return json(res,409,{error:"Ce pays n'est actuellement contrôlé par aucun joueur ni aucune IA"});
        const id=crypto.randomUUID(),createdAt=Date.now();
        if(targetPlayer){
          db.prepare("INSERT INTO diplomacy(id,from_country,to_country,relation,status,created_at) VALUES(?,?,?,?, 'pending',?)")
            .run(id,owner.country_code,target,input.relation,createdAt);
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
        const embassyInfluence=db.prepare("SELECT influence,level FROM diplomatic_embassies WHERE sending_country=? AND host_country=?").get(owner.country_code,target);
        const influence=embassyInfluence?.influence||0;
        const accepted=input.relation==="war"||input.relation==="peace"||(
          input.relation==="non_aggression"&&!atWarWithSender&&(personality!=="military"||influence>=10)
        )||(
          input.relation==="alliance"&&!atWarWithSender&&(personality!=="military"||sharedEnemy||influence>=25)
        );
        if(!accepted){
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.ai_rejected',?,?)")
            .run(JSON.stringify({id,from:owner.country_code,to:target,relation:input.relation,personality,influence}),createdAt);
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,409,{error:"Le gouvernement de "+target+" a refusé cette proposition diplomatique.",rejected:true,snapshot});
        }
        db.prepare("UPDATE diplomacy SET status='ended' WHERE status='active' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?))")
          .run(owner.country_code,target,target,owner.country_code);
        db.prepare("INSERT INTO diplomacy(id,from_country,to_country,relation,status,created_at) VALUES(?,?,?,?, 'active',?)")
          .run(id,owner.country_code,target,input.relation,createdAt);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.ai_accepted',?,?)")
          .run(JSON.stringify({id,from:owner.country_code,to:target,relation:input.relation,personality,influence}),createdAt);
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
        const resolve=db.transaction(()=>{
          const pending=db.prepare("SELECT id FROM diplomacy WHERE id=? AND status='pending'").get(proposal.id);
          if(!pending)return false;
          if(input.accept===true){
            db.prepare("UPDATE diplomacy SET status='ended' WHERE status='active' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?))")
              .run(proposal.from_country,proposal.to_country,proposal.to_country,proposal.from_country);
            if(proposal.relation==="war"){
              const allies=db.prepare("SELECT DISTINCT m.country_code FROM organization_defense_pacts p JOIN organization_members own ON own.organization_id=p.organization_id JOIN organization_members m ON m.organization_id=p.organization_id WHERE p.status='active' AND own.country_code=? AND m.country_code<>?").all(proposal.to_country,proposal.to_country);
              for(const ally of allies){
                const alreadyAtWar=db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) LIMIT 1").get(ally.country_code,proposal.from_country,proposal.from_country,ally.country_code);
                if(alreadyAtWar)continue;
                db.prepare("INSERT INTO diplomacy(id,from_country,to_country,relation,status,created_at) VALUES(?,?,?,'war','active',?)").run(crypto.randomUUID(),ally.country_code,proposal.from_country,Date.now());
                db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.collective_defense_activated',?,?)").run(JSON.stringify({organizationMember:ally.country_code,protectedCountry:proposal.to_country,attacker:proposal.from_country}),Date.now());
              }
            }
            db.prepare("UPDATE diplomacy SET status='active',resolved_at=? WHERE id=? AND status='pending'").run(Date.now(),proposal.id);
          }else{
            db.prepare("UPDATE diplomacy SET status='rejected',resolved_at=? WHERE id=? AND status='pending'").run(Date.now(),proposal.id);
          }
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)")
            .run(input.accept===true?"diplomacy.accepted":"diplomacy.rejected",JSON.stringify({id:proposal.id,from:proposal.from_country,to:proposal.to_country,relation:proposal.relation}),Date.now());
          return true;
        });
        if(!resolve())return json(res,409,{error:"Cette proposition a déjà été traitée"});
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,accepted:input.accept,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });return;
  }

  if(req.method==="POST"&&url.pathname==="/api/diplomacy/organization"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const name=String(input.name||"").trim().slice(0,60);
        if(!owner||name.length<3)return json(res,400,{error:"Nom d'organisation invalide ou connexion requise."});
        const now=Date.now(),id=crypto.randomUUID();
        db.transaction(()=>{
          db.prepare("INSERT INTO international_organizations(id,name,founder_country,created_at) VALUES(?,?,?,?)").run(id,name,owner.country_code,now);
          db.prepare("INSERT INTO organization_members(organization_id,country_code,joined_at) VALUES(?,?,?)").run(id,owner.country_code,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.organization_founded',?,?)").run(JSON.stringify({organizationId:id,name,founder:owner.country_code}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,organizationId:id,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Impossible de créer l'organisation."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/organization/resolution/propose"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const organization=db.prepare("SELECT o.* FROM international_organizations o JOIN organization_members m ON m.organization_id=o.id WHERE o.id=? AND m.country_code=?").get(input.organizationId,owner?.country_code||"");
        const title=String(input.title||"").trim().slice(0,100);
        const description=String(input.description||"").trim().slice(0,1000);
        const type=input.resolutionType;
        const target=String(input.targetCountry||"");
        if(!owner||!organization||title.length<5||!["statement","sanctions","defense_pact"].includes(type))
          return json(res,400,{error:"Proposition invalide : membre, titre et type de résolution requis."});
        if(type==="sanctions"){
          const exists=db.prepare("SELECT 1 FROM ai_countries WHERE country_code=? UNION SELECT 1 FROM players WHERE country_code=? LIMIT 1").get(target,target);
          if(!exists||target===owner.country_code)return json(res,400,{error:"Pays cible des sanctions invalide."});
        }
        const now=Date.now(),id=crypto.randomUUID(),days=Math.max(1,Math.min(30,Number(input.durationDays)||7));
        db.transaction(()=>{
          db.prepare("INSERT INTO organization_resolutions(id,organization_id,proposer_country,title,description,resolution_type,target_country,duration_days,status,created_at) VALUES(?,?,?,?,?,?,?,?,'voting',?)")
            .run(id,organization.id,owner.country_code,title,description,type,type==="sanctions"?target:null,days,now);
          db.prepare("INSERT INTO organization_resolution_votes(resolution_id,country_code,vote,voted_at) VALUES(?,?,'yes',?)").run(id,owner.country_code,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.resolution_proposed',?,?)")
            .run(JSON.stringify({resolutionId:id,organizationId:organization.id,proposer:owner.country_code,type,title}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,resolutionId:id,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Impossible de proposer la résolution."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/organization/resolution/vote"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const resolution=db.prepare("SELECT r.* FROM organization_resolutions r JOIN organization_members m ON m.organization_id=r.organization_id WHERE r.id=? AND m.country_code=?").get(input.resolutionId,owner?.country_code||"");
        if(!owner||!resolution||resolution.status!=="voting")return json(res,403,{error:"Résolution introuvable, clôturée ou accès refusé."});
        if(!["yes","no","abstain"].includes(input.vote))return json(res,400,{error:"Vote attendu : yes, no ou abstain."});
        const now=Date.now();
        const cast=db.transaction(()=>{
          db.prepare("INSERT INTO organization_resolution_votes(resolution_id,country_code,vote,voted_at) VALUES(?,?,?,?) ON CONFLICT(resolution_id,country_code) DO UPDATE SET vote=excluded.vote,voted_at=excluded.voted_at")
            .run(resolution.id,owner.country_code,input.vote,now);
          const total=db.prepare("SELECT COUNT(*) AS n FROM organization_members WHERE organization_id=?").get(resolution.organization_id).n;
          const votes=db.prepare("SELECT vote,COUNT(*) AS n FROM organization_resolution_votes WHERE resolution_id=? GROUP BY vote").all(resolution.id);
          const tally=Object.fromEntries(votes.map(row=>[row.vote,row.n]));
          const yes=tally.yes||0,no=tally.no||0,abstain=tally.abstain||0,castCount=yes+no+abstain;
          const veto=db.prepare("SELECT 1 FROM organization_veto_rights v JOIN organization_resolution_votes rv ON rv.country_code=v.country_code AND rv.resolution_id=? WHERE v.organization_id=? AND rv.vote='no' LIMIT 1").get(resolution.id,resolution.organization_id);
          let status="voting";
          if(veto)status="rejected";
          else if(yes>total/2)status="approved";
          else if(no>=Math.ceil(total/2)||yes+(total-castCount)<=total/2)status="rejected";
          if(status!=="voting"){
            db.prepare("UPDATE organization_resolutions SET status=?,resolved_at=? WHERE id=? AND status='voting'").run(status,now,resolution.id);
            if(status==="approved"&&resolution.resolution_type==="defense_pact"){
              db.prepare("INSERT INTO organization_defense_pacts(id,organization_id,status,created_at,updated_at) VALUES(?,?,'active',?,?) ON CONFLICT(organization_id) DO UPDATE SET status='active',updated_at=excluded.updated_at")
                .run(crypto.randomUUID(),resolution.organization_id,now,now);
            }
            if(status==="approved"&&resolution.resolution_type==="sanctions"){
              db.prepare("INSERT INTO organization_sanctions(id,organization_id,target_country,created_at,expires_at,status) VALUES(?,?,?,?,?,'active')")
                .run(crypto.randomUUID(),resolution.organization_id,resolution.target_country,now,now+resolution.duration_days*86400000);
            }
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)")
              .run(status==="approved"?"diplomacy.resolution_approved":"diplomacy.resolution_rejected",JSON.stringify({resolutionId:resolution.id,organizationId:resolution.organization_id,yes,no,abstain,total,type:resolution.resolution_type}),now);
          }
          return {status,yes,no,abstain,total,vetoUsed:Boolean(veto)};
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,...cast,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Vote impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/organization/veto"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const organization=db.prepare("SELECT * FROM international_organizations WHERE id=?").get(input.organizationId);
        const target=String(input.targetCountry||"");
        const member=db.prepare("SELECT 1 FROM organization_members WHERE organization_id=? AND country_code=?").get(input.organizationId,target);
        if(!owner||!organization||organization.founder_country!==owner.country_code||!member)return json(res,403,{error:"Seul le fondateur peut attribuer un veto à un membre de l'organisation."});
        if(typeof input.enabled!=="boolean")return json(res,400,{error:"Le champ enabled doit être booléen."});
        if(target===owner.country_code&&input.enabled)return json(res,409,{error:"Le fondateur conserve déjà son autorité et ne peut pas se réattribuer un veto."});
        if(input.enabled)db.prepare("INSERT INTO organization_veto_rights(organization_id,country_code,granted_by,granted_at) VALUES(?,?,?,?) ON CONFLICT(organization_id,country_code) DO UPDATE SET granted_by=excluded.granted_by,granted_at=excluded.granted_at").run(organization.id,target,owner.country_code,Date.now());
        else db.prepare("DELETE FROM organization_veto_rights WHERE organization_id=? AND country_code=?").run(organization.id,target);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,targetCountry:target,vetoEnabled:input.enabled,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Modification du droit de veto impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/peacekeeping/propose"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const organization=db.prepare("SELECT o.* FROM international_organizations o JOIN organization_members m ON m.organization_id=o.id WHERE o.id=? AND m.country_code=?").get(input.organizationId,owner?.country_code||"");
        const target=String(input.targetCountry||""),mandate=String(input.mandate||"").trim().slice(0,1000),days=Number(input.durationDays||7);
        const exists=db.prepare("SELECT 1 FROM ai_countries WHERE country_code=? UNION SELECT 1 FROM players WHERE country_code=? LIMIT 1").get(target,target);
        const war=owner&&Boolean(db.prepare("SELECT 1 FROM diplomacy WHERE status='active' AND relation='war' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?))").get(owner.country_code,target,target,owner.country_code));
        if(!owner||!organization||!exists||target===owner.country_code||!war||mandate.length<20||!Number.isInteger(days)||days<1||days>30)return json(res,400,{error:"Mandat invalide : seuls les membres peuvent proposer une mission dans une zone de conflit."});
        const active=db.prepare("SELECT COUNT(*) AS n FROM peacekeeping_missions WHERE organization_id=? AND status IN ('voting','authorized','deployed')").get(organization.id).n;
        if(active>=3)return json(res,409,{error:"Cette organisation a déjà trois missions de paix actives."});
        const id=crypto.randomUUID(),now=Date.now();
        db.prepare("INSERT INTO peacekeeping_missions(id,organization_id,proposer_country,target_country,mandate,status,duration_days,created_at) VALUES(?,?,?,?,?,'voting',?,?)").run(id,organization.id,owner.country_code,target,mandate,days,now);
        db.prepare("INSERT INTO peacekeeping_mission_votes(mission_id,country_code,vote,voted_at) VALUES(?,?, 'yes',?)").run(id,owner.country_code,now);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.peacekeeping_proposed',?,?)").run(JSON.stringify({missionId:id,organizationId:organization.id,target}),now);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,missionId:id,status:"voting",snapshot});
      }catch(error){return json(res,400,{error:error.message||"Proposition de mission impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/peacekeeping/vote"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const mission=db.prepare("SELECT p.* FROM peacekeeping_missions p JOIN organization_members m ON m.organization_id=p.organization_id WHERE p.id=? AND m.country_code=?").get(input.missionId,owner?.country_code||"");
        if(!owner||!mission||mission.status!=="voting")return json(res,403,{error:"Mission introuvable, clôturée ou accès refusé."});
        if(!["yes","no","abstain"].includes(input.vote))return json(res,400,{error:"Vote attendu : yes, no ou abstain."});
        const now=Date.now();
        const result=db.transaction(()=>{
          db.prepare("INSERT INTO peacekeeping_mission_votes(mission_id,country_code,vote,voted_at) VALUES(?,?,?,?) ON CONFLICT(mission_id,country_code) DO UPDATE SET vote=excluded.vote,voted_at=excluded.voted_at").run(mission.id,owner.country_code,input.vote,now);
          const total=db.prepare("SELECT COUNT(*) AS n FROM organization_members WHERE organization_id=?").get(mission.organization_id).n;
          const rows=db.prepare("SELECT vote,COUNT(*) AS n FROM peacekeeping_mission_votes WHERE mission_id=? GROUP BY vote").all(mission.id);
          const tally=Object.fromEntries(rows.map(row=>[row.vote,row.n])),yes=tally.yes||0,no=tally.no||0,abstain=tally.abstain||0,cast=yes+no+abstain;
          const veto=db.prepare("SELECT 1 FROM organization_veto_rights v JOIN peacekeeping_mission_votes mv ON mv.country_code=v.country_code AND mv.mission_id=? WHERE v.organization_id=? AND mv.vote='no' LIMIT 1").get(mission.id,mission.organization_id);
          let status="voting";
          if(veto||no>=Math.ceil(total/2)||yes+(total-cast)<=total/2)status="rejected";
          else if(yes>total/2)status="authorized";
          if(status!=="voting"){
            db.prepare("UPDATE peacekeeping_missions SET status=?,resolved_at=? WHERE id=? AND status='voting'").run(status,now,mission.id);
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)").run(status==="authorized"?"diplomacy.peacekeeping_authorized":"diplomacy.peacekeeping_rejected",JSON.stringify({missionId:mission.id,yes,no,abstain,total,vetoUsed:Boolean(veto)}),now);
          }
          return {status,yes,no,abstain,total,vetoUsed:Boolean(veto)};
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,...result,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Vote de paix impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/peacekeeping/deploy"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const mission=db.prepare("SELECT p.* FROM peacekeeping_missions p JOIN organization_members m ON m.organization_id=p.organization_id WHERE p.id=? AND m.country_code=?").get(input.missionId,owner?.country_code||"");
        if(!owner||!mission||!["authorized","deployed"].includes(mission.status))return json(res,403,{error:"Seule une mission autorisée par vote peut être déployée."});
        const now=Date.now(),gold=Number(input.goldContribution||0);
        if(!Number.isInteger(gold)||gold<0||gold>100000)return json(res,400,{error:"Contribution financière invalide."});
        if(gold>0){
          ensureEconomy(owner.country_code);
          const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(gold,owner.country_code,gold);
          if(debit.changes!==1)return json(res,409,{error:"Or insuffisant pour financer la mission."});
        }
        db.prepare("INSERT INTO peacekeeping_contributions(mission_id,country_code,gold_contributed,contributed_at) VALUES(?,?,?,?) ON CONFLICT(mission_id,country_code) DO UPDATE SET gold_contributed=gold_contributed+excluded.gold_contributed,contributed_at=excluded.contributed_at").run(mission.id,owner.country_code,gold,now);
        db.prepare("UPDATE peacekeeping_missions SET status='deployed' WHERE id=? AND status='authorized'").run(mission.id);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.peacekeeping_deployed',?,?)").run(JSON.stringify({missionId:mission.id,organizationId:mission.organization_id,contributor:owner.country_code,gold}),now);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,status:"deployed",goldContribution:gold,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Déploiement de la mission impossible."});}
    });return;
  }
  if(req.method==="GET"&&url.pathname==="/api/diplomacy/peacekeeping"){
    const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
    if(!owner)return json(res,401,{error:"Connexion requise."});
    const now=Date.now();
    db.prepare("UPDATE peacekeeping_missions SET status='completed' WHERE status='deployed' AND created_at+duration_days*86400000<=?").run(now);
    const missions=db.prepare("SELECT p.*,o.name AS organization_name,(SELECT COUNT(*) FROM peacekeeping_mission_votes v WHERE v.mission_id=p.id) AS votes,(SELECT COALESCE(SUM(c.gold_contributed),0) FROM peacekeeping_contributions c WHERE c.mission_id=p.id) AS contributed_gold FROM peacekeeping_missions p JOIN organization_members m ON m.organization_id=p.organization_id AND m.country_code=? JOIN international_organizations o ON o.id=p.organization_id ORDER BY p.created_at DESC LIMIT 100").all(owner.country_code);
    const vetoes=db.prepare("SELECT organization_id,country_code,granted_at FROM organization_veto_rights WHERE country_code=?").all(owner.country_code);
    return json(res,200,{ok:true,missions,vetoes});
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/organization/defense-pact"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const organization=db.prepare("SELECT * FROM international_organizations WHERE id=?").get(input.organizationId);
        if(!owner||!organization||organization.founder_country!==owner.country_code)
          return json(res,403,{error:"Seul le fondateur peut modifier le pacte de défense."});
        if(typeof input.enabled!=="boolean")return json(res,400,{error:"Le champ enabled doit être booléen."});
        const now=Date.now();
        db.transaction(()=>{
          if(input.enabled){
            db.prepare("INSERT INTO organization_defense_pacts(id,organization_id,status,created_at,updated_at) VALUES(?,?,'active',?,?) ON CONFLICT(organization_id) DO UPDATE SET status='active',updated_at=excluded.updated_at")
              .run(crypto.randomUUID(),organization.id,now,now);
          }else{
            db.prepare("UPDATE organization_defense_pacts SET status='suspended',updated_at=? WHERE organization_id=?").run(now,organization.id);
          }
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)")
            .run(input.enabled?"diplomacy.collective_defense_pact_activated":"diplomacy.collective_defense_pact_suspended",JSON.stringify({organizationId:organization.id,founder:owner.country_code}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,enabled:input.enabled,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Impossible de modifier le pacte de défense."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/organization/invite"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const organization=db.prepare("SELECT * FROM international_organizations WHERE id=?").get(input.organizationId);
        const target=String(input.targetCountry||"");
        const targetPlayer=db.prepare("SELECT 1 FROM players WHERE country_code=?").get(target);
        if(!owner||!organization||organization.founder_country!==owner.country_code||!targetPlayer||target===owner.country_code)
          return json(res,403,{error:"Seul le fondateur peut inviter un pays joueur."});
        db.prepare("INSERT OR IGNORE INTO organization_members(organization_id,country_code,joined_at) VALUES(?,?,?)").run(organization.id,target,Date.now());
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invitation impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/diplomacy/organization/sanctions"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const organization=db.prepare("SELECT o.* FROM international_organizations o JOIN organization_members m ON m.organization_id=o.id WHERE o.id=? AND m.country_code=?").get(input.organizationId,owner?.country_code||"");
        const target=String(input.targetCountry||"");
        const exists=db.prepare("SELECT 1 FROM ai_countries WHERE country_code=? UNION SELECT 1 FROM players WHERE country_code=? LIMIT 1").get(target,target);
        if(!owner||!organization||!exists||target===owner.country_code)return json(res,403,{error:"Organisation ou pays cible invalide."});
        const now=Date.now(),days=Math.max(1,Math.min(30,Number(input.durationDays)||7));
        db.prepare("INSERT INTO organization_sanctions(id,organization_id,target_country,created_at,expires_at,status) VALUES(?,?,?,?,?,'active')").run(crypto.randomUUID(),organization.id,target,now,now+days*86400000);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('diplomacy.collective_sanctions',?,?)").run(JSON.stringify({organizationId:organization.id,target,durationDays:days}),now);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Sanction collective impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/trade/embargo"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const target=String(input.targetCountry||"");
        const exists=db.prepare("SELECT 1 FROM ai_countries WHERE country_code=? UNION SELECT 1 FROM players WHERE country_code=? LIMIT 1").get(target,target);
        if(!owner||!exists||target===owner.country_code)return json(res,400,{error:"Pays cible invalide."});
        const durationDays=Math.max(1,Math.min(30,Number(input.durationDays)||7));
        const now=Date.now();
        db.prepare("INSERT INTO trade_embargoes(id,issuer_country,target_country,created_at,expires_at,status) VALUES(?,?,?,?,?,'active') ON CONFLICT(issuer_country,target_country,status) DO UPDATE SET created_at=excluded.created_at,expires_at=excluded.expires_at")
          .run(crypto.randomUUID(),owner.country_code,target,now,now+durationDays*86_400_000);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('trade.embargo',?,?)").run(JSON.stringify({issuer:owner.country_code,target,durationDays}),now);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,snapshot});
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
        const embargo=db.prepare("SELECT 1 FROM trade_embargoes WHERE status='active' AND expires_at>? AND ((issuer_country=? AND target_country=?) OR (issuer_country=? AND target_country=?))")
          .get(Date.now(),owner?.country_code||"",target,target,owner?.country_code||"");
        const sanction=owner?db.prepare("SELECT 1 FROM economic_sanctions WHERE status='active' AND expires_at>? AND ((issuer_country=? AND target_country=?) OR (issuer_country=? AND target_country=?)) AND (resource='all' OR resource IN (?,?))")
          .get(Date.now(),owner.country_code,target,target,owner.country_code,input.offerResource,input.requestResource):null;

        if(!owner||!targetExists||embargo||sanction||target===owner.country_code||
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
        const embargo=db.prepare("SELECT 1 FROM trade_embargoes WHERE status='active' AND expires_at>? AND ((issuer_country=? AND target_country=?) OR (issuer_country=? AND target_country=?))")
          .get(Date.now(),trade.from_country,trade.to_country,trade.to_country,trade.from_country);
        const sanction=db.prepare("SELECT 1 FROM economic_sanctions WHERE status='active' AND expires_at>? AND ((issuer_country=? AND target_country=?) OR (issuer_country=? AND target_country=?)) AND (resource='all' OR resource IN (?,?))")
          .get(Date.now(),trade.from_country,trade.to_country,trade.to_country,trade.from_country,trade.offer_resource,trade.request_resource);
        if(embargo||sanction)return json(res,403,{error:"Un embargo ou une sanction économique bloque cet échange."});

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
        if(!owner||!battle||entry?.status!=="inside_city"||!group||group.country_code!==owner.country_code||![battle.attacker_group_id,battle.defender_group_id].includes(group.id)||!building||!["attack","defend"].includes(action))
          return json(res,403,{error:"Ordre urbain non autorisé ou cible indisponible"});
        if((action==="attack"&&building.country_code===owner.country_code)||(action==="defend"&&building.country_code!==owner.country_code))
          return json(res,403,{error:"Choisissez un bâtiment ennemi à attaquer ou un bâtiment allié à défendre"});
        const timestamp=Date.now();
        db.prepare("INSERT INTO battle_urban_building_orders(battle_id,building_id,group_id,country_code,action,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(battle_id,building_id,group_id) DO UPDATE SET action=excluded.action,updated_at=excluded.updated_at").run(battle.id,building.id,group.id,owner.country_code,action,timestamp);
        if(action==="attack"&&building.durability>0){
          const baseDamage=Math.max(1,Math.floor(group.quantity*(({infantry:1.2,archer:.45,cavalry:.7,siege:3,scout:.25,villager:.1}[group.unit_type])||.5)));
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
  if(req.method==="POST"&&url.pathname==="/api/battle/siege"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const battle=db.prepare("SELECT * FROM battles WHERE id=? AND status='active'").get(input.battleId);
        if(!owner||!battle)return json(res,403,{error:"Connexion ou bataille active requise."});
        const action=String(input.action||"start");
        const siege=db.prepare("SELECT * FROM siege_operations WHERE battle_id=?").get(battle.id);
        const now=Date.now();
        if(action==="start"){
          if(owner.country_code!==battle.attacker_country)return json(res,403,{error:"Seul le pays attaquant peut établir le siège."});
          const group=db.prepare("SELECT * FROM unit_groups WHERE id=? AND country_code=? AND quantity>0").get(input.groupId,battle.attacker_country);
          const city=db.prepare("SELECT * FROM cities WHERE territory_id=? AND country_code=? ORDER BY founded_at LIMIT 1").get(battle.territory_id,battle.defender_country);
          if(!group||group.id!==battle.attacker_group_id||!["infantry","siege"].includes(group.unit_type)||!city)
            return json(res,409,{error:"Le siège exige le groupe attaquant d'infanterie ou de siège et une ville ennemie dans la province."});
          if(siege&&["active","terms_offered"].includes(siege.status))return json(res,409,{error:"Un siège est déjà en cours pour cette bataille."});
          const id=crypto.randomUUID();
          db.prepare("INSERT INTO siege_operations(id,battle_id,city_id,territory_id,besieger_country,defender_country,besieger_group_id,pressure,blockade,status,started_at,last_tick_at,updated_at) VALUES(?,?,?,?,?,?,?,0,0,'active',?,?,?)")
            .run(id,battle.id,city.id,battle.territory_id,battle.attacker_country,battle.defender_country,group.id,now,now,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('siege.started',?,?)")
            .run(JSON.stringify({siegeId:id,battleId:battle.id,cityId:city.id,territoryId:battle.territory_id,besiegerCountry:battle.attacker_country,defenderCountry:battle.defender_country,capital:db.prepare("SELECT territory_id FROM cities WHERE country_code=? ORDER BY founded_at LIMIT 1").get(battle.defender_country)?.territory_id===battle.territory_id}),now);
        }else if(action==="lift"){
          if(!siege||owner.country_code!==siege.besieger_country||!["active","terms_offered"].includes(siege.status))
            return json(res,403,{error:"Vous ne pouvez pas lever ce siège."});
          db.prepare("UPDATE siege_operations SET status='lifted',updated_at=? WHERE id=?").run(now,siege.id);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('siege.lifted',?,?)").run(JSON.stringify({siegeId:siege.id,battleId:battle.id,reason:'ordered'}),now);
        }else if(action==="capitulate"){
          if(!siege||owner.country_code!==siege.defender_country||siege.status!=="terms_offered")
            return json(res,403,{error:"La capitulation n'est possible que pour le défenseur après pression maximale."});
          const attacker=db.prepare("SELECT * FROM unit_groups WHERE id=? AND country_code=? AND quantity>0").get(siege.besieger_group_id,siege.besieger_country);
          if(!attacker)return json(res,409,{error:"Le groupe assiégeant n'est plus opérationnel."});
          const isCapital=db.prepare("SELECT territory_id FROM cities WHERE country_code=? ORDER BY founded_at LIMIT 1").get(siege.defender_country)?.territory_id===siege.territory_id;
          db.transaction(()=>{
            const transfer=db.prepare("UPDATE territory_control SET previous_owner=owner_country,owner_country=?,updated_at=? WHERE territory_id=? AND owner_country=?")
              .run(siege.besieger_country,now,siege.territory_id,siege.defender_country);
            if(transfer.changes!==1)throw new Error("La province n'appartient plus au pays assiégé.");
            db.prepare("INSERT INTO territory_administration(territory_id,country_code,administrative_model,administration_level,governor_name,updated_at) VALUES(?,?,'centralized',1,'',?) ON CONFLICT(territory_id) DO UPDATE SET country_code=excluded.country_code,administrative_model='centralized',administration_level=1,governor_name='',updated_at=excluded.updated_at")
              .run(siege.territory_id,siege.besieger_country,now);
            db.prepare("UPDATE cities SET country_code=?,prosperity=MAX(0,prosperity-20) WHERE territory_id=? AND country_code=?")
              .run(siege.besieger_country,siege.territory_id,siege.defender_country);
            db.prepare("UPDATE buildings SET country_code=?,durability=MAX(10,durability-15) WHERE territory_id=? AND country_code=?")
              .run(siege.besieger_country,siege.territory_id,siege.defender_country);
            db.prepare("DELETE FROM garrisons WHERE territory_id=? AND owner_country=?").run(siege.territory_id,siege.defender_country);
            db.prepare("INSERT INTO territory_occupations(territory_id,former_owner,occupying_country,stability,started_at,last_tick_at,integrated_at) VALUES(?,?,?,20,?,?,NULL) ON CONFLICT(territory_id) DO UPDATE SET former_owner=excluded.former_owner,occupying_country=excluded.occupying_country,stability=20,started_at=excluded.started_at,last_tick_at=excluded.last_tick_at,integrated_at=NULL")
              .run(siege.territory_id,siege.defender_country,siege.besieger_country,now,now);
            db.prepare("INSERT INTO resistance_forces(territory_id,former_owner,occupying_country,fighters,morale,last_battle_at,updated_at) VALUES(?,?,?,0,60,?,?) ON CONFLICT(territory_id) DO UPDATE SET former_owner=excluded.former_owner,occupying_country=excluded.occupying_country,fighters=0,morale=60,last_battle_at=excluded.last_battle_at,updated_at=excluded.updated_at")
              .run(siege.territory_id,siege.defender_country,siege.besieger_country,now,now);
            db.prepare("INSERT INTO resistance_movements(territory_id,former_owner,occupying_country,strength,supporters,last_supported_at,updated_at) VALUES(?,?,?,0,0,?,?) ON CONFLICT(territory_id) DO UPDATE SET former_owner=excluded.former_owner,occupying_country=excluded.occupying_country,strength=0,supporters=0,last_supported_at=excluded.last_supported_at,updated_at=excluded.updated_at")
              .run(siege.territory_id,siege.defender_country,siege.besieger_country,now,now);
            db.prepare("INSERT INTO territory_governance(territory_id,country_code,policy,administration_level,updated_at) VALUES(?,?,'autonomy',1,?) ON CONFLICT(territory_id) DO UPDATE SET country_code=excluded.country_code,policy='autonomy',administration_level=1,updated_at=excluded.updated_at")
              .run(siege.territory_id,siege.besieger_country,now);
            db.prepare("UPDATE province_economy SET prosperity=MAX(0,prosperity-15),development=MAX(0,development-5) WHERE territory_id=?").run(siege.territory_id);
            db.prepare("UPDATE battles SET status='resolved',resolved_at=? WHERE id=? AND status='active'").run(now,battle.id);
            db.prepare("UPDATE siege_operations SET status='capitulated',pressure=100,updated_at=? WHERE id=?").run(now,siege.id);
            db.prepare("UPDATE military_campaign_groups SET status='arrived',updated_at=? WHERE group_id=? AND country_code=? AND status IN ('assigned','advancing','engaged')").run(now,attacker.id,siege.besieger_country);
            db.prepare("UPDATE military_campaign_fronts SET status='completed',updated_at=? WHERE country_code=? AND target_territory=? AND status='active'").run(now,siege.besieger_country,siege.territory_id);
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES('territory.captured_by_capitulation',?,?)")
              .run(JSON.stringify({siegeId:siege.id,battleId:battle.id,territoryId:siege.territory_id,from:siege.defender_country,to:siege.besieger_country,cityId:siege.city_id,capital:isCapital}),now);
          })();
        }else return json(res,400,{error:"Action de siège inconnue."});
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,action,siege:db.prepare("SELECT * FROM siege_operations WHERE battle_id=?").get(battle.id),snapshot});
      }catch(error){return json(res,400,{error:error.message||"Opération de siège impossible."});}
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
        if(!owner||!battle||!group||group.country_code!==owner.country_code||
          ![battle.attacker_group_id,battle.defender_group_id].includes(group.id))
          return json(res,403,{error:"Groupe ou bataille non autorisé"});
        const allowedActions={infantry:["attack","defend","hold","brace","retreat"],archer:["attack","defend","hold","volley","retreat"],cavalry:["attack","defend","hold","charge","retreat"],siege:["attack","defend","hold","bombard","retreat"],scout:["attack","defend","hold","retreat"]};
        if(["ladder","breach"].includes(action)){
          if(group.id!==battle.attacker_group_id)return json(res,403,{error:"Seul le groupe attaquant peut lancer un assaut urbain"});
          const valid=(action==="ladder"&&group.unit_type==="infantry")||(action==="breach"&&group.unit_type==="siege");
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
        const navigationLevel=db.prepare("SELECT level FROM scientific_research WHERE country_code=? AND technology='navigation'").get(owner.country_code)?.level||0;
        const navigationMultiplier=1/(1+navigationLevel*0.06);
        const now=Date.now(),duration=Math.max(60,Math.ceil(distance*(fleet.ship_type==="warship"?5:7)*navigationMultiplier));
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
      const attacker=db.prepare("SELECT * FROM naval_fleets WHERE id=? AND country_code=? AND ship_type='warship'").get(input.attackerFleetId,owner?.country_code);
      const defender=db.prepare("SELECT * FROM naval_fleets WHERE id=? AND ship_type='warship'").get(input.defenderFleetId);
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
  if(req.method==="POST"&&url.pathname==="/api/naval/attack"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const attacker=db.prepare("SELECT * FROM naval_fleets WHERE id=? AND country_code=? AND ship_type='warship'").get(input.attackerFleetId,owner?.country_code);
        const defender=db.prepare("SELECT * FROM naval_fleets WHERE id=?").get(input.defenderFleetId);
        if(!owner||!attacker||!defender||defender.country_code===owner.country_code||defender.ship_type!=="warship")return json(res,400,{error:"Cibles navales invalides : seuls les navires de guerre peuvent engager un combat"});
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
          const candidates=db.prepare("SELECT f.* FROM naval_fleets f WHERE f.country_code=? AND f.city_id=? AND f.ship_type='warship' AND f.health>0 AND f.quantity>0 AND NOT EXISTS(SELECT 1 FROM naval_orders o WHERE o.fleet_id=f.id AND o.status='sailing') AND NOT EXISTS(SELECT 1 FROM naval_battles b WHERE b.status='active' AND (b.attacker_fleet_id=f.id OR b.defender_fleet_id=f.id)) ORDER BY f.quantity DESC").all(owner.country_code,origin.id);
          escort=candidates.find(fleet=>{const reserved=db.prepare("SELECT COALESCE(SUM(escort_quantity),0) AS n FROM shipments WHERE escort_fleet_id=? AND status='in_transit'").get(fleet.id).n;return fleet.quantity-reserved>0;})||null;
          if(escort)escortFleetId=escort.id;
        }
        if(escortFleetId&&!escort){
          escort=escort||db.prepare("SELECT * FROM naval_fleets WHERE id=? AND country_code=? AND city_id=? AND ship_type='warship' AND health>0 AND quantity>0").get(escortFleetId,owner.country_code,origin.id);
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
  if(req.method==="GET"&&url.pathname==="/api/business/status"){
    const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
    if(!owner)return json(res,401,{error:"Connexion requise."});
    const country=owner.country_code;
    const companies=db.prepare("SELECT c.*,COALESCE(h.shares,0) AS owned_shares,(SELECT SUM(shares) FROM company_shareholders x WHERE x.company_id=c.id) AS issued_shares FROM private_companies c LEFT JOIN company_shareholders h ON h.company_id=c.id AND h.country_code=? WHERE c.country_code=? OR EXISTS(SELECT 1 FROM company_shareholders x WHERE x.company_id=c.id AND x.country_code=?) ORDER BY c.created_at DESC LIMIT 100").all(country,country,country);
    const investments=db.prepare("SELECT i.*,c.name AS company_name,c.sector,c.status AS company_status,c.share_price FROM foreign_investments i JOIN private_companies c ON c.id=i.company_id WHERE i.investor_country=? ORDER BY i.created_at DESC LIMIT 50").all(country);
    const transactions=db.prepare("SELECT t.*,c.name AS company_name FROM company_transactions t JOIN private_companies c ON c.id=t.company_id WHERE t.actor_country=? OR c.country_code=? ORDER BY t.created_at DESC LIMIT 50").all(country,country);
    return json(res,200,{ok:true,countryCode:country,companies,investments,transactions});
  }
  if(req.method==="POST"&&url.pathname==="/api/business/company"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,401,{error:"Connexion requise."});
        const name=String(input.name||"").trim().slice(0,80),sector=input.sector;
        if(name.length<3||!["agriculture","industry","energy","transport","technology","finance","retail"].includes(sector))return json(res,400,{error:"Nom ou secteur d'entreprise invalide."});
        const now=Date.now(),cost=1000;
        ensureEconomy(owner.country_code,now);
        const duplicate=db.prepare("SELECT 1 FROM private_companies WHERE country_code=? AND name=? COLLATE NOCASE").get(owner.country_code,name);
        if(duplicate)return json(res,409,{error:"Une entreprise porte déjà ce nom dans ce pays."});
        const id=crypto.randomUUID();
        db.transaction(()=>{
          const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(cost,owner.country_code,cost);
          if(debit.changes!==1)throw new Error("Il faut 1 000 pièces d'or pour créer une entreprise.");
          db.prepare("INSERT INTO private_companies(id,country_code,name,sector,cash_reserves,daily_revenue,daily_expenses,created_at,updated_at) VALUES(?,?,?, ?,500,0,0,?,?)").run(id,owner.country_code,name,sector,now,now);
          db.prepare("INSERT INTO company_shareholders(company_id,country_code,shares,invested_gold,updated_at) undefined").run(id,owner.country_code,now);
          db.prepare("INSERT INTO company_transactions(id,company_id,actor_country,transaction_type,shares,amount,details,created_at) VALUES(?,?,?,'capital_injection',1000,1000,'Capital initial',?)").run(crypto.randomUUID(),id,owner.country_code,now);
        })();
        return json(res,201,{ok:true,company:db.prepare("SELECT * FROM private_companies WHERE id=?").get(id)});
      }catch(error){return json(res,400,{error:error.message||"Création d'entreprise impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/business/invest"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,401,{error:"Connexion requise."});
        const country=owner.country_code,company=db.prepare("SELECT * FROM private_companies WHERE id=? AND status='active'").get(input.companyId);
        const shares=Number(input.shares);
        if(!company||company.country_code===country||!Number.isInteger(shares)||shares<1||shares>company.share_count)return json(res,400,{error:"Investissement invalide ou entreprise non étrangère."});
        const held=db.prepare("SELECT COALESCE(SUM(shares),0) AS total FROM company_shareholders WHERE company_id=?").get(company.id).total;
        const available=Math.max(0,company.share_count-held);
        if(shares>available)return json(res,409,{error:"Il ne reste pas assez d'actions disponibles.",availableShares:available});
        const cost=shares*company.share_price,now=Date.now();
        ensureEconomy(country,now);
        db.transaction(()=>{
          const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(cost,country,cost);
          if(debit.changes!==1)throw new Error("Or insuffisant pour cet investissement.");
          db.prepare("INSERT INTO company_shareholders(company_id,country_code,shares,invested_gold,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(company_id,country_code) DO UPDATE SET shares=shares+excluded.shares,invested_gold=invested_gold+excluded.invested_gold,updated_at=excluded.updated_at").run(company.id,country,shares,cost,now);
          db.prepare("INSERT INTO foreign_investments(id,investor_country,target_country,company_id,amount,created_at) VALUES(?,?,?,?,?,?)").run(crypto.randomUUID(),country,company.country_code,company.id,cost,now);
          db.prepare("INSERT INTO company_transactions(id,company_id,actor_country,transaction_type,shares,amount,details,created_at) VALUES(?,?,?,'share_purchase',?,?,?,?)").run(crypto.randomUUID(),company.id,country,shares,cost,"Souscription d'actions étrangères",now);
          db.prepare("UPDATE private_companies SET cash_reserves=cash_reserves+?,updated_at=? WHERE id=?").run(cost,now,company.id);
        })();
        return json(res,200,{ok:true,companyId:company.id,sharesPurchased:shares,cost,sharePrice:company.share_price});
      }catch(error){return json(res,400,{error:error.message||"Investissement impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/business/action"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,401,{error:"Connexion requise."});
        const country=owner.country_code,now=Date.now(),action=input.action,company=db.prepare("SELECT * FROM private_companies WHERE id=? AND country_code=?").get(input.companyId,country);
        if(!company)return json(res,404,{error:"Entreprise introuvable ou non détenue par votre pays."});
        if(action==="capital"){
          const amount=Number(input.amount);
          if(!Number.isInteger(amount)||amount<100||amount>100000)return json(res,400,{error:"Apport compris entre 100 et 100 000 pièces."});
          ensureEconomy(country,now);
          db.transaction(()=>{
            const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(amount,country,amount);
            if(debit.changes!==1)throw new Error("Or insuffisant.");
            db.prepare("UPDATE private_companies SET cash_reserves=cash_reserves+?,updated_at=? WHERE id=?").run(amount,now,company.id);
            db.prepare("INSERT INTO company_transactions(id,company_id,actor_country,transaction_type,amount,details,created_at) VALUES(?,?,?,'capital_injection',?,'Apport de capital',?)").run(crypto.randomUUID(),company.id,country,amount,now);
          })();
        }else if(action==="operate"){
          if(company.status!=="active")return json(res,409,{error:"Cette entreprise n'est pas active."});
          const lastCycle=db.prepare("SELECT created_at FROM company_transactions WHERE company_id=? AND transaction_type='operating_cycle' ORDER BY created_at DESC LIMIT 1").get(company.id);
          if(lastCycle&&now-lastCycle.created_at<24*3600000)return json(res,429,{error:"Un cycle de production est possible toutes les 24 heures.",nextCycleAt:lastCycle.created_at+24*3600000});
          const sectorFactor={agriculture:1.0,industry:1.35,energy:1.5,transport:1.15,technology:1.7,finance:1.45,retail:1.1}[company.sector];
          const revenue=Math.max(10,Math.floor((company.share_price*company.share_count/100)*0.035*sectorFactor));
          const expenses=Math.max(5,Math.floor(revenue*0.68));
          const balance=company.cash_reserves+revenue-expenses,net=revenue-expenses;
          const status=balance<=0?"insolvent":"active";
          db.transaction(()=>{
            db.prepare("UPDATE private_companies SET cash_reserves=?,daily_revenue=?,daily_expenses=?,status=?,share_price=MAX(1,share_price+?),updated_at=? WHERE id=?").run(Math.max(0,balance),revenue,expenses,status,net>0?Math.max(1,Math.floor(net/Math.max(1,company.share_count/100))):-Math.max(1,Math.floor(Math.abs(net)/Math.max(1,company.share_count/100))),now,company.id);
            db.prepare("INSERT INTO company_transactions(id,company_id,actor_country,transaction_type,amount,details,created_at) VALUES(?,?,?,'operating_cycle',?,?,?)").run(crypto.randomUUID(),company.id,country,net,"Recettes "+revenue+" ; charges "+expenses,now);
            if(status==="insolvent")db.prepare("INSERT INTO company_transactions(id,company_id,actor_country,transaction_type,amount,details,created_at) VALUES(?,?,?,'bankruptcy',0,'Trésorerie épuisée : entreprise insolvable',?)").run(crypto.randomUUID(),company.id,country,now);
          })();
        }else if(action==="dividend"){
          const amount=Number(input.amount);
          if(!Number.isInteger(amount)||amount<1||amount>company.cash_reserves)return json(res,400,{error:"Dividende supérieur aux réserves disponibles."});
          const holders=db.prepare("SELECT country_code,shares FROM company_shareholders WHERE company_id=? AND shares>0").all(company.id);
          db.transaction(()=>{
            for(const holder of holders){
              const payout=Math.floor(amount*holder.shares/company.share_count);
              if(payout>0){
                ensureEconomy(holder.country_code,now);
                db.prepare("UPDATE country_economy SET gold=gold+? WHERE country_code=?").run(payout,holder.country_code);
                db.prepare("INSERT INTO company_transactions(id,company_id,actor_country,transaction_type,amount,details,created_at) VALUES(?,?,?,'dividend',?,?,?)").run(crypto.randomUUID(),company.id,holder.country_code,payout,"Versement de dividende",now);
              }
            }
            db.prepare("UPDATE private_companies SET cash_reserves=cash_reserves-?,updated_at=? WHERE id=?").run(amount,now,company.id);
          })();
        }else return json(res,400,{error:"Action d'entreprise inconnue."});
        return json(res,200,{ok:true,company:db.prepare("SELECT * FROM private_companies WHERE id=?").get(company.id)});
      }catch(error){return json(res,400,{error:error.message||"Opération d'entreprise impossible."});}
    });return;
  }
  if(req.method==="GET"&&url.pathname==="/api/industry/status"){
    const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
    if(!owner)return json(res,401,{error:"Connexion requise."});
    const country=owner.country_code,now=Date.now();
    db.prepare("INSERT OR IGNORE INTO country_industry(country_code,updated_at) VALUES(?,?)").run(country,now);
    const industry=db.prepare("SELECT * FROM country_industry WHERE country_code=?").get(country);
    const facilities=db.prepare("SELECT f.*,d.resource_type,d.name AS deposit_name,d.remaining_amount FROM industrial_facilities f LEFT JOIN natural_resource_deposits d ON d.territory_id=f.territory_id AND d.resource_type IN ('iron','coal','oil') WHERE f.country_code=? ORDER BY f.created_at DESC").all(country);
    const logs=db.prepare("SELECT facility_type,input_json,output_json,energy_used,created_at FROM industrial_production_log WHERE country_code=? ORDER BY created_at DESC LIMIT 50").all(country);
    const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(country)||null;
    return json(res,200,{ok:true,countryCode:country,industry,facilities,logs,economy});
  }
  if(req.method==="POST"&&url.pathname==="/api/industry/action"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,401,{error:"Connexion requise."});
        const country=owner.country_code,now=Date.now(),action=input.action;
        db.prepare("INSERT OR IGNORE INTO country_industry(country_code,updated_at) VALUES(?,?)").run(country,now);
        ensureEconomy(country,now);
        if(action==="build"){
          const type=input.facilityType,territoryId=String(input.territoryId||"");
          const allowed=["factory","mine","refinery","coal_power","oil_power","renewable_power"];
          if(!allowed.includes(type))return json(res,400,{error:"Type d'installation industrielle invalide."});
          const controlled=db.prepare("SELECT 1 FROM territory_control WHERE territory_id=? AND owner_country=?").get(territoryId,country);
          if(!controlled)return json(res,403,{error:"Vous devez contrôler le territoire choisi."});
          if(db.prepare("SELECT 1 FROM industrial_facilities WHERE country_code=? AND territory_id=? AND facility_type=?").get(country,territoryId,type))return json(res,409,{error:"Cette installation existe déjà sur ce territoire."});
          const costs={
            factory:{gold:700,wood:150,stone:200,iron:80},
            mine:{gold:400,wood:100,stone:120,iron:30},
            refinery:{gold:1000,stone:250,iron:100,oil:20},
            coal_power:{gold:800,stone:220,iron:100,coal:20},
            oil_power:{gold:1100,stone:240,iron:120,oil:20},
            renewable_power:{gold:1400,stone:200,iron:150,wood:100}
          }[type];
          const stock=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(country);
          if(Object.entries(costs).some(([r,v])=>Number(stock[r]||0)<v))return json(res,409,{error:"Ressources insuffisantes.",required:costs});
          const id=crypto.randomUUID();
          db.transaction(()=>{
            for(const [r,v] of Object.entries(costs))db.prepare("UPDATE country_economy SET "+r+"="+r+"-? WHERE country_code=?").run(v,country);
            db.prepare("INSERT INTO industrial_facilities(id,country_code,territory_id,facility_type,created_at,updated_at) VALUES(?,?,?,?,?,?)").run(id,country,territoryId,type,now,now);
          })();
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,201,{ok:true,facilityId:id,facilityType:type,cost:costs,snapshot});
        }
        if(action==="toggle"){
          const facility=db.prepare("SELECT * FROM industrial_facilities WHERE id=? AND country_code=?").get(String(input.facilityId||""),country);
          if(!facility)return json(res,404,{error:"Installation introuvable."});
          db.prepare("UPDATE industrial_facilities SET active=?,updated_at=? WHERE id=?").run(facility.active?0:1,now,facility.id);
        }else if(action==="upgrade"){
          const facility=db.prepare("SELECT * FROM industrial_facilities WHERE id=? AND country_code=?").get(String(input.facilityId||""),country);
          if(!facility)return json(res,404,{error:"Installation introuvable."});
          if(facility.level>=5)return json(res,409,{error:"Niveau maximal atteint."});
          const gold=facility.level*500,iron=facility.level*35;
          const debit=db.prepare("UPDATE country_economy SET gold=gold-?,iron=iron-? WHERE country_code=? AND gold>=? AND iron>=?").run(gold,iron,country,gold,iron);
          if(debit.changes!==1)return json(res,409,{error:"Or ou fer insuffisant."});
          db.prepare("UPDATE industrial_facilities SET level=level+1,updated_at=? WHERE id=?").run(now,facility.id);
        }else if(action==="production_cycle"){
          const facilities=db.prepare("SELECT * FROM industrial_facilities WHERE country_code=? AND active=1 ORDER BY created_at").all(country);
          if(!facilities.length)return json(res,409,{error:"Aucune installation industrielle active."});
          const industry=db.prepare("SELECT * FROM country_industry WHERE country_code=?").get(country);
          const stock=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(country);
          let electricity=industry.electricity,steel=industry.steel,fuel=industry.fuel,machinery=industry.machinery;
          let coal=stock.coal,oil=stock.oil,iron=stock.iron;
          const inputUsed={coal:0,oil:0,iron:0},output={electricity:0,steel:0,fuel:0,machinery:0,raw:{},energyDemand:0};
          const logs=[];
          for(const facility of facilities){
            const level=facility.level;
            if(facility.facility_type==="renewable_power"){
              const produced=30*level;electricity+=produced;output.electricity+=produced;
            }else if(facility.facility_type==="coal_power"&&coal>=10*level){
              coal-=10*level;inputUsed.coal+=10*level;const produced=80*level;electricity+=produced;output.electricity+=produced;
            }else if(facility.facility_type==="oil_power"&&oil>=5*level){
              oil-=5*level;inputUsed.oil+=5*level;const produced=100*level;electricity+=produced;output.electricity+=produced;
            }else if(facility.facility_type==="mine"){
              const deposits=db.prepare("SELECT * FROM natural_resource_deposits WHERE territory_id=? AND resource_type IN ('iron','coal','oil') AND remaining_amount>0 ORDER BY CASE resource_type WHEN 'iron' THEN 1 WHEN 'coal' THEN 2 ELSE 3 END").all(facility.territory_id);
              if(deposits.length){
                const d=deposits[0],amount=Math.min(d.remaining_amount,15*level);
                db.prepare("UPDATE natural_resource_deposits SET remaining_amount=remaining_amount-? WHERE id=?").run(amount,d.id);
                if(d.resource_type==="iron"){iron+=amount;output.raw.iron=(output.raw.iron||0)+amount;}
                if(d.resource_type==="coal"){coal+=amount;output.raw.coal=(output.raw.coal||0)+amount;}
                if(d.resource_type==="oil"){oil+=amount;output.raw.oil=(output.raw.oil||0)+amount;}
              }
            }else if(facility.facility_type==="refinery"&&oil>=10*level&&electricity>=10*level){
              oil-=10*level;inputUsed.oil+=10*level;electricity-=10*level;output.energyDemand+=10*level;
              const produced=8*level;fuel+=produced;output.fuel+=produced;
            }else if(facility.facility_type==="factory"&&iron>=10*level&&electricity>=20*level){
              iron-=10*level;inputUsed.iron+=10*level;electricity-=20*level;output.energyDemand+=20*level;
              const steelProduced=12*level,machineryProduced=2*level;
              steel+=steelProduced;machinery+=machineryProduced;output.steel+=steelProduced;output.machinery+=machineryProduced;
            }
          }
          const tx=db.transaction(()=>{
            db.prepare("UPDATE country_economy SET coal=?,oil=?,iron=?,updated_at=last_tick_at WHERE country_code=?").run(coal,oil,iron,country);
            db.prepare("UPDATE country_industry SET electricity=?,steel=?,fuel=?,machinery=?,energy_demand=?,energy_production=?,updated_at=? WHERE country_code=?").run(electricity,steel,fuel,machinery,output.energyDemand,output.electricity,now,country);
            for(const facility of facilities){
              db.prepare("INSERT INTO industrial_production_log(id,country_code,facility_id,facility_type,input_json,output_json,energy_used,created_at) VALUES(?,?,?,?,?,?,?,?)").run(crypto.randomUUID(),country,facility.id,facility.facility_type,JSON.stringify(inputUsed),JSON.stringify(output),output.energyDemand,now);
            }
            db.prepare("INSERT INTO events(type,payload,created_at) VALUES('industry.production',?,?)").run(JSON.stringify({countryCode:country,output}),now);
          });tx();
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,200,{ok:true,output,industry:db.prepare("SELECT * FROM country_industry WHERE country_code=?").get(country),snapshot});
        }else return json(res,400,{error:"Action industrielle inconnue."});
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,facilities:db.prepare("SELECT * FROM industrial_facilities WHERE country_code=?").all(country),snapshot});
      }catch(error){return json(res,400,{error:error.message||"Opération industrielle impossible."});}
    });return;
  }
  if(req.method==="GET"&&url.pathname==="/api/transport/status"){
    const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
    if(!owner)return json(res,401,{error:"Connexion requise."});
    const country=owner.country_code;
    const hubs=db.prepare("SELECT h.*,c.name AS city_name FROM city_transport_hubs h JOIN cities c ON c.id=h.city_id WHERE h.country_code=? ORDER BY c.name,h.hub_type").all(country);
    const railways=db.prepare("SELECT r.*,a.name AS from_city,b.name AS to_city FROM railway_links r JOIN cities a ON a.id=r.from_city_id JOIN cities b ON b.id=r.to_city_id WHERE r.country_code=? ORDER BY a.name,b.name").all(country);
    const roads=db.prepare("SELECT r.*,a.name AS from_city,b.name AS to_city FROM roads r JOIN cities a ON a.id=r.from_city_id JOIN cities b ON b.id=r.to_city_id WHERE r.country_code=? ORDER BY r.started_at DESC").all(country);
    const shipments=db.prepare("SELECT * FROM shipments WHERE from_country=? OR to_country=? ORDER BY dispatched_at DESC LIMIT 50").all(country,country);
    const projects=db.prepare("SELECT * FROM infrastructure_projects WHERE country_code=? ORDER BY created_at DESC LIMIT 50").all(country);
    return json(res,200,{ok:true,countryCode:country,hubs,railways,roads,shipments,projects});
  }
  if(req.method==="POST"&&url.pathname==="/api/transport/action"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,401,{error:"Connexion requise."});
        const country=owner.country_code,now=Date.now(),action=input.action;
        if(action==="build_hub"){
          const city=db.prepare("SELECT * FROM cities WHERE id=? AND country_code=?").get(String(input.cityId||""),country);
          const type=input.hubType;
          if(!city||!["rail_station","airport"].includes(type))return json(res,400,{error:"Ville ou infrastructure invalide."});
          const control=db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(city.territory_id);
          if(control?.owner_country!==country)return json(res,403,{error:"Vous devez contrôler le territoire de cette ville."});
          if(db.prepare("SELECT 1 FROM city_transport_hubs WHERE city_id=? AND hub_type=?").get(city.id,type))return json(res,409,{error:"Cette infrastructure existe déjà dans cette ville."});
          ensureEconomy(country,now);
          const cost=type==="airport"?{gold:1200,wood:300,stone:250}:{gold:500,wood:220,stone:180};
          const stock=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(country);
          if(Object.entries(cost).some(([r,v])=>stock[r]<v))return json(res,409,{error:"Ressources insuffisantes.",required:cost});
          const id=crypto.randomUUID();
          db.transaction(()=>{
            db.prepare("UPDATE country_economy SET gold=gold-?,wood=wood-?,stone=stone-? WHERE country_code=?").run(cost.gold,cost.wood,cost.stone,country);
            db.prepare("INSERT INTO city_transport_hubs(id,country_code,city_id,hub_type,created_at) VALUES(?,?,?,?,?)").run(id,country,city.id,type,now);
            db.prepare("INSERT INTO infrastructure_projects(id,country_code,city_id,project_type,cost_gold,created_at) VALUES(?,?,?,?,?,?)").run(crypto.randomUUID(),country,city.id,type,cost.gold,now);
          })();
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,201,{ok:true,hubId:id,cost,snapshot});
        }
        if(action==="build_railway"){
          const from=db.prepare("SELECT * FROM cities WHERE id=? AND country_code=?").get(String(input.fromCityId||""),country);
          const to=db.prepare("SELECT * FROM cities WHERE id=? AND country_code=?").get(String(input.toCityId||""),country);
          if(!from||!to||from.id===to.id)return json(res,400,{error:"Deux villes de votre pays sont nécessaires."});
          const controlled=[from,to].every(c=>db.prepare("SELECT 1 FROM territory_control WHERE territory_id=? AND owner_country=?").get(c.territory_id,country));
          if(!controlled)return json(res,403,{error:"Vous devez contrôler les deux territoires."});
          const stations=[from,to].every(c=>db.prepare("SELECT 1 FROM city_transport_hubs WHERE city_id=? AND hub_type='rail_station'").get(c.id));
          if(!stations)return json(res,409,{error:"Construisez une gare dans chaque ville avant la liaison ferroviaire."});
          if(db.prepare("SELECT 1 FROM railway_links WHERE (from_city_id=? AND to_city_id=?) OR (from_city_id=? AND to_city_id=?)").get(from.id,to.id,to.id,from.id))return json(res,409,{error:"Une liaison ferroviaire existe déjà."});
          const a=provinceCenter(from.territory_id),b=provinceCenter(to.territory_id);
          const distance=a&&b?Math.hypot((a.x-b.x)*Math.cos((a.y+b.y)*Math.PI/360),a.y-b.y)*111:100;
          const cost={gold:Math.max(300,Math.ceil(distance*12)),iron:Math.max(30,Math.ceil(distance*2)),stone:Math.max(50,Math.ceil(distance*3))};
          ensureEconomy(country,now);const stock=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(country);
          if(Object.entries(cost).some(([r,v])=>stock[r]<v))return json(res,409,{error:"Ressources insuffisantes pour la voie ferrée.",required:cost});
          const id=crypto.randomUUID();
          db.transaction(()=>{
            db.prepare("UPDATE country_economy SET gold=gold-?,iron=iron-?,stone=stone-? WHERE country_code=?").run(cost.gold,cost.iron,cost.stone,country);
            db.prepare("INSERT INTO railway_links(id,country_code,from_city_id,to_city_id,distance,created_at) VALUES(?,?,?,?,?,?)").run(id,country,from.id,to.id,distance,now);
            db.prepare("INSERT INTO infrastructure_projects(id,country_code,city_id,project_type,cost_gold,created_at) VALUES(?,?,?,'railway',?,?)").run(crypto.randomUUID(),country,from.id,cost.gold,now);
          })();
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,201,{ok:true,railwayId:id,distance,cost,snapshot});
        }
        if(action==="upgrade_hub"){
          const hub=db.prepare("SELECT * FROM city_transport_hubs WHERE id=? AND country_code=?").get(String(input.hubId||""),country);
          if(!hub)return json(res,404,{error:"Infrastructure introuvable."});
          if(hub.level>=5)return json(res,409,{error:"Niveau maximal atteint."});
          const costGold=hub.level*500,costIron=hub.level*40;
          ensureEconomy(country,now);
          const tx=db.transaction(()=>{
            const debit=db.prepare("UPDATE country_economy SET gold=gold-?,iron=iron-? WHERE country_code=? AND gold>=? AND iron>=?").run(costGold,costIron,country,costGold,costIron);
            if(debit.changes!==1)throw new Error("Or ou fer insuffisant pour améliorer cette infrastructure.");
            db.prepare("UPDATE city_transport_hubs SET level=level+1 WHERE id=?").run(hub.id);
          });tx();
          const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
          return json(res,200,{ok:true,level:hub.level+1,cost:{gold:costGold,iron:costIron},snapshot});
        }
        return json(res,400,{error:"Action de transport inconnue."});
      }catch(error){return json(res,400,{error:error.message||"Opération de transport impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/transport/dispatch"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const mode=input.mode,resource=String(input.resource||""),amount=Number(input.amount);
        if(!owner||!["rail","air"].includes(mode)||!["food","wood","stone","gold","iron","coal","oil"].includes(resource)||!Number.isInteger(amount)||amount<1||amount>50000)return json(res,400,{error:"Expédition invalide."});
        const from=db.prepare("SELECT * FROM cities WHERE id=? AND country_code=?").get(input.fromCityId,owner.country_code);
        const to=db.prepare("SELECT * FROM cities WHERE id=?").get(input.toCityId);
        if(!from||!to||from.id===to.id)return json(res,400,{error:"Villes de départ ou d'arrivée invalides."});
        if(to.country_code!==owner.country_code){
          const relation=db.prepare("SELECT relation FROM diplomacy WHERE status='active' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) ORDER BY created_at DESC LIMIT 1").get(owner.country_code,to.country_code,to.country_code,owner.country_code);
          if(!relation||!["alliance","non_aggression"].includes(relation.relation))return json(res,409,{error:"Un pacte commercial est nécessaire avec le pays destinataire."});
        }
        const hubType=mode==="rail"?"rail_station":"airport";
        const fromHub=db.prepare("SELECT * FROM city_transport_hubs WHERE city_id=? AND hub_type=?").get(from.id,hubType);
        const toHub=db.prepare("SELECT * FROM city_transport_hubs WHERE city_id=? AND hub_type=?").get(to.id,hubType);
        if(!fromHub||!toHub)return json(res,409,{error:mode==="rail"?"Une gare est nécessaire dans les deux villes.":"Un aéroport est nécessaire dans les deux villes."});
        if(mode==="rail"&& !db.prepare("SELECT 1 FROM railway_links WHERE (from_city_id=? AND to_city_id=?) OR (from_city_id=? AND to_city_id=?)").get(from.id,to.id,to.id,from.id))return json(res,409,{error:"Aucune liaison ferroviaire directe entre ces villes."});
        const a=provinceCenter(from.territory_id),b=provinceCenter(to.territory_id);
        const distance=a&&b?Math.hypot((a.x-b.x)*Math.cos((a.y+b.y)*Math.PI/360),a.y-b.y)*111:100;
        const speed=mode==="air"?1.5:5;
        const duration=Math.max(30,Math.ceil(distance*speed/(Math.min(fromHub.level,toHub.level))));
        ensureEconomy(owner.country_code);
        const stock=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        if(stock[resource]<amount)return json(res,409,{error:"Stock insuffisant pour cette expédition."});
        const id=crypto.randomUUID(),now=Date.now();
        db.transaction(()=>{
          db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(amount,owner.country_code);
          db.prepare("INSERT INTO shipments(id,from_country,to_country,from_city_id,to_city_id,resource,amount,transport,distance,dispatched_at,arrives_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run(id,owner.country_code,to.country_code,from.id,to.id,resource,amount,mode,distance,now,now+duration*1000);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('shipment.dispatched',?,?)").run(JSON.stringify({shipmentId:id,fromCountry:owner.country_code,toCountry:to.country_code,fromCity:from.name,toCity:to.name,resource,amount,distance,transport:mode}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,shipmentId:id,mode,duration,distance,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Transport impossible."});}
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
        db.transaction(() => {
          db.prepare("UPDATE garrisons SET quantity=quantity-? WHERE id=?").run(quantity,garrison.id);
          db.prepare("DELETE FROM garrisons WHERE id=? AND quantity<=0").run(garrison.id);
          db.prepare("INSERT INTO unit_groups(id,country_code,unit_type,quantity,created_at) VALUES(?,?,?,?,?)")
            .run(crypto.randomUUID(),owner.country_code,garrison.unit_type,quantity,Date.now());
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('garrison.released',?,?)")
            .run(JSON.stringify({territoryId:garrison.territory_id,countryCode:owner.country_code,unitType:garrison.unit_type,quantity}),Date.now());
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,snapshot});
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

  if(req.method==="GET"&&url.pathname==="/api/military/campaigns"){
    const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
    if(!owner)return json(res,401,{error:"Connexion requise."});
    const country=owner.country_code;
    const fronts=db.prepare("SELECT f.*,COUNT(g.group_id) AS assigned_groups FROM military_campaign_fronts f LEFT JOIN military_campaign_groups g ON g.front_id=f.id WHERE f.country_code=? GROUP BY f.id ORDER BY f.created_at DESC LIMIT 50").all(country);
    const groups=db.prepare("SELECT g.*,a.front_id,a.status AS campaign_status FROM unit_groups g LEFT JOIN military_campaign_groups a ON a.group_id=g.id AND a.status IN ('assigned','advancing','arrived') WHERE g.country_code=? AND g.unit_type<>'villager' AND g.quantity>0 ORDER BY g.created_at").all(country);
    const activeBattles=db.prepare("SELECT * FROM battles WHERE status='active' AND (attacker_country=? OR defender_country=?) ORDER BY started_at DESC").all(country,country);
    return json(res,200,{ok:true,countryCode:country,fronts,groups,activeBattles});
  }
  if(req.method==="POST"&&url.pathname==="/api/military/campaigns"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,401,{error:"Connexion requise."});
        const enemyCountry=String(input.enemyCountry||"").trim(),targetTerritory=String(input.targetTerritory||"").trim();
        const objective=String(input.objective||"advance");
        if(!enemyCountry||enemyCountry===owner.country_code||!["advance","defend","recapture","capital"].includes(objective))return json(res,400,{error:"Objectif ou pays adverse invalide."});
        const relation=db.prepare("SELECT relation FROM diplomacy WHERE status='active' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) ORDER BY created_at DESC LIMIT 1").get(owner.country_code,enemyCountry,enemyCountry,owner.country_code);
        if(relation?.relation!=="war")return json(res,409,{error:"Une guerre active doit exister avant de créer un front."});
        const expectedOwner=objective==="defend"?owner.country_code:enemyCountry;
        const territory=db.prepare("SELECT territory_id FROM territory_control WHERE territory_id=? AND owner_country=?").get(targetTerritory,expectedOwner);
        if(!territory)return json(res,404,{error:objective==="defend"?"La province défensive doit appartenir à votre pays.":"La province cible n'appartient pas au pays adverse."});
        if(objective==="capital"){
          const capital=db.prepare("SELECT territory_id FROM cities WHERE country_code=? ORDER BY founded_at LIMIT 1").get(enemyCountry);
          if(!capital||capital.territory_id!==targetTerritory)return json(res,400,{error:"L'objectif capitale doit viser la capitale du pays adverse."});
        }
        if(objective==="recapture"){
          const occupation=db.prepare("SELECT former_owner FROM territory_occupations WHERE territory_id=? AND occupying_country=?").get(targetTerritory,enemyCountry);
          if(!occupation||occupation.former_owner!==owner.country_code)return json(res,400,{error:"Cette province n'est pas un territoire occupé appartenant à votre pays."});
        }
        const id=crypto.randomUUID(),now=Date.now();
        db.prepare("INSERT INTO military_campaign_fronts(id,country_code,enemy_country,target_territory,objective,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run(id,owner.country_code,enemyCountry,targetTerritory,objective,now,now);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.campaign_created',?,?)").run(JSON.stringify({frontId:id,countryCode:owner.country_code,enemyCountry,targetTerritory,objective}),now);
        return json(res,201,{ok:true,front:db.prepare("SELECT * FROM military_campaign_fronts WHERE id=?").get(id)});
      }catch(error){return json(res,400,{error:error.message||"Création du front impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/units/move"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const playerId=authenticatedPlayerId(req);
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(playerId);
        if(!owner)return json(res,401,{error:"Connexion requise."});
        const group=db.prepare("SELECT * FROM unit_groups WHERE id=? AND country_code=? AND unit_type<>'villager' AND quantity>0").get(input.groupId,owner.country_code);
        if(!group)return json(res,403,{error:"Cette armée ne vous appartient pas."});
        const x=Number(input.x),y=Number(input.y);
        if(!Number.isFinite(x)||!Number.isFinite(y)||x < -180||x > 180||y < -90||y > 90)
          return json(res,400,{error:"Coordonnées de destination invalides."});
        const battle=db.prepare("SELECT 1 FROM battles WHERE status='active' AND (attacker_group_id=? OR defender_group_id=?)").get(group.id,group.id);
        if(battle)return json(res,409,{error:"Une armée engagée dans une bataille ne peut pas recevoir d'ordre de déplacement."});
        let targetTerritory=null;
        for(const feature of provinceFeatures){
          const geometry=feature.geometry,properties=feature.properties||{};
          if(!geometry||!properties.adm1_code)continue;
          const control=db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(properties.adm1_code);
          if(!control||control.owner_country!==owner.country_code)continue;
          const polygons=geometry.type==="Polygon"?[geometry.coordinates]:geometry.type==="MultiPolygon"?geometry.coordinates:[];
          let inside=false;
          for(const polygon of polygons){
            if(!polygon||!polygon.length||!pointInRing(x,y,polygon[0]))continue;
            let hole=false;
            for(let h=1;h<polygon.length;h++)if(pointInRing(x,y,polygon[h])){hole=true;break;}
            if(!hole){inside=true;break;}
          }
          if(inside){targetTerritory=properties.adm1_code;break;}
        }
        if(!targetTerritory)return json(res,409,{error:"Les déplacements directs sont limités à vos provinces contrôlées. Utilisez les campagnes militaires pour avancer en territoire ennemi."});
        const route=landRouter.buildRoute({x:group.x,y:group.y},{x,y});
        if(!route||!route.length)return json(res,409,{error:"Aucun itinéraire terrestre praticable vers cette destination."});
        const now=Date.now(),orderId=crypto.randomUUID();
        db.transaction(()=>{
          db.prepare("UPDATE unit_orders SET status='replaced' WHERE group_id=? AND status='moving'").run(group.id);
          db.prepare("INSERT INTO unit_orders(id,group_id,country_code,order_type,target_x,target_y,issued_at,last_update_at,path_json,path_progress,status) VALUES(?,?,?,'move',?,?,?,?,?,0,'moving')").run(orderId,group.id,owner.country_code,x,y,now,now,JSON.stringify(route));
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.unit_move_order',?,?)").run(JSON.stringify({orderId,groupId:group.id,countryCode:owner.country_code,targetTerritory,x,y}),now);
        })();
        const snapshot=advanceWorld();
        broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,orderId,groupId:group.id,targetTerritory,target:{x,y},snapshot});
      }catch(error){return json(res,400,{error:error.message||"Ordre de déplacement impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/military/campaigns/order"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,401,{error:"Connexion requise."});
        const front=db.prepare("SELECT * FROM military_campaign_fronts WHERE id=? AND country_code=? AND status='active'").get(input.frontId,owner.country_code);
        const group=db.prepare("SELECT * FROM unit_groups WHERE id=? AND country_code=? AND unit_type<>'villager' AND quantity>0").get(input.groupId,owner.country_code);
        if(!front||!group)return json(res,403,{error:"Front ou groupe militaire non autorisé."});
        const relation=db.prepare("SELECT relation FROM diplomacy WHERE status='active' AND ((from_country=? AND to_country=?) OR (from_country=? AND to_country=?)) ORDER BY created_at DESC LIMIT 1").get(owner.country_code,front.enemy_country,front.enemy_country,owner.country_code);
        if(relation?.relation!=="war")return json(res,409,{error:"Le front ne peut plus avancer : la guerre n'est plus active."});
        const expectedOwner=front.objective==="defend"?owner.country_code:front.enemy_country;
        const target=db.prepare("SELECT territory_id FROM territory_control WHERE territory_id=? AND owner_country=?").get(front.target_territory,expectedOwner);
        if(!target)return json(res,409,{error:"La province cible a changé de propriétaire."});
        const battle=db.prepare("SELECT 1 FROM battles WHERE status='active' AND (attacker_group_id=? OR defender_group_id=?)").get(group.id,group.id);
        if(battle)return json(res,409,{error:"Cette unité est déjà engagée dans une bataille."});
        const center=provinceCenter(front.target_territory);
        if(!center)return json(res,409,{error:"Centre géographique de la province indisponible."});
        const route=landRouter.buildRoute({x:group.x,y:group.y},center);
        if(!route||!route.length)return json(res,409,{error:"Aucun itinéraire terrestre praticable vers cette province."});
        const now=Date.now(),orderId=crypto.randomUUID();
        db.transaction(()=>{
          db.prepare("UPDATE unit_orders SET status='replaced' WHERE group_id=? AND status='moving'").run(group.id);
          db.prepare("INSERT INTO unit_orders(id,group_id,country_code,order_type,target_x,target_y,issued_at,last_update_at,path_json,path_progress,status) VALUES(?,?,?,'campaign',?,?,?,?,?,0,'moving')").run(orderId,group.id,owner.country_code,center.x,center.y,now,now,JSON.stringify(route));
          db.prepare("INSERT INTO military_campaign_groups(front_id,group_id,country_code,status,assigned_at,updated_at) VALUES(?,?,?,'advancing',?,?) ON CONFLICT(front_id,group_id) DO UPDATE SET status='advancing',assigned_at=excluded.assigned_at,updated_at=excluded.updated_at").run(front.id,group.id,owner.country_code,now,now);
          db.prepare("UPDATE military_campaign_fronts SET updated_at=? WHERE id=?").run(now,front.id);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.campaign_order',?,?)").run(JSON.stringify({frontId:front.id,groupId:group.id,countryCode:owner.country_code,targetTerritory:front.target_territory,orderId}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,frontId:front.id,groupId:group.id,targetTerritory:front.target_territory,path:route,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Ordre de campagne impossible."});}
    });return;
  }
  if(req.method==="GET"&&url.pathname==="/api/military/field"){
    const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
    if(!owner)return json(res,401,{error:"Connexion requise."});
    const country=owner.country_code;
    const groups=db.prepare("SELECT g.*,c.name AS commander_name,f.formation FROM unit_groups g LEFT JOIN military_commanders c ON c.id=g.commander_id LEFT JOIN unit_group_formations f ON f.group_id=g.id WHERE g.country_code=? AND g.unit_type<>'villager' AND g.quantity>0 ORDER BY g.created_at").all(country);
    const garrisons=db.prepare("SELECT * FROM garrisons WHERE owner_country=? ORDER BY territory_id").all(country);
    const battles=db.prepare("SELECT b.*,a.unit_type AS attacker_type,a.quantity AS attacker_quantity,d.unit_type AS defender_type,d.quantity AS defender_quantity FROM battles b LEFT JOIN unit_groups a ON a.id=b.attacker_group_id LEFT JOIN unit_groups d ON d.id=b.defender_group_id WHERE b.status='active' AND (b.attacker_country=? OR b.defender_country=?) ORDER BY b.started_at DESC").all(country,country);
    const commanders=db.prepare("SELECT c.*,COUNT(g.id) AS assigned_groups FROM military_commanders c LEFT JOIN unit_groups g ON g.commander_id=c.id AND g.quantity>0 WHERE c.country_code=? GROUP BY c.id ORDER BY c.rank DESC,c.experience DESC").all(country);
    return json(res,200,{ok:true,countryCode:country,groups,garrisons,battles,commanders});
  }
  if(req.method==="POST"&&url.pathname==="/api/military/formation"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}"),owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const group=db.prepare("SELECT * FROM unit_groups WHERE id=? AND country_code=? AND unit_type<>'villager' AND quantity>0").get(input.groupId,owner?.country_code||"");
        const formation=String(input.formation||"");
        const allowed=["line","wedge","square","dispersed","shield_wall"];
        const compatible={line:["infantry","archer","cavalry","siege","scout"],wedge:["infantry","cavalry","scout"],square:["infantry","archer"],dispersed:["archer","scout","infantry"],shield_wall:["infantry"]};
        if(!owner||!group||!allowed.includes(formation)||!compatible[formation].includes(group.unit_type))return json(res,400,{error:"Formation incompatible avec cette unité ou groupe non autorisé."});
        const now=Date.now();
        db.prepare("INSERT INTO unit_group_formations(group_id,country_code,formation,updated_at) VALUES(?,?,?,?) ON CONFLICT(group_id) DO UPDATE SET formation=excluded.formation,updated_at=excluded.updated_at").run(group.id,owner.country_code,formation,now);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.formation_changed',?,?)").run(JSON.stringify({groupId:group.id,countryCode:owner.country_code,formation}),now);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,groupId:group.id,formation,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Changement de formation impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/military/commander"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const name=String(input.name||"").trim().slice(0,50);
        const rank=input.rank==="marshal"?"marshal":"general";
        if(!owner||name.length<2)return json(res,400,{error:"Nom du commandant invalide ou connexion requise."});
        const count=db.prepare("SELECT COUNT(*) AS n FROM military_commanders WHERE country_code=?").get(owner.country_code).n;
        if(rank==="marshal"&&db.prepare("SELECT 1 FROM military_commanders WHERE country_code=? AND rank='marshal'").get(owner.country_code))
          return json(res,409,{error:"Votre pays possède déjà un maréchal."});
        if(rank==="general"&&count>=5)return json(res,409,{error:"Limite de cinq généraux atteinte."});
        ensureEconomy(owner.country_code);
        const cost=rank==="marshal"?{gold:400,iron:80}:{gold:180,iron:25};
        const stock=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        for(const [resource,amount] of Object.entries(cost))if((stock[resource]||0)<amount)return json(res,409,{error:"Ressources insuffisantes : "+resource});
        const id=crypto.randomUUID(),now=Date.now();
        db.transaction(()=>{
          db.prepare("UPDATE country_economy SET gold=gold-?,iron=iron-? WHERE country_code=?").run(cost.gold,cost.iron,owner.country_code);
          db.prepare("INSERT INTO military_commanders(id,country_code,name,rank,created_at) VALUES(?,?,?,?,?)").run(id,owner.country_code,name,rank,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.commander_appointed',?,?)").run(JSON.stringify({id,countryCode:owner.country_code,name,rank}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,commanderId:id,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Nom de commandant invalide."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/military/assign"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const commander=db.prepare("SELECT * FROM military_commanders WHERE id=? AND country_code=?").get(input.commanderId,owner?.country_code||"");
        const group=db.prepare("SELECT * FROM unit_groups WHERE id=? AND country_code=? AND unit_type<>'villager'").get(input.groupId,owner?.country_code||"");
        if(!owner||!commander||!group)return json(res,403,{error:"Commandant ou groupe militaire non autorisé."});
        const maxGroups=commander.rank==="marshal"?8:3;
        const assigned=db.prepare("SELECT COUNT(*) AS n FROM unit_groups WHERE commander_id=? AND id<>?").get(commander.id,group.id).n;
        if(assigned>=maxGroups)return json(res,409,{error:"Ce commandant dirige déjà le nombre maximal de groupes."});
        db.prepare("UPDATE unit_groups SET commander_id=? WHERE id=?").run(commander.id,group.id);
        db.prepare("UPDATE military_commanders SET experience=experience+1 WHERE id=?").run(commander.id);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.command_assigned',?,?)").run(JSON.stringify({commanderId:commander.id,groupId:group.id,countryCode:owner.country_code}),Date.now());
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Affectation impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/military/resupply"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const group=db.prepare("SELECT * FROM unit_groups WHERE id=? AND country_code=? AND unit_type<>'villager'").get(input.groupId,owner?.country_code||"");
        if(!owner||!group)return json(res,403,{error:"Groupe militaire non autorisé."});
        const days=Math.max(1,Math.min(7,Math.floor(Number(input.days)||3)));
        const current=Math.max(0,group.supply_days||0),needed=Math.max(0,days-current);
        const foodCost=Math.ceil(Math.max(1,Math.ceil(group.quantity/20))*24*needed);
        const stock=db.prepare("SELECT food FROM country_economy WHERE country_code=?").get(owner.country_code);
        if((stock?.food||0)<foodCost)return json(res,409,{error:"Nourriture insuffisante pour ce ravitaillement."});
        db.transaction(()=>{
          db.prepare("UPDATE country_economy SET food=food-? WHERE country_code=?").run(foodCost,owner.country_code);
          db.prepare("UPDATE unit_groups SET supply_days=?,morale=MIN(100,morale+15),last_supply_at=? WHERE id=?").run(days,Date.now(),group.id);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.resupplied',?,?)").run(JSON.stringify({groupId:group.id,countryCode:owner.country_code,days,foodCost}),Date.now());
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,foodCost,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Ravitaillement impossible."});}
    });return;
  }

  if(req.method==="POST"&&url.pathname==="/api/military/research"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const technology=String(input.technology||"");
        if(!owner||!["metallurgy","tactics","engineering"].includes(technology))return json(res,400,{error:"Recherche invalide ou connexion requise."});
        const academy=db.prepare("SELECT COUNT(*) AS count FROM construction WHERE country_code=? AND building_type='military_academy' AND completed=1").get(owner.country_code).count;
        if(!academy)return json(res,409,{error:"Construisez une académie militaire pour lancer des recherches."});
        const current=db.prepare("SELECT level FROM military_technologies WHERE country_code=? AND technology=?").get(owner.country_code,technology)?.level||0;
        if(current>=3)return json(res,409,{error:"Cette technologie est déjà au niveau maximal."});
        const next=current+1, cost={gold:100*next,iron:40*next,wood:50*next};
        const stock=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        for(const [resource,amount] of Object.entries(cost))if((stock[resource]||0)<amount)return json(res,409,{error:"Ressources insuffisantes : "+resource});
        const now=Date.now();
        db.transaction(()=>{
          db.prepare("UPDATE country_economy SET gold=gold-?,iron=iron-?,wood=wood-? WHERE country_code=?").run(cost.gold,cost.iron,cost.wood,owner.country_code);
          db.prepare("INSERT INTO military_technologies(country_code,technology,level,updated_at) VALUES(?,?,?,?) ON CONFLICT(country_code,technology) DO UPDATE SET level=excluded.level,updated_at=excluded.updated_at").run(owner.country_code,technology,next,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('military.research_completed',?,?)").run(JSON.stringify({countryCode:owner.country_code,technology,level:next}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,technology,level:next,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Recherche impossible."});}
    });return;
  }
  if(req.method==="GET"&&url.pathname==="/api/science/status"){
    const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
    if(!owner)return json(res,401,{error:"Connexion requise."});
    const country=owner.country_code,now=Date.now();
    db.prepare("INSERT OR IGNORE INTO research_labs(country_code,science_points,last_tick_at) VALUES(?,0,?)").run(country,now);
    db.prepare("INSERT OR IGNORE INTO country_eras(country_code,era,updated_at) VALUES(?,0,?)").run(country,now);
    const lab=db.prepare("SELECT * FROM research_labs WHERE country_code=?").get(country);
    const era=db.prepare("SELECT era FROM country_eras WHERE country_code=?").get(country).era;
    const buildings=db.prepare("SELECT building_type,COUNT(*) AS count FROM construction WHERE country_code=? AND completed=1 AND building_type IN ('university','research_center','school') GROUP BY building_type").all(country);
    const technologies=db.prepare("SELECT technology,level,updated_at FROM scientific_research WHERE country_code=? ORDER BY technology").all(country);
    return json(res,200,{ok:true,countryCode:country,era,sciencePoints:lab.science_points,lastLabCycleAt:lab.last_tick_at,buildings,technologies,availableTechnologies:SCIENTIFIC_TECHNOLOGIES.map(t=>({id:t.id,name:t.name,category:t.category,era:t.era,max:t.max}))});
  }
  if(req.method==="POST"&&url.pathname==="/api/science/lab-cycle"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,401,{error:"Connexion requise."});
        const country=owner.country_code,now=Date.now();
        db.prepare("INSERT OR IGNORE INTO research_labs(country_code,science_points,last_tick_at) VALUES(?,0,?)").run(country,now);
        const elapsed=now-db.prepare("SELECT last_tick_at FROM research_labs WHERE country_code=?").get(country).last_tick_at;
        if(elapsed<6*60*60*1000)return json(res,409,{error:"Un cycle scientifique est possible toutes les six heures.",nextCycleAt:now+(6*60*60*1000-elapsed)});
        const counts=db.prepare("SELECT building_type,COUNT(*) AS n FROM construction WHERE country_code=? AND completed=1 AND building_type IN ('university','research_center','school') GROUP BY building_type").all(country);
        const n=Object.fromEntries(counts.map(x=>[x.building_type,x.n]));
        const labs=(n.university||0)*12+(n.research_center||0)*20+(n.school||0)*3;
        if(!labs)return json(res,409,{error:"Construisez une école, une université ou un centre de recherche."});
        const education=db.prepare("SELECT education FROM national_demographics WHERE country_code=?").get(country)?.education||40;
        const era=db.prepare("SELECT era FROM country_eras WHERE country_code=?").get(country)?.era||0;
        const points=Math.max(1,Math.floor(labs*(0.5+education/100)*(1+era*.08)));
        db.prepare("UPDATE research_labs SET science_points=science_points+?,last_tick_at=? WHERE country_code=?").run(points,now,country);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('science.lab_cycle',?,?)").run(JSON.stringify({countryCode:country,points}),now);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,points,sciencePoints:db.prepare("SELECT science_points FROM research_labs WHERE country_code=?").get(country).science_points,nextCycleAt:now+6*60*60*1000,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Cycle scientifique impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/science/research"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        const tech=SCIENTIFIC_TECHNOLOGIES.find(item=>item.id===input.technology);
        if(!owner||!tech)return json(res,400,{error:"Recherche inconnue ou connexion requise."});
        const era=db.prepare("SELECT era FROM country_eras WHERE country_code=?").get(owner.country_code)?.era||0;
        if(era<tech.era)return json(res,409,{error:"Cette découverte nécessite l'époque : "+HISTORICAL_ERAS[tech.era].name+"."});
        const lab=db.prepare("SELECT COUNT(*) AS count FROM construction WHERE country_code=? AND building_type IN ('university','research_center') AND completed=1").get(owner.country_code).count;
        if(!lab)return json(res,409,{error:"Construisez une université ou un centre de recherche pour étudier."});
        const current=db.prepare("SELECT level FROM scientific_research WHERE country_code=? AND technology=?").get(owner.country_code,tech.id)?.level||0;
        if(current>=tech.max)return json(res,409,{error:"Cette technologie est au niveau maximal."});
        db.prepare("INSERT OR IGNORE INTO research_labs(country_code,science_points,last_tick_at) VALUES(?,0,?)").run(owner.country_code,Date.now());
        const scienceCost=20*(current+1);
        const labPoints=db.prepare("SELECT science_points FROM research_labs WHERE country_code=?").get(owner.country_code).science_points;
        if(labPoints<scienceCost)return json(res,409,{error:"Points scientifiques insuffisants.",requiredSciencePoints:scienceCost,availableSciencePoints:labPoints});
        const cost=Object.fromEntries(Object.entries(tech.cost).map(([key,value])=>[key,value*(current+1)]));
        const stock=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        for(const [resource,amount] of Object.entries(cost))if((stock?.[resource]||0)<amount)return json(res,409,{error:"Ressources insuffisantes : "+resource});
        const now=Date.now();
        db.transaction(()=>{
          for(const [resource,amount] of Object.entries(cost))db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(amount,owner.country_code);
          db.prepare("UPDATE research_labs SET science_points=science_points-? WHERE country_code=? AND science_points>=?").run(scienceCost,owner.country_code,scienceCost);
          db.prepare("INSERT INTO scientific_research(country_code,technology,level,updated_at) VALUES(?,?,1,?) ON CONFLICT(country_code,technology) DO UPDATE SET level=level+1,updated_at=excluded.updated_at").run(owner.country_code,tech.id,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('science.research_completed',?,?)").run(JSON.stringify({countryCode:owner.country_code,technology:tech.id,level:current+1}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,technology:tech.name,level:current+1,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Recherche impossible."});}
    });return;
  }
  if(req.method==="POST"&&url.pathname==="/api/era/advance"){
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,401,{error:"Connexion requise."});
        db.prepare("INSERT OR IGNORE INTO country_eras(country_code,era,updated_at) VALUES(?,0,?)").run(owner.country_code,Date.now());
        const current=db.prepare("SELECT era FROM country_eras WHERE country_code=?").get(owner.country_code).era;
        const next=HISTORICAL_ERAS[current+1];
        if(!next)return json(res,409,{error:"Votre civilisation a atteint la dernière époque disponible."});
        const techLevel=db.prepare("SELECT COALESCE(SUM(level),0) AS total FROM military_technologies WHERE country_code=?").get(owner.country_code).total;
        const requiredTech=current===0?0:current===1?1:current===2?2:current===3?3:current===4?5:7;
        if(techLevel<requiredTech)return json(res,409,{error:"Recherche insuffisante : développez vos technologies militaires avant de changer d'époque."});
        const stock=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        for(const [resource,amount] of Object.entries(next.cost))if((stock[resource]||0)<amount)return json(res,409,{error:"Ressources insuffisantes : "+resource});
        const now=Date.now();
        db.transaction(()=>{
          for(const [resource,amount] of Object.entries(next.cost))if(amount)db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(amount,owner.country_code);
          db.prepare("UPDATE country_eras SET era=?,updated_at=? WHERE country_code=?").run(next.id,now,owner.country_code);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('civilization.era_advanced',?,?)").run(JSON.stringify({countryCode:owner.country_code,era:next.id,name:next.name}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,era:next,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Progression impossible."});}
    });return;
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
        db.prepare("INSERT OR IGNORE INTO country_eras(country_code,era,updated_at) VALUES(?,0,?)").run(owner.country_code,Date.now());
        const currentEra=db.prepare("SELECT era FROM country_eras WHERE country_code=?").get(owner.country_code).era;
        const unitEra={villager:0,infantry:0,archer:0,cavalry:1,scout:0}[input.unitType]||0;
        if(currentEra<unitEra)return json(res,409,{error:"Cette unité nécessite l'époque : "+HISTORICAL_ERAS[unitEra].name+"."});

        ensureEconomy(owner.country_code); ensurePopulation(owner.country_code);
        const economy = db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        const population = db.prepare("SELECT * FROM country_population WHERE country_code=?").get(owner.country_code);
        if (population.population < spec.population * quantity) return json(res, 409, { error: "Population insuffisante" });
        for (const [resource, cost] of Object.entries(spec.cost)) {
          if (economy[resource] < cost * quantity) return json(res, 409, { error: "Ressources insuffisantes : " + resource });
        }
        if(input.unitType!=="villager"){
          const barracks=db.prepare("SELECT COUNT(*) AS count FROM construction WHERE country_code=? AND building_type='barracks' AND completed=1").get(owner.country_code).count;
          if(!barracks)return json(res,409,{error:"Construisez d'abord une caserne militaire."});
          const industry=db.prepare("SELECT * FROM country_military_industry WHERE country_code=?").get(owner.country_code);
          const tech=db.prepare("SELECT level FROM military_technologies WHERE country_code=? AND technology='metallurgy'").get(owner.country_code)?.level||0;
          const weaponsNeeded=(input.unitType==="infantry"||input.unitType==="archer"?quantity:0);
          const armorNeeded=(input.unitType==="cavalry"?quantity*2:0);
          if((industry?.weapons||0)<weaponsNeeded||(industry?.armor||0)<armorNeeded)
            return json(res,409,{error:"Équipement militaire insuffisant. Construisez un arsenal et attendez la production d'armes et d'armures."});
        }
        const id=crypto.randomUUID(), startedAt=Date.now();
        db.transaction(() => {
          for (const [resource,cost] of Object.entries(spec.cost))
            db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(cost*quantity,owner.country_code);
          db.prepare("UPDATE country_population SET population=population-? WHERE country_code=?").run(spec.population*quantity,owner.country_code);
          if(input.unitType!=="villager"){
            const weaponsNeeded=input.unitType==="infantry"||input.unitType==="archer"?quantity:0;
            const armorNeeded=input.unitType==="cavalry"?quantity*2:0;
            db.prepare("UPDATE country_military_industry SET weapons=weapons-?,armor=armor-? WHERE country_code=?").run(weaponsNeeded,armorNeeded,owner.country_code);
          }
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
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES(?,?,?)")
            .run("country.claimed", JSON.stringify({ playerId, countryCode: country.code }), Date.now());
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

  if (req.method === "POST" && url.pathname === "/api/city-district-building") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input = JSON.parse(body || "{}");
        const playerId = authenticatedPlayerId(req);
        const owner = db.prepare("SELECT country_code FROM players WHERE player_id=?").get(playerId);
        if (!owner) return json(res,403,{error:"Connectez-vous pour construire dans un quartier."});
        const district = db.prepare("SELECT d.*,c.country_code,c.territory_id FROM city_districts d JOIN cities c ON c.id=d.city_id WHERE d.id=?").get(input.districtId);
        if (!district || district.country_code !== owner.country_code) return json(res,403,{error:"Ce quartier n'appartient pas à votre pays."});
        const control = db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(district.territory_id);
        if (!control || control.owner_country !== owner.country_code) return json(res,403,{error:"Vous devez contrôler la province de cette ville."});
        const allowed = {
          residential:["house"],
          commercial:["market"],
          industrial:["workshop"],
          agricultural:["farm"]
        };
        const buildingType=String(input.buildingType||"");
        if (!(allowed[district.district_type]||[]).includes(buildingType)) return json(res,400,{error:"Ce bâtiment ne correspond pas à ce type de quartier."});
        const spec=BUILDINGS[buildingType];
        if (!spec) return json(res,400,{error:"Bâtiment inconnu."});
        ensureEconomy(owner.country_code);
        const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        for (const [resource,cost] of Object.entries(spec.cost)) {
          if (Number(economy[resource]||0)<cost) return json(res,409,{error:"Ressources insuffisantes : "+resource,required:spec.cost});
        }
        const now=Date.now(),id=crypto.randomUUID();
        db.transaction(()=>{
          for (const [resource,cost] of Object.entries(spec.cost))
            db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(cost,owner.country_code);
          db.prepare("INSERT INTO city_district_buildings(id,district_id,building_type,created_at) VALUES(?,?,?,?)").run(id,district.id,buildingType,now);
          if(buildingType==="house") db.prepare("UPDATE cities SET prosperity=MIN(100,prosperity+1) WHERE id=?").run(district.city_id);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('city.district_building_constructed',?,?)")
            .run(JSON.stringify({buildingId:id,districtId:district.id,cityId:district.city_id,countryCode:owner.country_code,buildingType}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,buildingId:id,buildingType,snapshot});
      } catch(error) { return json(res,400,{error:error.message||"Invalid JSON"}); }
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/city-district-upgrade") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input = JSON.parse(body || "{}");
        const playerId = authenticatedPlayerId(req);
        const owner = db.prepare("SELECT country_code FROM players WHERE player_id=?").get(playerId);
        if (!owner) return json(res,403,{error:"Connectez-vous pour développer un quartier."});
        const district = db.prepare("SELECT d.*,c.country_code,c.territory_id FROM city_districts d JOIN cities c ON c.id=d.city_id WHERE d.id=?").get(input.districtId);
        if (!district || district.country_code !== owner.country_code)
          return json(res,403,{error:"Ce quartier n'appartient pas à votre pays."});
        const control = db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(district.territory_id);
        if (!control || control.owner_country !== owner.country_code)
          return json(res,403,{error:"Vous devez contrôler la province de cette ville."});
        if (district.level >= 10) return json(res,409,{error:"Ce quartier a déjà atteint le niveau maximal."});
        const costsByType = {
          residential:{wood:30,stone:10,gold:5},
          commercial:{wood:25,stone:15,gold:10},
          industrial:{wood:40,stone:25,gold:10},
          agricultural:{wood:20,stone:10,gold:5}
        };
        const multiplier = district.level;
        const costs = Object.fromEntries(Object.entries(costsByType[district.district_type]).map(([key,value])=>[key,value*multiplier]));
        ensureEconomy(owner.country_code);
        const now = Date.now();
        db.transaction(() => {
          for (const [resource,cost] of Object.entries(costs)) {
            const debit=db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=? AND "+resource+">=?").run(cost,owner.country_code,cost);
            if (debit.changes !== 1) throw new Error("Ressources insuffisantes : "+resource);
          }
          db.prepare("UPDATE city_districts SET level=? WHERE id=? AND level=?").run(district.level+1,district.id,district.level);
          db.prepare("UPDATE cities SET prosperity=MIN(100,prosperity+1) WHERE id=?").run(district.city_id);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('city.district_upgraded',?,?)")
            .run(JSON.stringify({districtId:district.id,cityId:district.city_id,countryCode:owner.country_code,districtType:district.district_type,level:district.level+1,cost:costs}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,districtId:district.id,level:district.level+1,snapshot});
      } catch(error) { return json(res,400,{error:error.message||"Invalid JSON"}); }
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/disaster-repair") {
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10_000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,403,{error:"Connectez-vous pour organiser la reconstruction."});
        const building=db.prepare("SELECT * FROM buildings WHERE id=? AND country_code=?").get(input.buildingId,owner.country_code);
        if(!building)return json(res,404,{error:"Bâtiment introuvable ou non contrôlé."});
        const control=db.prepare("SELECT 1 FROM territory_control WHERE territory_id=? AND owner_country=?").get(building.territory_id,owner.country_code);
        if(!control)return json(res,403,{error:"Vous devez contrôler la province pour la reconstruire."});
        const damage=Math.max(0,100-building.durability);
        if(damage===0)return json(res,409,{error:"Ce bâtiment n'a pas besoin de réparation."});
        let worker=null;
        if(input.workerGroupId){
          worker=db.prepare("SELECT * FROM unit_groups WHERE id=? AND country_code=? AND unit_type='villager' AND quantity>0").get(input.workerGroupId,owner.country_code);
          if(!worker)return json(res,400,{error:"Groupe de villageois de secours invalide."});
          if(db.prepare("SELECT 1 FROM construction_workers WHERE group_id=? AND status='working'").get(worker.id))
            return json(res,409,{error:"Ces villageois sont déjà affectés à un chantier."});
        }
        ensureEconomy(owner.country_code);
        const protection=db.prepare("SELECT COUNT(*) AS count FROM buildings WHERE territory_id=? AND country_code=? AND completed=1 AND building_type IN ('hospital','civic_hall')").get(building.territory_id,owner.country_code)?.count||0;
        const factor=protection?0.8:1;
        const costs={wood:Math.ceil(damage*0.8*factor),stone:Math.ceil(damage*0.55*factor),gold:Math.ceil(damage*0.25*factor)};
        const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        for(const [resource,cost] of Object.entries(costs))if(economy[resource]<cost)
          return json(res,409,{error:"Ressources insuffisantes : "+resource,required:costs});
        const now=Date.now();
        db.transaction(()=>{
          for(const [resource,cost] of Object.entries(costs)){
            const debit=db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=? AND "+resource+">=?").run(cost,owner.country_code,cost);
            if(debit.changes!==1)throw new Error("Ressources insuffisantes : "+resource);
          }
          db.prepare("UPDATE buildings SET durability=100 WHERE id=? AND country_code=?").run(building.id,owner.country_code);
          db.prepare("UPDATE cities SET prosperity=MIN(100,prosperity+?) WHERE territory_id=?").run(Math.max(1,Math.floor(damage/20)),building.territory_id);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('disaster.repair_completed',?,?)")
            .run(JSON.stringify({buildingId:building.id,territoryId:building.territory_id,countryCode:owner.country_code,workerGroupId:worker?.id||null,costs,protectionBonus:Boolean(protection)}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,buildingId:building.id,costs,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/territory/administration") {
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const playerId=authenticatedPlayerId(req);
        const owner=playerId?db.prepare("SELECT country_code FROM players WHERE player_id=?").get(playerId):null;
        if(!owner)return json(res,403,{error:"Connectez-vous pour administrer vos provinces."});
        const territoryId=String(input.territoryId||"");
        const territory=db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(territoryId);
        if(!territory||territory.owner_country!==owner.country_code)return json(res,403,{error:"Vous ne contrôlez pas cette province."});
        if(db.prepare("SELECT 1 FROM territory_occupations WHERE territory_id=? AND integrated_at IS NULL").get(territoryId))return json(res,409,{error:"Cette province est encore occupée."});
        const model=String(input.model||""),level=Number(input.level);
        if(!["centralized","decentralized","autonomous"].includes(model))return json(res,400,{error:"Modèle administratif invalide."});
        if(!Number.isInteger(level)||level<1||level>5)return json(res,400,{error:"Niveau administratif invalide."});
        const current=db.prepare("SELECT * FROM territory_administration WHERE territory_id=? AND country_code=?").get(territoryId,owner.country_code);
        const oldLevel=current?current.administration_level:1;
        if(level>oldLevel+1||level<oldLevel)return json(res,409,{error:"Progressez un niveau à la fois."});
        const factor=level>oldLevel?level:0,costs={gold:factor*60,wood:factor*30,stone:factor*25};
        ensureEconomy(owner.country_code);
        const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        for(const [resource,cost] of Object.entries(costs)){if(economy[resource]<cost)return json(res,409,{error:"Ressources insuffisantes : "+resource,required:costs});}
        const governor=String(input.governorName||"").trim().slice(0,80),now=Date.now();
        db.transaction(()=>{
          if(factor)db.prepare("UPDATE country_economy SET gold=gold-?,wood=wood-?,stone=stone-? WHERE country_code=?").run(costs.gold,costs.wood,costs.stone,owner.country_code);
          db.prepare("INSERT INTO territory_administration(territory_id,country_code,administrative_model,administration_level,governor_name,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(territory_id) DO UPDATE SET country_code=excluded.country_code,administrative_model=excluded.administrative_model,administration_level=excluded.administration_level,governor_name=excluded.governor_name,updated_at=excluded.updated_at").run(territoryId,owner.country_code,model,level,governor,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('territory.administration_updated',?,?)").run(JSON.stringify({territoryId,countryCode:owner.country_code,model,level,governor}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,costs,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/government/update") {
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10_000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const playerId=authenticatedPlayerId(req);
        const owner=playerId?db.prepare("SELECT country_code FROM players WHERE player_id=?").get(playerId):null;
        if(!owner)return json(res,403,{error:"Connectez-vous pour administrer votre gouvernement national."});
        const governmentType=String(input.governmentType||"");
        const allowed=["presidential_republic","parliamentary_republic","constitutional_monarchy","absolute_monarchy","federation","one_party_state","transitional"];
        if(!allowed.includes(governmentType))return json(res,400,{error:"Forme de gouvernement invalide."});
        const headOfState=String(input.headOfState||"").trim().slice(0,80);
        const headOfGovernment=String(input.headOfGovernment||"").trim().slice(0,80);
        const current=db.prepare("SELECT * FROM country_governments WHERE country_code=?").get(owner.country_code);
        if(!current)return json(res,404,{error:"Fiche gouvernementale introuvable pour cet État."});
        const now=Date.now();
        db.prepare("UPDATE country_governments SET government_type=?,head_of_state=?,head_of_government=?,updated_at=? WHERE country_code=?")
          .run(governmentType,headOfState,headOfGovernment,now,owner.country_code);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('government.updated',?,?)")
          .run(JSON.stringify({countryCode:owner.country_code,governmentType,headOfState,headOfGovernment}),now);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/regional-council/establish") {
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10_000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,403,{error:"Connectez-vous pour établir un conseil régional."});
        const government=db.prepare("SELECT * FROM liberated_governments WHERE territory_id=? AND country_code=?").get(input.territoryId,owner.country_code);
        const territory=db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(input.territoryId);
        if(!government||territory?.owner_country!==owner.country_code)return json(res,403,{error:"Cette province libérée n'est pas sous votre contrôle."});
        if(db.prepare("SELECT 1 FROM regional_councils WHERE territory_id=?").get(input.territoryId))return json(res,409,{error:"Un conseil régional existe déjà."});
        const costs={gold:180,wood:80,stone:100};
        ensureEconomy(owner.country_code);
        const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        for(const [resource,cost] of Object.entries(costs))if(economy[resource]<cost)return json(res,409,{error:"Ressources insuffisantes : "+resource,required:costs});
        const now=Date.now();
        db.transaction(()=>{
          db.prepare("UPDATE country_economy SET gold=gold-?,wood=wood-?,stone=stone-? WHERE country_code=?").run(costs.gold,costs.wood,costs.stone,owner.country_code);
          db.prepare("INSERT INTO regional_councils(territory_id,country_code,council_type,legitimacy,local_tax_rate,founded_at,updated_at) VALUES(?,?,'civic',60,5,?,?)")
            .run(input.territoryId,owner.country_code,now,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('regional.council_established',?,?)").run(JSON.stringify({territoryId:input.territoryId,countryCode:owner.country_code}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,costs,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/liberation/reconstruction") {
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10_000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,403,{error:"Connectez-vous pour reconstruire cette province."});
        const government=db.prepare("SELECT * FROM liberated_governments WHERE territory_id=? AND country_code=?")
          .get(input.territoryId,owner.country_code);
        const territory=db.prepare("SELECT owner_country FROM territory_control WHERE territory_id=?").get(input.territoryId);
        if(!government||territory?.owner_country!==owner.country_code)return json(res,403,{error:"Cette province n'est pas une province libérée administrée par votre pays."});
        const action=input.action;
        if(!["institutions","infrastructure","autonomy"].includes(action))return json(res,400,{error:"Action de reconstruction invalide."});
        const costs={
          institutions:{gold:120,wood:60,stone:80},
          infrastructure:{gold:80,wood:100,stone:120},
          autonomy:{gold:150,wood:30,stone:30}
        }[action];
        ensureEconomy(owner.country_code);
        const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        for(const [resource,cost] of Object.entries(costs))if(economy[resource]<cost)return json(res,409,{error:"Ressources insuffisantes : "+resource,required:costs});
        if(action==="institutions"&&government.institution_level>=5)return json(res,409,{error:"Les institutions ont déjà atteint le niveau maximal."});
        if(action==="autonomy"&&government.autonomy>=100)return json(res,409,{error:"L'autonomie locale est déjà au maximum."});
        const now=Date.now();
        db.transaction(()=>{
          db.prepare("UPDATE country_economy SET gold=gold-?,wood=wood-?,stone=stone-? WHERE country_code=?")
            .run(costs.gold,costs.wood,costs.stone,owner.country_code);
          if(action==="institutions")db.prepare("UPDATE liberated_governments SET institution_level=MIN(5,institution_level+1),updated_at=? WHERE territory_id=?").run(now,input.territoryId);
          if(action==="autonomy")db.prepare("UPDATE liberated_governments SET autonomy=MIN(100,autonomy+10),local_treasury=local_treasury+50,updated_at=? WHERE territory_id=?").run(now,input.territoryId);
          if(action==="infrastructure")db.prepare("UPDATE province_economy SET development=MIN(100,development+5),prosperity=MIN(100,prosperity+8) WHERE territory_id=?").run(input.territoryId);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('territory.reconstruction',?,?)")
            .run(JSON.stringify({territoryId:input.territoryId,countryCode:owner.country_code,action,costs}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,action,costs,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/resistance/support") {
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10_000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,403,{error:"Connectez-vous pour soutenir un mouvement de libération."});
        const movement=db.prepare("SELECT * FROM resistance_movements WHERE territory_id=? AND former_owner=?").get(input.territoryId,owner.country_code);
        const occupation=db.prepare("SELECT * FROM territory_occupations WHERE territory_id=? AND former_owner=?").get(input.territoryId,owner.country_code);
        if(!movement||!occupation)return json(res,403,{error:"Ce territoire n'est pas occupé par un autre pays ou ne relève pas de votre ancien territoire."});
        const requestedSupport=input.support===undefined?1:Number(input.support);
        if(!Number.isInteger(requestedSupport)||requestedSupport<1||requestedSupport>3)return json(res,400,{error:"Le niveau de soutien doit être un entier de 1 à 3."});
        const force=db.prepare("SELECT fighters,morale FROM resistance_forces WHERE territory_id=? AND former_owner=?").get(input.territoryId,owner.country_code);
        if(!force)return json(res,409,{error:"Les forces locales de résistance ne sont pas disponibles."});
        const remainingFighters=Math.max(0,500-force.fighters);
        const remainingStrength=Math.max(0,100-movement.strength);
        const usefulLevels=Math.min(3,Math.ceil(remainingFighters/5),Math.ceil(remainingStrength/10));
        const support=Math.min(requestedSupport,usefulLevels);
        if(support<1)return json(res,409,{error:"Ce mouvement a atteint sa capacité maximale."});
        const costs={gold:support*100,wood:support*50};
        ensureEconomy(owner.country_code);
        const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        for(const [resource,cost] of Object.entries(costs))if(economy[resource]<cost)return json(res,409,{error:"Ressources insuffisantes : "+resource,required:costs});
        const now=Date.now();
        const strength=Math.min(100,movement.strength+support*10);
        db.transaction(()=>{
          db.prepare("UPDATE country_economy SET gold=gold-?,wood=wood-? WHERE country_code=?").run(costs.gold,costs.wood,owner.country_code);
          db.prepare("UPDATE resistance_movements SET strength=?,supporters=supporters+?,last_supported_at=?,updated_at=? WHERE territory_id=? AND former_owner=?").run(strength,support,now,now,input.territoryId,owner.country_code);
          db.prepare("UPDATE resistance_forces SET fighters=MIN(500,fighters+?),morale=MIN(100,morale+5),updated_at=? WHERE territory_id=? AND former_owner=?").run(support*5,now,input.territoryId,owner.country_code);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('resistance.supported',?,?)")
            .run(JSON.stringify({territoryId:input.territoryId,formerOwner:owner.country_code,strength,support,costs}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,strength,costs,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/occupation/reconstruction") {
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10_000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,403,{error:"Connectez-vous pour financer la reconstruction."});
        const territoryId=String(input.territoryId||"");
        const occupation=db.prepare("SELECT * FROM territory_occupations WHERE territory_id=? AND occupying_country=? AND integrated_at IS NULL").get(territoryId,owner.country_code);
        if(!occupation)return json(res,403,{error:"Cette province n'est pas sous votre occupation active."});
        const sector=String(input.sector||"");
        if(!["housing","economy","health","infrastructure"].includes(sector))return json(res,400,{error:"Secteur de reconstruction invalide."});
        const investment=Number(input.investment||100);
        if(![100,200,300].includes(investment))return json(res,400,{error:"L'investissement doit être de 100, 200 ou 300 pièces d'or."});
        const active=db.prepare("SELECT 1 FROM occupation_reconstruction_projects WHERE territory_id=? AND status='active'").get(territoryId);
        if(active)return json(res,409,{error:"Un chantier de reconstruction est déjà actif dans cette province."});
        ensureEconomy(owner.country_code);
        const debit=db.prepare("UPDATE country_economy SET gold=gold-? WHERE country_code=? AND gold>=?").run(investment,owner.country_code,investment);
        if(debit.changes!==1)return json(res,409,{error:"Trésorerie insuffisante pour cet investissement."});
        const now=Date.now(),id=crypto.randomUUID();
        db.prepare("INSERT INTO occupation_reconstruction_projects(id,territory_id,country_code,sector,investment,progress,status,started_at,last_tick_at) VALUES(?,?,?,?,?,0,'active',?,?)")
          .run(id,territoryId,owner.country_code,sector,investment,now,now);
        db.prepare("INSERT INTO events(type,payload,created_at) VALUES('occupation.reconstruction_started',?,?)")
          .run(JSON.stringify({projectId:id,territoryId,countryCode:owner.country_code,sector,investment}),now);
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,201,{ok:true,project:db.prepare("SELECT * FROM occupation_reconstruction_projects WHERE id=?").get(id),snapshot});
      }catch(error){return json(res,400,{error:error.message||"Impossible de lancer la reconstruction."});}
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/occupation/governance") {
    let body="";
    req.on("data",chunk=>{body+=chunk;if(body.length>10_000)req.destroy()});
    req.on("end",()=>{
      try{
        const input=JSON.parse(body||"{}");
        const owner=db.prepare("SELECT country_code FROM players WHERE player_id=?").get(authenticatedPlayerId(req));
        if(!owner)return json(res,403,{error:"Connectez-vous pour administrer cette province."});
        const occupation=db.prepare("SELECT * FROM territory_occupations WHERE territory_id=? AND occupying_country=?")
          .get(input.territoryId,owner.country_code);
        if(!occupation)return json(res,403,{error:"Cette province n'est pas sous votre occupation."});
        const policy=input.policy;
        if(!["autonomy","integration","military"].includes(policy))return json(res,400,{error:"Politique de gouvernance invalide."});
        const current=db.prepare("SELECT * FROM territory_governance WHERE territory_id=?").get(input.territoryId);
        const level=Number(input.administrationLevel??current?.administration_level??1);
        if(!Number.isInteger(level)||level<1||level>5)return json(res,400,{error:"Le niveau administratif doit être compris entre 1 et 5."});
        const policyChanged=!current||current.policy!==policy;
        const levelIncrease=level-(current?.administration_level||1);
        if(levelIncrease<0||levelIncrease>1)return json(res,400,{error:"L'administration ne peut progresser que d'un niveau à la fois."});
        const costs={gold:(policyChanged?({autonomy:60,integration:120,military:90}[policy]):0)+levelIncrease*75,wood:levelIncrease*35,stone:levelIncrease*25};
        ensureEconomy(owner.country_code);
        const economy=db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        for(const [resource,cost] of Object.entries(costs))if(economy[resource]<cost)return json(res,409,{error:"Ressources insuffisantes : "+resource,required:costs});
        const now=Date.now();
        db.transaction(()=>{
          for(const [resource,cost] of Object.entries(costs))if(cost)db.prepare("UPDATE country_economy SET "+resource+"="+resource+"-? WHERE country_code=?").run(cost,owner.country_code);
          db.prepare("INSERT INTO territory_governance(territory_id,country_code,policy,administration_level,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(territory_id) DO UPDATE SET country_code=excluded.country_code,policy=excluded.policy,administration_level=excluded.administration_level,updated_at=excluded.updated_at")
            .run(input.territoryId,owner.country_code,policy,level,now);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('territory.governance_changed',?,?)")
            .run(JSON.stringify({territoryId:input.territoryId,countryCode:owner.country_code,policy,administrationLevel:level,costs}),now);
        })();
        const snapshot=advanceWorld();broadcast({type:"world:update",snapshot});
        return json(res,200,{ok:true,policy,administrationLevel:level,costs,snapshot});
      }catch(error){return json(res,400,{error:error.message||"Invalid JSON"});}
    });
    return;
  }
  if (req.method === "POST" && url.pathname === "/api/province-upgrade") {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 10_000) req.destroy(); });
    req.on("end", () => {
      try {
        const input = JSON.parse(body || "{}");
        const playerId = authenticatedPlayerId(req);
        const owner = db.prepare("SELECT country_code FROM players WHERE player_id=?").get(playerId);
        if (!owner) return json(res, 403, { error: "Connectez-vous pour améliorer une province." });
        const territory = db.prepare("SELECT territory_id FROM territory_control WHERE territory_id=? AND owner_country=?")
          .get(input.territoryId, owner.country_code);
        if (!territory) return json(res, 403, { error: "Vous devez contrôler cette province pour l'améliorer." });
        const upgrades = {
          agriculture: { column: "agriculture_level", limit: 10, increment: 1, cost: { wood: 35, stone: 10, gold: 5 } },
          forestry: { column: "forestry_level", limit: 10, increment: 1, cost: { wood: 30, stone: 10, gold: 5 } },
          mining: { column: "mining_level", limit: 10, increment: 1, cost: { wood: 45, stone: 30, gold: 10 } },
          development: { column: "development", limit: 100, increment: 5, cost: { wood: 50, stone: 35, gold: 25 } }
        };
        const spec = upgrades[input.upgradeType];
        if (!spec) return json(res, 400, { error: "Amélioration provinciale inconnue." });
        ensureEconomy(owner.country_code);
        const economy = db.prepare("SELECT * FROM country_economy WHERE country_code=?").get(owner.country_code);
        for (const [resource, cost] of Object.entries(spec.cost)) {
          if (economy[resource] < cost) return json(res, 409, { error: "Ressources insuffisantes : " + resource, required: spec.cost, economy });
        }
        const province = db.prepare("SELECT * FROM province_economy WHERE territory_id=?").get(territory.territory_id);
        if (!province) return json(res, 404, { error: "Données économiques provinciales introuvables." });
        if (province[spec.column] >= spec.limit) return json(res, 409, { error: "Cette amélioration a déjà atteint son niveau maximal." });
        const now = Date.now();
        db.transaction(() => {
          for (const [resource, cost] of Object.entries(spec.cost)) {
            const debit = db.prepare("UPDATE country_economy SET " + resource + "=" + resource + "-? WHERE country_code=? AND " + resource + ">=?")
              .run(cost, owner.country_code, cost);
            if (debit.changes !== 1) throw new Error("Ressources insuffisantes : " + resource);
          }
          db.prepare("UPDATE province_economy SET " + spec.column + "=MIN(?, " + spec.column + "+?), prosperity=MIN(100,prosperity+2) WHERE territory_id=?")
            .run(spec.limit, spec.increment, territory.territory_id);
          db.prepare("INSERT INTO events(type,payload,created_at) VALUES('province.upgraded',?,?)")
            .run(JSON.stringify({ territoryId: territory.territory_id, countryCode: owner.country_code, upgradeType: input.upgradeType, cost: spec.cost }), now);
        })();
        const snapshot = advanceWorld();
        broadcast({ type: "world:update", snapshot });
        return json(res, 200, { ok: true, upgradeType: input.upgradeType, snapshot });
      } catch (error) { return json(res, 400, { error: error.message || "Invalid JSON" }); }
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
        db.prepare("INSERT OR IGNORE INTO country_eras(country_code,era,updated_at) VALUES(?,0,?)").run(owner.country_code,Date.now());
        const currentEra=db.prepare("SELECT era FROM country_eras WHERE country_code=?").get(owner.country_code).era;
        const requiredEra=BUILDING_ERA_REQUIREMENTS[input.buildingType]||0;
        if(currentEra<requiredEra)return json(res,409,{error:"Ce bâtiment nécessite l'époque : "+HISTORICAL_ERAS[requiredEra].name+"."});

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

const wss = new WebSocketServer({ server, path: "/ws" });
function broadcast(message) {
  const data = JSON.stringify(message);
  for (const client of wss.clients) if (client.readyState === WebSocket.OPEN) client.send(data);
}
wss.on("connection", socket => {
  socket.send(JSON.stringify({ type: "world:snapshot", snapshot: advanceWorld() }));
  socket.on("message", raw => {
    // Read-only heartbeat for this first milestone. Mutating commands use validated HTTP routes.
    try {
      const message = JSON.parse(raw.toString());
      if (message.type === "ping") socket.send(JSON.stringify({ type: "pong", serverTime: Date.now() }));
    } catch { socket.close(1003, "Invalid message"); }
  });
});

setInterval(() => {
  const snapshot = advanceWorld();
  broadcast({ type: "world:update", snapshot });
}, 5_000).unref();

server.listen(PORT, HOST, () => {
  console.log(`IMPERION dev server listening at http://${HOST}:${PORT}`);
  console.log("Development only: authentication is enabled, but production hardening is incomplete; do not expose this server to the public internet.");
});
process.on("SIGINT", () => { server.close(); wss.close(); db.close(); process.exit(0); });
