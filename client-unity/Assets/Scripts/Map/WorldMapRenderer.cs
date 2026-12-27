using System;
using System.Collections;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Networking;

namespace Imperion.Client
{
    /// <summary>
    /// Draws the real-world country outlines supplied by the authoritative server.
    /// The source Natural Earth GeoJSON remains untouched in the repository.
    /// </summary>
    [RequireComponent(typeof(Camera))]
    public sealed class WorldMapRenderer : MonoBehaviour
    {
        [Serializable] private sealed class MapResponse { public MapFeature[] features; }
        [Serializable] private sealed class MapFeature { public string name; public string code; public MapRing[] rings; }
        [Serializable] private sealed class MapRing { public MapPoint[] points; }
        [Serializable] private sealed class MapPoint { public float lon; public float lat; }

        [Header("Connection")]
        [SerializeField] private string mapEndpoint = "http://127.0.0.1:8787/api/map/countries";
        [SerializeField] private bool loadOnStart = true;

        [Header("Map presentation")]
        [SerializeField] private float mapScale = 0.1f;
        [SerializeField] private float lineWidth = 0.012f;
        [SerializeField] private float initialOrthographicSize = 10.4f;
        [SerializeField] private Color oceanColor = new Color(0.035f, 0.09f, 0.14f);
        [SerializeField] private Color borderColor = new Color(0.82f, 0.72f, 0.48f);

        private Camera mapCamera;
        private ImperionApiClient api;
        private Transform mapRoot;
        private Material lineMaterial;
        private bool mapReady;
        private Vector3 lastPointer;
        private bool dragging;
        private Coroutine mapLoadRoutine;

        public bool MapReady => mapReady;

        private void Awake()
        {
            mapCamera = GetComponent<Camera>();
            api = GetComponent<ImperionApiClient>();
            mapCamera.orthographic = true;
            mapCamera.orthographicSize = initialOrthographicSize;
            mapCamera.backgroundColor = oceanColor;
            mapCamera.clearFlags = CameraClearFlags.SolidColor;
            transform.position = new Vector3(0f, 0f, -10f);
            transform.rotation = Quaternion.identity;

            Shader shader = Shader.Find("Sprites/Default");
            if (shader != null)
                lineMaterial = new Material(shader);

            mapRoot = new GameObject("IMPERION real-world country outlines").transform;
        }

        private void Start()
        {
            if (api == null) api = GetComponent<ImperionApiClient>();
            if (api != null)
            {
                mapEndpoint = api.BaseUrl + "/api/map/countries";
                api.ServerUrlChanged += HandleServerUrlChanged;
            }
            if (loadOnStart)
                mapLoadRoutine = StartCoroutine(LoadMap());
        }

        private void HandleServerUrlChanged(string serverUrl)
        {
            mapEndpoint = serverUrl + "/api/map/countries";
            if (mapLoadRoutine != null) StopCoroutine(mapLoadRoutine);
            for (int i = mapRoot.childCount - 1; i >= 0; i--)
                Destroy(mapRoot.GetChild(i).gameObject);
            mapReady = false;
            if (loadOnStart)
                mapLoadRoutine = StartCoroutine(LoadMap());
        }

        private void OnDestroy()
        {
            if (api != null) api.ServerUrlChanged -= HandleServerUrlChanged;
            if (lineMaterial != null) Destroy(lineMaterial);
        }

        private IEnumerator LoadMap()
        {
            using (UnityWebRequest request = UnityWebRequest.Get(mapEndpoint))
            {
                yield return request.SendWebRequest();
                if (request.result != UnityWebRequest.Result.Success)
                {
                    Debug.LogError("IMPERION map loading failed (" + request.responseCode + "): " + request.error);
                    yield break;
                }

                MapResponse response = JsonUtility.FromJson<MapResponse>(request.downloadHandler.text);
                if (response == null || response.features == null)
                {
                    Debug.LogError("IMPERION map response contains no country features.");
                    yield break;
                }

                int renderedCountries = 0;
                int renderedSegments = 0;
                foreach (MapFeature feature in response.features)
                {
                    if (feature == null || feature.rings == null)
                        continue;

                    bool countryHasLines = false;
                    foreach (MapRing ring in feature.rings)
                    {
                        if (ring == null || ring.points == null || ring.points.Length < 2)
                            continue;

                        List<Vector3> segment = new List<Vector3>();
                        MapPoint previous = null;
                        foreach (MapPoint point in ring.points)
                        {
                            if (point == null)
                                continue;

                            if (previous != null && Mathf.Abs(point.lon - previous.lon) > 180f)
                            {
                                if (segment.Count >= 2)
                                {
                                    CreateBorderLine(feature.code, segment);
                                    renderedSegments++;
                                    countryHasLines = true;
                                }
                                segment.Clear();
                            }

                            segment.Add(new Vector3(point.lon * mapScale, point.lat * mapScale, 0f));
                            previous = point;
                        }

                        if (segment.Count >= 2)
                        {
                            CreateBorderLine(feature.code, segment);
                            renderedSegments++;
                            countryHasLines = true;
                        }
                    }

                    if (countryHasLines)
                        renderedCountries++;
                }

                mapReady = true;
                Debug.Log("IMPERION map ready: " + renderedCountries + " countries, " + renderedSegments + " outline segments.");
            }
        }

        private void CreateBorderLine(string countryCode, List<Vector3> points)
        {
            GameObject lineObject = new GameObject("Border " + countryCode);
            lineObject.transform.SetParent(mapRoot, false);

            LineRenderer line = lineObject.AddComponent<LineRenderer>();
            line.useWorldSpace = false;
            line.positionCount = points.Count;
            line.SetPositions(points.ToArray());
            line.startWidth = lineWidth;
            line.endWidth = lineWidth;
            line.numCapVertices = 1;
            line.numCornerVertices = 1;
            line.material = lineMaterial;
            line.startColor = borderColor;
            line.endColor = borderColor;
            line.sortingOrder = 5;
        }

        private void Update()
        {
            if (Input.GetMouseButtonDown(2))
            {
                dragging = true;
                lastPointer = Input.mousePosition;
            }

            if (dragging && Input.GetMouseButton(2))
            {
                Vector3 current = Input.mousePosition;
                Vector3 delta = current - lastPointer;
                float unitsPerPixel = (mapCamera.orthographicSize * 2f) / Mathf.Max(1, Screen.height);
                transform.position -= new Vector3(delta.x * unitsPerPixel, delta.y * unitsPerPixel, 0f);
                lastPointer = current;
            }

            if (Input.GetMouseButtonUp(2))
                dragging = false;

            float scroll = Input.mouseScrollDelta.y;
            if (Mathf.Abs(scroll) > 0.01f)
                mapCamera.orthographicSize = Mathf.Clamp(mapCamera.orthographicSize * (scroll > 0f ? 0.9f : 1.1f), 1.5f, 35f);

            if (Input.GetKeyDown(KeyCode.Home))
            {
                transform.position = new Vector3(0f, 0f, -10f);
                mapCamera.orthographicSize = initialOrthographicSize;
            }
        }

        private void OnDestroy()
        {
            if (lineMaterial != null)
                Destroy(lineMaterial);
        }
    }
}
