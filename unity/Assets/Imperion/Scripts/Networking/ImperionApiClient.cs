using System;
using System.Text;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.Networking;

namespace Imperion.Client
{
    [Serializable] public sealed class ApiError { public string error; }
    [Serializable] public sealed class GuestSession { public bool ok; public string token; public long expiresAt; }
    [Serializable] public sealed class CountryInfo { public string code; public string name; public bool available; }
    [Serializable] public sealed class CountryList { public CountryInfo[] items; }
    [Serializable] public sealed class ClaimResult { public bool ok; public CountryInfo country; public WorldSnapshot snapshot; }

    /// <summary>HTTP access to the authoritative IMPERION development server.</summary>
    public sealed class ImperionApiClient
    {
        public string BaseUrl { get; private set; }
        public string BearerToken { get; set; }

        public ImperionApiClient(string baseUrl, string bearerToken = null)
        {
            BaseUrl = (baseUrl ?? "").TrimEnd('/');
            BearerToken = bearerToken;
        }

        public async Task<GuestSession> CreateGuestSessionAsync(string playerId)
        {
            return await SendAsync<GuestSession>("POST", "/api/auth/guest",
                JsonUtility.ToJson(new GuestRequest { playerId = playerId }), false);
        }

        public async Task<CountryInfo[]> GetCountriesAsync()
        {
            var json = await SendRawAsync("GET", "/api/countries", null, false);
            var wrapped = "{\"items\":" + json + "}";
            var result = JsonUtility.FromJson<CountryList>(wrapped);
            return result != null && result.items != null ? result.items : Array.Empty<CountryInfo>();
        }

        public async Task<MapFeatureCollection> GetMapGeographyAsync(string layer)
        {
            if (layer != "countries" && layer != "provinces")
                throw new ArgumentException("Couche cartographique invalide.", nameof(layer));
            return await SendAsync<MapFeatureCollection>("GET", "/api/map/geography?layer=" + layer, null, false);
        }

        public async Task<ReliefGrid> GetReliefGridAsync(int width = 128, int height = 128)
        {
            width = Math.Max(8, Math.Min(256, width));
            height = Math.Max(8, Math.Min(256, height));
            return await SendAsync<ReliefGrid>("GET", "/api/map/relief?width=" + width + "&height=" + height, null, false);
        }

        public async Task<WorldSnapshot> GetWorldAsync()
        {
            return await SendAsync<WorldSnapshot>("GET", "/api/world", null, false);
        }

        public async Task<MoveUnitResult> MoveUnitAsync(string groupId, float x, float y)
        {
            return await SendAsync<MoveUnitResult>("POST", "/api/units/move",
                JsonUtility.ToJson(new MoveUnitRequest { groupId = groupId, x = x, y = y }), true);
        }

        public async Task<ClaimResult> ClaimCountryAsync(string countryCode)
        {
            return await SendAsync<ClaimResult>("POST", "/api/claim-country",
                JsonUtility.ToJson(new ClaimRequest { countryCode = countryCode }), true);
        }

        private async Task<T> SendAsync<T>(string method, string path, string body, bool authenticated)
        {
            var json = await SendRawAsync(method, path, body, authenticated);
            var parsed = JsonUtility.FromJson<T>(json);
            if (parsed == null) throw new InvalidOperationException("Réponse serveur IMPERION illisible.");
            return parsed;
        }

        private async Task<string> SendRawAsync(string method, string path, string body, bool authenticated)
        {
            using (var request = new UnityWebRequest(BaseUrl + path, method))
            {
                request.downloadHandler = new DownloadHandlerBuffer();
                if (body != null)
                {
                    request.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(body));
                    request.SetRequestHeader("Content-Type", "application/json");
                }
                if (authenticated && !string.IsNullOrEmpty(BearerToken))
                    request.SetRequestHeader("Authorization", "Bearer " + BearerToken);

                var operation = request.SendWebRequest();
                while (!operation.isDone) await Task.Yield();

                if (request.result != UnityWebRequest.Result.Success)
                {
                    var detail = request.downloadHandler != null ? request.downloadHandler.text : "";
                    try
                    {
                        var error = JsonUtility.FromJson<ApiError>(detail);
                        if (error != null && !string.IsNullOrEmpty(error.error)) detail = error.error;
                    }
                    catch { }
                    throw new InvalidOperationException("Serveur IMPERION (" + request.responseCode + ") : " + detail);
                }
                return request.downloadHandler.text;
            }
        }

        [Serializable] private sealed class GuestRequest { public string playerId; }
        [Serializable] private sealed class ClaimRequest { public string countryCode; }
        [Serializable] private sealed class MoveUnitRequest { public string groupId; public float x, y; }
    }
}