using System;
using System.Collections;
using System.Collections.Generic;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.Networking;

namespace Imperion.Client
{
    /// <summary>
    /// Renders real administrative provinces, lets the player select one, and displays its live military situation.
    /// Geographic source data remains read-only.
    /// </summary>
    public sealed class WorldTerritoryOverlay : MonoBehaviour
    {
        public static string SelectedTerritoryId { get; private set; }
        public static string SelectedTerritoryOwnerCountry { get; private set; }
        [Serializable] private sealed class TerritoryResponse { public TerritoryFeature[] features; }
        [Serializable] private sealed class TerritoryFeature
        {
            public string id;
            public string name;
            public string countryCode;
            public string ownerCountry;
            public TerritoryRing[] rings;
            public TerritoryPolygon[] polygons;
        }
        [Serializable] private sealed class TerritoryPolygon { public TerritoryRing[] rings; }
        [Serializable] private sealed class TerritoryRing { public TerritoryPoint[] points; }
        [Serializable] private sealed class TerritoryPoint { public float lon; public float lat; }
        [Serializable] private sealed class WorldSnapshot
        {
            public City[] cities;
            public Garrison[] garrisons;
            public Structure[] structures;
            public Battle[] battles;
            public Construction[] construction;
            public MilitaryConvoy[] militaryConvoys;
            public TerritorySupply[] territorySupply;
            public UnitGroup[] units;
            public UnitOrder[] orders;
            public WorkerOrder[] workerOrders;
        }
        [Serializable] private sealed class City { public string id; public string country_code; public string territory_id; public string name; public int population; public int level; public int prosperity; public string era; public int is_capital; public int occupation_unrest; public string autonomy_status; }
        [Serializable] private sealed class Garrison { public string territory_id; public string owner_country; public string unit_type; public int quantity; }
        [Serializable] private sealed class Structure { public string territory_id; public string country_code; public string building_type; public int level; public int durability; }
        [Serializable] private sealed class Battle { public string territory_id; public string attacker_country; public string defender_country; public string attacker_group_id; public string defender_group_id; public string status; }
        [Serializable] private sealed class Construction { public string id; public string country_code; public string building_type; public string territory_id; public bool completed; public float progress; }
        [Serializable] private sealed class MilitaryConvoy { public string id; public string country_code; public string destination_territory_id; public int amount; public string status; public long arrives_at; public string escort_group_id; }
        [Serializable] private sealed class TerritorySupply { public string territory_id; public string country_code; public int food; }
        [Serializable] private sealed class UnitGroup { public string id; public string country_code; public string unit_type; public int quantity; public float x; public float y; }
        [Serializable] private sealed class UnitOrder { public string group_id; public string status; }
        [Serializable] private sealed class WorkerOrder { public string group_id; public string status; }

        [Header("Data")]
        [SerializeField] private string endpoint = "http://127.0.0.1:8787/api/map/territories";
        [SerializeField] private string worldEndpoint = "http://127.0.0.1:8787/api/world";
        [SerializeField] private float mapScale = 0.1f;
        [SerializeField] private float borderWidth = 0.006f;
        [SerializeField] private float refreshSeconds = 15f;

        private readonly Dictionary<string, GameObject> territoryLines = new Dictionary<string, GameObject>();
        private readonly List<TerritoryFeature> territories = new List<TerritoryFeature>();
        private Transform lineRoot;
        private Material lineMaterial;
        private Camera mapCamera;
        private TerritoryFeature selectedTerritory;
        private readonly List<Garrison> selectedGarrisons = new List<Garrison>();
        private readonly List<City> ownedCities = new List<City>();
        private readonly List<MilitaryConvoy> selectedConvoys = new List<MilitaryConvoy>();
        private readonly List<UnitGroup> availableEscortGroups = new List<UnitGroup>();
        private int selectedEscortGroupIndex;
        private int selectedOriginCityIndex;
        private string convoyAmountInput = "500";
        private ImperionApiClient api;
        private bool releasingGarrison;
        private string garrisonActionMessage;
        private string selectionDetails = "Cliquez sur une province pour consulter ses informations militaires.";
        private Vector2 territoryScrollPosition;
        private bool loadingDetails;
        private Coroutine territoryRefreshRoutine;

        private static readonly Color[] OwnerPalette =
        {
            new Color(0.95f, 0.35f, 0.30f), new Color(0.25f, 0.65f, 0.95f),
            new Color(0.35f, 0.82f, 0.52f), new Color(0.95f, 0.68f, 0.22f),
            new Color(0.68f, 0.48f, 0.94f), new Color(0.20f, 0.78f, 0.76f),
            new Color(0.94f, 0.48f, 0.72f), new Color(0.72f, 0.78f, 0.30f),
            new Color(0.48f, 0.68f, 0.88f), new Color(0.88f, 0.58f, 0.38f),
            new Color(0.58f, 0.78f, 0.62f), new Color(0.78f, 0.62f, 0.88f)
        };

        private void Awake()
        {
            mapCamera = Camera.main;
            api = GetComponent<ImperionApiClient>();
            lineRoot = new GameObject("IMPERION owned administrative territories").transform;
            Shader shader = Shader.Find("Sprites/Default");
            if (shader != null) lineMaterial = new Material(shader);
        }

        private void Start()
        {
            // Awake order is not guaranteed when components are added at runtime.
            if (api == null) api = GetComponent<ImperionApiClient>();
            if (api != null)
            {
                endpoint = api.BaseUrl + "/api/map/territories";
                worldEndpoint = api.BaseUrl + "/api/world";
                api.ServerUrlChanged += HandleServerUrlChanged;
            }
            territoryRefreshRoutine = StartCoroutine(RefreshTerritories());
        }

        private void HandleServerUrlChanged(string serverUrl)
        {
            endpoint = serverUrl + "/api/map/territories";
            worldEndpoint = serverUrl + "/api/world";
            if (territoryRefreshRoutine != null) StopCoroutine(territoryRefreshRoutine);
            territoryRefreshRoutine = StartCoroutine(RefreshTerritories());
        }

        private IEnumerator RefreshTerritories()
        {
            while (true)
            {
                using (UnityWebRequest request = UnityWebRequest.Get(endpoint))
                {
                    yield return request.SendWebRequest();
                    if (request.result == UnityWebRequest.Result.Success)
                    {
                        TerritoryResponse response = JsonUtility.FromJson<TerritoryResponse>(request.downloadHandler.text);
                        if (response != null && response.features != null) ApplyTerritories(response.features);
                    }
                    else Debug.LogWarning("IMPERION territory sync failed: " + request.error);
                }
                yield return new WaitForSecondsRealtime(refreshSeconds);
            }
        }

        private void ApplyTerritories(TerritoryFeature[] features)
        {
            string selectedId = selectedTerritory != null ? selectedTerritory.id : null;
            foreach (GameObject line in territoryLines.Values) if (line != null) Destroy(line);
            territoryLines.Clear();
            territories.Clear();
            selectedTerritory = null;
            int rendered = 0;
            foreach (TerritoryFeature feature in features)
            {
                if (feature == null || string.IsNullOrEmpty(feature.id) || feature.rings == null) continue;
                territories.Add(feature);
                if (!string.IsNullOrEmpty(selectedId) && feature.id == selectedId)
                    selectedTerritory = feature;
                Color color = feature.id == selectedId ? Color.white : ColorForOwner(feature.ownerCountry);
                int ringIndex = 0;
                foreach (TerritoryRing ring in feature.rings)
                {
                    if (ring == null || ring.points == null || ring.points.Length < 2) continue;
                    List<Vector3> segment = new List<Vector3>();
                    TerritoryPoint previous = null;
                    foreach (TerritoryPoint point in ring.points)
                    {
                        if (point == null) continue;
                        if (previous != null && Mathf.Abs(point.lon - previous.lon) > 180f)
                        {
                            CreateLine(feature, ringIndex++, segment, color);
                            segment.Clear();
                        }
                        segment.Add(new Vector3(point.lon * mapScale, point.lat * mapScale, -0.08f));
                        previous = point;
                    }
                    if (segment.Count >= 2) CreateLine(feature, ringIndex++, segment, color);
                }
                rendered++;
            }
            Debug.Log("IMPERION territorial map ready: " + rendered + " selectable provinces.");
        }

        private void CreateLine(TerritoryFeature feature, int ringIndex, List<Vector3> points, Color color)
        {
            if (points.Count < 2 || lineMaterial == null) return;
            GameObject lineObject = new GameObject("Territory " + feature.name + " · " + ringIndex);
            lineObject.transform.SetParent(lineRoot, false);
            LineRenderer line = lineObject.AddComponent<LineRenderer>();
            line.useWorldSpace = false;
            line.positionCount = points.Count;
            line.SetPositions(points.ToArray());
            line.startWidth = feature == selectedTerritory ? borderWidth * 2.5f : borderWidth;
            line.endWidth = line.startWidth;
            line.material = lineMaterial;
            line.startColor = color;
            line.endColor = color;
            line.sortingOrder = 8;
            territoryLines[feature.id + ":" + ringIndex] = lineObject;
        }

        private void Update()
        {
            if (mapCamera == null || !Input.GetMouseButtonDown(0)) return;
            if (EventSystemIsOverUI()) return;
            // Army and fleet markers own their click interaction; do not steal it for province selection.
            if (Physics.Raycast(mapCamera.ScreenPointToRay(Input.mousePosition), out RaycastHit markerHit, 100f) &&
                markerHit.collider != null && markerHit.collider.GetComponent<Renderer>() != null)
                return;
            Ray ray = mapCamera.ScreenPointToRay(Input.mousePosition);
            Plane mapPlane = new Plane(Vector3.forward, new Vector3(0, 0, -0.08f));
            if (!mapPlane.Raycast(ray, out float distance)) return;
            Vector3 point = ray.GetPoint(distance);
            float lon = point.x / mapScale;
            float lat = point.y / mapScale;
            TerritoryFeature hit = FindTerritory(lon, lat);
            if (hit == null) return;
            selectedTerritory = hit;
            SelectedTerritoryId = hit.id;
            SelectedTerritoryOwnerCountry = hit.ownerCountry;
            selectionDetails = "Chargement de la situation militaire…";
            ApplyTerritories(territories.ToArray());
            StartCoroutine(LoadTerritoryDetails(hit));
        }

        private static bool EventSystemIsOverUI()
        {
            return UnityEngine.EventSystems.EventSystem.current != null &&
                   UnityEngine.EventSystems.EventSystem.current.IsPointerOverGameObject();
        }

        private TerritoryFeature FindTerritory(float lon, float lat)
        {
            // Search in reverse draw order so overlapping boundary features resolve consistently.
            for (int i = territories.Count - 1; i >= 0; i--)
            {
                TerritoryFeature feature = territories[i];
                if (feature.polygons != null)
                {
                    foreach (TerritoryPolygon polygon in feature.polygons)
                    {
                        if (polygon == null || polygon.rings == null || polygon.rings.Length == 0) continue;
                        if (!ContainsPoint(polygon.rings[0].points, lon, lat)) continue;
                        bool insideHole = false;
                        for (int ringIndex = 1; ringIndex < polygon.rings.Length; ringIndex++)
                            if (ContainsPoint(polygon.rings[ringIndex].points, lon, lat)) { insideHole = true; break; }
                        if (!insideHole) return feature;
                    }
                }
                else if (feature.rings != null)
                {
                    foreach (TerritoryRing ring in feature.rings)
                        if (ring != null && ContainsPoint(ring.points, lon, lat)) return feature;
                }
            }
            return null;
        }

        private static bool ContainsPoint(TerritoryPoint[] points, float x, float y)
        {
            if (points == null || points.Length < 3) return false;
            bool inside = false;
            for (int i = 0, j = points.Length - 1; i < points.Length; j = i++)
            {
                TerritoryPoint a = points[i], b = points[j];
                if (a == null || b == null) continue;
                if (((a.lat > y) != (b.lat > y)) &&
                    (x < (b.lon - a.lon) * (y - a.lat) / ((b.lat - a.lat) == 0 ? 0.000001f : b.lat - a.lat) + a.lon))
                    inside = !inside;
            }
            return inside;
        }

        private IEnumerator LoadTerritoryDetails(TerritoryFeature feature)
        {
            loadingDetails = true;
            using (UnityWebRequest request = UnityWebRequest.Get(worldEndpoint))
            {
                if (api != null && api.IsAuthenticated) request.SetRequestHeader("Authorization", "Bearer " + api.SessionToken);
                yield return request.SendWebRequest();
                if (request.result != UnityWebRequest.Result.Success)
                {
                    selectionDetails = "Impossible de charger les données militaires : " + request.error;
                    loadingDetails = false;
                    yield break;
                }
                WorldSnapshot snapshot = JsonUtility.FromJson<WorldSnapshot>(request.downloadHandler.text);
                if (snapshot == null)
                {
                    selectionDetails = "Réponse du serveur invalide.";
                    loadingDetails = false;
                    yield break;
                }

                selectedGarrisons.Clear();
                ownedCities.Clear();
                if (snapshot.cities != null) foreach (City city in snapshot.cities)
                    if (city != null && city.country_code == (api != null ? api.ClaimedCountryCode : null) && !string.IsNullOrEmpty(city.id)) ownedCities.Add(city);
                if (selectedOriginCityIndex >= ownedCities.Count) selectedOriginCityIndex = 0;
                selectedConvoys.Clear();
                if (snapshot.militaryConvoys != null) foreach (MilitaryConvoy convoy in snapshot.militaryConvoys)
                    if (convoy != null && convoy.country_code == (api != null ? api.ClaimedCountryCode : null) && convoy.destination_territory_id == feature.id) selectedConvoys.Add(convoy);
                List<string> lines = new List<string>();
                if (snapshot.territorySupply != null) foreach (TerritorySupply stock in snapshot.territorySupply)
                    if (stock != null && stock.country_code == (api != null ? api.ClaimedCountryCode : null) && stock.territory_id == feature.id && stock.food > 0) lines.Add("Réserve avancée : " + stock.food.ToString("N0") + " nourriture");
                availableEscortGroups.Clear();
                if (snapshot.units != null) foreach (UnitGroup group in snapshot.units)
                {
                    if (group == null || group.country_code != (api != null ? api.ClaimedCountryCode : null) || group.quantity <= 0) continue;
                    bool busy = false;
                    if (snapshot.orders != null) foreach (UnitOrder order in snapshot.orders)
                        if (order != null && order.group_id == group.id && order.status == "moving") { busy = true; break; }
                    if (!busy && snapshot.workerOrders != null) foreach (WorkerOrder order in snapshot.workerOrders)
                        if (order != null && order.group_id == group.id) { busy = true; break; }
                    if (!busy && snapshot.battles != null) foreach (Battle battle in snapshot.battles)
                        if (battle != null && battle.status == "active" && (battle.attacker_group_id == group.id || battle.defender_group_id == group.id)) { busy = true; break; }
                    if (!busy && snapshot.militaryConvoys != null) foreach (MilitaryConvoy convoy in snapshot.militaryConvoys)
                        if (convoy != null && convoy.status == "in_transit" && convoy.escort_group_id == group.id) { busy = true; break; }
                    if (!busy) availableEscortGroups.Add(group);
                }
                if (selectedEscortGroupIndex >= availableEscortGroups.Count + 1) selectedEscortGroupIndex = 0;
                int cityCount = 0, population = 0, garrisonCount = 0, troopCount = 0, buildingCount = 0, activeBattles = 0, defenseScore = 0, towerDamage = 0;
                if (snapshot.cities != null) foreach (City city in snapshot.cities)
                    if (city != null && city.territory_id == feature.id) { cityCount++; population += city.population; lines.Add((city.is_capital == 1 ? "CAPITALE : " : "Ville : ") + city.name + " · population " + city.population.ToString("N0") + " · niveau " + city.level + " · prospérité " + city.prosperity + "% · " + city.era); if (city.occupation_unrest > 0) lines.Add("Occupation · troubles " + city.occupation_unrest + "% · stabilité à renforcer par une garnison."); if (city.autonomy_status == "autonomy_demand") lines.Add("REVENDICATION D’AUTONOMIE · négocier ou renforcer la stabilité."); else if (city.autonomy_status == "autonomous") lines.Add("RÉGION AUTONOME · autonomie locale accordée sous souveraineté du pays occupant."); if (city.occupation_unrest >= 90) lines.Add("SOULÈVEMENT IMMINENT · une garnison suffisante peut empêcher la reconquête."); }
                if (snapshot.garrisons != null) foreach (Garrison garrison in snapshot.garrisons)
                    if (garrison != null && garrison.territory_id == feature.id) { garrisonCount++; troopCount += garrison.quantity; selectedGarrisons.Add(garrison); lines.Add("Garnison " + garrison.owner_country + " : " + garrison.unit_type + " ×" + garrison.quantity); }
                if (snapshot.structures != null) foreach (Structure building in snapshot.structures)
                    if (building != null && building.territory_id == feature.id) {
                        buildingCount++;
                        int baseDefense = building.building_type == "fortress" ? 80 : building.building_type == "stone_wall" ? 35 :
                            building.building_type == "curtain_wall" ? 55 : building.building_type == "gatehouse" ? 45 :
                            building.building_type == "watchtower" ? 20 : building.building_type == "palisade" ? 15 :
                            building.building_type == "bastion" ? 65 : 0;
                        int towerPower = building.building_type == "fortress" ? 5 : building.building_type == "bastion" ? 4 :
                            (building.building_type == "watchtower" || building.building_type == "gatehouse") ? 2 : 0;
                        defenseScore += Mathf.RoundToInt(baseDefense * building.durability / 100f);
                        towerDamage += Mathf.RoundToInt(towerPower * building.durability / 100f);
                        lines.Add("Bâtiment : " + building.building_type + " · niv. " + building.level + " · intégrité " + building.durability + "%");
                    }
                if (snapshot.construction != null) foreach (Construction project in snapshot.construction)
                    if (project != null && project.territory_id == feature.id && !project.completed)
                        lines.Add("CHANTIER : " + project.building_type + " · " + Mathf.RoundToInt(Mathf.Clamp01(project.progress) * 100f) + "%");
                if (snapshot.battles != null) foreach (Battle battle in snapshot.battles)
                    if (battle != null && battle.territory_id == feature.id && battle.status == "active") { activeBattles++; lines.Add("COMBAT : " + battle.attacker_country + " contre " + battle.defender_country); }

                lines.Insert(0, "Contrôle : " + feature.ownerCountry + " · pays d’origine : " + feature.countryCode);
                lines.Insert(1, "Villes : " + cityCount + " · population : " + population.ToString("N0"));
                lines.Insert(2, "Garnisons : " + garrisonCount + " · soldats : " + troopCount);
                lines.Insert(3, "Bâtiments : " + buildingCount + " · combats actifs : " + activeBattles);
                lines.Insert(4, "Défense fortifiée : " + defenseScore + " · dégâts des tours : " + towerDamage + "/round");
                if (lines.Count == 5) lines.Add("Aucune unité en garnison ni combat actif recensé.");
                selectionDetails = string.Join("\n", lines);
            }
            loadingDetails = false;
        }

        private void OnGUI()
        {
            if (selectedTerritory == null) return;
            GUILayout.BeginArea(new Rect(Screen.width - 410f, 16f, 394f, Mathf.Min(Screen.height - 32f, 650f)), GUI.skin.box);
            territoryScrollPosition = GUILayout.BeginScrollView(territoryScrollPosition);
            GUILayout.Label("IMPERION · FICHE TERRITORIALE");
            GUILayout.Label(selectedTerritory.name + " (" + selectedTerritory.id + ")");
            GUILayout.Label("Pays : " + selectedTerritory.countryCode + " · Contrôle : " + selectedTerritory.ownerCountry);
            GUILayout.Label(loadingDetails ? "Actualisation…" : selectionDetails);
            if (!string.IsNullOrEmpty(garrisonActionMessage)) GUILayout.Label(garrisonActionMessage);
            string playerCountry = api != null ? api.ClaimedCountryCode : null;
            if (!string.IsNullOrEmpty(playerCountry) && selectedTerritory.ownerCountry == playerCountry)
            {
                GUILayout.Space(6f);
                GUILayout.Space(6f);
                GUILayout.Label("LOGISTIQUE MILITAIRE · CONVOIS");
                if (ownedCities.Count > 0)
                {
                    string[] cityOptions = new string[ownedCities.Count];
                    for (int i = 0; i < ownedCities.Count; i++) cityOptions[i] = ownedCities[i].name;
                    selectedOriginCityIndex = GUILayout.SelectionGrid(selectedOriginCityIndex, cityOptions, 2);
                    GUILayout.BeginHorizontal();
                    GUILayout.Label("Escorte terrestre", GUILayout.Width(130f));
                    string[] escortOptions = new string[availableEscortGroups.Count + 1];
                    escortOptions[0] = "Sans escorte";
                    for (int i = 0; i < availableEscortGroups.Count; i++)
                        escortOptions[i + 1] = availableEscortGroups[i].unit_type + " · " + availableEscortGroups[i].quantity + " · " + availableEscortGroups[i].id.Substring(0, Math.Min(6, availableEscortGroups[i].id.Length));
                    selectedEscortGroupIndex = GUILayout.SelectionGrid(selectedEscortGroupIndex, escortOptions, 1);
                    GUILayout.Label("Nourriture", GUILayout.Width(90f));
                    convoyAmountInput = GUILayout.TextField(convoyAmountInput, GUILayout.Width(90f));
                    GUILayout.EndHorizontal();
                    if (GUILayout.Button(releasingGarrison ? "Convoi en préparation…" : "Envoyer le convoi vers cette province") && !releasingGarrison)
                    {
                        int convoyAmount;
                        if (int.TryParse(convoyAmountInput, out convoyAmount) && selectedOriginCityIndex >= 0 && selectedOriginCityIndex < ownedCities.Count)
                            _ = DispatchMilitaryConvoyAsync(ownedCities[selectedOriginCityIndex].id, selectedTerritory.id, convoyAmount, selectedEscortGroupIndex > 0 ? availableEscortGroups[selectedEscortGroupIndex - 1].id : null);
                        else garrisonActionMessage = "Montant du convoi invalide.";
                    }
                }
                else GUILayout.Label("Aucune ville de départ disponible dans ce pays.");
                foreach (MilitaryConvoy convoy in selectedConvoys)
                    GUILayout.Label("Convoi " + convoy.amount.ToString("N0") + " · " + convoy.status + (string.IsNullOrEmpty(convoy.escort_group_id) ? " · sans escorte" : " · escorte affectée"));
                GUILayout.Label("DÉVELOPPEMENT ÉCONOMIQUE");
                GUILayout.BeginHorizontal();
                if (GUILayout.Button("Ferme") && !releasingGarrison) _ = BuildStructureAsync("farm");
                if (GUILayout.Button("Scierie") && !releasingGarrison) _ = BuildStructureAsync("lumber_mill");
                if (GUILayout.Button("Carrière") && !releasingGarrison) _ = BuildStructureAsync("quarry");
                GUILayout.EndHorizontal();
                GUILayout.BeginHorizontal();
                if (GUILayout.Button("Mine de fer") && !releasingGarrison) _ = BuildStructureAsync("mine");
                if (GUILayout.Button("Mine charbon") && !releasingGarrison) _ = BuildStructureAsync("coal_mine");
                if (GUILayout.Button("Marché") && !releasingGarrison) _ = BuildStructureAsync("market");
                GUILayout.EndHorizontal();
                GUILayout.BeginHorizontal();
                if (GUILayout.Button("Maison") && !releasingGarrison) _ = BuildStructureAsync("house");
                if (GUILayout.Button("Centre-ville") && !releasingGarrison) _ = BuildStructureAsync("town_center");
                if (GUILayout.Button("Dépôt militaire") && !releasingGarrison) _ = BuildStructureAsync("supply_depot");
                if (GUILayout.Button("Base avancée") && !releasingGarrison) _ = BuildStructureAsync("forward_base");
                GUILayout.EndHorizontal();
                GUILayout.BeginHorizontal();
                if (GUILayout.Button("Port") && !releasingGarrison) _ = BuildStructureAsync("port");
                if (GUILayout.Button("Chantier naval") && !releasingGarrison) _ = BuildStructureAsync("shipyard");
                if (GUILayout.Button("Base aérienne") && !releasingGarrison) _ = BuildStructureAsync("airbase");
                GUILayout.EndHorizontal();
                GUILayout.Label("INDUSTRIE ET SAVOIR · TECHNOLOGIES REQUISES");
                GUILayout.BeginHorizontal();
                if (GUILayout.Button("Atelier mécanique") && !releasingGarrison) _ = BuildStructureAsync("workshop");
                if (GUILayout.Button("Imprimerie") && !releasingGarrison) _ = BuildStructureAsync("printing_house");
                GUILayout.EndHorizontal();
                GUILayout.BeginHorizontal();
                if (GUILayout.Button("Université") && !releasingGarrison) _ = BuildStructureAsync("university");
                if (GUILayout.Button("Usine vapeur") && !releasingGarrison) _ = BuildStructureAsync("factory");
                GUILayout.EndHorizontal();
                GUILayout.BeginHorizontal();
                if (GUILayout.Button("Aciérie") && !releasingGarrison) _ = BuildStructureAsync("steelworks");
                if (GUILayout.Button("Centrale") && !releasingGarrison) _ = BuildStructureAsync("power_plant");
                GUILayout.EndHorizontal();
                GUILayout.BeginHorizontal();
                if (GUILayout.Button("Centre informatique") && !releasingGarrison) _ = BuildStructureAsync("data_center");
                if (GUILayout.Button("Matériaux avancés") && !releasingGarrison) _ = BuildStructureAsync("advanced_materials_plant");
                GUILayout.EndHorizontal();
                GUILayout.Label("FORTIFICATIONS");
                GUILayout.BeginHorizontal();
                if (GUILayout.Button("Palissade") && !releasingGarrison) _ = BuildStructureAsync("palisade");
                if (GUILayout.Button("Muraille") && !releasingGarrison) _ = BuildStructureAsync("stone_wall");
                if (GUILayout.Button("Tour") && !releasingGarrison) _ = BuildStructureAsync("watchtower");
                GUILayout.EndHorizontal();
                GUILayout.BeginHorizontal();
                if (GUILayout.Button("Forteresse") && !releasingGarrison) _ = BuildStructureAsync("fortress");
                if (GUILayout.Button("Porte fortifiée") && !releasingGarrison) _ = BuildStructureAsync("gatehouse");
                if (GUILayout.Button("Rempart") && !releasingGarrison) _ = BuildStructureAsync("curtain_wall");
                if (GUILayout.Button("Bastion") && !releasingGarrison) _ = BuildStructureAsync("bastion");
                GUILayout.EndHorizontal();
            }
            if (!string.IsNullOrEmpty(playerCountry) && selectedGarrisons.Count > 0)
            {
                GUILayout.Space(6f);
                GUILayout.Label("GESTION DES GARNISONS");
                foreach (Garrison garrison in selectedGarrisons)
                {
                    if (garrison == null || string.IsNullOrEmpty(garrison.id) ||
                        garrison.owner_country != playerCountry || garrison.quantity < 1)
                        continue;
                    GUILayout.BeginHorizontal();
                    GUILayout.Label(garrison.unit_type + " ×" + garrison.quantity, GUILayout.Width(190f));
                    if (GUILayout.Button(releasingGarrison ? "..." : "Libérer 1", GUILayout.Width(82f)) && !releasingGarrison)
                        _ = ReleaseGarrisonAsync(garrison.id, 1);
                    if (GUILayout.Button("Tout libérer", GUILayout.Width(100f)) && !releasingGarrison)
                        _ = ReleaseGarrisonAsync(garrison.id, garrison.quantity);
                    GUILayout.EndHorizontal();
                }
            }
            if (GUILayout.Button("Fermer la fiche")) { selectedTerritory = null; SelectedTerritoryId = null; SelectedTerritoryOwnerCountry = null; selectedGarrisons.Clear(); selectionDetails = "Sélectionnez une province."; ApplyTerritories(territories.ToArray()); }
            GUILayout.EndScrollView();
            GUILayout.EndArea();
        }

        private async Task DispatchMilitaryConvoyAsync(string originCityId, string destinationTerritoryId, int amount, string escortGroupId)
        {
            if (api == null || !api.IsAuthenticated || releasingGarrison) return;
            releasingGarrison = true;
            garrisonActionMessage = "Convoi militaire en préparation…";
            try
            {
                string response = await api.DispatchMilitaryConvoyAsync(originCityId, destinationTerritoryId, amount, escortGroupId);
                garrisonActionMessage = "Convoi envoyé. La route peut être interceptée par une armée ennemie.";
                if (selectedTerritory != null) StartCoroutine(LoadTerritoryDetails(selectedTerritory));
            }
            catch (Exception exception)
            {
                garrisonActionMessage = exception.Message;
                Debug.LogWarning("IMPERION military convoy failed: " + exception.Message);
            }
            finally
            {
                releasingGarrison = false;
            }
        }

        private async Task BuildStructureAsync(string buildingType)
        {
            if (api == null || !api.IsAuthenticated || selectedTerritory == null || releasingGarrison) return;
            releasingGarrison = true;
            garrisonActionMessage = "Construction en préparation…";
            try
            {
                await api.StartConstructionAsync(buildingType, selectedTerritory.id);
                garrisonActionMessage = "Chantier lancé : " + buildingType + ".";
                StartCoroutine(LoadTerritoryDetails(selectedTerritory));
            }
            catch (Exception exception)
            {
                garrisonActionMessage = exception.Message;
                Debug.LogWarning("IMPERION construction order failed: " + exception.Message);
            }
            finally
            {
                releasingGarrison = false;
            }
        }

        private async Task ReleaseGarrisonAsync(string garrisonId, int quantity)
        {
            if (api == null || !api.IsAuthenticated || releasingGarrison) return;
            releasingGarrison = true;
            garrisonActionMessage = "Libération de l'unité…";
            try
            {
                await api.ReleaseGarrisonAsync(garrisonId, quantity);
                garrisonActionMessage = quantity == 1
                    ? "Une unité a été libérée au centre de la province."
                    : quantity + " unités ont été libérées au centre de la province.";
                if (selectedTerritory != null)
                    StartCoroutine(LoadTerritoryDetails(selectedTerritory));
            }
            catch (Exception exception)
            {
                garrisonActionMessage = exception.Message;
                Debug.LogWarning("IMPERION garrison release failed: " + exception.Message);
            }
            finally
            {
                releasingGarrison = false;
            }
        }

        private static Color ColorForOwner(string owner)
        {
            if (string.IsNullOrEmpty(owner)) return Color.gray;
            unchecked { int hash = 17; foreach (char character in owner) hash = hash * 31 + character; return OwnerPalette[(hash & 0x7fffffff) % OwnerPalette.Length]; }
        }

        private void OnDestroy()
        {
            if (api != null) api.ServerUrlChanged -= HandleServerUrlChanged;
            if (territoryRefreshRoutine != null) StopCoroutine(territoryRefreshRoutine);
            if (lineRoot != null) Destroy(lineRoot.gameObject);
            if (lineMaterial != null) Destroy(lineMaterial);
        }
    }
}