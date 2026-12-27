using System;
using System.Text;
using System.Threading.Tasks;
using System.Collections;
using System.Net.WebSockets;
using System.Threading;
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
        public event Action<string> WorldSnapshotReceived;
        public event Action<string> ServerUrlChanged;
        [SerializeField, Min(1f)] private float worldPollIntervalSeconds = 5f;
        private Coroutine worldPollingRoutine;
        private CancellationTokenSource webSocketCancellation;
        private SynchronizationContext unityContext;
        private volatile bool webSocketConnected;
        private bool worldSyncStarted;
        private long lastSnapshotUtcTicks;
        [SerializeField, Min(5f)] private float snapshotStaleAfterSeconds = 15f;
        [SerializeField] private string baseUrl = "http://127.0.0.1:8787";

        public string BaseUrl => baseUrl.TrimEnd('/');
        public string SessionToken { get; private set; }
        public string PlayerId { get; private set; }
        public string ClaimedCountryCode { get; private set; }
        public string AccountEmail { get; private set; }
        public bool IsAuthenticated => !string.IsNullOrEmpty(SessionToken);
        public bool IsRealtimeConnected => webSocketConnected;
        public DateTime LastSnapshotReceivedUtc => new DateTime(Interlocked.Read(ref lastSnapshotUtcTicks), DateTimeKind.Utc);
        public bool HasRecentWorldSnapshot => Interlocked.Read(ref lastSnapshotUtcTicks) > 0 && (DateTime.UtcNow - LastSnapshotReceivedUtc).TotalSeconds <= snapshotStaleAfterSeconds;

        private void Awake()
        {
            string savedUrl = PlayerPrefs.GetString("imperion.server.url", string.Empty);
            if (!string.IsNullOrEmpty(savedUrl))
                baseUrl = savedUrl.TrimEnd('/');
        }

        public string ConfigureServerUrl(string candidate)
        {
            string value = (candidate ?? string.Empty).Trim();
            if (string.IsNullOrEmpty(value))
                return "Adresse du serveur manquante.";

            if (!value.Contains("://"))
                value = "http://" + value;

            if (!Uri.TryCreate(value, UriKind.Absolute, out Uri parsed) ||
                (parsed.Scheme != Uri.UriSchemeHttp && parsed.Scheme != Uri.UriSchemeHttps) ||
                string.IsNullOrEmpty(parsed.Host) || !string.IsNullOrEmpty(parsed.Query) ||
                !string.IsNullOrEmpty(parsed.Fragment))
                return "Adresse invalide. Utilisez http://adresse:8787 ou https://serveur.";

            string normalized = parsed.GetLeftPart(UriPartial.Authority).TrimEnd('/') +
                parsed.AbsolutePath.TrimEnd('/');
            if (normalized == BaseUrl)
                return "Ce serveur est déjà configuré.";

            StopWorldPolling();
            ClearStoredSession();
            baseUrl = normalized;
            PlayerPrefs.SetString("imperion.server.url", baseUrl);
            PlayerPrefs.Save();
            ServerUrlChanged?.Invoke(BaseUrl);
            return string.Empty;
        }

        [Serializable]
        private sealed class SessionResponse
        {
            public bool ok;
            public string token;
            public long expiresAt;
            public string playerId;
            public string claimedCountryCode;
            public string email;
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

            SetSession(session.token, playerId, null, null);
            RestartWorldSyncIfStarted();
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

            SetSession(session.token, session.playerId, session.claimedCountryCode, session.email);
            RestartWorldSyncIfStarted();
            return true;
        }

        public async Task<bool> RestoreSessionAsync()
        {
            string savedToken = PlayerPrefs.GetString("imperion.session.token", string.Empty);
            if (string.IsNullOrEmpty(savedToken))
                return false;

            SessionToken = savedToken;
            PlayerId = PlayerPrefs.GetString("imperion.session.player", string.Empty);
            try
            {
                string json = await SendAsync(
                    UnityWebRequest.kHttpVerbGET,
                    "/api/auth/session",
                    null,
                    true);
                SessionResponse session = JsonUtility.FromJson<SessionResponse>(json);
                if (session == null || string.IsNullOrEmpty(session.playerId))
                    throw new InvalidOperationException("Réponse de restauration de session invalide.");

                SetSession(savedToken, session.playerId, session.claimedCountryCode, session.email);
                return true;
            }
            catch (InvalidOperationException exception)
            {
                if (!exception.Message.Contains("(401)"))
                    throw;

                ClearStoredSession();
                return false;
            }
        }

        private void SetSession(string token, string playerId, string countryCode, string email)
        {
            SessionToken = token;
            PlayerId = playerId;
            ClaimedCountryCode = string.IsNullOrEmpty(countryCode) ? null : countryCode;
            AccountEmail = string.IsNullOrEmpty(email) ? null : email;
            PlayerPrefs.SetString("imperion.session.token", token);
            PlayerPrefs.SetString("imperion.session.player", playerId ?? string.Empty);
            PlayerPrefs.SetString("imperion.session.email", AccountEmail ?? string.Empty);
            if (string.IsNullOrEmpty(ClaimedCountryCode))
                PlayerPrefs.DeleteKey("imperion.session.country");
            else
                PlayerPrefs.SetString("imperion.session.country", ClaimedCountryCode);
            PlayerPrefs.Save();
        }

        private void ClearStoredSession()
        {
            SessionToken = null;
            PlayerId = null;
            ClaimedCountryCode = null;
            AccountEmail = null;
            PlayerPrefs.DeleteKey("imperion.session.token");
            PlayerPrefs.DeleteKey("imperion.session.player");
            PlayerPrefs.DeleteKey("imperion.session.country");
            PlayerPrefs.DeleteKey("imperion.session.email");
            PlayerPrefs.Save();
        }

        public async Task RegisterCurrentGuestAsync(string email, string password)
        {
            EnsureSession();
            await SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/auth/register",
                JsonUtility.ToJson(new CredentialsRequest { email = email, password = password }),
                true);
            AccountEmail = email == null ? null : email.Trim();
            PlayerPrefs.SetString("imperion.session.email", AccountEmail ?? string.Empty);
            PlayerPrefs.Save();
        }

        public Task<string> GetWorldAsync()
        {
            return SendAsync(UnityWebRequest.kHttpVerbGET, "/api/world", null, false);
        }

        public Task<string> GetCountriesAsync()
        {
            return SendAsync(UnityWebRequest.kHttpVerbGET, "/api/countries", null, false);
        }

        public Task<string> ProposeCapitulationAsync(string targetCountry)
        {
            EnsureSession();
            return SendAsync(UnityWebRequest.kHttpVerbPOST, "/api/diplomacy",
                JsonUtility.ToJson(new DiplomacyRequest { targetCountry = targetCountry, relation = "capitulation" }), true);
        }

        public Task<string> ProposePeaceAsync(string targetCountry, int reparationsGold, string concessionTerritoryId)
        {
            EnsureSession();
            return SendAsync(UnityWebRequest.kHttpVerbPOST, "/api/diplomacy",
                JsonUtility.ToJson(new DiplomacyRequest { targetCountry = targetCountry, relation = "peace", reparationsGold = reparationsGold, concessionTerritoryId = concessionTerritoryId }), true);
        }

        public Task<string> ResolveDiplomacyAsync(string proposalId, bool accept)
        {
            EnsureSession();
            return SendAsync(UnityWebRequest.kHttpVerbPOST, "/api/diplomacy/resolve",
                JsonUtility.ToJson(new DiplomacyResolutionRequest { proposalId = proposalId, accept = accept }), true);
        }

        public Task<string> CancelWarGoalAsync(string goalId)
        {
            EnsureSession();
            return SendAsync("DELETE", "/api/war-goals/" + Uri.EscapeDataString(goalId), null, true);
        }

        public Task<string> CreateWarGoalAsync(string targetCountry, string goalType, string targetTerritoryId)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/war-goals",
                JsonUtility.ToJson(new WarGoalRequest
                {
                    targetCountry = targetCountry,
                    goalType = goalType,
                    targetTerritoryId = targetTerritoryId
                }),
                true);
        }

        public Task<string> SendUrbanMoveAsync(string battleId, string groupId, string targetNodeId)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/battle/urban-move",
                JsonUtility.ToJson(new UrbanMoveRequest
                {
                    battleId = battleId,
                    groupId = groupId,
                    targetNodeId = targetNodeId
                }),
                true);
        }

        public Task<string> SendBattleCommandAsync(string battleId, string groupId, string action)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/battle-command",
                JsonUtility.ToJson(new BattleCommandRequest { battleId = battleId, groupId = groupId, action = action }),
                true);
        }

        public Task<string> ReinforceBattleAsync(string battleId, string groupId)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/battle-reinforce",
                JsonUtility.ToJson(new BattleReinforceRequest { battleId = battleId, groupId = groupId }),
                true);
        }

        public Task<string> BuildAirWingAsync(string cityId, string aircraftType, int quantity)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/air/build",
                JsonUtility.ToJson(new AirWingBuildRequest
                {
                    cityId = cityId,
                    aircraftType = aircraftType,
                    quantity = quantity
                }),
                true);
        }

        public Task<string> SendAirMissionAsync(string wingId, string mission, string targetType, string targetId)
        {
            return SendAirMissionAsync(wingId, mission, targetType, targetId, 0f, 0f);
        }

        public Task<string> SendAirReconAsync(string wingId, float longitude, float latitude)
        {
            return SendAirMissionAsync(wingId, "recon", "", "", longitude, latitude);
        }

        private Task<string> SendAirMissionAsync(string wingId, string mission, string targetType, string targetId, float x, float y)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/air/mission",
                JsonUtility.ToJson(new AirMissionRequest
                {
                    wingId = wingId,
                    mission = mission,
                    targetType = targetType,
                    targetId = targetId,
                    x = x,
                    y = y
                }),
                true);
        }

        public Task<string> BuildNavalFleetAsync(string cityId, string shipType, int quantity)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/naval/build",
                JsonUtility.ToJson(new NavalFleetBuildRequest
                {
                    cityId = cityId,
                    shipType = shipType,
                    quantity = quantity
                }),
                true);
        }

        public Task<string> InterceptNavalFleetAsync(string attackerFleetId, string defenderFleetId)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/naval/intercept",
                JsonUtility.ToJson(new NavalInterceptRequest
                {
                    attackerFleetId = attackerFleetId,
                    defenderFleetId = defenderFleetId
                }),
                true);
        }

        public Task<string> SendNavalBattleCommandAsync(string battleId, string fleetId, string stance)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/naval/battle-command",
                JsonUtility.ToJson(new NavalBattleCommandRequest
                {
                    battleId = battleId,
                    fleetId = fleetId,
                    stance = stance
                }),
                true);
        }

        public Task<string> CreateMilitaryArmyAsync(string name, string[] divisionIds)
        {
            EnsureSession();
            return SendAsync(UnityWebRequest.kHttpVerbPOST, "/api/army/create", JsonUtility.ToJson(new ArmyCreateRequest { name = name, divisionIds = divisionIds }), true);
        }

        public Task<string> AssignArmyToFrontAsync(string armyId, string enemyCountry, string assignmentType, string territoryId, string posture)
        {
            EnsureSession();
            return SendAsync(UnityWebRequest.kHttpVerbPOST, "/api/front/assign", JsonUtility.ToJson(new FrontAssignmentRequest { armyId = armyId, enemyCountry = enemyCountry, assignmentType = assignmentType, territoryId = territoryId, posture = posture }), true);
        }

        public Task<string> StartArmyOperationAsync(string armyId, string targetTerritoryId)
        {
            EnsureSession();
            return SendAsync(UnityWebRequest.kHttpVerbPOST, "/api/army/operation/start", JsonUtility.ToJson(new ArmyOperationRequest { armyId = armyId, targetTerritoryId = targetTerritoryId }), true);
        }

        public Task<string> OrderMilitaryArmyAsync(string armyId, float x, float y)
        {
            EnsureSession();
            return SendAsync(UnityWebRequest.kHttpVerbPOST, "/api/army/order", JsonUtility.ToJson(new ArmyOrderRequest { armyId = armyId, x = x, y = y }), true);
        }

        public Task<string> AppointArmyGeneralAsync(string armyId, string name, string specialty)
        {
            EnsureSession();
            return SendAsync(UnityWebRequest.kHttpVerbPOST, "/api/army/general/appoint", JsonUtility.ToJson(new ArmyGeneralAppointmentRequest { armyId = armyId, name = name, specialty = specialty }), true);
        }

        public Task<string> AppointDivisionGeneralAsync(string divisionId, string name, string specialty)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/division/general/appoint",
                JsonUtility.ToJson(new DivisionGeneralAppointmentRequest { divisionId = divisionId, name = name, specialty = specialty }),
                true);
        }

        public Task<string> CreateMilitaryDivisionAsync(string name, string[] formationIds)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/division/create",
                JsonUtility.ToJson(new DivisionCreateRequest { name = name, formationIds = formationIds }),
                true);
        }

        public Task<string> AppointGeneralAsync(string formationId, string name, string specialty)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/general/appoint",
                JsonUtility.ToJson(new GeneralAppointmentRequest { formationId = formationId, name = name, specialty = specialty }),
                true);
        }

        public Task<string> OrderMilitaryFormationAsync(string formationId, float x, float y)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/formation/order",
                JsonUtility.ToJson(new FormationOrderRequest { formationId = formationId, x = x, y = y }),
                true);
        }

        public Task<string> CreateMilitaryFormationAsync(string name, string[] groupIds)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/formation/create",
                JsonUtility.ToJson(new FormationCreateRequest { name = name, groupIds = groupIds }),
                true);
        }

        public Task<string> MergeUnitGroupsAsync(string targetGroupId, string sourceGroupId)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/unit-merge",
                JsonUtility.ToJson(new UnitMergeRequest { targetGroupId = targetGroupId, sourceGroupId = sourceGroupId }),
                true);
        }

        public Task<string> SplitUnitGroupAsync(string groupId, int quantity)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/unit-split",
                JsonUtility.ToJson(new UnitSplitRequest { groupId = groupId, quantity = quantity }),
                true);
        }

        public Task<string> SendUnitOrderAsync(string groupId, float x, float y)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/unit-order",
                JsonUtility.ToJson(new UnitOrderRequest { groupId = groupId, x = x, y = y }),
                true);
        }

        private void RestartWorldSyncIfStarted()
        {
            if (!worldSyncStarted)
                return;
            StopWorldPolling();
            StartWorldPolling();
        }

        public void StartWorldPolling()
        {
            if (worldSyncStarted)
                return;

            worldSyncStarted = true;
            unityContext = SynchronizationContext.Current;
            webSocketCancellation = new CancellationTokenSource();
            _ = RunWebSocketSyncAsync(webSocketCancellation.Token);
            worldPollingRoutine = StartCoroutine(PollWorldFallbackRoutine());
        }

        public void StopWorldPolling()
        {
            worldSyncStarted = false;
            webSocketConnected = false;
            if (webSocketCancellation != null)
            {
                webSocketCancellation.Cancel();
                webSocketCancellation.Dispose();
                webSocketCancellation = null;
            }

            if (worldPollingRoutine != null)
            {
                StopCoroutine(worldPollingRoutine);
                worldPollingRoutine = null;
            }
        }

        private async Task RunWebSocketSyncAsync(CancellationToken cancellationToken)
        {
            string socketUrl = baseUrl.TrimEnd('/');
            socketUrl = socketUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase)
                ? "wss://" + socketUrl.Substring(8)
                : "ws://" + socketUrl.Substring(7);
            socketUrl += "/ws/player";
            int retrySeconds = 1;

            while (!cancellationToken.IsCancellationRequested)
            {
                try
                {
                    using (var socket = new ClientWebSocket())
                    {
                        if (string.IsNullOrEmpty(SessionToken))
                            throw new InvalidOperationException("Une session valide est requise pour le flux multijoueur.");
                        socket.Options.SetRequestHeader("Authorization", "Bearer " + SessionToken);
                        await socket.ConnectAsync(new Uri(socketUrl), cancellationToken);
                        webSocketConnected = true;
                        retrySeconds = 1;
                        byte[] buffer = new byte[65536];

                        while (socket.State == WebSocketState.Open && !cancellationToken.IsCancellationRequested)
                        {
                            using (var message = new System.IO.MemoryStream())
                            {
                                WebSocketReceiveResult result;
                                do
                                {
                                    result = await socket.ReceiveAsync(
                                        new ArraySegment<byte>(buffer), cancellationToken);
                                    if (result.MessageType == WebSocketMessageType.Close)
                                        break;
                                    message.Write(buffer, 0, result.Count);
                                }
                                while (!result.EndOfMessage);

                                if (result.MessageType == WebSocketMessageType.Close)
                                    break;

                                string payload = Encoding.UTF8.GetString(message.ToArray());
                                DispatchWorldMessage(payload);
                            }
                        }
                    }
                }
                catch (OperationCanceledException) { break; }
                catch (Exception exception)
                {
                    DispatchWarning("IMPERION WebSocket indisponible, polling de secours actif: " + exception.Message);
                }
                finally
                {
                    webSocketConnected = false;
                }

                try
                {
                    await Task.Delay(TimeSpan.FromSeconds(retrySeconds), cancellationToken);
                }
                catch (OperationCanceledException) { break; }
                retrySeconds = Math.Min(retrySeconds * 2, 15);
            }
        }

        private void DispatchWorldMessage(string message)
        {
            Interlocked.Exchange(ref lastSnapshotUtcTicks, DateTime.UtcNow.Ticks);
            if (unityContext == null)
            {
                WorldSnapshotReceived?.Invoke(message);
                return;
            }

            unityContext.Post(_ => WorldSnapshotReceived?.Invoke(message), null);
        }

        private void DispatchWarning(string message)
        {
            if (unityContext == null)
                return;
            unityContext.Post(_ => Debug.LogWarning(message), null);
        }

        private IEnumerator PollWorldFallbackRoutine()
        {
            while (worldSyncStarted)
            {
                if (!webSocketConnected || !HasRecentWorldSnapshot)
                {
                    using (var request = UnityWebRequest.Get(baseUrl.TrimEnd('/') + "/api/world"))
                    {
                        if (!string.IsNullOrEmpty(SessionToken))
                            request.SetRequestHeader("Authorization", "Bearer " + SessionToken);
                        yield return request.SendWebRequest();
                        if (request.result == UnityWebRequest.Result.Success)
                            DispatchWorldMessage(request.downloadHandler.text);
                        else
                            Debug.LogWarning("IMPERION world polling failed (" + request.responseCode + "): " + request.error);
                    }
                }

                yield return new WaitForSecondsRealtime(worldPollIntervalSeconds);
            }
        }

        public async Task<string> ClaimCountryAsync(string countryCode)
        {
            EnsureSession();
            string response = await SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/claim-country",
                JsonUtility.ToJson(new ClaimCountryRequest { countryCode = countryCode }),
                true);
            ClaimedCountryCode = countryCode == null ? null : countryCode.Trim().ToUpperInvariant();
            if (string.IsNullOrEmpty(ClaimedCountryCode))
                PlayerPrefs.DeleteKey("imperion.session.country");
            else
                PlayerPrefs.SetString("imperion.session.country", ClaimedCountryCode);
            PlayerPrefs.Save();
            return response;
        }

        public Task<string> StartResearchAsync(string techId)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/research",
                JsonUtility.ToJson(new ResearchRequest { techId = techId }),
                true);
        }

        public Task<string> RecruitUnitsAsync(string unitType, int quantity)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/recruit",
                JsonUtility.ToJson(new RecruitmentRequest { unitType = unitType, quantity = quantity }),
                true);
        }

        public Task<string> AssignConstructionWorkersAsync(string groupId, string constructionId)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/construction-workers",
                JsonUtility.ToJson(new ConstructionWorkersRequest { groupId = groupId, constructionId = constructionId, action = "assign" }),
                true);
        }

        public Task<string> StopConstructionWorkersAsync(string groupId)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/construction-workers",
                JsonUtility.ToJson(new ConstructionWorkersRequest { groupId = groupId, action = "stop" }),
                true);
        }

        public Task<string> DispatchMilitaryConvoyAsync(string originCityId, string destinationTerritoryId, int amount, string escortGroupId = null, string cargoType = "food")
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/military-convoy",
                JsonUtility.ToJson(new MilitaryConvoyRequest { originCityId = originCityId, destinationTerritoryId = destinationTerritoryId, amount = amount, escortGroupId = escortGroupId, cargoType = cargoType }),
                true);
        }

        public Task<string> StartConstructionAsync(string buildingType, string territoryId)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/construction",
                JsonUtility.ToJson(new ConstructionRequest { buildingType = buildingType, territoryId = territoryId }),
                true);
        }

        public Task<string> DeployGarrisonAsync(string groupId, string territoryId, int quantity)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/garrison",
                JsonUtility.ToJson(new GarrisonDeployRequest { groupId = groupId, territoryId = territoryId, quantity = quantity }),
                true);
        }

        public Task<string> ReleaseGarrisonAsync(string garrisonId, int quantity)
        {
            EnsureSession();
            return SendAsync(
                UnityWebRequest.kHttpVerbPOST,
                "/api/garrison/release",
                JsonUtility.ToJson(new GarrisonReleaseRequest { garrisonId = garrisonId, quantity = quantity }),
                true);
        }

        public async Task LogoutAsync()
        {
            StopWorldPolling();
            if (IsAuthenticated)
                await SendAsync(UnityWebRequest.kHttpVerbPOST, "/api/auth/logout", "{}", true);

            ClearStoredSession();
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

        private void OnDestroy()
        {
            StopWorldPolling();
        }

        private void EnsureSession()
        {
            if (!IsAuthenticated)
                throw new InvalidOperationException("Connectez-vous avant d'effectuer cette action.");
        }

        [Serializable] private sealed class GuestRequest { public string playerId; }
        [Serializable] private sealed class CredentialsRequest { public string email; public string password; }
        [Serializable] private sealed class ClaimCountryRequest { public string countryCode; }
        [Serializable] private sealed class GarrisonReleaseRequest { public string garrisonId; public int quantity; }
        [Serializable] private sealed class RecruitmentRequest { public string unitType; public int quantity; }
        [Serializable] private sealed class ResearchRequest { public string techId; }
        [Serializable] private sealed class ConstructionRequest { public string buildingType; public string territoryId; }
        [Serializable] private sealed class MilitaryConvoyRequest { public string originCityId; public string destinationTerritoryId; public int amount; public string escortGroupId; public string cargoType; }
        [Serializable] private sealed class ConstructionWorkersRequest { public string groupId; public string constructionId; public string action; }
        [Serializable] private sealed class GarrisonDeployRequest { public string groupId; public string territoryId; public int quantity; }
        [Serializable] private sealed class ArmyCreateRequest { public string name; public string[] divisionIds; }
        [Serializable] private sealed class FrontAssignmentRequest { public string armyId; public string enemyCountry; public string assignmentType; public string territoryId; public string posture; }
        [Serializable] private sealed class ArmyOperationRequest { public string armyId; public string targetTerritoryId; }
        [Serializable] private sealed class ArmyOrderRequest { public string armyId; public float x; public float y; }
        [Serializable] private sealed class ArmyGeneralAppointmentRequest { public string armyId; public string name; public string specialty; }
        [Serializable] private sealed class DivisionGeneralAppointmentRequest { public string divisionId; public string name; public string specialty; }
        [Serializable] private sealed class DivisionCreateRequest { public string name; public string[] formationIds; }
        [Serializable] private sealed class GeneralAppointmentRequest { public string formationId; public string name; public string specialty; }
        [Serializable] private sealed class FormationOrderRequest { public string formationId; public float x; public float y; }
        [Serializable] private sealed class FormationCreateRequest { public string name; public string[] groupIds; }
        [Serializable] private sealed class UnitMergeRequest { public string targetGroupId; public string sourceGroupId; }
        [Serializable] private sealed class UnitSplitRequest { public string groupId; public int quantity; }
        [Serializable] private sealed class UnitOrderRequest { public string groupId; public float x; public float y; }
        [Serializable] private sealed class BattleCommandRequest { public string battleId; public string groupId; public string action; }
        [Serializable] private sealed class UrbanMoveRequest { public string battleId; public string groupId; public string targetNodeId; }
        [Serializable] private sealed class BattleReinforceRequest { public string battleId; public string groupId; }
        [Serializable] private sealed class AirWingBuildRequest { public string cityId; public string aircraftType; public int quantity; }
        [Serializable] private sealed class AirMissionRequest { public string wingId; public string mission; public string targetType; public string targetId; public float x; public float y; }
        [Serializable] private sealed class NavalFleetBuildRequest { public string cityId; public string shipType; public int quantity; }
        [Serializable] private sealed class NavalInterceptRequest { public string attackerFleetId; public string defenderFleetId; }
        [Serializable] private sealed class NavalBattleCommandRequest { public string battleId; public string fleetId; public string stance; }
        [Serializable] private sealed class WarGoalRequest { public string targetCountry; public string goalType; public string targetTerritoryId; }
        [Serializable] private sealed class DiplomacyRequest { public string targetCountry; public string relation; public int reparationsGold; public string concessionTerritoryId; }
        [Serializable] private sealed class DiplomacyResolutionRequest { public string proposalId; public bool accept; }
    }
}
