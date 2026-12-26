using System;
using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using UnityEngine;

namespace Imperion.Client
{
    /// <summary>
    /// Read-only live world feed. All received messages are dispatched on Unity's main thread.
    /// The server currently broadcasts a world snapshot every five seconds.
    /// </summary>
    public sealed class ImperionWorldSocket : MonoBehaviour
    {
        public event Action<WorldSocketMessage> MessageReceived;
        public event Action<string> StatusChanged;

        private readonly ConcurrentQueue<string> incoming = new ConcurrentQueue<string>();
        private readonly ConcurrentQueue<string> receivedMessages = new ConcurrentQueue<string>();
        private ClientWebSocket socket;
        private CancellationTokenSource lifetime;
        private string socketUrl;
        private bool started;

        public void Connect(string url)
        {
            if (started) return;
            socketUrl = url;
            started = true;
            lifetime = new CancellationTokenSource();
            _ = RunConnectionLoopAsync(lifetime.Token);
        }

        private async Task RunConnectionLoopAsync(CancellationToken token)
        {
            while (!token.IsCancellationRequested)
            {
                try
                {
                    socket = new ClientWebSocket();
                    await socket.ConnectAsync(new Uri(socketUrl), token);
                    incoming.Enqueue("{\"type\":\"client.status\",\"status\":\"connected\"}");
                    await ReceiveLoopAsync(socket, token);
                }
                catch (OperationCanceledException) { break; }
                catch (Exception exception)
                {
                    incoming.Enqueue("{\"type\":\"client.error\",\"status\":\"" +
                        Escape(exception.Message) + "\"}");
                }
                finally
                {
                    if (socket != null)
                    {
                        socket.Dispose();
                        socket = null;
                    }
                }

                if (!token.IsCancellationRequested)
                {
                    incoming.Enqueue("{\"type\":\"client.status\",\"status\":\"reconnecting\"}");
                    try { await Task.Delay(TimeSpan.FromSeconds(3), token); }
                    catch (OperationCanceledException) { break; }
                }
            }
        }

        private static async Task ReceiveLoopAsync(ClientWebSocket client, CancellationToken token)
        {
            var buffer = new byte[32 * 1024];
            while (client.State == WebSocketState.Open && !token.IsCancellationRequested)
            {
                var builder = new StringBuilder();
                WebSocketReceiveResult result;
                do
                {
                    result = await client.ReceiveAsync(new ArraySegment<byte>(buffer), token);
                    if (result.MessageType == WebSocketMessageType.Close) return;
                    if (result.MessageType != WebSocketMessageType.Text)
                        throw new InvalidOperationException("Message WebSocket non textuel.");
                    builder.Append(Encoding.UTF8.GetString(buffer, 0, result.Count));
                    if (builder.Length > 2 * 1024 * 1024)
                        throw new InvalidOperationException("Instantané du monde trop volumineux.");
                } while (!result.EndOfMessage);

                // Enqueue on the background thread; Unity objects are touched only in Update().
                receivedMessages.Enqueue(builder.ToString());
            }
        }

        private void Update()
        {
            while (incoming.TryDequeue(out var statusJson))
            {
                try
                {
                    var status = JsonUtility.FromJson<SocketStatus>(statusJson);
                    if (status != null && status.type == "client.status")
                        StatusChanged?.Invoke(status.status);
                    else if (status != null && status.type == "client.error")
                        StatusChanged?.Invoke("Erreur réseau : " + status.status);
                }
                catch { }
            }

            while (receivedMessages.TryDequeue(out var json))
            {
                try { MessageReceived?.Invoke(JsonUtility.FromJson<WorldSocketMessage>(json)); }
                catch (Exception exception) { StatusChanged?.Invoke("Message monde invalide : " + exception.Message); }
            }
        }

        public async Task SendPingAsync()
        {
            if (socket == null || socket.State != WebSocketState.Open) return;
            var bytes = Encoding.UTF8.GetBytes("{\"type\":\"ping\"}");
            await socket.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, lifetime.Token);
        }

        private static string Escape(string value)
        {
            return (value ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"")
                .Replace("\r", " ").Replace("\n", " ");
        }

        private async void OnDestroy()
        {
            if (lifetime != null)
            {
                lifetime.Cancel();
                if (socket != null && socket.State == WebSocketState.Open)
                {
                    try { await socket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Client closed", CancellationToken.None); }
                    catch { }
                }
                lifetime.Dispose();
                lifetime = null;
            }
            started = false;
        }

        [Serializable] private sealed class SocketStatus
        {
            public string type;
            public string status;
        }
    }
}