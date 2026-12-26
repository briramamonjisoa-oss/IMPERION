using System;
using System.Threading.Tasks;
using UnityEngine;

namespace Imperion.Client
{
    /// <summary>Minimal scene-level bootstrap for guest access and the shared world feed.</summary>
    public sealed class ImperionSessionController : MonoBehaviour
    {
        [Header("Server")]
        [SerializeField] private string httpBaseUrl = "http://127.0.0.1:8787";
        [SerializeField] private string websocketUrl = "ws://127.0.0.1:8787/ws";
        [SerializeField] private ImperionWorldSocket worldSocket;

        public event Action<string> StatusChanged;
        public event Action<CountryInfo[]> CountriesLoaded;
        public event Action<WorldSnapshot> WorldUpdated;

        public CountryInfo[] Countries { get; private set; } = Array.Empty<CountryInfo>();
        public WorldSnapshot CurrentWorld { get; private set; }
        public string PlayerToken { get; private set; }

        private ImperionApiClient api;

        private async void Start()
        {
            Application.runInBackground = true;
            try { await InitializeAsync(); }
            catch (Exception exception) { StatusChanged?.Invoke(exception.Message); }
        }

        public async Task InitializeAsync()
        {
            PlayerToken = PlayerPrefs.GetString("imperion.session.token", "");
            api = new ImperionApiClient(httpBaseUrl, PlayerToken);

            if (string.IsNullOrEmpty(PlayerToken))
            {
                var playerId = "guest-" + Guid.NewGuid().ToString();
                var guest = await api.CreateGuestSessionAsync(playerId);
                PlayerToken = guest.token;
                api.BearerToken = PlayerToken;
                PlayerPrefs.SetString("imperion.session.token", PlayerToken);
                PlayerPrefs.SetString("imperion.session.player_id", playerId);
                PlayerPrefs.Save();
            }

            Countries = await api.GetCountriesAsync();
            CountriesLoaded?.Invoke(Countries);
            CurrentWorld = await api.GetWorldAsync();
            WorldUpdated?.Invoke(CurrentWorld);

            if (worldSocket == null) worldSocket = GetComponent<ImperionWorldSocket>();
            if (worldSocket != null)
            {
                worldSocket.MessageReceived += HandleWorldMessage;
                worldSocket.StatusChanged += message => StatusChanged?.Invoke(message);
                worldSocket.Connect(websocketUrl);
            }
            StatusChanged?.Invoke("Connecté au monde IMPERION.");
        }

        public async Task ClaimCountryAsync(string countryCode)
        {
            if (api == null) throw new InvalidOperationException("Initialisez d'abord la session.");
            var result = await api.ClaimCountryAsync(countryCode);
            CurrentWorld = result.snapshot;
            WorldUpdated?.Invoke(CurrentWorld);
            StatusChanged?.Invoke("Pays sélectionné : " + result.country.name + " (" + result.country.code + ").");
        }

        public async Task<MapFeatureCollection> GetMapLayerAsync(string layer)
        {
            if (api == null) throw new InvalidOperationException("Session IMPERION non initialisée.");
            return await api.GetMapGeographyAsync(layer);
        }

        public async Task<ReliefGrid> GetReliefGridAsync(int width = 128, int height = 128)
        {
            if (api == null) throw new InvalidOperationException("Session IMPERION non initialisée.");
            return await api.GetReliefGridAsync(width, height);
        }

        public async Task MoveUnitAsync(string groupId, float x, float y)
        {
            if (api == null) throw new InvalidOperationException("Session IMPERION non initialisée.");
            var result = await api.MoveUnitAsync(groupId, x, y);
            if (result.snapshot != null)
            {
                CurrentWorld = result.snapshot;
                WorldUpdated?.Invoke(CurrentWorld);
            }
            StatusChanged?.Invoke("Ordre de déplacement envoyé à l'armée.");
        }

        public async Task RefreshWorldAsync()
        {
            if (api == null) throw new InvalidOperationException("Session IMPERION non initialisée.");
            CurrentWorld = await api.GetWorldAsync();
            WorldUpdated?.Invoke(CurrentWorld);
        }

        private void HandleWorldMessage(WorldSocketMessage message)
        {
            if (message == null || message.snapshot == null) return;
            CurrentWorld = message.snapshot;
            WorldUpdated?.Invoke(CurrentWorld);
        }

        private void OnDestroy()
        {
            if (worldSocket != null) worldSocket.MessageReceived -= HandleWorldMessage;
        }
    }
}