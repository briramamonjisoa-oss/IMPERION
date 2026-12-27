using System;
using System.Collections;
using System.Collections.Generic;
using System.Threading.Tasks;
using UnityEngine;

namespace Imperion.Client
{
    /// <summary>
    /// Displays authoritative land groups and naval fleets from the shared world snapshot.
    /// Left-click a marker to select it; right-click the map to issue a movement order.
    /// </summary>
    public sealed class WorldSnapshotOverlay : MonoBehaviour
    {
        [Serializable] private sealed class Snapshot
        {
            public UnitGroup[] units;
            public MilitaryFormation[] formations;
            public MilitaryGeneral[] generals;
            public MilitaryDivision[] divisions;
            public MilitaryDivisionGeneral[] divisionGenerals;
            public MilitaryArmy[] armies;
            public MilitaryArmyGeneral[] armyGenerals;
            public MilitaryOperation[] militaryOperations;
            public FrontAssignment[] frontAssignments;
            public FleetPosition[] fleetPositions;
            public AirWing[] airWings;
            public AirOrder[] airOrders;
            public NavalBattle[] navalBattles;
            public Battle[] battles;
            public BattleCityEntry[] battleCityEntries;
            public UrbanPosition[] battleUrbanPositions;
            public UrbanDistrict[] battleUrbanDistricts;
            public UnitOrder[] orders;
            public Economy[] economies;
            public MilitarySupply[] militarySupply;
            public MilitaryConvoy[] militaryConvoys;
            public TerritorySupply[] territorySupply;
            public Construction[] construction;
            public Recruitment[] recruitment;
            public Research[] research;
            public Technology[] technologyTree;
            public ConstructionWorker[] constructionWorkers;
            public Population[] populations;
            public City[] cities;
            public Reconnaissance reconnaissance;
            public WarGoal[] warGoals;
            public Relation[] relations;
            public IntelligenceReport[] intelligenceReports;
        }

        [Serializable] private sealed class Reconnaissance
        {
            public int visibleEnemyUnitCount;
            public int visibleEnemyFleetCount;
        }

        [Serializable] private sealed class IntelligenceReport
        {
            public string target_type;
            public string target_id;
            public string observed_country;
            public string unit_type;
            public int quantity;
            public float x;
            public float y;
            public long first_seen_at;
            public long last_seen_at;
            public long expires_at;
        }

        [Serializable] private sealed class Relation
        {
            public string id;
            public string from_country;
            public string to_country;
            public string relation;
            public string status;
            public long expires_at;
            public int reparations_gold;
            public string concession_territory_id;
        }

        [Serializable] private sealed class WarGoal
        {
            public string id;
            public string country_code;
            public string target_country;
            public string goal_type;
            public string target_territory_id;
            public int progress;
            public string status;
            public int remaining_enemy_units;
        }

        [Serializable] private sealed class MilitarySupply { public string country_code; public bool supplied; public long last_tick_at; }
        [Serializable] private sealed class TerritorySupply { public string territory_id; public string country_code; public int food; public int ammunition; public int fuel; public long updated_at; }
        [Serializable] private sealed class MilitaryConvoy { public string id; public string country_code; public string origin_city_id; public string destination_territory_id; public string cargo_type; public float start_x; public float start_y; public float end_x; public float end_y; public long dispatched_at; public long arrives_at; public string status; public int amount; }

        [Serializable] private sealed class Economy
        {
            public string country_code;
            public int food;
            public int wood;
            public int stone;
            public int iron;
            public int gold;
        }

        [Serializable] private sealed class Construction
        {
            public string id;
            public string country_code;
            public string building_type;
            public string territory_id;
            public bool completed;
            public float progress;
            public long completes_at;
        }

        [Serializable] private sealed class Recruitment
        {
            public string country_code;
            public string unit_type;
            public int quantity;
            public bool completed;
            public long completes_at;
        }

        [Serializable] private sealed class Research
        {
            public string id;
            public string country_code;
            public string tech_id;
            public long started_at;
            public long completes_at;
            public bool completed;
        }

        [Serializable] private sealed class Technology
        {
            public string id;
            public string name;
            public string era;
            public string description;
            public int durationSeconds;
            public string[] prerequisites;
            public string[] unlocks;
            public ResourceCost cost;
        }

        [Serializable] private sealed class ResourceCost
        {
            public int food;
            public int wood;
            public int stone;
            public int gold;
            public int iron;
            public int coal;
            public int oil;
        }

        [Serializable] private sealed class Population
        {
            public string country_code;
            public int population;
            public int happiness;
            public int housing_capacity;
        }

        [Serializable] private sealed class City
        {
            public string id;
            public string country_code;
            public string name;
            public int population;
            public int level;
            public string territory_id;
        }

        [Serializable] private sealed class ConstructionWorker
        {
            public string id;
            public string construction_id;
            public string group_id;
            public string country_code;
            public string status;
        }

        [Serializable] private sealed class UnitGroup
        {
            public string id;
            public string country_code;
            public string unit_type;
            public int quantity;
            public float x;
            public float y;
            public string formation_id;
            public string formation_name;
            public string formation_type;
            public string division_id;
            public string division_name;
            public string army_id;
            public string army_name;
        }

        [Serializable] private sealed class MilitaryFormation
        {
            public string id;
            public string country_code;
            public string name;
            public string formation_type;
            public int member_count;
            public int total_soldiers;
            public float center_x;
            public float center_y;
            public string division_id;
            public string division_name;
        }

        [Serializable] private sealed class MilitaryDivision
        {
            public string id;
            public string country_code;
            public string name;
            public int formation_count;
            public int group_count;
            public int total_soldiers;
            public float center_x;
            public float center_y;
            public string army_id;
            public string army_name;
        }

        [Serializable] private sealed class MilitaryArmy
        {
            public string id;
            public string country_code;
            public string name;
            public int division_count;
            public int formation_count;
            public int group_count;
            public int total_soldiers;
            public float center_x;
            public float center_y;
        }

        [Serializable] private sealed class MilitaryArmyGeneral
        {
            public string id;
            public string army_id;
            public string country_code;
            public string name;
            public string specialty;
            public int level;
            public int experience;
            public int command_rating;
        }

        [Serializable] private sealed class MilitaryOperation
        {
            public string id;
            public string army_id;
            public string country_code;
            public string target_country;
            public string target_territory_id;
            public string operation_type;
            public string status;
            public int progress;
        }

        [Serializable] private sealed class FrontAssignment
        {
            public string id;
            public string army_id;
            public string country_code;
            public string enemy_country;
            public string territory_id;
            public string assignment_type;
            public string posture;
        }

        [Serializable] private sealed class MilitaryDivisionGeneral
        {
            public string id;
            public string division_id;
            public string country_code;
            public string name;
            public string specialty;
            public int level;
            public int experience;
            public int command_rating;
        }

        [Serializable] private sealed class MilitaryGeneral
        {
            public string id;
            public string formation_id;
            public string country_code;
            public string name;
            public string specialty;
            public int level;
            public int experience;
            public int command_rating;
        }

        [Serializable] private sealed class UnitOrder
        {
            public string id;
            public string group_id;
            public string country_code;
            public string order_type;
            public float target_x;
            public float target_y;
            public float path_progress;
            public string path_json;
            public string status;
        }

        [Serializable] private sealed class RouteWrapper { public RoutePoint[] points; }
        [Serializable] private sealed class RoutePoint { public float x; public float y; }

        [Serializable] private sealed class Battle
        {
            public string id;
            public string attacker_country;
            public string defender_country;
            public float x;
            public float y;
            public string status;
            public string attacker_group_id;
            public string defender_group_id;
        }

        [Serializable] private sealed class BattleCityEntry
        {
            public string battle_id;
            public string attacker_country;
            public string method;
            public float progress;
            public string status;
            public long updated_at;
        }

        [Serializable] private sealed class UrbanPosition
        {
            public string battle_id;
            public string group_id;
            public string country_code;
            public string current_node;
            public string target_node;
            public string path_json;
            public float path_progress;
            public long updated_at;
        }

        [Serializable] private sealed class UrbanDistrict
        {
            public string battle_id;
            public string district_id;
            public string control_country;
            public string claimant_country;
            public int progress;
            public bool contested;
            public long updated_at;
        }

        [Serializable] private sealed class AirWing
        {
            public string id;
            public string country_code;
            public string city_id;
            public string aircraft_type;
            public int quantity;
            public int health;
            public float fuel;
        }

        [Serializable] private sealed class AirOrder
        {
            public string id;
            public string wing_id;
            public string mission;
            public string status;
            public long completes_at;
        }

        [Serializable] private sealed class FleetPosition
        {
            public string fleetId;
            public string countryCode;
            public string shipType;
            public int quantity;
            public float lon;
            public float lat;
        }

        [Serializable] private sealed class NavalBattle
        {
            public string id;
            public string attacker_fleet_id;
            public string defender_fleet_id;
            public string attacker_country;
            public string defender_country;
            public string status;
        }

        [SerializeField] private float mapScale = 0.1f;
        [SerializeField] private float markerSize = 0.22f;

        private readonly Dictionary<string, GameObject> markers = new Dictionary<string, GameObject>();
        private readonly Dictionary<string, GameObject> movementLines = new Dictionary<string, GameObject>();
        private Material movementMaterial;
        private Camera mapCamera;
        private ImperionApiClient api;
        private string selectedGroupId;
        private string selectedGroupCountry;
        private string selectedAttackerFleetId;
        private string selectedDefenderFleetId;
        private string selectedFleetId;
        private string selectedFleetCountry;
        private string selectedNavalBattleId;
        private NavalBattle[] currentNavalBattles;
        private Reconnaissance currentReconnaissance;
        private readonly List<IntelligenceReport> intelligenceReports = new List<IntelligenceReport>();
        private readonly List<Battle> currentActiveBattles = new List<Battle>();
        private readonly List<WarGoal> currentWarGoals = new List<WarGoal>();
        private readonly List<Relation> currentRelations = new List<Relation>();
        private string warTargetCountry = "DE";
        private string peaceReparationsInput = "0";
        private string peaceConcessionTerritoryInput = "";
        private string warTargetTerritoryId = "";
        private string selectedGroupType;
        private int selectedGroupQuantity;
        private float selectedGroupX;
        private float selectedGroupY;
        private string selectedFormationName;
        private string selectedFormationId;
        private string formationNameInput = "Nouveau corps";
        private string generalNameInput = "Nouveau général";
        private string divisionNameInput = "Nouvelle division";
        private string divisionGeneralNameInput = "Général de division";
        private string armyNameInput = "Nouvelle armée";
        private string armyGeneralNameInput = "Général en chef";
        private int armyGeneralSpecialtyIndex;
        private int divisionGeneralSpecialtyIndex;
        private string selectedDivisionName;
        private string selectedDivisionId;
        private string selectedArmyId;
        private string selectedArmyName;
        private int generalSpecialtyIndex;
        private MilitaryGeneral[] currentGenerals = Array.Empty<MilitaryGeneral>();
        private MilitaryDivision[] currentDivisions = Array.Empty<MilitaryDivision>();
        private MilitaryDivisionGeneral[] currentDivisionGenerals = Array.Empty<MilitaryDivisionGeneral>();
        private MilitaryArmy[] currentArmies = Array.Empty<MilitaryArmy>();
        private MilitaryArmyGeneral[] currentArmyGenerals = Array.Empty<MilitaryArmyGeneral>();
        private MilitaryOperation[] currentMilitaryOperations = Array.Empty<MilitaryOperation>();
        private FrontAssignment[] currentFrontAssignments = Array.Empty<FrontAssignment>();
        private UnitGroup[] currentUnitGroups = Array.Empty<UnitGroup>();
        private MilitaryFormation[] currentFormations = Array.Empty<MilitaryFormation>();
        private string splitQuantityInput = "5";
        private string selectedBattleId;
        private string selectedBattleSummary;
        private BattleCityEntry[] currentBattleCityEntries;
        private UrbanPosition[] currentBattleUrbanPositions;
        private UrbanDistrict[] currentBattleUrbanDistricts;
        private bool selectedGroupInBattle;
        private bool selectedGroupIsBattleAttacker;
        private string selectedOrderStatus = "Aucun ordre de déplacement actif.";
        private string selectedOrderDetails = "";
        private bool selectedOrderActive;
        private bool sendingOrder;
        private bool claimingCountry;
        private bool countryClaimed;
        private string countryCode = "FR";
        private string statusMessage = "Choisissez un pays pour commencer.";
        private string convoyAmountInput = "500";
        private TerritorySupply[] currentTerritorySupply = Array.Empty<TerritorySupply>();
        private Economy playerEconomy;
        private MilitarySupply playerMilitarySupply;
        private Population playerPopulation;
        private readonly List<City> playerCities = new List<City>();
        private readonly List<AirWing> playerAirWings = new List<AirWing>();
        private readonly List<Construction> playerConstructions = new List<Construction>();
        private readonly List<Recruitment> playerRecruitments = new List<Recruitment>();
        private readonly List<UnitGroup> playerVillagers = new List<UnitGroup>();
        private readonly List<ConstructionWorker> playerConstructionWorkers = new List<ConstructionWorker>();
        private Vector2 commandScrollPosition;
        private string serverUrlInput = "";
        private string accountEmailInput = "";
        private string accountPasswordInput = "";
        private string accountStatus = "";
        private bool accountBusy;
        private bool researchBusy;
        private Research[] currentResearch;
        private Technology[] availableTechnologies;

        private void Awake()
        {
            mapCamera = Camera.main;
            Shader shader = Shader.Find("Sprites/Default");
            if (shader != null) movementMaterial = new Material(shader);
            api = GetComponent<ImperionApiClient>();
            if (api == null)
                api = gameObject.AddComponent<ImperionApiClient>();
        }

        private void Start()
        {
            api.WorldSnapshotReceived += HandleWorldSnapshot;
            api.ServerUrlChanged += HandleServerUrlChanged;
            serverUrlInput = api.BaseUrl;
            _ = EnsureGuestSessionAsync();
        }

        private void HandleWorldSnapshot(string json)
        {
            if (string.IsNullOrEmpty(json))
                return;

            SnapshotEnvelope envelope = JsonUtility.FromJson<SnapshotEnvelope>(json);
            Snapshot snapshot = envelope != null && envelope.snapshot != null
                ? envelope.snapshot
                : JsonUtility.FromJson<Snapshot>(json);
            if (snapshot != null)
                ApplySnapshot(snapshot);
        }

        [Serializable]
        private sealed class SnapshotEnvelope
        {
            public string type;
            public Snapshot snapshot;
        }

        private void OnDestroy()
        {
            if (api != null)
            {
                api.WorldSnapshotReceived -= HandleWorldSnapshot;
                api.ServerUrlChanged -= HandleServerUrlChanged;
            }
        }

        private async Task EnsureGuestSessionAsync()
        {
            try
            {
                if (!api.IsAuthenticated)
                {
                    bool restored = await api.RestoreSessionAsync();
                    if (!restored)
                        await api.CreateGuestSessionAsync();
                }
                statusMessage = string.IsNullOrEmpty(api.ClaimedCountryCode)
                    ? "Session prête. Choisissez un pays pour commencer."
                    : "Session restaurée : " + api.ClaimedCountryCode + ". Connexion au monde multijoueur…";
                if (!string.IsNullOrEmpty(api.ClaimedCountryCode))
                {
                    countryCode = api.ClaimedCountryCode;
                    countryClaimed = true;
                }
                accountEmailInput = api.AccountEmail ?? "";
                api.StartWorldPolling();
                Debug.Log("IMPERION guest session ready: " + api.PlayerId);
            }
            catch (Exception exception)
            {
                Debug.LogWarning("IMPERION guest session unavailable: " + exception.Message);
            }
        }

        private void ApplySnapshot(Snapshot snapshot)
        {
            currentNavalBattles = snapshot.navalBattles;
            currentResearch = snapshot.research;
            availableTechnologies = snapshot.technologyTree;
            currentBattleCityEntries = snapshot.battleCityEntries;
            currentBattleUrbanPositions = snapshot.battleUrbanPositions;
            currentBattleUrbanDistricts = snapshot.battleUrbanDistricts;
            currentReconnaissance = snapshot.reconnaissance;
            intelligenceReports.Clear();
            currentActiveBattles.Clear();
            if (snapshot.battles != null)
                foreach (Battle battle in snapshot.battles)
                    if (battle != null && battle.status == "active" && (battle.attacker_country == countryCode || battle.defender_country == countryCode)) currentActiveBattles.Add(battle);
            if (snapshot.intelligenceReports != null)
                intelligenceReports.AddRange(snapshot.intelligenceReports);
            currentWarGoals.Clear();
            if (snapshot.warGoals != null)
                currentWarGoals.AddRange(snapshot.warGoals);
            currentRelations.Clear();
            if (snapshot.relations != null)
                currentRelations.AddRange(snapshot.relations);
            UpdateManagementSnapshot(snapshot);
            selectedGroupInBattle = false;
            selectedGroupIsBattleAttacker = false;
            HashSet<string> active = new HashSet<string>();
            currentUnitGroups = snapshot.units ?? Array.Empty<UnitGroup>();
            currentFormations = snapshot.formations ?? Array.Empty<MilitaryFormation>();
            currentGenerals = snapshot.generals ?? Array.Empty<MilitaryGeneral>();
            currentDivisions = snapshot.divisions ?? Array.Empty<MilitaryDivision>();
            currentDivisionGenerals = snapshot.divisionGenerals ?? Array.Empty<MilitaryDivisionGeneral>();
            currentArmies = snapshot.armies ?? Array.Empty<MilitaryArmy>();
            currentArmyGenerals = snapshot.armyGenerals ?? Array.Empty<MilitaryArmyGeneral>();
            currentMilitaryOperations = snapshot.militaryOperations ?? Array.Empty<MilitaryOperation>();
            currentTerritorySupply = snapshot.territorySupply ?? Array.Empty<TerritorySupply>();
            currentFrontAssignments = snapshot.frontAssignments ?? Array.Empty<FrontAssignment>();
            if (!string.IsNullOrEmpty(selectedGroupId))
                foreach (UnitGroup selected in currentUnitGroups)
                    if (selected != null && selected.id == selectedGroupId)
                    {
                        selectedGroupX = selected.x;
                        selectedGroupY = selected.y;
                        selectedGroupQuantity = selected.quantity;
                        selectedFormationName = selected.formation_name;
                        selectedFormationId = selected.formation_id;
                        selectedDivisionId = selected.division_id;
                        selectedDivisionName = selected.division_name;
                        selectedArmyId = selected.army_id;
                        selectedArmyName = selected.army_name;
                        break;
                    }
            if (snapshot.units != null)
            {
                foreach (UnitGroup group in snapshot.units)
                {
                    if (group == null || string.IsNullOrEmpty(group.id))
                        continue;
                    string key = "army:" + group.id;
                    active.Add(key);
                    UpdateMarker(key, group.unit_type, group.quantity, group.country_code, group.x, group.y, false);
                }
            }

            if (snapshot.militaryConvoys != null)
            {
                long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                foreach (MilitaryConvoy convoy in snapshot.militaryConvoys)
                {
                    if (convoy == null || string.IsNullOrEmpty(convoy.id) || convoy.status != "in_transit") continue;
                    float duration = Mathf.Max(1f, convoy.arrives_at - convoy.dispatched_at);
                    float progress = Mathf.Clamp01((now - convoy.dispatched_at) / duration);
                    float x = Mathf.Lerp(convoy.start_x, convoy.end_x, progress);
                    float y = Mathf.Lerp(convoy.start_y, convoy.end_y, progress);
                    string key = "convoy:" + convoy.id;
                    active.Add(key);
                    UpdateConvoyMarker(key, x, y, convoy.amount);
                }
            }

            if (snapshot.fleetPositions != null)
            {
                foreach (FleetPosition fleet in snapshot.fleetPositions)
                {
                    if (fleet == null || string.IsNullOrEmpty(fleet.fleetId))
                        continue;
                    string key = "fleet:" + fleet.fleetId;
                    active.Add(key);
                    UpdateMarker(key, fleet.shipType, fleet.quantity, fleet.countryCode, fleet.lon, fleet.lat, true);
                }
            }

            if (snapshot.battles != null)
            {
                foreach (Battle battle in snapshot.battles)
                {
                    if (battle == null || string.IsNullOrEmpty(battle.id) || battle.status != "active")
                        continue;
                    string key = "battle:" + battle.id;
                    active.Add(key);
                    if (battle.id == selectedBattleId)
                    {
                        selectedGroupInBattle = selectedGroupId == battle.attacker_group_id || selectedGroupId == battle.defender_group_id;
                        selectedGroupIsBattleAttacker = selectedGroupId == battle.attacker_group_id;
                    }
                    UpdateBattleMarker(key, battle);
                }
            }

            ApplyMovementOrders(snapshot.orders);

            List<string> stale = new List<string>();
            foreach (KeyValuePair<string, GameObject> marker in markers)
                if (!active.Contains(marker.Key))
                    stale.Add(marker.Key);
            foreach (string key in stale)
            {
                Destroy(markers[key]);
                markers.Remove(key);
            }

            if (!string.IsNullOrEmpty(selectedGroupId) && !markers.ContainsKey("army:" + selectedGroupId))
            {
                selectedGroupId = null;
                selectedGroupCountry = null;
                selectedGroupType = null;
                selectedGroupQuantity = 0;
                selectedOrderStatus = "Aucun groupe sélectionné.";
                selectedOrderDetails = "";
                selectedGroupInBattle = false;
                selectedGroupIsBattleAttacker = false;
            }
        }

        private void UpdateManagementSnapshot(Snapshot snapshot)
        {
            playerEconomy = null;
            playerPopulation = null;
            playerCities.Clear();
            playerAirWings.Clear();
            if (snapshot.airWings != null)
                foreach (AirWing wing in snapshot.airWings)
                    if (wing.country_code == countryCode) playerAirWings.Add(wing);
            playerConstructions.Clear();
            playerRecruitments.Clear();
            playerVillagers.Clear();
            playerConstructionWorkers.Clear();
            string activeCountry = countryCode.Trim().ToUpperInvariant();
            if (snapshot.economies != null)
                foreach (Economy economy in snapshot.economies)
                    if (economy != null && economy.country_code == activeCountry)
                    {
                        playerEconomy = economy;
                        break;
                    }
            playerMilitarySupply = null;
            if (snapshot.militarySupply != null)
                foreach (MilitarySupply supply in snapshot.militarySupply)
                    if (supply != null && supply.country_code == activeCountry)
                    {
                        playerMilitarySupply = supply;
                        break;
                    }
            if (snapshot.populations != null)
                foreach (Population population in snapshot.populations)
                    if (population != null && population.country_code == activeCountry)
                    {
                        playerPopulation = population;
                        break;
                    }
            if (snapshot.cities != null)
                foreach (City city in snapshot.cities)
                    if (city != null && city.country_code == activeCountry)
                        playerCities.Add(city);
            if (snapshot.construction != null)
                foreach (Construction project in snapshot.construction)
                    if (project != null && project.country_code == activeCountry && !project.completed)
                        playerConstructions.Add(project);
            if (snapshot.recruitment != null)
                foreach (Recruitment order in snapshot.recruitment)
                    if (order != null && order.country_code == activeCountry && !order.completed)
                        playerRecruitments.Add(order);
            if (snapshot.units != null)
                foreach (UnitGroup group in snapshot.units)
                    if (group != null && group.country_code == activeCountry && group.unit_type == "villager" && group.quantity > 0)
                        playerVillagers.Add(group);
            if (snapshot.constructionWorkers != null)
                foreach (ConstructionWorker worker in snapshot.constructionWorkers)
                    if (worker != null && worker.country_code == activeCountry && worker.status == "working")
                        playerConstructionWorkers.Add(worker);
        }

        private string FormatProgress(float progress)
        {
            return Mathf.RoundToInt(Mathf.Clamp01(progress) * 100f) + "%";
        }

        private void ApplyMovementOrders(UnitOrder[] orders)
        {
            selectedOrderActive = false;
            selectedOrderDetails = "";
            if (!string.IsNullOrEmpty(selectedGroupId)) selectedOrderStatus = "Aucun ordre de déplacement actif.";
            HashSet<string> active = new HashSet<string>();
            if (orders != null)
            {
                foreach (UnitOrder order in orders)
                {
                    if (order == null || string.IsNullOrEmpty(order.group_id) ||
                        order.status != "moving" || string.IsNullOrEmpty(order.path_json))
                        continue;
                    active.Add(order.group_id);
                    if (order.group_id == selectedGroupId)
                    {
                        selectedOrderActive = true;
                        selectedOrderStatus = "Déplacement en cours · route affichée sur la carte.";
                        selectedOrderDetails = "Ordre : " + (string.IsNullOrEmpty(order.order_type) ? "déplacement" : order.order_type) + " · destination " + order.target_x.ToString("F2") + ", " + order.target_y.ToString("F2");
                    }
                    string wrapped = "{\"points\":" + order.path_json + "}";
                    RouteWrapper route;
                    try { route = JsonUtility.FromJson<RouteWrapper>(wrapped); }
                    catch { continue; }
                    if (route == null || route.points == null || route.points.Length < 2)
                        continue;

                    if (!movementLines.TryGetValue(order.group_id, out GameObject lineObject))
                    {
                        lineObject = new GameObject("IMPERION movement route " + order.group_id);
                        movementLines.Add(order.group_id, lineObject);
                    }

                    LineRenderer line = lineObject.GetComponent<LineRenderer>();
                    if (line == null) line = lineObject.AddComponent<LineRenderer>();
                    line.useWorldSpace = true;
                    line.positionCount = route.points.Length;
                    Vector3[] positions = new Vector3[route.points.Length];
                    for (int i = 0; i < route.points.Length; i++)
                        positions[i] = new Vector3(route.points[i].x * mapScale, route.points[i].y * mapScale, -0.32f);
                    line.SetPositions(positions);
                    line.startWidth = 0.035f;
                    line.endWidth = 0.018f;
                    if (movementMaterial != null) line.sharedMaterial = movementMaterial;
                    line.startColor = order.country_code == countryCode ? new Color(0.35f, 0.95f, 0.55f) : new Color(0.95f, 0.65f, 0.25f);
                    line.endColor = line.startColor;
                    line.sortingOrder = 12;
                    line.enabled = true;
                }
            }

            if (!selectedOrderActive)
                selectedOrderStatus = "Aucun ordre de déplacement actif.";
            selectedOrderActive = false;

            List<string> stale = new List<string>();
            foreach (KeyValuePair<string, GameObject> item in movementLines)
                if (!active.Contains(item.Key)) stale.Add(item.Key);
            foreach (string groupId in stale)
            {
                if (movementLines[groupId] != null) Destroy(movementLines[groupId]);
                movementLines.Remove(groupId);
            }
        }

        private void UpdateConvoyMarker(string key, float longitude, float latitude, int amount)
        {
            if (!markers.TryGetValue(key, out GameObject marker))
            {
                marker = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
                marker.name = "IMPERION Supply Convoy " + key;
                marker.transform.localScale = new Vector3(markerSize * 0.72f, markerSize * 0.18f, markerSize * 0.72f);
                markers.Add(key, marker);
            }
            marker.transform.position = new Vector3(longitude * mapScale, latitude * mapScale, -0.48f);
            Renderer visual = marker.GetComponent<Renderer>();
            if (visual != null)
            {
                visual.material.color = new Color(0.95f, 0.78f, 0.25f);
                visual.sortingOrder = 16;
            }
        }

        private void UpdateBattleMarker(string key, Battle battle)
        {
            if (!markers.TryGetValue(key, out GameObject marker))
            {
                marker = GameObject.CreatePrimitive(PrimitiveType.Sphere);
                marker.name = "IMPERION Battle " + battle.id;
                marker.transform.localScale = Vector3.one * markerSize * 1.55f;
                markers.Add(key, marker);
            }
            marker.transform.position = new Vector3(battle.x * mapScale, battle.y * mapScale, -0.65f);
            Renderer visual = marker.GetComponent<Renderer>();
            if (visual != null) visual.material.color = new Color(0.95f, 0.16f, 0.12f);
            marker.name = "IMPERION Battle " + battle.id;
            if (selectedBattleId == battle.id)
                selectedBattleSummary = battle.attacker_country + " contre " + battle.defender_country;
        }

        private void UpdateMarker(string key, string kind, int quantity, string country, float x, float y, bool naval)
        {
            if (!markers.TryGetValue(key, out GameObject marker))
            {
                marker = GameObject.CreatePrimitive(PrimitiveType.Sphere);
                marker.name = "IMPERION " + key;
                marker.transform.localScale = Vector3.one * markerSize * (naval ? 1.15f : 1f);
                markers.Add(key, marker);
            }

            marker.transform.position = new Vector3(x * mapScale, y * mapScale, -0.5f);
            Renderer visual = marker.GetComponent<Renderer>();
            if (visual != null)
            {
                Color color = naval ? new Color(0.25f, 0.75f, 0.95f) : new Color(0.95f, 0.78f, 0.3f);
                if (key == "army:" + selectedGroupId)
                    color = Color.white;
                visual.material.color = color;
            }

            marker.name = "IMPERION " + (naval ? "Fleet " : "Army ") + country + " " + kind + " x" + quantity;
        }

        private void Update()
        {
            if (mapCamera == null)
                return;

            if (Input.GetMouseButtonDown(0))
            {
                Ray ray = mapCamera.ScreenPointToRay(Input.mousePosition);
                if (Physics.Raycast(ray, out RaycastHit hit, 100f))
                {
                    foreach (KeyValuePair<string, GameObject> marker in markers)
                    {
                        if (marker.Value == hit.collider.gameObject && marker.Key.StartsWith("battle:", StringComparison.Ordinal))
                        {
                            selectedBattleId = marker.Key.Substring(7);
                            selectedGroupInBattle = false;
                            selectedGroupIsBattleAttacker = false;
                            selectedBattleSummary = "Combat sélectionné : " + selectedBattleId;
                            statusMessage = "Bataille sélectionnée. Consultez la fiche territoriale pour les détails.";
                            return;
                        }
                        if (marker.Value == hit.collider.gameObject && marker.Key.StartsWith("fleet:", StringComparison.Ordinal))
                        {
                            string fleetId = marker.Key.Substring(6);
                            selectedFleetId = fleetId;
                            selectedNavalBattleId = null;
                            if (currentNavalBattles != null)
                                foreach (NavalBattle navalBattle in currentNavalBattles)
                                    if (navalBattle != null && navalBattle.status == "active" &&
                                        (navalBattle.attacker_fleet_id == fleetId || navalBattle.defender_fleet_id == fleetId))
                                    { selectedNavalBattleId = navalBattle.id; break; }
                            string[] fleetLabel = hit.collider.gameObject.name.Split(' ');
                            string fleetCountry = fleetLabel.Length > 2 ? fleetLabel[2] : "";
                            selectedFleetCountry = fleetCountry;
                            if (countryClaimed && fleetCountry == countryCode.Trim().ToUpperInvariant())
                            {
                                selectedAttackerFleetId = fleetId;
                                statusMessage = "Flotte attaquante sélectionnée. Sélectionnez une flotte ennemie.";
                            }
                            else
                            {
                                selectedDefenderFleetId = fleetId;
                                statusMessage = "Flotte ennemie sélectionnée.";
                            }
                            return;
                        }
                        if (marker.Value == hit.collider.gameObject && marker.Key.StartsWith("army:", StringComparison.Ordinal))
                        {
                            selectedGroupId = marker.Key.Substring(5);
                            foreach (UnitGroup selected in currentUnitGroups)
                                if (selected != null && selected.id == selectedGroupId)
                                {
                                    selectedGroupX = selected.x;
                                    selectedGroupY = selected.y;
                                    selectedGroupQuantity = selected.quantity;
                                    selectedFormationName = selected.formation_name;
                                    selectedFormationId = selected.formation_id;
                                    selectedDivisionId = selected.division_id;
                                    selectedDivisionName = selected.division_name;
                                    selectedArmyId = selected.army_id;
                                    selectedArmyName = selected.army_name;
                                    selectedGroupCountry = selected.country_code;
                                    selectedGroupType = selected.unit_type;
                                    break;
                                }
                            string[] label = hit.collider.gameObject.name.Split(' ');
                            selectedGroupCountry = label.Length > 2 ? label[2] : "";
                            selectedGroupType = label.Length > 3 ? label[3] : "unité";
                            string quantityText = label.Length > 4 ? label[4].TrimStart('x') : "0";
                            int.TryParse(quantityText, out selectedGroupQuantity);
                            Debug.Log("IMPERION selected army: " + hit.collider.gameObject.name);
                            return;
                        }
                    }
                }
            }

            if (Input.GetMouseButtonDown(1) && !string.IsNullOrEmpty(selectedGroupId) && !sendingOrder &&
                !IsPointerOverCommandPanel())
            {
                Ray destinationRay = mapCamera.ScreenPointToRay(Input.mousePosition);
                Plane mapPlane = new Plane(Vector3.forward, new Vector3(0f, 0f, -0.5f));
                if (mapPlane.Raycast(destinationRay, out float distance))
                {
                    Vector3 destination = destinationRay.GetPoint(distance);
                    if (!string.IsNullOrEmpty(selectedArmyId))
                        _ = SendArmyMoveOrderAsync(selectedArmyId, destination.x / mapScale, destination.y / mapScale);
                    else if (!string.IsNullOrEmpty(selectedFormationId))
                        _ = SendFormationMoveOrderAsync(selectedFormationId, destination.x / mapScale, destination.y / mapScale);
                    else
                        _ = SendMoveOrderAsync(selectedGroupId, destination.x / mapScale, destination.y / mapScale);
                }
            }
        }

        private bool IsPointerOverCommandPanel()
        {
            return Input.mousePosition.x <= 410f && Input.mousePosition.y >= Screen.height - 510f;
        }

        private async Task DispatchSupplyConvoyAsync(string destinationTerritoryId, string cargoType)
        {
            if (sendingOrder || playerCities.Count == 0 || string.IsNullOrEmpty(destinationTerritoryId) ||
                !int.TryParse(convoyAmountInput, out int amount) || amount < 10 || amount > 100000) return;
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                string response = await api.DispatchMilitaryConvoyAsync(playerCities[0].id, destinationTerritoryId, amount, null, cargoType);
                statusMessage = response.Contains("ok")
                    ? "Convoi de " + cargoType + " expédié vers " + destinationTerritoryId + "."
                    : "Convoi refusé : " + response;
            }
            catch (Exception error) { statusMessage = "Erreur de convoi : " + error.Message; }
            finally { sendingOrder = false; }
        }

        private async Task AssignArmyFrontAsync(string armyId, string enemyCountry, string assignmentType, string territoryId, string posture)
        {
            if (sendingOrder || string.IsNullOrEmpty(armyId) || string.IsNullOrEmpty(enemyCountry) ||
                !countryClaimed || selectedGroupCountry != countryCode.Trim().ToUpperInvariant()) return;
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                string response = await api.AssignArmyToFrontAsync(armyId, enemyCountry, assignmentType, territoryId, posture);
                statusMessage = response.Contains("ok")
                    ? assignmentType == "reserve"
                        ? "Armée placée en réserve stratégique contre " + enemyCountry + "."
                        : "Secteur de front affecté à l'armée contre " + enemyCountry + "."
                    : "Affectation du front refusée : " + response;
            }
            catch (Exception error) { statusMessage = "Erreur d'affectation du front : " + error.Message; }
            finally { sendingOrder = false; }
        }

        private async Task StartArmyOperationAsync(string armyId, string targetTerritoryId)
        {
            if (sendingOrder || string.IsNullOrEmpty(armyId) || string.IsNullOrEmpty(targetTerritoryId) ||
                !countryClaimed || selectedGroupCountry != countryCode.Trim().ToUpperInvariant()) return;
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                string response = await api.StartArmyOperationAsync(armyId, targetTerritoryId);
                statusMessage = response.Contains("ok")
                    ? "Opération lancée : l'armée avance vers " + targetTerritoryId + "."
                    : "Opération refusée : " + response;
            }
            catch (Exception error) { statusMessage = "Erreur de lancement de l'opération : " + error.Message; }
            finally { sendingOrder = false; }
        }

        private async Task SendArmyMoveOrderAsync(string armyId, float x, float y)
        {
            if (sendingOrder || string.IsNullOrEmpty(armyId) || !countryClaimed) return;
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                string response = await api.OrderMilitaryArmyAsync(armyId, x, y);
                statusMessage = response.Contains("ok")
                    ? "Ordre transmis à l'armée " + (selectedArmyName ?? "") + " : toutes les unités reçoivent leur itinéraire."
                    : "Ordre de l'armée refusé : " + response;
            }
            catch (Exception error) { statusMessage = "Erreur de déplacement de l'armée : " + error.Message; }
            finally { sendingOrder = false; }
        }

        private async Task CreateArmyAsync(string candidateDivisionId)
        {
            if (sendingOrder || string.IsNullOrEmpty(selectedDivisionId) || string.IsNullOrEmpty(candidateDivisionId) ||
                !string.IsNullOrEmpty(selectedArmyId) || !countryClaimed ||
                selectedGroupCountry != countryCode.Trim().ToUpperInvariant() || selectedGroupInBattle || selectedOrderActive) return;
            string name = (armyNameInput ?? "").Trim();
            if (name.Length < 3) { statusMessage = "Le nom de l'armée doit contenir au moins trois caractères."; return; }
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                string response = await api.CreateMilitaryArmyAsync(name, new[] { selectedDivisionId, candidateDivisionId });
                statusMessage = response.Contains("ok") ? "Armée créée : " + name + "." : "Création de l'armée impossible : " + response;
            }
            catch (Exception error) { statusMessage = "Erreur de création d'armée : " + error.Message; }
            finally { sendingOrder = false; }
        }

        private async Task AppointArmyGeneralAsync()
        {
            if (sendingOrder || string.IsNullOrEmpty(selectedArmyId) || !countryClaimed ||
                selectedGroupCountry != countryCode.Trim().ToUpperInvariant()) return;
            string name = (armyGeneralNameInput ?? "").Trim();
            if (name.Length < 3) { statusMessage = "Le nom du général en chef doit contenir au moins trois caractères."; return; }
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                string response = await api.AppointArmyGeneralAsync(selectedArmyId, name, GeneralSpecialtyCodeFor(armyGeneralSpecialtyIndex));
                statusMessage = response.Contains("ok") ? name + " prend le commandement de l'armée." : "Nomination impossible : " + response;
            }
            catch (Exception error) { statusMessage = "Erreur de nomination : " + error.Message; }
            finally { sendingOrder = false; }
        }

        private async Task SendFormationMoveOrderAsync(string formationId, float x, float y)
        {
            if (sendingOrder || string.IsNullOrEmpty(formationId) || !countryClaimed) return;
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                string response = await api.OrderMilitaryFormationAsync(formationId, x, y);
                if (response.Contains("ok"))
                    statusMessage = "Ordre transmis au corps " + (selectedFormationName ?? "") + " : tous les groupes ont reçu leur itinéraire.";
                else
                    statusMessage = "Ordre du corps refusé : " + response;
            }
            catch (Exception error) { statusMessage = "Erreur de déplacement du corps : " + error.Message; }
            finally { sendingOrder = false; }
        }

        private async Task SendMoveOrderAsync(string groupId, float x, float y)
        {
            sendingOrder = true;
            try
            {
                if (!countryClaimed)
                    throw new InvalidOperationException("Réclamez d’abord un pays dans le panneau de commandement.");
                if (!api.IsAuthenticated)
                    await api.CreateGuestSessionAsync();
                string response = await api.SendUnitOrderAsync(groupId, x, y);
                statusMessage = "Ordre de déplacement envoyé. La route apparaît sur la carte.";
                Debug.Log("IMPERION movement order accepted: " + response);
            }
            catch (Exception exception)
            {
                statusMessage = exception.Message;
                Debug.LogWarning("IMPERION movement order failed: " + exception.Message);
            }
            finally
            {
                sendingOrder = false;
            }
        }

        private async Task AssignVillagersAsync(string groupId, string constructionId)
        {
            if (sendingOrder || !countryClaimed) return;
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                await api.AssignConstructionWorkersAsync(groupId, constructionId);
                statusMessage = "Villageois affectés au chantier. La durée de construction est réduite.";
            }
            catch (Exception exception)
            {
                statusMessage = exception.Message;
                Debug.LogWarning("IMPERION worker assignment failed: " + exception.Message);
            }
            finally { sendingOrder = false; }
        }

        private async Task StopVillagerWorkAsync(string groupId)
        {
            if (sendingOrder || !countryClaimed) return;
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                await api.StopConstructionWorkersAsync(groupId);
                statusMessage = "Le groupe de villageois a cessé de travailler sur le chantier.";
            }
            catch (Exception exception)
            {
                statusMessage = exception.Message;
                Debug.LogWarning("IMPERION worker stop failed: " + exception.Message);
            }
            finally { sendingOrder = false; }
        }

        private ConstructionWorker FindWorkerForGroup(string groupId)
        {
            foreach (ConstructionWorker worker in playerConstructionWorkers)
                if (worker.group_id == groupId) return worker;
            return null;
        }

        private async Task LaunchAirMissionAsync(string wingId, string targetType, string targetId)
        {
            if (sendingOrder || !countryClaimed || string.IsNullOrEmpty(targetId)) return;
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                await api.SendAirMissionAsync(wingId, "strike", targetType, targetId);
                statusMessage = "Mission aérienne envoyée vers " + targetType + ".";
            }
            catch (Exception exception)
            {
                statusMessage = exception.Message;
                Debug.LogWarning("IMPERION air mission failed: " + exception.Message);
            }
            finally { sendingOrder = false; }
        }

        private async Task BuildAirWingAsync(string aircraftType, int quantity)
        {
            if (sendingOrder || !countryClaimed || playerCities.Count == 0) return;
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                await api.BuildAirWingAsync("", aircraftType, quantity);
                statusMessage = "Escadrille en formation : " + aircraftType + " ×" + quantity + ".";
            }
            catch (Exception exception)
            {
                statusMessage = exception.Message;
                Debug.LogWarning("IMPERION air wing construction failed: " + exception.Message);
            }
            finally { sendingOrder = false; }
        }

        private async Task BuildNavalFleetAsync(string shipType, int quantity)
        {
            if (sendingOrder || !countryClaimed || playerCities.Count == 0) return;
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated)
                    await api.CreateGuestSessionAsync();
                await api.BuildNavalFleetAsync(playerCities[0].id, shipType, quantity);
                statusMessage = "Construction navale lancée : " + shipType + " ×" + quantity + ".";
            }
            catch (Exception exception)
            {
                statusMessage = exception.Message;
                Debug.LogWarning("IMPERION naval construction failed: " + exception.Message);
            }
            finally
            {
                sendingOrder = false;
            }
        }

        private async Task RecruitUnitAsync(string unitType, int quantity)
        {
            if (sendingOrder || !countryClaimed) return;
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated)
                    await api.CreateGuestSessionAsync();
                await api.RecruitUnitsAsync(unitType, quantity);
                statusMessage = "Recrutement lancé : " + unitType + " ×" + quantity + ".";
            }
            catch (Exception exception)
            {
                statusMessage = exception.Message;
                Debug.LogWarning("IMPERION recruitment failed: " + exception.Message);
            }
            finally
            {
                sendingOrder = false;
            }
        }

        private async Task AppointDivisionGeneralAsync()
        {
            if (sendingOrder || string.IsNullOrEmpty(selectedDivisionId) || !countryClaimed || selectedGroupCountry != countryCode.Trim().ToUpperInvariant()) return;
            string name = (divisionGeneralNameInput ?? "").Trim();
            if (name.Length < 3) { statusMessage = "Le nom du général de division doit contenir au moins trois caractères."; return; }
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                string response = await api.AppointDivisionGeneralAsync(selectedDivisionId, name, GeneralSpecialtyCodeFor(divisionGeneralSpecialtyIndex));
                statusMessage = response.Contains("ok") ? "Le général " + name + " prend le commandement de la division." : "Nomination impossible : " + response;
            }
            catch (Exception error) { statusMessage = "Erreur de nomination : " + error.Message; }
            finally { sendingOrder = false; }
        }

        private string GeneralSpecialtyCodeFor(int index)
        {
            switch (index) { case 1: return "assault"; case 2: return "defense"; case 3: return "logistics"; default: return "command"; }
        }

        private async Task CreateDivisionAsync(string candidateFormationId)
        {
            if (sendingOrder || string.IsNullOrEmpty(selectedFormationId) ||
                string.IsNullOrEmpty(candidateFormationId) || !string.IsNullOrEmpty(selectedDivisionId) ||
                !countryClaimed || selectedGroupCountry != countryCode.Trim().ToUpperInvariant() ||
                selectedGroupInBattle || selectedOrderActive) return;
            string name = (divisionNameInput ?? "").Trim();
            if (name.Length < 3)
            {
                statusMessage = "Le nom de la division doit contenir au moins trois caractères.";
                return;
            }
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                string response = await api.CreateMilitaryDivisionAsync(name, new[] { selectedFormationId, candidateFormationId });
                statusMessage = response.Contains("\"ok\":true")
                    ? "Division créée : " + name + "."
                    : "Création de la division impossible : " + response;
            }
            catch (Exception error) { statusMessage = "Erreur de création de division : " + error.Message; }
            finally { sendingOrder = false; }
        }

        private string GeneralSpecialtyCode()
        {
            switch (generalSpecialtyIndex)
            {
                case 1: return "assault";
                case 2: return "defense";
                case 3: return "logistics";
                default: return "command";
            }
        }

        private string GeneralSpecialtyLabel(string specialty)
        {
            switch (specialty)
            {
                case "assault": return "Assaut";
                case "defense": return "Défense";
                case "logistics": return "Logistique";
                default: return "Commandement";
            }
        }

        private async Task AppointGeneralToSelectedFormationAsync()
        {
            if (sendingOrder || string.IsNullOrEmpty(selectedFormationId) || !countryClaimed ||
                selectedGroupCountry != countryCode.Trim().ToUpperInvariant()) return;
            string name = (generalNameInput ?? "").Trim();
            if (name.Length < 3)
            {
                statusMessage = "Le nom du général doit contenir au moins trois caractères.";
                return;
            }
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                string response = await api.AppointGeneralAsync(selectedFormationId, name, GeneralSpecialtyCode());
                statusMessage = response.Contains("\"ok\":true")
                    ? "Le général " + name + " prend le commandement du corps."
                    : "Nomination impossible : " + response;
            }
            catch (Exception error) { statusMessage = "Erreur de nomination : " + error.Message; }
            finally { sendingOrder = false; }
        }

        private async Task CreateFormationAsync(string candidateGroupId)
        {
            if (sendingOrder || string.IsNullOrEmpty(selectedGroupId) || string.IsNullOrEmpty(candidateGroupId) ||
                !countryClaimed || selectedGroupCountry != countryCode.Trim().ToUpperInvariant() ||
                selectedGroupInBattle || selectedOrderActive || !string.IsNullOrEmpty(selectedFormationName))
                return;
            string name = (formationNameInput ?? "").Trim();
            if (name.Length < 3)
            {
                statusMessage = "Le nom du corps doit contenir au moins trois caractères.";
                return;
            }
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                string response = await api.CreateMilitaryFormationAsync(name, new[] { selectedGroupId, candidateGroupId });
                if (response.Contains("\"ok\":true"))
                    statusMessage = "Corps d'armée créé : " + name + ".";
                else
                    statusMessage = "Création du corps impossible : " + response;
            }
            catch (Exception error) { statusMessage = "Erreur de création du corps : " + error.Message; }
            finally { sendingOrder = false; }
        }

        private async Task MergeSelectedArmiesAsync(string sourceGroupId)
        {
            if (sendingOrder || string.IsNullOrEmpty(selectedGroupId) || string.IsNullOrEmpty(sourceGroupId) ||
                !countryClaimed || selectedGroupCountry != countryCode.Trim().ToUpperInvariant() ||
                selectedGroupInBattle || selectedOrderActive)
                return;
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                string response = await api.MergeUnitGroupsAsync(selectedGroupId, sourceGroupId);
                if (response.Contains("\"ok\":true"))
                    statusMessage = "Armées regroupées. Le groupe sélectionné conserve le commandement.";
                else
                    statusMessage = "Regroupement impossible : " + response;
            }
            catch (Exception error) { statusMessage = "Erreur de regroupement : " + error.Message; }
            finally { sendingOrder = false; }
        }

        private async Task SplitSelectedArmyAsync()
        {
            if (string.IsNullOrEmpty(selectedGroupId) || !countryClaimed ||
                selectedGroupCountry != countryCode.Trim().ToUpperInvariant() ||
                selectedGroupInBattle || selectedOrderActive)
                return;
            if (!int.TryParse(splitQuantityInput, out int quantity) || quantity < 1 || quantity >= selectedGroupQuantity)
            {
                statusMessage = "Effectif invalide : chaque groupe doit conserver au moins un soldat.";
                return;
            }
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                string response = await api.SplitUnitGroupAsync(selectedGroupId, quantity);
                if (response.Contains("\"ok\":true"))
                    statusMessage = "Armée divisée : " + quantity + " soldats forment un nouveau groupe.";
                else
                    statusMessage = "Division impossible : " + response;
            }
            catch (Exception error) { statusMessage = "Erreur de division : " + error.Message; }
            finally { sendingOrder = false; }
        }

        private async Task DeploySelectedGroupToGarrisonAsync(int quantity)
        {
            if (sendingOrder || string.IsNullOrEmpty(selectedGroupId) ||
                string.IsNullOrEmpty(WorldTerritoryOverlay.SelectedTerritoryId))
                return;
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated)
                    await api.CreateGuestSessionAsync();
                await api.DeployGarrisonAsync(selectedGroupId, WorldTerritoryOverlay.SelectedTerritoryId, quantity);
                statusMessage = quantity == 1
                    ? "Un soldat a rejoint la garnison de la province sélectionnée."
                    : quantity + " soldats ont rejoint la garnison de la province sélectionnée.";
            }
            catch (Exception exception)
            {
                statusMessage = exception.Message;
                Debug.LogWarning("IMPERION garrison deployment failed: " + exception.Message);
            }
            finally
            {
                sendingOrder = false;
            }
        }

        private async Task SendBattleCommandAsync(string action)
        {
            if (sendingOrder) return;
            if (string.IsNullOrEmpty(selectedBattleId) || string.IsNullOrEmpty(selectedGroupId) || !selectedGroupInBattle)
            {
                statusMessage = "Sélectionnez une bataille active et l'une de vos armées engagées.";
                return;
            }
            if (!countryClaimed || selectedGroupCountry != countryCode.Trim().ToUpperInvariant())
            {
                statusMessage = "Vous ne pouvez commander que vos propres armées.";
                return;
            }
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated)
                    await api.CreateGuestSessionAsync();
                await api.SendBattleCommandAsync(selectedBattleId, selectedGroupId, action);
                statusMessage = "Ordre de combat envoyé : " + action + ".";
            }
            catch (Exception exception)
            {
                statusMessage = exception.Message;
                Debug.LogWarning("IMPERION battle command failed: " + exception.Message);
            }
            finally
            {
                sendingOrder = false;
            }
        }

        private async Task SendNavalStanceAsync(string stance)
        {
            if (sendingOrder || string.IsNullOrEmpty(selectedNavalBattleId) || string.IsNullOrEmpty(selectedFleetId))
                return;
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated)
                    await api.CreateGuestSessionAsync();
                await api.SendNavalBattleCommandAsync(selectedNavalBattleId, selectedFleetId, stance);
                statusMessage = "Ordre naval appliqué : " + stance + ".";
            }
            catch (Exception exception)
            {
                statusMessage = exception.Message;
                Debug.LogWarning("IMPERION naval stance failed: " + exception.Message);
            }
            finally
            {
                sendingOrder = false;
            }
        }

        private async Task InterceptSelectedNavalFleetAsync()
        {
            if (sendingOrder || string.IsNullOrEmpty(selectedAttackerFleetId) || string.IsNullOrEmpty(selectedDefenderFleetId))
                return;
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated)
                    await api.CreateGuestSessionAsync();
                await api.InterceptNavalFleetAsync(selectedAttackerFleetId, selectedDefenderFleetId);
                statusMessage = "Interception navale engagée. Les combats sont résolus par le serveur.";
                selectedDefenderFleetId = null;
            }
            catch (Exception exception)
            {
                statusMessage = exception.Message;
                Debug.LogWarning("IMPERION naval interception failed: " + exception.Message);
            }
            finally
            {
                sendingOrder = false;
            }
        }

        private async Task ReinforceSelectedBattleAsync()
        {
            if (sendingOrder) return;
            if (string.IsNullOrEmpty(selectedBattleId) || string.IsNullOrEmpty(selectedGroupId) || selectedGroupInBattle)
            {
                statusMessage = "Sélectionnez une armée libre à proximité d'une bataille.";
                return;
            }
            if (!countryClaimed || selectedGroupCountry != countryCode.Trim().ToUpperInvariant())
            {
                statusMessage = "Seules vos propres armées peuvent rejoindre la bataille.";
                return;
            }
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated)
                    await api.CreateGuestSessionAsync();
                string response = await api.ReinforceBattleAsync(selectedBattleId, selectedGroupId);
                statusMessage = "Renfort envoyé : " + selectedGroupQuantity + " " + selectedGroupType + ".";
                selectedGroupId = null;
                selectedGroupInBattle = false;
            }
            catch (Exception exception)
            {
                statusMessage = exception.Message;
                Debug.LogWarning("IMPERION battle reinforcement failed: " + exception.Message);
            }
            finally
            {
                sendingOrder = false;
            }
        }

        private async Task ProposeCapitulationAsync()
        {
            if (sendingOrder || !countryClaimed) return;
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                await api.ProposeCapitulationAsync(warTargetCountry.Trim().ToUpperInvariant());
                statusMessage = "Demande de capitulation envoyée. L'ennemi doit l'accepter.";
            }
            catch (Exception exception)
            {
                statusMessage = exception.Message;
                Debug.LogWarning("IMPERION capitulation proposal failed: " + exception.Message);
            }
            finally { sendingOrder = false; }
        }

        private async Task ProposePeaceAsync()
        {
            if (sendingOrder || !countryClaimed) return;
            if (!int.TryParse(peaceReparationsInput, out int reparationsGold) || reparationsGold < 0 || reparationsGold > 10000)
            {
                statusMessage = "Les réparations doivent être comprises entre 0 et 10 000 pièces d'or.";
                return;
            }
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                await api.ProposePeaceAsync(warTargetCountry.Trim().ToUpperInvariant(), reparationsGold, peaceConcessionTerritoryInput.Trim());
                statusMessage = "Proposition de paix envoyée : " + reparationsGold.ToString("N0") + " or · territoire : " + (string.IsNullOrEmpty(peaceConcessionTerritoryInput.Trim()) ? "aucun" : peaceConcessionTerritoryInput.Trim()) + ".";
            }
            catch (Exception exception)
            {
                statusMessage = exception.Message;
                Debug.LogWarning("IMPERION peace proposal failed: " + exception.Message);
            }
            finally { sendingOrder = false; }
        }

        private async Task ResolvePeaceProposalAsync(string proposalId, bool accept)
        {
            if (sendingOrder || string.IsNullOrEmpty(proposalId)) return;
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                await api.ResolveDiplomacyAsync(proposalId, accept);
                statusMessage = accept
                    ? "Proposition acceptée. Les termes diplomatiques sont maintenant appliqués."
                    : "Proposition diplomatique refusée.";
            }
            catch (Exception exception)
            {
                statusMessage = exception.Message;
                Debug.LogWarning("IMPERION peace resolution failed: " + exception.Message);
            }
            finally { sendingOrder = false; }
        }

        private async Task CancelWarGoalAsync(string goalId)
        {
            if (sendingOrder || string.IsNullOrEmpty(goalId)) return;
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                await api.CancelWarGoalAsync(goalId);
                statusMessage = "Objectif stratégique annulé.";
            }
            catch (Exception exception)
            {
                statusMessage = exception.Message;
                Debug.LogWarning("IMPERION war goal cancellation failed: " + exception.Message);
            }
            finally { sendingOrder = false; }
        }

        private async Task CreateWarGoalAsync(string goalType)
        {
            if (sendingOrder || !countryClaimed) return;
            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                string territoryId = goalType == "capture_territory"
                    ? (string.IsNullOrWhiteSpace(warTargetTerritoryId) ? WorldTerritoryOverlay.SelectedTerritoryId : warTargetTerritoryId.Trim())
                    : null;
                await api.CreateWarGoalAsync(warTargetCountry.Trim().ToUpperInvariant(), goalType, territoryId);
                statusMessage = "Objectif stratégique transmis. Il nécessite une guerre active contre ce pays.";
            }
            catch (Exception exception)
            {
                statusMessage = exception.Message;
                Debug.LogWarning("IMPERION war goal failed: " + exception.Message);
            }
            finally { sendingOrder = false; }
        }

        private async Task ClaimCountryAsync()
        {
            if (claimingCountry)
                return;
            claimingCountry = true;
            try
            {
                if (!api.IsAuthenticated)
                    await api.CreateGuestSessionAsync();
                string response = await api.ClaimCountryAsync(countryCode.Trim().ToUpperInvariant());
                countryClaimed = true;
                statusMessage = "Pays " + countryCode.ToUpperInvariant() + " réclamé. Sélectionnez une armée puis clic droit pour la déplacer.";
                Debug.Log("IMPERION country claimed: " + response);
            }
            catch (Exception exception)
            {
                statusMessage = exception.Message;
                Debug.LogWarning("IMPERION country claim failed: " + exception.Message);
            }
            finally
            {
                claimingCountry = false;
            }
        }

        private void HandleServerUrlChanged(string serverUrl)
        {
            serverUrlInput = serverUrl;
            countryClaimed = false;
            playerEconomy = null;
            playerPopulation = null;
            accountStatus = "Serveur changé. Création d'une nouvelle session…";
            statusMessage = "Connexion au serveur " + serverUrl;
            _ = EnsureGuestSessionAsync();
        }

        private void DrawResearchControls()
        {
            if (availableTechnologies == null || availableTechnologies.Length == 0)
                return;

            var completed = new HashSet<string>();
            Research active = null;
            if (currentResearch != null)
            {
                foreach (Research item in currentResearch)
                {
                    if (item == null || item.country_code != countryCode.Trim().ToUpperInvariant())
                        continue;
                    if (item.completed) completed.Add(item.tech_id);
                    else if (active == null || item.completes_at < active.completes_at) active = item;
                }
            }

            GUILayout.Space(6f);
            GUILayout.Label("RECHERCHE TECHNOLOGIQUE · " + CurrentEraName(completed));
            if (active != null)
            {
                Technology activeTech = Array.Find(availableTechnologies, tech => tech.id == active.tech_id);
                long remaining = Math.Max(0L, active.completes_at - DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
                GUILayout.Label("En cours : " + (activeTech != null ? activeTech.name : active.tech_id) +
                    " · " + Mathf.CeilToInt(remaining / 60000f) + " min restantes");
            }
            bool canStart = active == null && !researchBusy;
            foreach (Technology tech in availableTechnologies)
            {
                if (tech == null || completed.Contains(tech.id))
                    continue;
                bool unlocked = tech.prerequisites == null || Array.TrueForAll(tech.prerequisites, completed.Contains);
                if (!unlocked)
                    continue;
                string cost = tech.cost == null ? "" :
                    " · Nourriture " + tech.cost.food + " · Bois " + tech.cost.wood +
                    " · Pierre " + tech.cost.stone + " · Fer " + tech.cost.iron +
                    " · Charbon " + tech.cost.coal + " · Pétrole " + tech.cost.oil + " · Or " + tech.cost.gold;
                GUILayout.Label(tech.era + " · " + tech.name);
                GUILayout.Label(tech.description);
                GUILayout.Label("Durée : " + Mathf.CeilToInt(tech.durationSeconds / 60f) + " min" + cost);
                GUI.enabled = canStart;
                if (GUILayout.Button(researchBusy ? "Lancement…" : "Lancer la recherche"))
                    _ = StartResearchAsync(tech.id);
                GUI.enabled = true;
            }
        }

        private string CurrentEraName(HashSet<string> completed)
        {
            string era = "Antiquité";
            if (availableTechnologies == null) return era;
            foreach (Technology tech in availableTechnologies)
                if (tech != null && completed.Contains(tech.id))
                    era = tech.era;
            return era;
        }

        private async Task StartResearchAsync(string techId)
        {
            researchBusy = true;
            try
            {
                await api.StartResearchAsync(techId);
                accountStatus = "Recherche lancée : " + techId + ".";
            }
            catch (Exception exception)
            {
                accountStatus = exception.Message;
            }
            finally
            {
                researchBusy = false;
            }
        }

        private void DrawServerConnectionControls()
        {
            GUILayout.Label("CONNEXION MULTIJOUEUR");
            GUILayout.Label(api.IsRealtimeConnected && api.HasRecentWorldSnapshot ? "Synchronisation temps réel · WebSocket actif" : api.HasRecentWorldSnapshot ? "Synchronisation de secours · HTTP actif" : "Synchronisation en attente · aucune mise à jour récente");
            if (api.HasRecentWorldSnapshot) GUILayout.Label("Dernière mise à jour : " + api.LastSnapshotReceivedUtc.ToLocalTime().ToString("HH:mm:ss"));
            GUILayout.BeginHorizontal();
            serverUrlInput = GUILayout.TextField(serverUrlInput, 180);
            if (GUILayout.Button("Connecter", GUILayout.Width(90f)))
            {
                string error = api.ConfigureServerUrl(serverUrlInput);
                if (!string.IsNullOrEmpty(error))
                    accountStatus = error;
            }
            GUILayout.EndHorizontal();
        }

        private void DrawAccountControls()
        {
            GUILayout.Space(5f);
            GUILayout.Label("COMPTE JOUEUR");
            if (!string.IsNullOrEmpty(api.AccountEmail))
            {
                GUILayout.Label("Connecté : " + api.AccountEmail);
                if (GUILayout.Button(accountBusy ? "Déconnexion…" : "Se déconnecter") && !accountBusy)
                    _ = LogoutAccountAsync();
            }
            else
            {
                GUILayout.Label("Enregistrez votre session invité pour conserver votre progression.");
                accountEmailInput = GUILayout.TextField(accountEmailInput, 120);
                accountPasswordInput = GUILayout.PasswordField(accountPasswordInput, '*', 64);
                GUILayout.BeginHorizontal();
                if (GUILayout.Button(accountBusy ? "…" : "Créer / lier un compte") && !accountBusy)
                    _ = RegisterAccountAsync();
                if (GUILayout.Button(accountBusy ? "…" : "Connexion") && !accountBusy)
                    _ = LoginAccountAsync();
                if (GUILayout.Button("Invité") && !accountBusy)
                    _ = StartGuestSessionAsync();
                GUILayout.EndHorizontal();
            }

            if (!string.IsNullOrEmpty(accountStatus))
                GUILayout.Label(accountStatus);
            GUILayout.Space(5f);
        }

        private async Task StartGuestSessionAsync()
        {
            accountBusy = true;
            try
            {
                await api.CreateGuestSessionAsync();
                accountStatus = "Session invitée démarrée. Pensez à créer un compte pour protéger votre progression.";
                api.StartWorldPolling();
            }
            catch (Exception exception)
            {
                accountStatus = exception.Message;
            }
            finally
            {
                accountBusy = false;
            }
        }

        private async Task RegisterAccountAsync()
        {
            accountBusy = true;
            try
            {
                if (!api.IsAuthenticated)
                    await api.CreateGuestSessionAsync();
                await api.RegisterCurrentGuestAsync(accountEmailInput, accountPasswordInput);
                accountStatus = "Compte créé : votre progression actuelle est liée à cette adresse.";
            }
            catch (Exception exception)
            {
                accountStatus = exception.Message;
            }
            finally
            {
                accountBusy = false;
            }
        }

        private async Task LoginAccountAsync()
        {
            accountBusy = true;
            try
            {
                await api.LoginAsync(accountEmailInput, accountPasswordInput);
                accountStatus = "Connexion réussie. Progression du compte chargée.";
                if (!string.IsNullOrEmpty(api.ClaimedCountryCode))
                {
                    countryCode = api.ClaimedCountryCode;
                    countryClaimed = true;
                }
                api.StartWorldPolling();
            }
            catch (Exception exception)
            {
                accountStatus = exception.Message;
            }
            finally
            {
                accountBusy = false;
            }
        }

        private async Task LogoutAccountAsync()
        {
            accountBusy = true;
            try
            {
                await api.LogoutAsync();
                countryClaimed = false;
                accountStatus = "Déconnecté. Connectez-vous ou créez une session invitée.";
            }
            catch (Exception exception)
            {
                accountStatus = exception.Message;
            }
            finally
            {
                accountBusy = false;
            }
        }

        private static string FormatRemainingTime(long expiry)
        {
            long remainingMs = Math.Max(0L, expiry - DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            long totalMinutes = remainingMs / 60000L;
            if (totalMinutes < 60) return "expire dans " + totalMinutes + " min";
            long hours = totalMinutes / 60L;
            long minutes = totalMinutes % 60L;
            return "expire dans " + hours + " h " + minutes + " min";
        }

        private static string FormatReportAge(long timestamp)
        {
            if (timestamp <= 0) return "inconnue";
            double minutes = Math.Max(0, (DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - timestamp) / 60000.0);
            if (minutes < 1) return "à l'instant";
            if (minutes < 60) return Mathf.FloorToInt((float)minutes) + " min";
            return Mathf.FloorToInt((float)(minutes / 60)) + " h";
        }

        private void OnGUI()
        {
            GUILayout.BeginArea(new Rect(16f, 16f, 410f, Mathf.Min(Screen.height - 32f, 650f)), GUI.skin.box);
            commandScrollPosition = GUILayout.BeginScrollView(commandScrollPosition);
            GUILayout.Label("IMPERION · POSTE DE COMMANDEMENT");
            GUILayout.Label(statusMessage);
            DrawServerConnectionControls();
            DrawAccountControls();
            GUILayout.BeginHorizontal();
            GUILayout.Label("Code pays", GUILayout.Width(85f));
            countryCode = GUILayout.TextField(countryCode, 2, GUILayout.Width(55f));
            if (GUILayout.Button(claimingCountry ? "..." : "Prendre le pays", GUILayout.Width(145f)) && !countryClaimed)
                _ = ClaimCountryAsync();
            GUILayout.EndHorizontal();
            GUILayout.Label(countryClaimed ? "Territoire actif · clic gauche : sélectionner une armée" : "Exemples : FR, MG, US, DE");
            if (countryClaimed)
            {
                if (playerEconomy != null)
                {
                    GUILayout.Space(5f);
                    GUILayout.Label("ÉCONOMIE · " + countryCode.Trim().ToUpperInvariant());
                    GUILayout.Label("Nourriture " + playerEconomy.food.ToString("N0") + "  ·  Bois " + playerEconomy.wood.ToString("N0"));
                    GUILayout.Label("Pierre " + playerEconomy.stone.ToString("N0") + "  ·  Fer " + playerEconomy.iron.ToString("N0") + "  ·  Or " + playerEconomy.gold.ToString("N0"));
                    if (playerMilitarySupply != null)
                        GUILayout.Label(playerMilitarySupply.supplied ? "Ravitaillement militaire : assuré" : "ALERTE · Ravitaillement militaire insuffisant");
                    GUILayout.Space(4f);
                    GUILayout.Label("LOGISTIQUE DES FRONTS · CONVOIS");
                    string supplyTarget = WorldTerritoryOverlay.SelectedTerritoryId;
                    TerritorySupply forwardStock = null;
                    foreach (TerritorySupply stock in currentTerritorySupply)
                        if (stock != null && stock.territory_id == supplyTarget) { forwardStock = stock; break; }
                    GUILayout.Label(string.IsNullOrEmpty(supplyTarget)
                        ? "Sélectionnez une province alliée pour consulter ses stocks."
                        : "Stocks de " + supplyTarget + " : " + (forwardStock == null ? "aucun dépôt avancé" :
                            "vivres " + forwardStock.food + " · munitions " + forwardStock.ammunition + " · carburant " + forwardStock.fuel));
                    GUILayout.BeginHorizontal();
                    GUILayout.Label("Quantité", GUILayout.Width(65f));
                    convoyAmountInput = GUILayout.TextField(convoyAmountInput, 7, GUILayout.Width(75f));
                    GUILayout.Label("Ville de départ : " + (playerCities.Count > 0 ? playerCities[0].name : "aucune ville"));
                    GUILayout.EndHorizontal();
                    bool convoyReady = !sendingOrder && playerCities.Count > 0 && !string.IsNullOrEmpty(supplyTarget);
                    GUI.enabled = convoyReady;
                    if (GUILayout.Button("Envoyer des vivres")) _ = DispatchSupplyConvoyAsync(supplyTarget, "food");
                    if (GUILayout.Button("Envoyer des munitions (fer)")) _ = DispatchSupplyConvoyAsync(supplyTarget, "ammunition");
                    if (GUILayout.Button("Envoyer du carburant (pétrole)")) _ = DispatchSupplyConvoyAsync(supplyTarget, "fuel");
                    GUI.enabled = true;
                }
                if (playerPopulation != null)
                {
                    GUILayout.Label("POPULATION · " + playerPopulation.population.ToString("N0") +
                        " / " + playerPopulation.housing_capacity.ToString("N0") + " places");
                    GUILayout.Label("Bonheur : " + playerPopulation.happiness + "% · Villes : " + playerCities.Count);
                }
                DrawResearchControls();
                if (currentReconnaissance != null)
                    GUILayout.Label("RECONNAISSANCE · Ennemis repérés : " +
                        currentReconnaissance.visibleEnemyUnitCount + " armées · " +
                        currentReconnaissance.visibleEnemyFleetCount + " flottes");
                GUILayout.Space(5f);
                GUILayout.Label("DIPLOMATIE · FIN DE GUERRE");
                GUILayout.BeginHorizontal();
                GUILayout.Label("Pays cible", GUILayout.Width(85f));
                warTargetCountry = GUILayout.TextField(warTargetCountry, 2, GUILayout.Width(55f));
                GUILayout.Label("Réparations (or)", GUILayout.Width(112f));
                peaceReparationsInput = GUILayout.TextField(peaceReparationsInput, 5, GUILayout.Width(55f));
                GUILayout.EndHorizontal();
                GUILayout.BeginHorizontal();
                GUILayout.Label("Territoire cédé (ID, facultatif)", GUILayout.Width(190f));
                peaceConcessionTerritoryInput = GUILayout.TextField(peaceConcessionTerritoryInput, 48);
                if (GUILayout.Button("Utiliser province sélectionnée", GUILayout.Width(180f)) &&
                    WorldTerritoryOverlay.SelectedTerritoryOwnerCountry == warTargetCountry.Trim().ToUpperInvariant())
                    peaceConcessionTerritoryInput = WorldTerritoryOverlay.SelectedTerritoryId ?? "";
                GUILayout.EndHorizontal();
                if (!string.IsNullOrEmpty(WorldTerritoryOverlay.SelectedTerritoryId))
                    GUILayout.Label("Province sélectionnée : " + WorldTerritoryOverlay.SelectedTerritoryId +
                        " · propriétaire : " + WorldTerritoryOverlay.SelectedTerritoryOwnerCountry);
                if (GUILayout.Button("Proposer la paix à " + warTargetCountry) && !sendingOrder)
                    _ = ProposePeaceAsync();
                if (GUILayout.Button("Proposer la capitulation à " + warTargetCountry) && !sendingOrder)
                    _ = ProposeCapitulationAsync();
                foreach (Relation proposal in currentRelations)
                {
                    if (proposal.status != "pending" || proposal.to_country != countryCode.Trim().ToUpperInvariant() || proposal.relation != "peace")
                        continue;
                    GUILayout.BeginHorizontal();
                    GUILayout.Label("Paix proposée par " + proposal.from_country + " · réparations : " + proposal.reparations_gold.ToString("N0") + " or · territoire : " + (string.IsNullOrEmpty(proposal.concession_territory_id) ? "aucun" : proposal.concession_territory_id));
                    if (GUILayout.Button("Accepter", GUILayout.Width(75f)) && !sendingOrder)
                        _ = ResolvePeaceProposalAsync(proposal.id, true);
                    if (GUILayout.Button("Refuser", GUILayout.Width(70f)) && !sendingOrder)
                        _ = ResolvePeaceProposalAsync(proposal.id, false);
                    GUILayout.EndHorizontal();
                }
                foreach (Relation proposal in currentRelations)
                {
                    if (proposal.status != "pending" || proposal.to_country != countryCode.Trim().ToUpperInvariant() || proposal.relation != "capitulation")
                        continue;
                    GUILayout.BeginHorizontal();
                    GUILayout.Label("CAPITULATION proposée par " + proposal.from_country);
                    if (GUILayout.Button("Accepter", GUILayout.Width(75f)) && !sendingOrder)
                        _ = ResolvePeaceProposalAsync(proposal.id, true);
                    if (GUILayout.Button("Refuser", GUILayout.Width(70f)) && !sendingOrder)
                        _ = ResolvePeaceProposalAsync(proposal.id, false);
                    GUILayout.EndHorizontal();
                }
                foreach (Relation treaty in currentRelations)
                {
                    if (treaty.status != "active" || treaty.relation != "peace") continue;
                    string otherCountry = treaty.from_country == countryCode.Trim().ToUpperInvariant()
                        ? treaty.to_country : treaty.from_country;
                    string remaining = treaty.expires_at > 0
                        ? FormatRemainingTime(treaty.expires_at)
                        : "actif";
                    GUILayout.Label("PAIX · " + otherCountry + " · " + remaining + " · réparations : " + treaty.reparations_gold.ToString("N0") + " or · territoire : " + (string.IsNullOrEmpty(treaty.concession_territory_id) ? "aucun" : treaty.concession_territory_id));
                }
                foreach (Relation treaty in currentRelations)
                {
                    if (treaty.status != "active" || treaty.relation != "capitulation" ||
                        treaty.from_country != countryCode.Trim().ToUpperInvariant()) continue;
                    GUILayout.Label("PROTECTORAT · " + treaty.to_country + " · " + FormatRemainingTime(treaty.expires_at) +
                        " · armée dissoute, recrutement militaire suspendu");
                }
                foreach (Relation treaty in currentRelations)
                {
                    if (treaty.status != "active" || treaty.relation != "capitulation" ||
                        treaty.to_country != countryCode.Trim().ToUpperInvariant()) continue;
                    GUILayout.Label("PAYS SOUS PROTECTORAT · " + treaty.from_country + " · " + FormatRemainingTime(treaty.expires_at));
                }
                GUILayout.Space(5f);
                GUILayout.Label("OBJECTIFS DE GUERRE");
                GUILayout.BeginHorizontal();
                GUILayout.Label("Cible", GUILayout.Width(45f));
                warTargetCountry = GUILayout.TextField(warTargetCountry, 2, GUILayout.Width(55f));
                GUILayout.Label("Province", GUILayout.Width(65f));
                warTargetTerritoryId = GUILayout.TextField(warTargetTerritoryId, 48);
                GUILayout.EndHorizontal();
                GUILayout.BeginHorizontal();
                if (GUILayout.Button("Conquérir province") && !sendingOrder)
                    _ = CreateWarGoalAsync("capture_territory");
                if (GUILayout.Button("Éliminer armée") && !sendingOrder)
                    _ = CreateWarGoalAsync("eliminate_army");
                GUILayout.EndHorizontal();
                foreach (WarGoal goal in currentWarGoals)
                {
                    string objective = goal.goal_type == "capture_territory"
                        ? "Conquérir " + goal.target_territory_id
                        : "Éliminer l'armée";
                    GUILayout.BeginHorizontal();
                    GUILayout.Label(goal.target_country + " · " + objective + " · " +
                        goal.progress + "% · " + (goal.status == "achieved" ? "ACCOMPLI" : "EN COURS"));
                    if (goal.status == "active" && GUILayout.Button("Annuler", GUILayout.Width(72f)) && !sendingOrder)
                        _ = CancelWarGoalAsync(goal.id);
                    GUILayout.EndHorizontal();
                }
                if (intelligenceReports.Count > 0)
                {
                    GUILayout.Label("RAPPORTS DE RENSEIGNEMENT · Contacts récents");
                    int shownReports = Mathf.Min(6, intelligenceReports.Count);
                    for (int index = 0; index < shownReports; index++)
                    {
                        IntelligenceReport report = intelligenceReports[index];
                        string kind = report.target_type == "fleet" ? "Flotte" : "Armée";
                        GUILayout.Label(kind + " · " + report.observed_country + " · " +
                            report.unit_type + " ×" + report.quantity +
                            " · position " + report.x.ToString("F2") + ", " + report.y.ToString("F2") +
                            " · dernière détection " + FormatReportAge(report.last_seen_at));
                    }
                }
                if (playerCities.Count > 0)
                {
                    GUILayout.Label("VILLES");
                    foreach (City city in playerCities)
                        GUILayout.Label(city.name + " · niv. " + city.level + " · " + city.population.ToString("N0") + " habitants");
                }
                if (playerConstructions.Count > 0)
                {
                    GUILayout.Label("CHANTIERS EN COURS");
                    foreach (Construction project in playerConstructions)
                        GUILayout.Label(project.building_type + " · " + FormatProgress(project.progress));
                }
                if (playerRecruitments.Count > 0)
                {
                    GUILayout.Label("RECRUTEMENTS EN COURS");
                    foreach (Recruitment order in playerRecruitments)
                        GUILayout.Label(order.unit_type + " ×" + order.quantity);
                }
                if (playerConstructions.Count > 0)
                {
                    GUILayout.Label("MAIN-D'ŒUVRE DES CHANTIERS");
                    if (playerVillagers.Count == 0)
                        GUILayout.Label("Recrutez des villageois pour accélérer vos constructions.");
                    foreach (Construction project in playerConstructions)
                    {
                        GUILayout.Label(project.building_type + " · " + project.territory_id);
                        foreach (UnitGroup villagers in playerVillagers)
                        {
                            ConstructionWorker assigned = FindWorkerForGroup(villagers.id);
                            if (assigned != null && assigned.construction_id == project.id)
                            {
                                GUILayout.BeginHorizontal();
                                GUILayout.Label("Villageois ×" + villagers.quantity + " · au travail", GUILayout.Width(250f));
                                if (GUILayout.Button("Arrêter", GUILayout.Width(95f)) && !sendingOrder)
                                    _ = StopVillagerWorkAsync(villagers.id);
                                GUILayout.EndHorizontal();
                            }
                            else if (assigned == null)
                            {
                                GUILayout.BeginHorizontal();
                                GUILayout.Label("Villageois ×" + villagers.quantity, GUILayout.Width(250f));
                                if (GUILayout.Button("Affecter", GUILayout.Width(95f)) && !sendingOrder)
                                    _ = AssignVillagersAsync(villagers.id, project.id);
                                GUILayout.EndHorizontal();
                            }
                        }
                    }
                }
                GUILayout.Space(5f);
                GUILayout.Label("RECRUTEMENT");
                GUILayout.BeginHorizontal();
                if (GUILayout.Button("Villageois ×5")) _ = RecruitUnitAsync("villager", 5);
                if (GUILayout.Button("Infanterie ×5")) _ = RecruitUnitAsync("infantry", 5);
                GUILayout.EndHorizontal();
                GUILayout.BeginHorizontal();
                if (GUILayout.Button("Archers ×5")) _ = RecruitUnitAsync("archer", 5);
                GUILayout.EndHorizontal();
                GUILayout.BeginHorizontal();
                if (GUILayout.Button("Cavalerie ×5")) _ = RecruitUnitAsync("cavalry", 5);
                if (GUILayout.Button("Éclaireurs ×5")) _ = RecruitUnitAsync("scout", 5);
                GUILayout.EndHorizontal();
                GUILayout.BeginHorizontal();
                if (GUILayout.Button("Machine de siège ×1")) _ = RecruitUnitAsync("siege", 1);
                if (GUILayout.Button("Chevaliers ×3")) _ = RecruitUnitAsync("knight", 3);
                GUILayout.EndHorizontal();
                GUILayout.BeginHorizontal();
                if (GUILayout.Button("Trébuchets ×1")) _ = RecruitUnitAsync("trebuchet", 1);
                if (GUILayout.Button("Mousquetaires ×3")) _ = RecruitUnitAsync("musket", 3);
                GUILayout.EndHorizontal();
                GUILayout.BeginHorizontal();
                if (GUILayout.Button("Chars ×1")) _ = RecruitUnitAsync("tank", 1);
                if (GUILayout.Button("Artillerie ×1")) _ = RecruitUnitAsync("artillery", 1);
                GUILayout.EndHorizontal();
                GUILayout.Space(5f);
                GUILayout.Space(5f);
                GUILayout.Label("AVIATION — BASE AÉRIENNE");
                if (playerCities.Count == 0)
                    GUILayout.Label("Construisez une base aérienne dans une province contrôlée.");
                else
                {
                    GUILayout.BeginHorizontal();
                    if (GUILayout.Button("Chasseur")) _ = BuildAirWingAsync("fighter", 1);
                    if (GUILayout.Button("Bombardier")) _ = BuildAirWingAsync("bomber", 1);
                    GUILayout.EndHorizontal();
                    GUILayout.BeginHorizontal();
                    if (GUILayout.Button("Hélicoptère")) _ = BuildAirWingAsync("helicopter", 1);
                    if (GUILayout.Button("Chasseur à réaction")) _ = BuildAirWingAsync("jet_fighter", 1);
                    GUILayout.EndHorizontal();
                    GUILayout.BeginHorizontal();
                    if (GUILayout.Button("Bombardier stratégique")) _ = BuildAirWingAsync("strategic_bomber", 1);
                    if (GUILayout.Button("Drone")) _ = BuildAirWingAsync("drone", 1);
                    GUILayout.EndHorizontal();
                    foreach (AirWing wing in playerAirWings)
                    {
                        GUILayout.Label(wing.aircraft_type + " ×" + wing.quantity + " · carburant " + Mathf.RoundToInt(wing.fuel) + "%");
                        foreach (Battle battle in currentActiveBattles)
                        {
                            string label = "Appui aérien · bataille " + battle.id.Substring(0, Math.Min(8, battle.id.Length));
                            if (GUILayout.Button(label) && !sendingOrder)
                                _ = LaunchAirMissionAsync(wing.id, "battle", battle.id);
                        }
                        int shownTargets = 0;
                        foreach (IntelligenceReport report in intelligenceReports)
                        {
                            if (report == null || string.IsNullOrEmpty(report.target_id) || shownTargets >= 3) continue;
                            string targetType = report.target_type == "land_unit" ? "unit" : report.target_type == "fleet" ? "fleet" : null;
                            if (targetType == null) continue;
                            string label = "Frapper " + report.observed_country + " · " + report.unit_type + " ×" + report.quantity;
                            if (GUILayout.Button(label) && !sendingOrder)
                                _ = LaunchAirMissionAsync(wing.id, targetType, report.target_id);
                            shownTargets++;
                        }
                    }
                }
                GUILayout.Label("FLOTTE — CHANTIER NAVAL");
                if (playerCities.Count == 0)
                    GUILayout.Label("Fondez une ville pour construire une flotte.");
                else
                {
                    GUILayout.Label("Port de construction : " + playerCities[0].name);
                    GUILayout.BeginHorizontal();
                    if (GUILayout.Button("Navire de guerre")) _ = BuildNavalFleetAsync("warship", 1);
                    if (GUILayout.Button("Frégate")) _ = BuildNavalFleetAsync("frigate", 1);
                    GUILayout.EndHorizontal();
                    GUILayout.BeginHorizontal();
                    if (GUILayout.Button("Destroyer")) _ = BuildNavalFleetAsync("destroyer", 1);
                    if (GUILayout.Button("Sous-marin")) _ = BuildNavalFleetAsync("submarine", 1);
                    GUILayout.EndHorizontal();
                    if (GUILayout.Button("Porte-avions")) _ = BuildNavalFleetAsync("carrier", 1);
                }
            }
            if (!string.IsNullOrEmpty(selectedBattleId))
                GUILayout.Label("BATAILLE · " + selectedBattleSummary);
            if (!string.IsNullOrEmpty(selectedAttackerFleetId) || !string.IsNullOrEmpty(selectedDefenderFleetId))
            {
                GUILayout.Space(5f);
                GUILayout.Label("COMBAT NAVAL");
                if (!string.IsNullOrEmpty(selectedNavalBattleId) && countryClaimed && selectedFleetCountry == countryCode.Trim().ToUpperInvariant())
                {
                    GUILayout.Label("Bataille active : " + selectedNavalBattleId);
                    GUILayout.BeginHorizontal();
                    if (GUILayout.Button("Offensive") && !sendingOrder) _ = SendNavalStanceAsync("aggressive");
                    if (GUILayout.Button("Défensive") && !sendingOrder) _ = SendNavalStanceAsync("defensive");
                    GUILayout.EndHorizontal();
                    GUILayout.BeginHorizontal();
                    if (GUILayout.Button("Équilibrée") && !sendingOrder) _ = SendNavalStanceAsync("balanced");
                    if (GUILayout.Button("Évasive") && !sendingOrder) _ = SendNavalStanceAsync("evasive");
                    GUILayout.EndHorizontal();
                }
                GUILayout.Label("Flotte alliée : " + (string.IsNullOrEmpty(selectedAttackerFleetId) ? "non sélectionnée" : selectedAttackerFleetId));
                GUILayout.Label("Flotte ennemie : " + (string.IsNullOrEmpty(selectedDefenderFleetId) ? "non sélectionnée" : selectedDefenderFleetId));
                if (!string.IsNullOrEmpty(selectedAttackerFleetId) && !string.IsNullOrEmpty(selectedDefenderFleetId) &&
                    countryClaimed && !sendingOrder && GUILayout.Button("Intercepter la flotte ennemie"))
                    _ = InterceptSelectedNavalFleetAsync();
                if (GUILayout.Button("Effacer la sélection navale"))
                {
                    selectedAttackerFleetId = null;
                    selectedDefenderFleetId = null;
                    selectedFleetId = null;
                    selectedFleetCountry = null;
                    selectedNavalBattleId = null;
                }
            }
            if (!string.IsNullOrEmpty(selectedGroupId))
            {
                GUILayout.Space(5f);
                GUILayout.Label("UNITÉ SÉLECTIONNÉE");
                GUILayout.Label(selectedGroupCountry + " · " + selectedGroupType + " · " + selectedGroupQuantity + " soldats");
                if (!string.IsNullOrEmpty(selectedFormationName)) GUILayout.Label("Corps : " + selectedFormationName);
                GUILayout.Label(selectedOrderStatus);
                if (countryClaimed && selectedGroupCountry == countryCode.Trim().ToUpperInvariant() &&
                    selectedGroupQuantity >= 2 && !selectedGroupInBattle && !selectedOrderActive)
                {
                    GUILayout.BeginHorizontal();
                    GUILayout.Label("Diviser · soldats", GUILayout.Width(110f));
                    splitQuantityInput = GUILayout.TextField(splitQuantityInput, 5, GUILayout.Width(65f));
                    if (GUILayout.Button("Créer un groupe", GUILayout.Width(145f)) && !sendingOrder)
                        _ = SplitSelectedArmyAsync();
                    GUILayout.EndHorizontal();
                }
                if (countryClaimed && selectedGroupCountry == countryCode.Trim().ToUpperInvariant() &&
                    !selectedGroupInBattle && !selectedOrderActive && currentUnitGroups != null)
                {
                    int shownMergeCandidates = 0;
                    foreach (UnitGroup candidate in currentUnitGroups)
                    {
                        if (candidate == null || candidate.id == selectedGroupId ||
                            candidate.country_code != selectedGroupCountry || candidate.unit_type != selectedGroupType ||
                            candidate.quantity <= 0 || Mathf.Sqrt(Mathf.Pow(candidate.x - selectedGroupX, 2f) + Mathf.Pow(candidate.y - selectedGroupY, 2f)) > 1f)
                            continue;
                        if (shownMergeCandidates == 0) GUILayout.Label("Armées compatibles à proximité");
                        if (GUILayout.Button("Regrouper " + candidate.quantity + " soldats · " + candidate.id.Substring(0, Mathf.Min(6, candidate.id.Length))) && !sendingOrder)
                            _ = MergeSelectedArmiesAsync(candidate.id);
                        shownMergeCandidates++;
                        if (shownMergeCandidates >= 4) break;
                    }
                }
                if (countryClaimed && selectedGroupCountry == countryCode.Trim().ToUpperInvariant() &&
                    string.IsNullOrEmpty(selectedFormationName) && !selectedGroupInBattle && !selectedOrderActive)
                {
                    GUILayout.Label("CRÉER UN CORPS D’ARMÉE");
                    formationNameInput = GUILayout.TextField(formationNameInput, 40);
                    int shownFormationCandidates = 0;
                    foreach (UnitGroup candidate in currentUnitGroups)
                    {
                        if (candidate == null || candidate.id == selectedGroupId ||
                            candidate.country_code != selectedGroupCountry || !string.IsNullOrEmpty(candidate.formation_id) ||
                            candidate.quantity <= 0 ||
                            Mathf.Sqrt(Mathf.Pow(candidate.x - selectedGroupX, 2f) + Mathf.Pow(candidate.y - selectedGroupY, 2f)) > 2.5f)
                            continue;
                        if (GUILayout.Button("Ajouter au corps · " + candidate.unit_type + " ×" + candidate.quantity +
                            " · " + candidate.id.Substring(0, Mathf.Min(6, candidate.id.Length))) && !sendingOrder)
                            _ = CreateFormationAsync(candidate.id);
                        shownFormationCandidates++;
                        if (shownFormationCandidates >= 6) break;
                    }
                    if (shownFormationCandidates == 0) GUILayout.Label("Aucun groupe compatible à proximité.");
                }
                if (!string.IsNullOrEmpty(selectedFormationId) &&
                    countryClaimed && selectedGroupCountry == countryCode.Trim().ToUpperInvariant())
                {
                    MilitaryGeneral assignedGeneral = null;
                    foreach (MilitaryGeneral general in currentGenerals)
                        if (general != null && general.formation_id == selectedFormationId) { assignedGeneral = general; break; }
                    GUILayout.Space(4f);
                    GUILayout.Label("COMMANDEMENT DU CORPS");
                    if (assignedGeneral != null)
                    {
                        GUILayout.Label("Général " + assignedGeneral.name + " · Niveau " + assignedGeneral.level);
                        GUILayout.Label("Spécialité : " + GeneralSpecialtyLabel(assignedGeneral.specialty) +
                            " · Commandement " + assignedGeneral.command_rating + "/5");
                        GUILayout.Label("Expérience : " + assignedGeneral.experience + " XP");
                    }
                    else
                    {
                        GUILayout.Label("Aucun général nommé.");
                        generalNameInput = GUILayout.TextField(generalNameInput, 40);
                        generalSpecialtyIndex = GUILayout.SelectionGrid(generalSpecialtyIndex,
                            new[] { "Commandement", "Assaut", "Défense", "Logistique" }, 2);
                        if (GUILayout.Button("Nommer ce général") && !sendingOrder)
                            _ = AppointGeneralToSelectedFormationAsync();
                    }
                }
                if (!string.IsNullOrEmpty(selectedFormationId) &&
                    countryClaimed && selectedGroupCountry == countryCode.Trim().ToUpperInvariant())
                {
                    if (!string.IsNullOrEmpty(selectedDivisionId))
                    {
                        GUILayout.Label("DIVISION : " + selectedDivisionName);
                        foreach (MilitaryDivision division in currentDivisions)
                            if (division != null && division.id == selectedDivisionId)
                            {
                                GUILayout.Label(division.formation_count + " corps · " + division.group_count +
                                    " groupes · " + division.total_soldiers + " soldats");
                                MilitaryDivisionGeneral divisionGeneral = null;
                                foreach (MilitaryDivisionGeneral general in currentDivisionGenerals)
                                    if (general != null && general.division_id == selectedDivisionId) { divisionGeneral = general; break; }
                                if (divisionGeneral != null)
                                {
                                    GUILayout.Label("Général de division : " + divisionGeneral.name + " · Niveau " + divisionGeneral.level);
                                    GUILayout.Label("Spécialité : " + GeneralSpecialtyLabel(divisionGeneral.specialty) + " · Commandement " + divisionGeneral.command_rating + "/5 · " + divisionGeneral.experience + " XP");
                                }
                                else
                                {
                                    GUILayout.Label("Aucun général de division nommé.");
                                    divisionGeneralNameInput = GUILayout.TextField(divisionGeneralNameInput, 40);
                                    divisionGeneralSpecialtyIndex = GUILayout.SelectionGrid(divisionGeneralSpecialtyIndex, new[] { "Commandement", "Assaut", "Défense", "Logistique" }, 2);
                                    if (GUILayout.Button("Nommer le général de division") && !sendingOrder) _ = AppointDivisionGeneralAsync();
                                }
                                break;
                            }
                    }
                    if (!string.IsNullOrEmpty(selectedArmyId))
                    {
                        GUILayout.Space(5f);
                        GUILayout.Label("ARMÉE : " + (selectedArmyName ?? ""));
                        foreach (MilitaryArmy army in currentArmies)
                            if (army != null && army.id == selectedArmyId)
                            {
                                GUILayout.Label(army.division_count + " divisions · " + army.formation_count +
                                    " corps · " + army.group_count + " groupes · " + army.total_soldiers + " soldats");
                                MilitaryOperation activeOperation = null;
                                foreach (MilitaryOperation operation in currentMilitaryOperations)
                                    if (operation != null && operation.army_id == selectedArmyId && operation.status == "in_progress")
                                    { activeOperation = operation; break; }
                                if (activeOperation != null)
                                    GUILayout.Label("Opération en cours : " + activeOperation.target_territory_id +
                                        " · progression " + activeOperation.progress + "%");
                                else
                                {
                                    GUILayout.Label("PLANIFIER UNE OPÉRATION DE CONQUÊTE");
                                    string operationTarget = WorldTerritoryOverlay.SelectedTerritoryId;
                                    GUILayout.Label(string.IsNullOrEmpty(operationTarget)
                                        ? "Sélectionnez une province ennemie sur la carte."
                                        : "Province cible : " + operationTarget);
                                    GUI.enabled = !sendingOrder && !string.IsNullOrEmpty(operationTarget);
                                    if (GUILayout.Button("Lancer l'opération avec cette armée"))
                                        _ = StartArmyOperationAsync(selectedArmyId, operationTarget);
                                    GUI.enabled = true;
                                }
                                FrontAssignment currentFront = null;
                                foreach (FrontAssignment assignment in currentFrontAssignments)
                                    if (assignment != null && assignment.army_id == selectedArmyId) { currentFront = assignment; break; }
                                if (currentFront != null)
                                    GUILayout.Label("Front : " + currentFront.enemy_country + " · " +
                                        (currentFront.assignment_type == "reserve" ? "Réserve stratégique" : "Secteur " + currentFront.territory_id) +
                                        " · Posture " + currentFront.posture);
                                GUILayout.Label("ÉTAT-MAJOR · AFFECTATION DES FRONTS");
                                string frontTerritory = WorldTerritoryOverlay.SelectedTerritoryId;
                                foreach (Relation relation in currentRelations)
                                {
                                    if (relation == null || relation.status != "active" || relation.relation != "war") continue;
                                    string enemy = relation.from_country == countryCode.Trim().ToUpperInvariant()
                                        ? relation.to_country
                                        : relation.to_country == countryCode.Trim().ToUpperInvariant() ? relation.from_country : "";
                                    if (string.IsNullOrEmpty(enemy)) continue;
                                    GUILayout.Label("Front contre " + enemy);
                                    GUI.enabled = !sendingOrder && !string.IsNullOrEmpty(frontTerritory);
                                    if (GUILayout.Button("Tenir " + frontTerritory + " · Défense"))
                                        _ = AssignArmyFrontAsync(selectedArmyId, enemy, "frontline", frontTerritory, "defensive");
                                    GUI.enabled = !sendingOrder && !string.IsNullOrEmpty(frontTerritory);
                                    if (GUILayout.Button("Tenir le secteur · Équilibré"))
                                        _ = AssignArmyFrontAsync(selectedArmyId, enemy, "frontline", frontTerritory, "balanced");
                                    GUI.enabled = !sendingOrder && !string.IsNullOrEmpty(frontTerritory);
                                    if (GUILayout.Button("Tenir le secteur · Offensive"))
                                        _ = AssignArmyFrontAsync(selectedArmyId, enemy, "frontline", frontTerritory, "offensive");
                                    GUI.enabled = !sendingOrder;
                                    if (GUILayout.Button("Placer en réserve stratégique"))
                                        _ = AssignArmyFrontAsync(selectedArmyId, enemy, "reserve", "", "defensive");
                                    GUI.enabled = true;
                                }
                                MilitaryArmyGeneral commander = null;
                                foreach (MilitaryArmyGeneral general in currentArmyGenerals)
                                    if (general != null && general.army_id == selectedArmyId) { commander = general; break; }
                                if (commander != null)
                                {
                                    GUILayout.Label("Général en chef : " + commander.name + " · Niveau " + commander.level);
                                    GUILayout.Label("Spécialité : " + GeneralSpecialtyLabel(commander.specialty) +
                                        " · Commandement " + commander.command_rating + "/5 · " + commander.experience + " XP");
                                }
                                else
                                {
                                    GUILayout.Label("Aucun général en chef nommé.");
                                    armyGeneralNameInput = GUILayout.TextField(armyGeneralNameInput, 40);
                                    armyGeneralSpecialtyIndex = GUILayout.SelectionGrid(armyGeneralSpecialtyIndex,
                                        new[] { "Commandement", "Assaut", "Défense", "Logistique" }, 2);
                                    if (GUILayout.Button("Nommer le général en chef") && !sendingOrder)
                                        _ = AppointArmyGeneralAsync();
                                }
                                break;
                            }
                    }
                    else if (!string.IsNullOrEmpty(selectedDivisionId) && !selectedGroupInBattle && !selectedOrderActive)
                    {
                        GUILayout.Space(5f);
                        GUILayout.Label("FORMER UNE ARMÉE");
                        armyNameInput = GUILayout.TextField(armyNameInput, 40);
                        int shownArmyCandidates = 0;
                        foreach (MilitaryDivision candidate in currentDivisions)
                        {
                            if (candidate == null || candidate.id == selectedDivisionId ||
                                candidate.country_code != selectedGroupCountry || !string.IsNullOrEmpty(candidate.army_id) ||
                                candidate.formation_count < 2 ||
                                Mathf.Sqrt(Mathf.Pow(candidate.center_x - selectedGroupX, 2f) +
                                    Mathf.Pow(candidate.center_y - selectedGroupY, 2f)) > 3f)
                                continue;
                            if (GUILayout.Button("Ajouter la division · " + candidate.name + " · " +
                                candidate.total_soldiers + " soldats") && !sendingOrder)
                                _ = CreateArmyAsync(candidate.id);
                            shownArmyCandidates++;
                            if (shownArmyCandidates >= 4) break;
                        }
                        if (shownArmyCandidates == 0) GUILayout.Label("Aucune autre division prête à proximité.");
                    }
                    else if (!selectedGroupInBattle && !selectedOrderActive)
                    {
                        GUILayout.Space(4f);
                        GUILayout.Label("FORMER UNE DIVISION");
                        divisionNameInput = GUILayout.TextField(divisionNameInput, 40);
                        int shownDivisionCandidates = 0;
                        foreach (MilitaryFormation candidate in currentFormations)
                        {
                            if (candidate == null || candidate.id == selectedFormationId ||
                                candidate.country_code != selectedGroupCountry || !string.IsNullOrEmpty(candidate.division_id) ||
                                candidate.member_count < 2 ||
                                Mathf.Sqrt(Mathf.Pow(candidate.center_x - selectedGroupX, 2f) +
                                    Mathf.Pow(candidate.center_y - selectedGroupY, 2f)) > 2.5f)
                                continue;
                            if (GUILayout.Button("Ajouter le corps · " + candidate.name + " · " +
                                candidate.total_soldiers + " soldats") && !sendingOrder)
                                _ = CreateDivisionAsync(candidate.id);
                            shownDivisionCandidates++;
                            if (shownDivisionCandidates >= 5) break;
                        }
                        if (shownDivisionCandidates == 0) GUILayout.Label("Aucun autre corps prêt à proximité.");
                    }
                }
                if (selectedOrderActive && !string.IsNullOrEmpty(selectedOrderDetails)) GUILayout.Label(selectedOrderDetails);
                GUILayout.Label(countryClaimed && selectedGroupCountry == countryCode.Trim().ToUpperInvariant()
                    ? "Prête à recevoir un ordre."
                    : "Unité étrangère : commande indisponible.");
                if (countryClaimed && selectedGroupCountry == countryCode.Trim().ToUpperInvariant() &&
                    selectedGroupQuantity > 0 && !string.IsNullOrEmpty(WorldTerritoryOverlay.SelectedTerritoryId))
                {
                    GUILayout.BeginHorizontal();
                    if (GUILayout.Button("Garnisonner 1")) _ = DeploySelectedGroupToGarrisonAsync(1);
                    if (GUILayout.Button("Transférer tout")) _ = DeploySelectedGroupToGarrisonAsync(selectedGroupQuantity);
                    GUILayout.EndHorizontal();
                }
            }
            if (!string.IsNullOrEmpty(selectedBattleId) && !string.IsNullOrEmpty(selectedGroupId) &&
                !selectedGroupInBattle && countryClaimed && selectedGroupCountry == countryCode.Trim().ToUpperInvariant())
            {
                GUILayout.Space(6f);
                GUILayout.Label("RENFORTS");
                if (GUILayout.Button("Engager cette armée comme renfort"))
                    _ = ReinforceSelectedBattleAsync();
            }
            if (!string.IsNullOrEmpty(selectedBattleId) && !string.IsNullOrEmpty(selectedGroupId) && selectedGroupInBattle)
            {
                GUILayout.Space(6f);
                GUILayout.Label("ORDRES DE COMBAT");
                GUILayout.BeginHorizontal();
                if (GUILayout.Button("Attaquer")) _ = SendBattleCommandAsync("attack");
                if (GUILayout.Button("Défendre")) _ = SendBattleCommandAsync("defend");
                if (GUILayout.Button("Tenir")) _ = SendBattleCommandAsync("hold");
                GUILayout.EndHorizontal();
                GUILayout.BeginHorizontal();
                if (selectedGroupType == "infantry" && GUILayout.Button("Se protéger")) _ = SendBattleCommandAsync("brace");
                if ((selectedGroupType == "archer" || selectedGroupType == "musket") && GUILayout.Button("Salve")) _ = SendBattleCommandAsync("volley");
                if ((selectedGroupType == "cavalry" || selectedGroupType == "knight") && GUILayout.Button("Charge")) _ = SendBattleCommandAsync("charge");
                if ((selectedGroupType == "siege" || selectedGroupType == "trebuchet" || selectedGroupType == "tank" || selectedGroupType == "artillery") && GUILayout.Button("Bombarder")) _ = SendBattleCommandAsync("bombard");
                if (GUILayout.Button("Retraite")) _ = SendBattleCommandAsync("retreat");
                GUILayout.EndHorizontal();
                if (selectedGroupIsBattleAttacker)
                {
                    GUILayout.BeginHorizontal();
                    if (selectedGroupType == "infantry" && GUILayout.Button("Assaut avec échelles"))
                        _ = SendBattleCommandAsync("ladder");
                    if ((selectedGroupType == "siege" || selectedGroupType == "trebuchet") && GUILayout.Button("Ouvrir une brèche"))
                        _ = SendBattleCommandAsync("breach");
                    GUILayout.EndHorizontal();
                }
            }
            else if (!string.IsNullOrEmpty(selectedBattleId) && !string.IsNullOrEmpty(selectedGroupId))
                GUILayout.Label("Sélectionnez un groupe engagé dans cette bataille pour donner des ordres.");
            DrawUrbanBattleControls();
            GUILayout.Label("Clic droit : ordre de déplacement · Molette : zoom · Bouton central : déplacer la carte");
            GUILayout.EndScrollView();
            GUILayout.EndArea();
        }

        private void DrawUrbanBattleControls()
        {
            if (string.IsNullOrEmpty(selectedBattleId) || string.IsNullOrEmpty(selectedGroupId) ||
                !selectedGroupInBattle || !countryClaimed ||
                selectedGroupCountry != countryCode.Trim().ToUpperInvariant())
                return;

            BattleCityEntry entry = null;
            if (currentBattleCityEntries != null)
                foreach (BattleCityEntry candidate in currentBattleCityEntries)
                    if (candidate != null && candidate.battle_id == selectedBattleId)
                    {
                        entry = candidate;
                        break;
                    }
            if (entry == null) return;

            GUILayout.Space(6f);
            GUILayout.Label("COMBAT URBAIN · " + (entry.status == "inside_city" ? "DANS LA VILLE" : "ASSAUT DES ACCÈS"));
            if (entry.status != "inside_city")
            {
                GUILayout.Label("Progression de l'entrée : " + Mathf.RoundToInt(entry.progress) + "% · " + entry.method);
                return;
            }

            UrbanPosition selectedPosition = null;
            if (currentBattleUrbanPositions != null)
                foreach (UrbanPosition position in currentBattleUrbanPositions)
                    if (position != null && position.battle_id == selectedBattleId && position.group_id == selectedGroupId)
                    {
                        selectedPosition = position;
                        break;
                    }
            if (selectedPosition == null)
            {
                GUILayout.Label("Position de l'escouade en cours de synchronisation.");
                return;
            }

            GUILayout.Label("Escouade : " + selectedPosition.current_node +
                (string.IsNullOrEmpty(selectedPosition.target_node) ? "" : " → " + selectedPosition.target_node));
            GUILayout.Label("Choisissez une intersection pour déplacer votre escouade :");
            for (int y = 0; y < 5; y++)
            {
                GUILayout.BeginHorizontal();
                for (int x = 0; x < 5; x++)
                {
                    string nodeId = "street-" + x + "-" + y;
                    bool current = selectedPosition.current_node == nodeId;
                    GUI.enabled = !sendingOrder && !current;
                    if (GUILayout.Button(current ? "●" : (x + 1) + "," + (y + 1), GUILayout.Width(58f)))
                        _ = SendUrbanMoveAsync(nodeId);
                }
                GUILayout.EndHorizontal();
            }
            GUI.enabled = true;

            if (currentBattleUrbanDistricts != null)
            {
                GUILayout.Label("Contrôle des quartiers :");
                foreach (UrbanDistrict district in currentBattleUrbanDistricts)
                {
                    if (district == null || district.battle_id != selectedBattleId) continue;
                    string controller = string.IsNullOrEmpty(district.control_country) ? "contesté / neutre" : district.control_country;
                    if (district.contested) controller += " · combat";
                    else if (!string.IsNullOrEmpty(district.claimant_country)) controller += " · capture " + district.progress + "%";
                    GUILayout.Label(district.district_id + " : " + controller);
                }
            }
        }

        private async Task SendUrbanMoveAsync(string targetNodeId)
        {
            if (sendingOrder || string.IsNullOrEmpty(selectedBattleId) || string.IsNullOrEmpty(selectedGroupId) ||
                !selectedGroupInBattle || string.IsNullOrEmpty(targetNodeId))
                return;
            if (!countryClaimed || selectedGroupCountry != countryCode.Trim().ToUpperInvariant())
            {
                statusMessage = "Vous ne pouvez déplacer que vos propres escouades.";
                return;
            }

            sendingOrder = true;
            try
            {
                if (!api.IsAuthenticated) await api.CreateGuestSessionAsync();
                await api.SendUrbanMoveAsync(selectedBattleId, selectedGroupId, targetNodeId);
                statusMessage = "Ordre urbain envoyé vers " + targetNodeId + ".";
            }
            catch (Exception exception)
            {
                statusMessage = exception.Message;
                Debug.LogWarning("IMPERION urban movement failed: " + exception.Message);
            }
            finally
            {
                sendingOrder = false;
            }
        }

        private void OnDestroy()
        {
            foreach (GameObject marker in markers.Values)
                if (marker != null)
                    Destroy(marker);
            markers.Clear();
            foreach (GameObject line in movementLines.Values)
                if (line != null) Destroy(line);
            movementLines.Clear();
            if (movementMaterial != null) Destroy(movementMaterial);
        }
    }
}
