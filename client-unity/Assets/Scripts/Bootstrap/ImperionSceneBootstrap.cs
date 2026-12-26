using UnityEngine;

namespace Imperion.Client
{
    /// <summary>
    /// Creates a minimal playable strategic-map scene when the Unity project starts.
    /// Replace this bootstrap with the full menu/scene flow as the game UI is completed.
    /// </summary>
    public sealed class ImperionSceneBootstrap : MonoBehaviour
    {
        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        private static void CreateBootstrap()
        {
            if (FindObjectOfType<ImperionSceneBootstrap>() != null)
                return;

            GameObject root = new GameObject("IMPERION Runtime Bootstrap");
            DontDestroyOnLoad(root);
            root.AddComponent<ImperionSceneBootstrap>();
        }

        private void Start()
        {
            Application.targetFrameRate = 60;

            Camera mapCamera = Camera.main;
            if (mapCamera == null)
            {
                GameObject cameraObject = new GameObject("Main Camera");
                cameraObject.tag = "MainCamera";
                mapCamera = cameraObject.AddComponent<Camera>();
                cameraObject.AddComponent<AudioListener>();
            }

            // Create the shared API client before overlays so every component resolves the same instance.
            if (mapCamera.GetComponent<ImperionApiClient>() == null)
                mapCamera.gameObject.AddComponent<ImperionApiClient>();

            if (mapCamera.GetComponent<WorldMapRenderer>() == null)
                mapCamera.gameObject.AddComponent<WorldMapRenderer>();

            if (mapCamera.GetComponent<WorldSnapshotOverlay>() == null)
                mapCamera.gameObject.AddComponent<WorldSnapshotOverlay>();

            if (mapCamera.GetComponent<WorldCityOverlay>() == null)
                mapCamera.gameObject.AddComponent<WorldCityOverlay>();

            if (mapCamera.GetComponent<WorldTerritoryOverlay>() == null)
                mapCamera.gameObject.AddComponent<WorldTerritoryOverlay>();

            Debug.Log("IMPERION strategic map scene initialized. Start the Node.js server before loading country outlines.");
        }
    }
}
