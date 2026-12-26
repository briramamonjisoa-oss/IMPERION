using System;
using System.Collections;
using System.Collections.Generic;
using System.Threading.Tasks;
using UnityEngine;

namespace Imperion.Client
{
    /// <summary>
    /// First strategic world-map renderer. Borders and country shapes are loaded from the
    /// server's read-only endpoint backed by the repository's protected Natural Earth files.
    /// </summary>
    public sealed class ImperionMapView : MonoBehaviour
    {
        [Header("Scene references")]
        [SerializeField] private ImperionSessionController session;
        [SerializeField] private Camera mapCamera;

        [Header("Map display")]
        [SerializeField] private bool showProvinceBorders = true;
        [SerializeField] private float mapScale = 0.1f;
        [SerializeField] private float countryBorderWidth = 0.035f;
        [SerializeField] private float provinceBorderWidth = 0.012f;
        [SerializeField] private float markerScale = 0.16f;
        [SerializeField] private bool loadValidatedRelief = true;
        [SerializeField] private float reliefHeightScale = 0.00015f;

        public event Action<string, string> CountrySelected;
        public string SelectedCountryCode { get; private set; }

        private readonly List<MapFeature> countryFeatures = new List<MapFeature>();
        private readonly List<GameObject> mapObjects = new List<GameObject>();
        private readonly List<GameObject> markers = new List<GameObject>();
        private readonly List<Material> countryMaterials = new List<Material>();
        private readonly Dictionary<GameObject, UnitGroupInfo> armyMarkers = new Dictionary<GameObject, UnitGroupInfo>();
        private readonly List<Material> markerMaterials = new List<Material>();
        private UnitGroupInfo selectedArmy;
        private Material lineMaterial;
        private Material fillMaterial;
        private GameObject reliefObject;
        private Material reliefMaterial;
        private MapFeature selectedFeature;
        private bool loading;
        private string status = "Chargement de la carte…";
        private Vector3 lastPanPosition;
        private bool panning;

        private void Start()
        {
            if (session == null) session = FindObjectOfType<ImperionSessionController>();
            if (mapCamera == null) mapCamera = Camera.main;
            if (mapCamera == null) mapCamera = gameObject.AddComponent<Camera>();
            mapCamera.orthographic = true;
            mapCamera.orthographicSize = 10f;
            mapCamera.transform.position = new Vector3(0, 4.25f, -20);
            mapCamera.transform.rotation = Quaternion.Euler(12f, 0f, 0f);
            lineMaterial = new Material(Shader.Find("Sprites/Default"));
            fillMaterial = new Material(Shader.Find("Sprites/Default"));
            if (session == null)
            {
                status = "ImperionSessionController manquant dans la scène.";
                return;
            }
            session.WorldUpdated += HandleWorldUpdated;
            StartCoroutine(WaitForSessionAndLoad());
        }

        private IEnumerator WaitForSessionAndLoad()
        {
            yield return new WaitUntil(() => session != null && session.CurrentWorld != null);
            _ = LoadMapAsync();
        }

        private async Task LoadMapAsync()
        {
            if (loading) return;
            loading = true;
            status = "Téléchargement des frontières officielles…";
            try
            {
                var countries = await session.GetMapLayerAsync("countries");
                if (countries == null || countries.features == null || countries.features.Length == 0)
                    throw new InvalidOperationException("Aucune géométrie de pays reçue.");
                countryFeatures.AddRange(countries.features);
                foreach (var feature in countryFeatures) BuildCountry(feature);

                if (showProvinceBorders)
                {
                    status = "Chargement des frontières provinciales…";
                    var provinces = await session.GetMapLayerAsync("provinces");
                    if (provinces != null && provinces.features != null)
                        foreach (var province in provinces.features) BuildProvinceBorders(province);
                }

                FitWorldCamera();
                if (loadValidatedRelief) await LoadReliefAsync();
                RebuildMarkers(session.CurrentWorld);
                status = "Carte du monde chargée — " + countryFeatures.Count + " pays.";
            }
            catch (Exception exception)
            {
                status = "Erreur carte : " + exception.Message;
            }
            finally { loading = false; }
        }

        private void BuildCountry(MapFeature feature)
        {
            if (feature == null || feature.polygons == null) return;
            var root = new GameObject("Country_" + feature.code);
            root.transform.SetParent(transform, false);
            mapObjects.Add(root);
            var color = CountryColor(feature.code);
            foreach (var polygon in feature.polygons)
            {
                if (polygon == null || polygon.rings == null || polygon.rings.Length == 0) continue;
                var outer = polygon.rings[0];
                var points = ProjectRing(outer);
                if (points.Count >= 3)
                {
                    var mesh = Triangulate(points);
                    if (mesh != null)
                    {
                        var fill = new GameObject("Fill");
                        fill.transform.SetParent(root.transform, false);
                        var filter = fill.AddComponent<MeshFilter>();
                        filter.sharedMesh = mesh;
                        var renderer = fill.AddComponent<MeshRenderer>();
                        var countryMaterial = new Material(fillMaterial);
                        countryMaterial.color = new Color(color.r, color.g, color.b, 0.88f);
                        renderer.sharedMaterial = countryMaterial;
                        countryMaterials.Add(countryMaterial);
                        fill.transform.localPosition = new Vector3(0, 0, 0.2f);
                    }
                }
                foreach (var ring in polygon.rings) BuildLine(root.transform, ring, color * 0.72f, countryBorderWidth);
            }
        }

        private void BuildProvinceBorders(MapFeature feature)
        {
            if (feature == null || feature.polygons == null) return;
            if (feature.center != null && !string.IsNullOrEmpty(feature.code)) provinceCenters[feature.code] = feature.center;
            var root = new GameObject("Province_" + feature.code);
            root.transform.SetParent(transform, false);
            mapObjects.Add(root);
            foreach (var polygon in feature.polygons)
                if (polygon != null && polygon.rings != null)
                    foreach (var ring in polygon.rings)
                        BuildLine(root.transform, ring, new Color(0.13f, 0.16f, 0.19f, 0.72f), provinceBorderWidth);
        }

        private void BuildLine(Transform parent, MapRing ring, Color color, float width)
        {
            var points = ProjectRing(ring);
            if (points.Count < 2) return;
            var lineObject = new GameObject("Border");
            lineObject.transform.SetParent(parent, false);
            var line = lineObject.AddComponent<LineRenderer>();
            line.useWorldSpace = false;
            line.positionCount = points.Count;
            line.startWidth = width;
            line.endWidth = width;
            line.loop = true;
            line.material = lineMaterial;
            line.startColor = color;
            line.endColor = color;
            for (int i = 0; i < points.Count; i++)
                line.SetPosition(i, new Vector3(points[i].x, points[i].y, 0.05f));
        }

        private List<Vector2> ProjectRing(MapRing ring)
        {
            var result = new List<Vector2>();
            if (ring == null || ring.points == null) return result;
            foreach (var point in ring.points)
                result.Add(new Vector2(point.x * mapScale, point.y * mapScale));
            if (result.Count > 1 && Vector2.Distance(result[0], result[result.Count - 1]) < 0.0001f)
                result.RemoveAt(result.Count - 1);
            return result;
        }

        // Ear clipping handles concave outer rings without assuming every country is convex.
        private static Mesh Triangulate(List<Vector2> polygon)
        {
            if (polygon.Count < 3) return null;
            var indices = new List<int>();
            var remaining = new List<int>();
            for (int i = 0; i < polygon.Count; i++) remaining.Add(i);
            if (SignedArea(polygon) < 0) remaining.Reverse();

            int guard = polygon.Count * polygon.Count;
            while (remaining.Count > 3 && guard-- > 0)
            {
                bool clipped = false;
                for (int i = 0; i < remaining.Count; i++)
                {
                    int prev = remaining[(i - 1 + remaining.Count) % remaining.Count];
                    int current = remaining[i];
                    int next = remaining[(i + 1) % remaining.Count];
                    if (Cross(polygon[prev], polygon[current], polygon[next]) <= 0.000001f) continue;
                    bool contains = false;
                    for (int j = 0; j < remaining.Count; j++)
                    {
                        int test = remaining[j];
                        if (test == prev || test == current || test == next) continue;
                        if (InsideTriangle(polygon[test], polygon[prev], polygon[current], polygon[next]))
                        { contains = true; break; }
                    }
                    if (contains) continue;
                    indices.Add(prev); indices.Add(next); indices.Add(current);
                    remaining.RemoveAt(i);
                    clipped = true;
                    break;
                }
                if (!clipped) break;
            }
            if (remaining.Count == 3)
            { indices.Add(remaining[0]); indices.Add(remaining[1]); indices.Add(remaining[2]); }
            if (indices.Count < 3) return null;

            var vertices = new Vector3[polygon.Count];
            for (int i = 0; i < polygon.Count; i++) vertices[i] = new Vector3(polygon[i].x, polygon[i].y, 0);
            var mesh = new Mesh { name = "CountryPolygon" };
            if (vertices.Length > 65000) mesh.indexFormat = UnityEngine.Rendering.IndexFormat.UInt32;
            mesh.vertices = vertices;
            mesh.triangles = indices.ToArray();
            mesh.RecalculateBounds();
            mesh.RecalculateNormals();
            return mesh;
        }

        private static float SignedArea(List<Vector2> points)
        {
            float area = 0;
            for (int i = 0; i < points.Count; i++)
            {
                var a = points[i]; var b = points[(i + 1) % points.Count];
                area += a.x * b.y - b.x * a.y;
            }
            return area * 0.5f;
        }

        private static float Cross(Vector2 a, Vector2 b, Vector2 c)
        {
            return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
        }

        private static bool InsideTriangle(Vector2 p, Vector2 a, Vector2 b, Vector2 c)
        {
            float d1 = Cross(p, a, b), d2 = Cross(p, b, c), d3 = Cross(p, c, a);
            bool negative = d1 < 0 || d2 < 0 || d3 < 0;
            bool positive = d1 > 0 || d2 > 0 || d3 > 0;
            return !(negative && positive);
        }

        private static Color CountryColor(string code)
        {
            unchecked
            {
                uint hash = 2166136261u;
                if (!string.IsNullOrEmpty(code)) foreach (char character in code) hash = (hash ^ character) * 16777619u;
                float hue = (hash % 1000u) / 1000f;
                return Color.HSVToRGB(hue, 0.34f, 0.72f);
            }
        }

        private void FitWorldCamera()
        {
            if (mapCamera == null) return;
            mapCamera.orthographicSize = 10f;
            mapCamera.transform.position = new Vector3(0, 0, -20);
        }

        private async Task LoadReliefAsync()
        {
            status = "Recherche d'un relief altimétrique validé…";
            try
            {
                var grid = await session.GetReliefGridAsync(160, 160);
                if (grid == null || !grid.available || grid.values == null || grid.bounds == null)
                {
                    status = grid != null && !string.IsNullOrEmpty(grid.message)
                        ? grid.message : "Relief indisponible : aucune grille DEM validée.";
                    return;
                }
                BuildReliefMesh(grid);
                status = "Relief 3D chargé depuis " + grid.source + " (" + grid.width + " × " + grid.height + ").";
            }
            catch (Exception exception)
            {
                status = "Relief non chargé : " + exception.Message;
            }
        }

        private void BuildReliefMesh(ReliefGrid grid)
        {
            if (grid.width < 2 || grid.height < 2 || grid.values.Length != grid.width * grid.height)
                throw new InvalidOperationException("Grille de relief invalide.");

            var vertices = new Vector3[grid.values.Length];
            var valid = new bool[grid.values.Length];
            for (int row = 0; row < grid.height; row++)
            {
                float latitude = grid.bounds.north -
                    (grid.bounds.north - grid.bounds.south) * row / (grid.height - 1);
                for (int column = 0; column < grid.width; column++)
                {
                    int index = row * grid.width + column;
                    float longitude = grid.bounds.west +
                        (grid.bounds.east - grid.bounds.west) * column / (grid.width - 1);
                    float elevation = grid.values[index];
                    valid[index] = !float.IsNaN(elevation) && !float.IsInfinity(elevation) && elevation != grid.noData;
                    vertices[index] = new Vector3(longitude * mapScale, latitude * mapScale,
                        0.35f + (valid[index] ? elevation * reliefHeightScale : 0f));
                }
            }

            var triangles = new List<int>();
            for (int row = 0; row < grid.height - 1; row++)
            for (int column = 0; column < grid.width - 1; column++)
            {
                int a = row * grid.width + column;
                int b = a + 1;
                int c = a + grid.width;
                int d = c + 1;
                if (valid[a] && valid[b] && valid[c]) { triangles.Add(a); triangles.Add(b); triangles.Add(c); }
                if (valid[b] && valid[c] && valid[d]) { triangles.Add(b); triangles.Add(d); triangles.Add(c); }
            }
            if (triangles.Count == 0) throw new InvalidOperationException("La grille ne contient aucune zone altimétrique valide.");

            var mesh = new Mesh { name = "ImperionValidatedRelief" };
            if (vertices.Length > 65000) mesh.indexFormat = UnityEngine.Rendering.IndexFormat.UInt32;
            mesh.vertices = vertices;
            mesh.triangles = triangles.ToArray();
            mesh.RecalculateNormals();
            mesh.RecalculateBounds();

            if (reliefObject != null) Destroy(reliefObject);
            reliefObject = new GameObject("Validated_3D_Relief");
            reliefObject.transform.SetParent(transform, false);
            var filter = reliefObject.AddComponent<MeshFilter>();
            filter.sharedMesh = mesh;
            var renderer = reliefObject.AddComponent<MeshRenderer>();
            reliefMaterial = new Material(Shader.Find("Standard"));
            reliefMaterial.color = new Color(0.42f, 0.48f, 0.40f);
            renderer.sharedMaterial = reliefMaterial;
        }

        private void HandleWorldUpdated(WorldSnapshot snapshot) { RebuildMarkers(snapshot); }

        private void RebuildMarkers(WorldSnapshot snapshot)
        {
            if (snapshot == null) return;
            foreach (var marker in markers) if (marker != null) Destroy(marker);
            markers.Clear();
            armyMarkers.Clear();

            if (snapshot.cities != null)
                foreach (var city in snapshot.cities)
                {
                    var province = FindProvinceCenter(city.territory_id);
                    if (province == null) continue;
                    CreateMarker("City_" + city.id, new Vector2(province.x, province.y), new Color(1f, 0.82f, 0.3f), markerScale * 0.8f);
                }

            if (snapshot.units != null)
                foreach (var unit in snapshot.units)
                    var ownCountry = GetPlayerCountryCode();
                    var armyColor = unit.country_code == ownCountry ? new Color(0.18f, 0.88f, 0.95f) : new Color(0.82f, 0.34f, 0.32f);
                    var armyMarker = CreateMarker("Army_" + unit.id, new Vector2(unit.x, unit.y), armyColor, markerScale);
                    armyMarkers[armyMarker] = unit;
        }

        private MapPoint FindProvinceCenter(string territoryId)
        {
            // Province centroids are cached from the same official geometry response.
            // Reuse a compact lookup filled during province-layer loading.
            return provinceCenters.TryGetValue(territoryId ?? "", out var center) ? center : null;
        }

        private readonly Dictionary<string, MapPoint> provinceCenters = new Dictionary<string, MapPoint>();

        private GameObject CreateMarker(string label, Vector2 position, Color color, float size)
        {
            var marker = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            marker.name = label;
            marker.transform.SetParent(transform, false);
            marker.transform.localPosition = new Vector3(position.x * mapScale, position.y * mapScale, -0.25f);
            marker.transform.localScale = Vector3.one * size;
            var renderer = marker.GetComponent<Renderer>();
            var markerMaterial = new Material(Shader.Find("Sprites/Default"));
            markerMaterial.color = color;
            renderer.sharedMaterial = markerMaterial;
            markerMaterials.Add(markerMaterial);
            var collider = marker.GetComponent<Collider>();
            if (collider != null) Destroy(collider);
            markers.Add(marker);
            return marker;
        }

        private string GetPlayerCountryCode()
        {
            var playerId = PlayerPrefs.GetString("imperion.session.player_id", "");
            if (session == null || session.CurrentWorld == null || session.CurrentWorld.players == null) return null;
            foreach (var player in session.CurrentWorld.players)
                if (player.player_id == playerId) return player.country_code;
            return null;
        }

        private bool TryGetMapPoint(Vector3 screenPosition, out Vector2 mapPoint)
        {
            var ray = mapCamera.ScreenPointToRay(screenPosition);
            var plane = new Plane(Vector3.forward, Vector3.zero);
            if (plane.Raycast(ray, out float distance))
            {
                var point = ray.GetPoint(distance);
                mapPoint = new Vector2(point.x / mapScale, point.y / mapScale);
                return true;
            }
            mapPoint = Vector2.zero;
            return false;
        }

        private void Update()
        {
            if (mapCamera == null) return;
            var scroll = Input.mouseScrollDelta.y;
            if (Mathf.Abs(scroll) > 0.01f)
                mapCamera.orthographicSize = Mathf.Clamp(mapCamera.orthographicSize - scroll * 0.8f, 2.2f, 22f);

            if (Input.GetMouseButtonDown(2))
            { panning = true; lastPanPosition = Input.mousePosition; }
            if (Input.GetMouseButtonUp(2)) panning = false;
            if (Input.GetMouseButtonDown(1) && selectedArmy != null && TryGetMapPoint(Input.mousePosition, out var destination))
                _ = IssueMoveOrderAsync(selectedArmy.id, destination.x, destination.y);
            if (panning)
            {
                var current = Input.mousePosition;
                var before = mapCamera.ScreenToWorldPoint(new Vector3(lastPanPosition.x, lastPanPosition.y, -mapCamera.transform.position.z));
                var after = mapCamera.ScreenToWorldPoint(new Vector3(current.x, current.y, -mapCamera.transform.position.z));
                mapCamera.transform.position -= after - before;
                lastPanPosition = current;
            }

            if (Input.GetMouseButtonDown(0) && !panning)
            {
                var screen = Input.mousePosition;
                GameObject nearestMarker = null;
                float nearestDistance = 26f;
                foreach (var pair in armyMarkers)
                {
                    if (pair.Key == null) continue;
                    var markerScreen = mapCamera.WorldToScreenPoint(pair.Key.transform.position);
                    float distance = Vector2.Distance(new Vector2(screen.x, screen.y), new Vector2(markerScreen.x, markerScreen.y));
                    if (distance < nearestDistance) { nearestDistance = distance; nearestMarker = pair.Key; }
                }
                if (nearestMarker != null)
                {
                    var candidate = armyMarkers[nearestMarker];
                    if (candidate.country_code == GetPlayerCountryCode())
                    {
                        selectedArmy = candidate;
                        status = "Armée sélectionnée : " + candidate.unit_type + " — " + candidate.quantity + " unités.";
                    }
                    else status = "Cette armée appartient à un autre pays.";
                }
                else if (TryGetMapPoint(screen, out var mapPoint))
                {
                    selectedArmy = null;
                    selectedFeature = FindCountryAt(mapPoint.x, mapPoint.y);
                    SelectedCountryCode = selectedFeature != null ? selectedFeature.code : null;
                    if (selectedFeature != null) CountrySelected?.Invoke(selectedFeature.code, selectedFeature.name);
                }
            }
        }

        private MapFeature FindCountryAt(float lon, float lat)
        {
            foreach (var feature in countryFeatures)
            {
                if (feature.polygons == null) continue;
                foreach (var polygon in feature.polygons)
                {
                    if (polygon.rings == null || polygon.rings.Length == 0) continue;
                    if (!PointInRing(lon, lat, polygon.rings[0])) continue;
                    bool inHole = false;
                    for (int i = 1; i < polygon.rings.Length; i++)
                        if (PointInRing(lon, lat, polygon.rings[i])) { inHole = true; break; }
                    if (!inHole) return feature;
                }
            }
            return null;
        }

        private static bool PointInRing(float x, float y, MapRing ring)
        {
            if (ring == null || ring.points == null || ring.points.Length < 3) return false;
            bool inside = false;
            for (int i = 0, j = ring.points.Length - 1; i < ring.points.Length; j = i++)
            {
                var a = ring.points[i]; var b = ring.points[j];
                if ((a.y > y) != (b.y > y) &&
                    x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside;
            }
            return inside;
        }

        private void OnGUI()
        {
            GUILayout.BeginArea(new Rect(16, 16, 330, 210), GUI.skin.box);
            GUILayout.Label("IMPERION — CARTE STRATÉGIQUE");
            GUILayout.Label(status);
            if (selectedFeature != null)
            {
                GUILayout.Space(8);
                GUILayout.Label(selectedFeature.name + " (" + selectedFeature.code + ")");
                var alreadyOwned = session.CurrentWorld != null && session.CurrentWorld.players != null &&
                    Array.Exists(session.CurrentWorld.players, p => p.country_code == selectedFeature.code &&
                        p.player_id == PlayerPrefs.GetString("imperion.session.player_id", ""));
                var country = Array.Find(session.Countries, c => c.code == selectedFeature.code);
                if (!alreadyOwned && country != null && country.available)
                {
                    if (GUILayout.Button("Choisir ce pays"))
                        _ = ClaimSelectedCountryAsync(selectedFeature.code);
                }
                else if (alreadyOwned) GUILayout.Label("Vous dirigez déjà ce pays.");
                else GUILayout.Label("Ce pays n'est pas disponible.");
            }
            if (selectedArmy != null)
            {
                GUILayout.Space(8);
                GUILayout.Label("Armée : " + selectedArmy.unit_type + " (" + selectedArmy.quantity + ")");
                GUILayout.Label("Clic droit : donner un ordre de déplacement dans vos provinces.");
            }
            GUILayout.Label("Molette : zoom  |  Bouton milieu : déplacer la carte");
            GUILayout.EndArea();
        }

        private async Task IssueMoveOrderAsync(string groupId, float x, float y)
        {
            try
            {
                status = "Calcul de l'itinéraire de l'armée…";
                await session.MoveUnitAsync(groupId, x, y);
                status = "Ordre envoyé. L'armée se déplace vers la destination.";
            }
            catch (Exception exception) { status = exception.Message; }
        }

        private async Task ClaimSelectedCountryAsync(string code)
        {
            try
            {
                status = "Sélection du pays…";
                await session.ClaimCountryAsync(code);
                status = "Pays sélectionné : " + code;
            }
            catch (Exception exception) { status = exception.Message; }
        }

        private void OnDestroy()
        {
            if (session != null) session.WorldUpdated -= HandleWorldUpdated;
            foreach (var item in mapObjects) if (item != null) Destroy(item);
            foreach (var item in markers) if (item != null) Destroy(item);
            if (lineMaterial != null) Destroy(lineMaterial);
            if (fillMaterial != null) Destroy(fillMaterial);
            if (reliefObject != null) Destroy(reliefObject);
            if (reliefMaterial != null) Destroy(reliefMaterial);
            foreach (var material in countryMaterials) if (material != null) Destroy(material);
            foreach (var material in markerMaterials) if (material != null) Destroy(material);
        }
    }
}