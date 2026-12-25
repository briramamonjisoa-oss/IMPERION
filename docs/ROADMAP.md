# IMPERION — Development Roadmap

Persistent online play is a core requirement, not a late optional multiplayer feature. Build the authoritative online foundation before expanding into large amounts of content.

## Phase 0 — Confirmed vision
- [x] Create the private GitHub repository.
- [x] Establish 2D strategy with dimensional terrain relief.
- [x] Choose real countries and territories as the world-map foundation.
- [x] Establish player-controlled countries and AI-controlled countries.
- [x] Establish persistent online multiplayer as a core requirement.
- [x] Reject pause and player-facing speed controls.
- [x] Define direct real-time RTS combat.
- [x] Define historical progression from Antiquity to future technologies.
- [ ] Select the final engine and client platform.
- [ ] Select hosting, database, and networking technologies.

## Phase 1 — World prototype
- [x] Create an early browser prototype with a procedural map.
- [x] Add basic terrain types and visible relief.
- [x] Add a village, resource counters, and a selectable/movable villager.
- [ ] Define geographic data for countries, territories, regions, and borders.
- [ ] Import and validate a real-world map dataset.
- [ ] Define map scale, coordinate system, and camera behavior.
- [ ] Prototype terrain-aware pathfinding.

## Phase 2 — Online foundation
- [ ] Create the authoritative game server.
- [ ] Add secure player accounts and authentication.
- [ ] Define country selection, ownership, and claim-conflict rules.
- [ ] Create persistent storage for world state.
- [ ] Implement server-side world time and simulation ticks.
- [ ] Implement timestamp-based offline progression.
- [ ] Add real-time synchronization for connected clients.
- [ ] Add reconnect handling and event history.
- [ ] Validate all important player actions on the server.

## Phase 3 — First complete gameplay loop
- [ ] Implement country and territory state.
- [ ] Implement initial resource economy and storage.
- [ ] Implement worker orders, gathering, and construction.
- [ ] Implement buildings and training queues.
- [ ] Implement unit movement and pathfinding.
- [ ] Implement direct-command combat.
- [ ] Implement a first AI country for development and defense.

## Phase 4 — Persistent world simulation
- [ ] Make AI countries develop and act continuously.
- [ ] Add production, construction, and research progression.
- [ ] Add diplomacy, trade, alliances, and war.
- [ ] Add territory control and conquest rules.
- [ ] Add visibility, reconnaissance, and terrain advantages.
- [ ] Make offline progress bounded and safe after long absences.
- [ ] Add monitoring, backups, and recovery procedures.

## Phase 5 — Historical eras and content
- [ ] Implement Antiquity and its initial content.
- [ ] Add the Middle Ages and later eras in sequence.
- [ ] Add era-specific buildings, units, resources, technologies, and infrastructure.
- [ ] Balance country characteristics and progression.
- [ ] Add sound, music, interface polish, and onboarding.

## Phase 6 — Testing and release
- [ ] Test simultaneous players and country ownership conflicts.
- [ ] Test reconnects and long offline periods.
- [ ] Test AI behavior and server performance at increasing scale.
- [ ] Test combat synchronization and anti-cheat validation.
- [ ] Prepare deployment, backups, monitoring, and release packaging.

## Development rule
Build in small testable increments. The browser prototype is not the online game; do not describe the world as persistent or multiplayer until server authority, persistence, and synchronization are implemented and tested.
