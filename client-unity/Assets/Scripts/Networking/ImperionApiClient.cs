using System;
using System.Text;
using System.Threading.Tasks;
using UnityEngine;
using UnityEngine.Networking;

namespace Imperion.Client
{
    /// <summary>
    /// First Unity-to-server connection layer.
    /// The server remains authoritative: this client only sends commands and renders responses.
    /// </summary>
    public sealed class ImperionApiClient : MonoBehaviour
    {
        [SerializeField] private string baseUrl = "http://127.0.0.1:8787";

        public string SessionToken { get; private set; }
        public string PlayerId { get; private set; }
        public bool IsAuthenticated => !string.IsNullOrEmpty(SessionToken);

        [Serializable]
        private sealed class SessionResponse
        {
            public bool ok;
            public string token;
            public long expiresAt;
            public string playerId;
        }

        public async Task<bool> CreateGuestSessionAsync()
        {
            string playerId = "guest-" + Guid.NewGuid().ToString();
            string json = await SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/auth/guest",
                JsonUtility.ToJson(new GuestRequest { playerId = playerId }),
                false);

            SessionResponse session = JsonUtility.FromJson<SessionResponse>(json);
            if (session == null || string.IsNullOrEmpty(session.token))
                throw new InvalidOperationException("Le serveur n'a pas retourné de session invité valide.");

            SessionToken = session.token;
            PlayerId = playerId;
            return true;
        }

        public async Task<bool> LoginAsync(string email, string password)
        {
            string json = await SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/auth/login",
                JsonUtility.ToJson(new CredentialsRequest { email = email, password = password }),
                false);

            SessionResponse session = JsonUtility.FromJson<SessionResponse>(json);
            if (session == null || string.IsNullOrEmpty(session.token))
                throw new InvalidOperationException("Réponse de connexion invalide.");

            SessionToken = session.token;
            PlayerId = session.playerId;
            return true;
        }

        public async Task RegisterCurrentGuestAsync(string email, string password)
        {
            EnsureSession();
            await SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/auth/register",
                JsonUtility.ToJson(new CredentialsRequest { email = email, password = password }),
                true);
        }

        public Task<string> GetWorldAsync()
        {
            return SendAsync(UnityWebRequest.kHttpVerbGET, "/api/world", null, false);
        }

        public Task<string> GetCountriesAsync()
        {
            return SendAsync(UnityWebRequest.kHttpVerbGET, "/api/countries", null, false);
        }

        public Task<string> ClaimCountryAsync(string countryCode)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/claim-country",
                JsonUtility.ToJson(new ClaimCountryRequest { countryCode = countryCode }),
                true);
        }

        public async Task LogoutAsync()
        {
            if (IsAuthenticated)
                await SendAsync(UnityWebRequest.kHttpVerbPOST, "/api/auth/logout", "{}", true);

            SessionToken = null;
            PlayerId = null;
        }

        private async Task<string> SendAsync(string method, string path, string body, bool authenticated)
        {
            using (var request = new UnityWebRequest(baseUrl.TrimEnd('/') + path, method))
            {
                request.downloadHandler = new DownloadHandlerBuffer();
                if (body != null)
                {
                    request.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(body));
                    request.SetRequestHeader("Content-Type", "application/json");
                }

                if (authenticated)
                {
                    EnsureSession();
                    request.SetRequestHeader("Authorization", "Bearer " + SessionToken);
                }

                var operation = request.SendWebRequest();
                while (!operation.isDone)
                    await Task.Yield();

                string response = request.downloadHandler == null ? string.Empty : request.downloadHandler.text;
                if (request.result != UnityWebRequest.Result.Success)
                    throw new InvalidOperationException(
                        "IMPERION API (" + request.responseCode + "): " + response);

                return response;
            }
        }

        private void EnsureSession()
        {
            if (!IsAuthenticated)
                throw new InvalidOperationException("Connectez-vous avant d'effectuer cette action.");
        }

        [Serializable] private sealed class GuestRequest { public string playerId; }
        [Serializable] private sealed class CredentialsRequest { public string email; public string password; }
        [Serializable] private sealed class ClaimCountryRequest { public string countryCode; }
    }
}
