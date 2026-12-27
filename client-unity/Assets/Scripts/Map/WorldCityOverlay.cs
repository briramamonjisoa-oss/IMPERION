using System;
using System.Collections;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Networking;

namespace Imperion.Client
{
    /// <summary>
    /// Renders real-world populated places from the protected Natural Earth dataset.
    /// National capitals are highlighted and labelled at every zoom level.
    /// </summary>
    public sealed class WorldCityOverlay : MonoBehaviour
    {
        [Serializable] private sealed class CityResponse { public CityFeature[] features; }
        [Serializable] private sealed class CityFeature
        {
            public string name;
            public string countryCode;
            public string countryName;
            public bool isCapital;
            public bool isCapitalAlternative;
            public int population;
            public float lon;
            public float lat;
        }

        private sealed class CityMarker
        {
            public CityFeature data;
            public GameObject visual;
        }

        [Header("Data")]
        [SerializeField] private string endpoint = "http://127.0.0.1:8787/api/map/cities";
        [SerializeField] private float mapScale = 0.1f;
        [SerializeField] private float citySize = 0.075f;
        [SerializeField] private float capitalSize = 0.15f;
        [SerializeField] private float majorCityLabelZoom = 6f;

        private readonly List<CityMarker> markers = new List<CityMarker>();
        private Camera mapCamera;
        private ImperionApiClient api;
        private Transform markerRoot;
        private GUIStyle capitalLabelStyle;
        private GUIStyle cityLabelStyle;
        private ImperionApiClient api;
        private Coroutine cityLoadRoutine;

        private void Awake()
        {
            mapCamera = Camera.main;
            api = GetComponent<ImperionApiClient>();
            markerRoot = new GameObject("IMPERION real-world cities and capitals").transform;
        }

        private void Start()
        {
            if (api == null) api = GetComponent<ImperionApiClient>();
            if (api != null)
            {
                endpoint = api.BaseUrl + "/api/map/cities";
                api.ServerUrlChanged += HandleServerUrlChanged;
            }
            cityLoadRoutine = StartCoroutine(LoadCities());
        }

        private void HandleServerUrlChanged(string serverUrl)
        {
            endpoint = serverUrl + "/api/map/cities";
            if (cityLoadRoutine != null) StopCoroutine(cityLoadRoutine);
            markers.Clear();
            for (int i = markerRoot.childCount - 1; i >= 0; i--)
                Destroy(markerRoot.GetChild(i).gameObject);
            cityLoadRoutine = StartCoroutine(LoadCities());
        }

        private IEnumerator LoadCities()
        {
            using (UnityWebRequest request = UnityWebRequest.Get(endpoint))
            {
                yield return request.SendWebRequest();
                if (request.result != UnityWebRequest.Result.Success)
                {
                    Debug.LogWarning("IMPERION city map loading failed (" + request.responseCode + "): " + request.error);
                    yield break;
                }

                CityResponse response = JsonUtility.FromJson<CityResponse>(request.downloadHandler.text);
                if (response == null || response.features == null)
                {
                    Debug.LogWarning("IMPERION city map response contains no locations.");
                    yield break;
                }

                foreach (CityFeature city in response.features)
                {
                    if (city == null || string.IsNullOrEmpty(city.name))
                        continue;

                    GameObject marker = GameObject.CreatePrimitive(PrimitiveType.Sphere);
                    marker.name = (city.isCapital ? "Capital " : "City ") + city.name + " (" + city.countryCode + ")";
                    marker.transform.SetParent(markerRoot, false);
                    marker.transform.position = new Vector3(city.lon * mapScale, city.lat * mapScale, -0.25f);
                    float size = city.isCapital ? capitalSize : citySize;
                    marker.transform.localScale = Vector3.one * size;

                    Renderer renderer = marker.GetComponent<Renderer>();
                    if (renderer != null)
                        renderer.material.color = city.isCapital
                            ? new Color(1f, 0.72f, 0.2f)
                            : new Color(0.55f, 0.82f, 0.95f);

                    Collider collider = marker.GetComponent<Collider>();
                    if (collider != null)
                        Destroy(collider);

                    markers.Add(new CityMarker { data = city, visual = marker });
                }

                Debug.Log("IMPERION city map ready: " + markers.Count + " real-world populated places.");
            }
        }

        private void OnGUI()
        {
            if (mapCamera == null || markers.Count == 0)
                return;

            if (capitalLabelStyle == null)
            {
                capitalLabelStyle = new GUIStyle(GUI.skin.label);
                capitalLabelStyle.fontSize = 12;
                capitalLabelStyle.fontStyle = FontStyle.Bold;
                capitalLabelStyle.normal.textColor = new Color(1f, 0.82f, 0.42f);

                cityLabelStyle = new GUIStyle(GUI.skin.label);
                cityLabelStyle.fontSize = 10;
                cityLabelStyle.normal.textColor = Color.white;
            }

            foreach (CityMarker marker in markers)
            {
                bool showLabel = marker.data.isCapital ||
                    (mapCamera.orthographicSize <= majorCityLabelZoom && marker.data.population >= 1000000);
                if (!showLabel || marker.visual == null)
                    continue;

                Vector3 screen = mapCamera.WorldToScreenPoint(marker.visual.transform.position);
                if (screen.z <= 0f || screen.x < 0f || screen.x > Screen.width ||
                    screen.y < 0f || screen.y > Screen.height)
                    continue;

                string label = marker.data.isCapital ? "★ " + marker.data.name : marker.data.name;
                GUIStyle style = marker.data.isCapital ? capitalLabelStyle : cityLabelStyle;
                Vector2 size = style.CalcSize(new GUIContent(label));
                GUI.Label(new Rect(screen.x + 7f, Screen.height - screen.y - size.y * 0.5f, size.x + 4f, size.y), label, style);
            }
        }

        private void OnDestroy()
        {
            if (api != null) api.ServerUrlChanged -= HandleServerUrlChanged;
            if (markerRoot != null)
                Destroy(markerRoot.gameObject);
        }
    }
}
