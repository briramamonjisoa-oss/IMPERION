# IMPERION — Online Architecture Proposal

## Purpose
Translate the confirmed game design into technical responsibilities. This is a proposal, not a claim that the services have already been built or deployed.

## 1. Required behavior
- One shared persistent world.
- Server-authoritative state and rules.
- No pause button or player-facing speed selector.
- World activity continues while players are disconnected.
- Human players control available real-world countries; AI controls countries without a human leader.
- Clients render the world and send commands; they do not decide authoritative outcomes.

## 2. Components

### Game client
Renders the map, terrain relief, interface, animations, selection, and command input. It requests state and displays server-confirmed results.

### Authoritative world server
Handles authentication checks, country ownership, command validation, simulation scheduling, AI decisions, movement, economy, construction, research, diplomacy, and combat.

### Persistent database
Stores accounts, country assignments, world configuration, territory control, resources, buildings, units, queues, technologies, diplomacy, wars, timestamps, and event history.

### Real-time gateway
Maintains authenticated connections and broadcasts relevant state changes. WebSocket is a suitable candidate, subject to final engine and hosting decisions.

### Background simulation workers
Process world updates and AI activity independently of browser connections. Use bounded jobs rather than requiring one continuous browser-driven loop.

## 3. Authoritative command flow
1. A player signs in and requests access to their country.
2. The server verifies identity and ownership.
3. The client sends a command, such as moving a unit or starting construction.
4. The server validates permissions, costs, prerequisites, and current state.
5. The server records the accepted command and updates authoritative state.
6. The server publishes changes to affected connected players.
7. State and relevant events are persisted.

Never trust client-reported resource totals, combat results, country ownership, or completed construction.

## 4. Persistent time and offline progression
Store timestamps for construction, production, training, research, and unit orders. When a simulation worker runs, calculate elapsed server time since the last processed timestamp, advance due processes, run scheduled AI decisions, persist state and timestamps, and emit relevant events.

Do not replay every animation frame that elapsed while nobody was connected. Use timestamp-based calculations and bounded simulation steps. Protect against extreme downtime, server restarts, duplicate jobs, and overlapping workers.

## 5. Geographic data model
Keep geography separate from political control.

Suggested entities:
- Country: real-world identity and metadata.
- Territory: geographic area or region with stable identifiers and geometry.
- Control: country currently governing a territory.
- PlayerCountry: human player assignment and ownership status.
- Settlement: location and development state.
- MapFeature: terrain, rivers, coasts, elevation, and resource deposits.

This allows political control to change through gameplay without corrupting the underlying geographic map.

## 6. AI simulation
AI countries use the same validated game rules as human countries. Schedule AI decisions at intervals rather than continuously for every country.

Initial priorities: maintain an economy, build essential infrastructure, gather and allocate resources, research technologies, defend territory, and respond to threats and diplomacy. Persist AI actions and expose them through event history.

## 7. Multiplayer consistency
- Enforce one valid human owner per playable country unless a later explicit rule allows shared control.
- Validate commands against current server state.
- Use stable IDs for units, territories, buildings, and events.
- Make commands idempotent where possible to avoid duplicate effects after retries.
- Send only state a player is allowed to see.
- Support reconnect snapshots plus incremental events.
- Resolve authoritative combat on the server.

## 8. Security and reliability
Authenticate every state-changing request; check country permissions; rate-limit commands and connections; validate payloads; keep secrets out of the client and repository; back up the database; log important events; and make simulation jobs safe to retry without duplicating costs or rewards.

## 9. Technology choices still open
The final engine and hosting stack are not selected. Evaluate candidates against 2D rendering with terrain relief, desktop controls and possible mobile support, server-side simulation and AI, persistent database transactions, real-time transport, deployment cost, scalability, and maintainability. Do not lock an engine or provider before client and deployment constraints are decided.

## 10. First online milestone
Build a small test world with a few territories and two authenticated test players. Enforce country assignment, share one resource value and one construction timer, advance construction in a background process while a player is offline, then reconnect and verify both players see the same authoritative result. Expand into full geography, AI countries, warfare, and eras after this milestone works.
