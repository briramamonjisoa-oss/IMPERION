# IMPERION

**IMPERION** is a persistent online real-time strategy game about building a civilization, developing an economy, commanding armies, and competing for territory across a world based on real countries.

## Core vision
- Readable **2D strategy with dimensional terrain relief**.
- Real country names, real geography, and real territories.
- Players choose an available country; AI governs countries without a human player.
- Multiplayer players share one persistent world.
- The world continues evolving while players are offline. There is no pause button and no player-facing speed selector.
- Direct real-time RTS combat: select units, move, attack, defend, and use terrain tactically.
- Historical progression from Antiquity toward future technologies.

## Persistent online world
The server owns the official world state, validates player actions, advances the simulation, and synchronizes connected players. Persistent storage preserves countries, ownership, resources, buildings, units, research, diplomacy, wars, and events. On reconnect, players load the current state and receive relevant updates from their absence.

## Development status
An early browser prototype exists in `prototype/index.html`. It demonstrates a procedural map, terrain relief, a village, a selectable/movable villager, basic resources, and camera controls. It is **not yet** a persistent online multiplayer game: server simulation, database persistence, accounts, AI world simulation, and real-time synchronization remain to be implemented.

The final engine and deployment stack have not yet been selected.

## Documentation
- [Game design](docs/GAME_DESIGN.md)
- [Development roadmap](docs/ROADMAP.md)
- [Online architecture](docs/ONLINE_ARCHITECTURE.md)
