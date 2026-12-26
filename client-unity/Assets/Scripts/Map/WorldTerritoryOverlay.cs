using System;
using System.Collections;
using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Networking;

namespace Imperion.Client
{
    /// <summary>
    /// Displays administrative territories with a stable color derived from their current owner.
    /// Ownership is read from the authoritative server; geographic source data is never edited.
    /// </summary>
    public sealed class WorldTerritoryOverlay : MonoBehaviour
    {
        [Serializable] private sealed class TerritoryResponse { public TerritoryFeature[] features; }
        [Serializable] private sealed class TerritoryFeature
        {
            public string id;
            public string name;
            public string countryCode;
            public string ownerCountry;
            public TerritoryRing[] rings;
        }
        [Serializable] private sealed class TerritoryRing { public TerritoryPoint[] points; }
        [Serializable] private sealed class TerritoryPoint { public float lon; public float lat; }

        [Header("Data")]
        [SerializeField] private string endpoint = "http://127.0.0.1:8787/api/map/territories";
        [SerializeField] private float mapScale = 0.1f;
        [SerializeField] private float borderWidth = 0.006f;
        [SerializeField] private float refreshSeconds = 15f;

        private readonly Dictionary<string, GameObject> territoryLines = new Dictionary<string, GameObject>();
        private Transform lineRoot;
        private Material lineMaterial;
        private bool loaded;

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
            lineRoot = new GameObject("IMPERION owned administrative territories").transform;
            Shader shader = Shader.Find("Sprites/Default");
            if (shader != null)
                lineMaterial = new Material(shader);
        }

        private void Start()
        {
            StartCoroutine(RefreshTerritories());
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
                        if (response != null && response.features != null)
                            ApplyTerritories(response.features);
                    }
                    else
                    {
                        Debug.LogWarning("IMPERION territory ownership sync failed: " + request.error);
                    }
                }
                yield return new WaitForSecondsRealtime(refreshSeconds);
            }
        }

        private void ApplyTerritories(TerritoryFeature[] features)
        {
            if (loaded)
            {
                foreach (GameObject line in territoryLines.Values)
                    if (line != null) Destroy(line);
                territoryLines.Clear();
            }

            int rendered = 0;
            foreach (TerritoryFeature feature in features)
            {
                if (feature == null || string.IsNullOrEmpty(feature.id) || feature.rings == null)
                    continue;

                Color ownerColor = ColorForOwner(feature.ownerCountry);
                int ringIndex = 0;
                foreach (TerritoryRing ring in feature.rings)
                {
                    if (ring == null || ring.points == null || ring.points.Length < 2)
                        continue;

                    List<Vector3> segment = new List<Vector3>();
                    TerritoryPoint previous = null;
                    foreach (TerritoryPoint point in ring.points)
                    {
                        if (point == null) continue;
                        if (previous != null && Mathf.Abs(point.lon - previous.lon) > 180f)
                        {
                            CreateLine(feature, ringIndex++, segment, ownerColor);
                            segment.Clear();
                        }
                        segment.Add(new Vector3(point.lon * mapScale, point.lat * mapScale, -0.08f));
                        previous = point;
                    }
                    if (segment.Count >= 2)
                        CreateLine(feature, ringIndex++, segment, ownerColor);
                }
                rendered++;
            }

            loaded = true;
            Debug.Log("IMPERION territorial map ready: " + rendered + " provinces with owner colors.");
        }

        private void CreateLine(TerritoryFeature feature, int ringIndex, List<Vector3> points, Color color)
        {
            if (points.Count < 2 || lineMaterial == null) return;
            GameObject lineObject = new GameObject("Territory " + feature.name + " · " + feature.ownerCountry + " · " + ringIndex);
            lineObject.transform.SetParent(lineRoot, false);
            LineRenderer line = lineObject.AddComponent<LineRenderer>();
            line.useWorldSpace = false;
            line.positionCount = points.Count;
            line.SetPositions(points.ToArray());
            line.startWidth = borderWidth;
            line.endWidth = borderWidth;
            line.material = lineMaterial;
            line.startColor = color;
            line.endColor = color;
            line.sortingOrder = 8;
            territoryLines[feature.id + ":" + ringIndex] = lineObject;
        }

        private static Color ColorForOwner(string owner)
        {
            if (string.IsNullOrEmpty(owner)) return Color.gray;
            unchecked
            {
                int hash = 17;
                foreach (char character in owner)
                    hash = hash * 31 + character;
                return OwnerPalette[(hash & 0x7fffffff) % OwnerPalette.Length];
            }
        }

        private void OnDestroy()
        {
            if (lineRoot != null) Destroy(lineRoot.gameObject);
            if (lineMaterial != null) Destroy(lineMaterial);
        }
    }
}
