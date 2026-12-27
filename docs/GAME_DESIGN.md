# IMPERION — Game Design

## 1. Vision
Create a persistent online real-time strategy game in which players govern real-world countries, develop civilizations, manage economies, and compete or cooperate in a shared evolving world. The presentation is primarily 2D, enhanced by visible terrain relief and depth.

## 2. World and countries
- Use real country names and real-world geographic territories as the foundation.
- Preserve real geography and borders as the starting map. Political control may change through diplomacy, conflict, or conquest; the underlying geography remains authentic.
- A player chooses an available country and becomes its leader.
- AI governs countries without a human player.
- Multiplayer players share the same persistent world. The server prevents conflicting country claims.
- Countries may have distinct strategic strengths and weaknesses for game balance; these need not reproduce real-world rankings.

## 3. Persistent online simulation
- No pause control.
- No player-facing speed multiplier or selector.
- The authoritative server advances the world continuously.
- Construction, production, research, movement, diplomacy, and AI activity continue while players are offline.
- Player actions are validated by the server and saved persistently.
- On reconnect, players receive the latest shared state and relevant events from their absence.
- Time-based progress uses stored timestamps and server rules; it never depends on a browser tab staying open.

## 4. Core gameplay loop
1. Manage the starting country and its territory.
2. Develop settlements and infrastructure.
3. Gather, produce, store, and trade resources.
4. Research technologies and advance through historical eras.
5. Train, organize, and command military units.
6. Negotiate, form alliances, trade, defend, or wage war.
7. Expand influence and territory.

## 5. Terrain and map
The world includes plains, grasslands, forests, deserts, coasts, rivers, rocky ground, hills, mountain ranges, cliffs, valleys, and plateaus. Elevation and terrain affect movement, visibility, defense, attack approaches, and building placement.

**Visual rule:** keep the strategic presentation readable in 2D, adding dimensional relief wherever it contributes to the landscape or gameplay. Mountains and cliffs should have a strong sense of height.

## 6. Economy, buildings, and units
The existing foundation includes food, wood, stone, and gold; town centers, houses, farms, storage, barracks, archery ranges, stables, walls, and towers; and villagers, infantry, archers, cavalry, and scouts. These are starting examples, not an exhaustive content list. Economy, materials, buildings, units, and production chains expand across eras.

## 7. Historical progression
Civilization progression follows Antiquity, Middle Ages, Renaissance, Industrial Revolution, Modern Era, Contemporary Era, and Future technologies. A persistent national research queue enforces prerequisites, resource costs, and real-time completion. Completed research grants production bonuses and unlocks advanced units and infrastructure. AI-controlled nations use the same persistent research queue and economic production simulation; the first implemented unlocks include iron siege engines, advanced masonry defenses, fortresses, and oil wells. The technology tree is a first playable progression layer; broader era-specific production chains, AI research behavior, and additional military and civilian unlocks remain planned. Progression is driven by the persistent simulation, not manual speed controls.

## 8. Real-time combat
Combat is a direct-command RTS system: select units or groups; issue movement, attack, defend, and positioning commands; use formations, flanking, and ambushes; and account for terrain, elevation, visibility, and unit characteristics. AI controls enemy tactics. The server validates combat state and resolves authoritative outcomes.

## 9. AI, diplomacy, and strategic war goals
AI countries develop economies, construct buildings, research, move units, negotiate, and respond to threats even while human players are offline. Diplomacy supports relations, agreements, trade, alliances, and conflict. During an active war, a country may set up to three private strategic objectives against its opponent: capture a named enemy-controlled province or eliminate the opponent’s field army. Objective progress is calculated from authoritative territory ownership and surviving field-unit strength. Completion is recorded as a persistent world event and shown only to the country that issued the objective. Objectives do not reveal enemy orders or private intelligence.

## 10. Design principles
- Persistent shared world, not pause-based sessions.
- Server-authoritative outcomes.
- Readable controls and clear feedback.
- Meaningful economic, diplomatic, geographic, and military decisions.
- Real geography as the world foundation.
- Historical progression with room for a future era.
- Modular systems.

## 11. Technical status
The browser prototype remains a visual/gameplay proof of concept. A Node.js/SQLite authoritative server, account sessions, persistent world state, AI simulation, HTTP APIs, and WebSocket world feeds now form the online foundation. A Unity client project is in progress and still requires Unity Editor compilation, scene validation, device testing, and production deployment. The server and Unity client are not yet a release-ready game.
