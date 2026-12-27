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
- [x] Select Unity 2022.3 LTS as the PC-first final game client; the browser prototype remains a reference build.
- [x] Establish the server foundation: Node.js, SQLite persistence, HTTP command API, and authenticated WebSocket snapshots (production hosting/provider and operations remain TODO).

## Phase 1 — World prototype
- [x] Create an early browser prototype with a procedural map.
- [x] Add basic terrain types and visible relief.
- [x] Add a village, resource counters, and a selectable/movable villager.
- [x] Define the real-world country/province geography using the protected, validated repository datasets.
- [x] Import and validate the protected Natural Earth country, administrative-region, and populated-place datasets.
- [x] Define the equirectangular longitude/latitude map scale and orthographic strategic camera controls.
- [x] Prototype server-side A* land routing against the coastline mask with provisional rough-terrain movement costs; verified elevation and river integration remain TODO.

## Phase 2 — Online foundation
- [x] Create the authoritative Node.js game server (local prototype; production hosting remains TODO).
- [x] Add guest sessions, email/password registration, login, logout, hashed passwords, and expiring bearer sessions (production hardening remains TODO).
- [x] Define country ownership and prevent duplicate country claims.
- [x] Persist world state in SQLite (production database operations remain TODO).
- [x] Implement server-side timestamp-based world simulation.
- [x] Add real-time WebSocket world snapshots (read-only client channel).
- [x] Add server-authoritative reconnaissance and fog of war: scouts detect enemy land units farther than infantry, warships detect nearby fleets, player snapshots filter enemy forces and battle details by sensor range, and unauthenticated spectator feeds omit all military and economic state.
- [x] Keep enemy movement orders, naval routes, convoy manifests, and diplomacy records hidden even when nearby enemy units or fleets are detected; reconnaissance reveals contact and position without exposing the opponent's commands or private logistics.
- [x] Add reconnect handling and persistent world event catch-up.
- [x] Add an in-game configurable multiplayer server address, persist it per device, and route map, city, province, HTTP, and authenticated WebSocket traffic through the same endpoint; retain local-development defaults.
- [x] Validate ownership for core player actions on the server.
- [ ] Harden authentication for production, including email verification, password recovery, distributed rate limiting, and origin/CSRF controls.
- [ ] Validate long offline periods and bounded catch-up performance.

## Phase 3 — First complete gameplay loop
- [x] Include port coordinates as the first and last waypoint in sea routes so fleet markers travel from and to the port instead of jumping between port and ocean-grid nodes.
- [x] Add country and province control records (prototype scope; full ownership rules remain).
- [x] Add initial resource economy and storage (basic rates only).
- [x] Add persistent villager gathering orders for food, wood, and stone in controlled provinces (server-side timed production).
- [x] Assign villager groups to active construction sites; assigned workers accelerate server-side construction progress.
- [x] Display active construction sites and animated assigned-builder markers on the world map; add prototype controls to assign and stop builder groups.
- [x] Render staged construction visuals (site, scaffold, walls, roof) with a live progress ring and show completed buildings on the world map.
- [x] Animate visible world units with type-specific silhouettes, walking cycles, group-size indicators, movement halos, and battle markers.
- [x] Add tactical formation overlays for nearby armies: infantry front, cavalry flanks, archers rear, and siege support, without falsifying authoritative unit coordinates.
- [x] Add coordinated formation orders from a clicked world-map destination, with line, defensive, and wedge layouts issued through the authoritative unit-movement endpoint.
- [x] Add server-authoritative combat morale, archer/siege engagement ranges, cavalry movement-charge bonus, morale-aware combat power, and automatic retreat orders to the nearest controlled province at critical morale.
- [x] Add animated world-map battle scenes with clash effects, archer projectiles, cavalry charge streaks, and a live active-battle counter.
- [x] Add a close-up battlefield inset with animated individual soldier sprites, infantry weapons and shields, cavalry silhouettes, archer bows and flying arrows, troop counts, and morale.
- [x] Add selectable active battles, battlefield zoom controls, and direct player-issued movement orders for selected friendly military groups from the world map.
- [x] Add server-validated battle stances for attack, defend, hold position, and retreat to the nearest controlled province; apply stance modifiers during authoritative combat rounds.
- [x] Add unit-specific special battle commands: cavalry charge, archer volley, infantry shield brace, and siege bombardment, validated by the server and reflected in combat-round power.
- [x] Apply persistent fortification durability damage during battles, with stronger siege-unit and bombardment damage; publish structure damage/destruction events and show cracks, wear, and ruins on the world map.
- [x] Add additional city-defense structures (fortified gatehouse, curtain wall, bastion) with server-side defense/tower values and visible defensive perimeter markers on the world map.
- [x] Add building queues, basic buildings, and unit recruitment queues.
- [x] Add server-side unit movement orders.
- [x] Add first-pass A* land routing against the real-world coastline mask; army movement follows stored waypoints and pays a provisional rough-terrain movement cost.
- [x] Select global elevation and hydrography sources and document the preprocessing/runtime architecture (Copernicus DEM GLO-90 + HydroSHEDS; see docs/GEOGRAPHY_DATA.md).
- [x] Add an offline Copernicus GLO-90 pilot-grid preprocessing tool and document the Mont Blanc test workflow (source tile still needs to be obtained and processed).
- [x] Add a standalone Node.js elevation-grid validator and bilinear sampler with synthetic fixture tests (not yet connected to live routing).
- [x] Add optional server integration for a validated elevation grid; elevation-based slope costs are used only when explicitly configured.
- [ ] Import and validate the first real elevation grid; add real river barriers, ford/bridge rules, and terrain-aware tactical modifiers.
- [x] Add basic persistent combat rounds, garrisons, fortifications, and province capture (tactical RTS combat remains TODO).
- [x] Add AI country economic development, housing expansion, and personality-based army recruitment.
- [x] Let AI evaluate player diplomacy proposals using its personality and shared-enemy context.
- [x] Let AI prioritize city fortifications during war.
- [x] Add autonomous AI land offensives, target selection, tactical retreats, frontier reinforcement, capital defense, regrouping, and coordinated target assignment, and province target scoring based on garrisons and fortifications.
- [x] Add authenticated strategic war objectives: capture an enemy-controlled province or eliminate the enemy's field army; calculate objective progress from authoritative territory and unit state, record victory events, expose each country's objectives only to that country's command interface, and allow the issuing country to cancel active objectives.
- [x] Add negotiated peace proposals between player countries and AI governments, AI acceptance based on military balance/personality, 24-hour ceasefire treaties, expiry handling, and server-side prevention of renewed war while a treaty remains active; expose proposals and treaty status in Unity.
- [x] Add negotiated war reparations to peace treaties: validate gold demands, transfer gold atomically only on acceptance, reject unaffordable terms, and display reparations in the Unity diplomacy panel.
- [x] Add negotiated territorial concessions to peace treaties: validate ownership at proposal and acceptance, transfer province/city/building control atomically, reduce local prosperity and fortification durability, disband the former owner's garrison, and record a territorial cession event.
- [x] Add negotiated country capitulation: require an active war, let the defeated country propose surrender, allow the human opponent to accept or reject, let AI governments evaluate military/territorial defeat, transfer all provinces except the defeated capital, disband armies/garrisons/fleets and cancel active military operations, then impose a 24-hour protectorate with military recruitment and new war declarations suspended.
- [ ] Expand tactical battlefield decisions and additional strategic war goals.
- [x] Add city founding from a provincial town center, population growth, prosperity, and urban tiers (city visuals and complete urban economy remain TODO).
- [x] Add intercity road construction with distance-based resource costs and completion timers.
- [x] Add basic commercial income and prosperity bonuses for connected cities.
- [x] Add persistent caravan shipments with server-side arrival times and cargo delivery.
- [x] Allow shipments to other countries under an alliance or non-aggression pact.
- [x] Let AI nations evaluate and settle incoming trade offers automatically.
- [x] Add port and shipyard construction as territorial infrastructure.
- [x] Add persistent ship cargo shipments with sea travel times and destination-port validation.
- [ ] Add verified coastal placement and navigable sea lanes.
- [x] Add basic ship fleets (merchant ships and warships) built at a shipyard.
- [x] Add optional warship escorts for maritime cargo shipments.
- [x] Add persistent AI pirate encounters with three server-resolved combat rounds.
- [x] Let warship escorts fight pirates and protect convoy cargo, with possible escort losses.
- [x] Add persistent fleet movement orders between operational ports.
- [x] Add server-resolved naval battle rounds between warship fleets in the same port.
- [x] Add four server-validated naval battle doctrines (aggressive, balanced, defensive, evasive) and apply their attack/defense modifiers to each battle round.
- [x] Expand shipyards with research-gated frigates, destroyers, submarines, and aircraft carriers; add server-authoritative fleet construction, vessel-specific costs, movement speeds and combat power, plus AI shipyard production and patrol/interception support.
- [x] Record naval battle outcomes, emit winner/draw events, and clear obsolete doctrine orders when a battle resolves.
- [x] Add an aviation technology branch, buildable airbases, research-gated fighter/bomber/helicopter/jet/strategic bomber/drone wings, fuel and range constraints, server-resolved strikes and interceptions, and AI airbase/air wing production with air strikes.
- [x] Resolve player and AI aerial reconnaissance missions into temporary country-private intelligence reports for nearby enemy armies and fleets; expose coordinate-based recon commands in the Unity API.
- [x] Add server-computed live positions and visible moving fleet markers on the world map.
- [x] Add player-to-player open-water interception within a limited engagement range.
- [x] Add coarse ocean-grid sea-lane routing around mapped land cells.
- [x] Persist route waypoints and display the selected player's route on the world map.
- [x] Refine the ocean grid to 2.5° cells and keep stored waypoints on water cells.
- [ ] Add precise port-to-coast connectors, narrow-strait handling, and island-scale routing.
- [ ] Add verified coastal navigation, autonomous pirate patrol fleets, and advanced naval AI.
- [ ] Add terrain-aware road routing, bridges, and advanced land logistics.

## Phase 4 — Persistent world simulation
- [x] Make AI countries develop their economies, recruit armies, expand housing, and build naval infrastructure.
- [x] Add AI wartime recruitment, city fortification, diplomatic decisions, and naval patrol behavior.
- [x] Add autonomous AI land offensives, tactical retreats, frontier reinforcement, capital defense, regrouping, coordinated target assignment, and weakly defended province prioritization.
- [ ] Expand strategic war goals and tactical combat decisions.
- [x] Add persistent national technology research with seven historical eras, prerequisites, resource costs, timed completion, private country progress, production bonuses, autonomous AI research, shared AI/player economic production, and server-enforced unlocks for siege engines, stone defenses, fortresses, and oil wells.
- [x] Add eight research-gated era production buildings from mechanical workshops and printing houses through factories, steelworks, power plants, data centers, and advanced-materials plants; expose them in Unity, apply their resource output to player and AI economies, and let AI countries construct them according to their research and personality.
- [x] Add research-gated medieval knights and trebuchets, industrial musket infantry, and motorized tanks; integrate their costs, recruitment times, combat strength, siege/battle orders, AI army selection, and Unity recruitment controls.
- [x] Add research-gated field artillery through industrial chemistry, with dedicated production costs and combat strength, bombard orders, AI wartime recruitment, and Unity controls.
- [x] Give military AI a wartime bias toward iron and siege research, while industrial AI prioritizes masonry and infrastructure; keep balanced AI on the historical default path.
- [ ] Expand production chains and era-specific buildings, units, and infrastructure; deepen AI technology priorities and strategic specialization.
- [x] Add player-to-player diplomacy proposals and acceptance/rejection.
- [x] Add AI diplomatic acceptance/rejection rules.
- [x] Add trade offers, escrow, acceptance/rejection, and AI trade decisions.
- [x] Add alliances, non-aggression pacts, and war declarations (AI behavior remains basic).
- [x] Add initial territory control and province conquest rules (needs balancing and broader tests).
- [x] Add server-authoritative reconnaissance filtering for the authenticated Unity client: friendly units and fleets remain visible, enemy forces are revealed only within unit/fleet vision ranges, and private economy, recruitment, garrison, and tactical data are filtered to the player's country or currently visible battles.
- [x] Apply high-ground combat modifiers when a verified elevation grid is configured: an elevation difference of at least 80 metres gives the higher force a 15% combat-power bonus and 10% casualty reduction. Missing elevation data leaves combat neutral rather than inventing terrain.
- [x] Persist player-specific intelligence contact reports for detected enemy armies and fleets; refresh last-known positions while observed, expire reports after 30 minutes without renewed contact, and expose reports only to their owning country in the Unity command panel.
- [ ] Expand reconnaissance with line-of-sight/obstruction rules and verified land-cover/forest data.
- [ ] Expand terrain combat with verified elevation coverage, slopes, forests, rivers, bridges, and defensive positions.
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
- [x] Add automated API integration tests for authenticated urban movement, route validation, battle-command ownership, and unit-specific tactical abilities; add capitulation and protectorate restriction coverage.\n- [x] Add server-authoritative army splitting with troop-count validation, inherited morale and restrictions for armies in battle, movement, worker duty, or convoy escort; expose the command in Unity.
- [x] Add server-authoritative regrouping for nearby same-type armies, weighted morale and position consolidation, assignment/battle/convoy restrictions, and Unity nearby-army merge controls.
- [x] Add persistent named military corps with 2–12 nearby groups, infantry/armored/mechanized/mixed classification, ownership and idle-state validation, owner-only snapshot visibility, and Unity creation controls.
- [x] Allow a player to issue one corps-level movement order; validate every member's ownership, mission state and land route, then persist synchronized individual routes atomically and expose the command through Unity map right-click.
- [x] Add persistent named generals to corps, four selectable specialties, owner-only roster visibility, battle-derived experience, level/command-rating progression, and bounded assault/defense combat bonuses with Unity appointment controls.
- [x] Add persistent divisions grouping 2–6 nearby corps, with same-country ownership, readiness and mission validation, owner-only snapshot visibility, division statistics, and Unity division creation controls.
- [x] Add persistent division generals with four specialties, owner-only roster visibility, battle experience and promotion, and leadership combat bonuses inherited by subordinate corps.
- [x] Add persistent armies grouping 2–4 nearby divisions, army commanders with experience progression, owner-only army rosters, inherited leadership combat bonuses, and coordinated server-validated movement orders exposed in Unity.
- [ ] Run a true multi-client Unity Editor session to validate live combat synchronization, reconnection, and end-to-end anti-cheat behavior.
- [x] Add Unity multiplayer connection diagnostics, last authoritative snapshot timestamps, and automatic HTTP polling fallback when the authenticated WebSocket disconnects or stops delivering fresh snapshots.
- [ ] Prepare deployment, backups, monitoring, and release packaging.

## Development rule
Build in small testable increments. The browser prototype is not the online game; do not describe the world as persistent or multiplayer until server authority, persistence, and synchronization are implemented and tested.

- [x] Give AI countries autonomous city, port, shipyard, and warship development.
- [x] Add autonomous AI naval patrol interception against enemy warships sailing within defensive range during an active war.
- [x] Add autonomous AI warship patrol routes between operational ports in their own territory.
- [x] Add automatic assignment of an available warship from the departure port to protect a merchant shipment.
- [x] Score enemy warship presence near friendly ports and prioritize threatened ports for AI patrol routing.
- [x] Add coordinated AI naval patrol formations from the same port (shared target and synchronized departure).


## Recent AI and online milestones

- [x] Connecter le client Unity au flux WebSocket partagé du monde, avec reconnexion progressive et polling HTTP de secours ; les commandes restent validées par les routes HTTP autoritaires. La compilation et le test en éditeur Unity restent à effectuer.
- [x] Séparer le flux temps réel du client Unity du flux historique du prototype navigateur : `/ws/player` exige une session Bearer valide, tandis que `/ws` reste temporairement compatible avec le prototype. Le client Unity attend son authentification avant de s'abonner et renouvelle sa connexion après un changement de session ; les commandes restent côté HTTP avec validation serveur.
- [x] Restaurer les sessions Unity persistées : validation serveur du jeton, récupération du joueur et du pays contrôlé, réutilisation de la session au redémarrage et création d'un invité uniquement si aucune session valide n'existe. Le jeton est conservé localement via PlayerPrefs pour ce prototype ; un stockage sécurisé système (Keychain/Keystore) reste requis avant une diffusion publique.
- [x] Fermer immédiatement les connexions WebSocket authentifiées lors de la révocation d'une session ; les sockets joueurs sont associés à leur identifiant de compte et reçoivent une fermeture dédiée à la déconnexion.
- [x] Revalider les sessions des clients Unity authentifiés pendant chaque diffusion WebSocket ; un jeton expiré ou révoqué ferme le flux même si le client est resté connecté sans nouvelle requête HTTP.
- [x] Ajouter les commandes de compte dans l'interface Unity : lier une session invitée à un compte, se connecter à un compte existant, restaurer le pays du joueur et se déconnecter ; une entrée invité reste disponible.
- [x] Increase AI army targets during active wars and select unit types according to country personality.
- [x] Build city fortifications during wartime and expand housing near population capacity.
- [x] Evaluate diplomatic proposals to AI-controlled countries and record their decisions in the world event history.
- [x] Add authenticated account sessions and persistent event catch-up to the prototype server.

- [x] Coordinate AI armies so separate groups distribute pressure across distinct enemy targets.
- [x] Prioritize AI campaign targets by province strategic value (cities, population, prosperity, and major industrial, research, energy, aviation, naval, and oil infrastructure), while retaining distance, garrison, fortification, and capital scoring.
- [x] Automatically secure AI-conquered provinces with a capped occupation garrison drawn from surviving field forces, preserving a mobile reserve and recording the occupation event.
- [x] Add persistent land-army food supply: consume national food based on troop strength and elapsed time, ration shortages, reduce morale when unsupplied, restore morale when supplied, and slow marches as morale falls.
- [x] Add buildable military supply depots that reduce national army food demand by 10% each, capped at 30%, with construction costs, server-side accounting, and a Unity province control.
- [x] Add forward military bases as buildable defensive logistics structures with dedicated construction costs, 30 defense points, one tower-damage point per battle round, and Unity province controls.
- [x] Resolve captured-city occupation with population displacement, prosperity damage, explicit city-capture events, and a national happiness penalty when the defender's founding capital falls.
- [x] Identify each country's founding capital in world snapshots and mark it clearly in the Unity province information panel.
- [x] Track prolonged city occupation unrest, let local garrisons stabilize occupied populations, reduce city growth under unrest, display unrest in Unity, and grant defending capitals a 15% combat bonus.
- [x] Add resistance uprisings at critical occupation unrest, apply garrison casualties, suppress revolts with sufficient troops, and allow undefended occupied provinces to be reconquered by their former owner with city and building ownership restored.
- [x] Track autonomy demands in occupied cities, grant autonomous-region status at critical unrest while retaining national sovereignty, record political transition events, and display autonomy status in Unity.
- [x] Add authenticated food convoys from owned cities to controlled provinces, persistent forward food stocks, automatic stock consumption by army supply, wartime interception by enemy field groups, and Unity province dispatch controls.
- [x] Allow a nearby owned land unit group to escort a military food convoy, move with its route, prevent weaker enemy groups from intercepting it, and keep the escort unavailable for other orders until the convoy resolves.
- [x] Render active military convoys as moving map markers in the Unity client using authoritative dispatch and arrival timestamps.

- [x] Add persistent city-assault orders: infantry can prepare ladder assaults and siege groups can work to breach the weakest available gate or wall; progress is server-authoritative, saved in SQLite, and emits siege events.

- [x] Add a persistent urban-entry phase after completed ladder or breach assaults. The server advances crossing progress during battle rounds, records city-entry events, exposes the phase in snapshots, and applies a modest attacker combat modifier once inside the city; the battle inset switches to an urban visual scene. This is a strategic phase representation, not yet individual pathfinding or street-by-street soldier movement.

- [x] Add a first tactical urban-scene prototype in the battle inset: a readable street grid, building blocks, central square, and animated attacker/defender squads advancing along the main street. The layout is a gameplay visualization and is not claimed to reproduce a real city's street plan; persistent individual soldier pathfinding and destructible urban buildings remain future work.

- [x] Add the first server-authoritative urban street movement layer: persist each battle squad's street intersection, validate movement orders against the authenticated player's active city battle, calculate routes with A*, and advance one street segment per four seconds in the world tick. The five-by-five intersection grid is an abstract gameplay arena, not a real-world street map. Urban melee resolution at occupied/adjacent intersections and client-side click controls remain future work.
- [x] Add client controls for urban squad movement: render authoritative squad intersection markers in the tactical city inset, select a friendly squad, and click a street intersection to submit a validated server movement order. The Unity command panel now also parses authenticated city-entry, squad-position, and district-control snapshots and offers a five-by-five street-order grid for the selected engaged squad. The inset remains a schematic arena; the Unity Editor compile/runtime check is still pending.

- [x] Add the first server-side street-contact combat rule: groups on the same or adjacent schematic intersections engage; separated groups have reduced direct casualty effectiveness, while archers retain a limited ranged contribution. The existing battle-round transaction remains the single casualty resolver, avoiding a second damage pass. Contact rounds emit battle.urban_clash; this is an initial proximity model, not yet line-of-sight, cover, district control, or building-to-building combat.
- [x] Apply unit-specific urban contact modifiers: infantry is stronger in close street engagements, cavalry and siege units are constrained by streets, and archers retain reduced ranged effectiveness. Battles outside cities keep their normal combat factors.

- [x] Add persistent four-sector control in the schematic urban arena. Occupation advances by battle rounds, opposing presence contests a sector, empty sectors lose claim progress, and completed captures emit battle.urban_district_captured. District overlays are displayed in the tactical inset; these sectors are gameplay zones, not real city districts.


- [x] Connect the abstract urban battle inset to actual territory buildings: the server snapshot exposes buildings from the active battle territory during city entry, including owner, type, level, and durability. The tactical inset marks those existing structures and shows remaining durability or ruin state; this is a schematic overlay and does not invent independent city buildings or claim a real street layout. Destruction remains driven by the existing siege/building durability simulation.


- [x] Add authenticated urban building interaction: select a structure in the tactical inset to inspect its owner, type, level, and durability; an engaged friendly group can issue an attack against an enemy building (server applies unit-type-scaled durability damage) or register a defend order for a friendly building. Orders are validated against the active battle, city-entry phase, player's country, engaged group, and battle territory. The current defend action is recorded as an order/event; defensive combat bonuses are a later balancing step.
- [x] Make urban building defense orders mechanically effective: a defending battle group assigned to protect at least one intact friendly defender building increases defender combat power by 25%; guarded buildings take 50% less direct urban-order damage and 30% less siege wear. The defending group is the existing engaged battle group (not a separate recruitable garrison); bonuses require a valid persisted defend order and an intact building.
- [x] Add deployable urban building garrisons: defenders can transfer existing province garrison troops into an intact friendly building during the active city-entry phase. Building garrisons contribute unit-type combat power to the city's defense and can suffer casualties during battle rounds; the troops are deducted from the province garrison to prevent duplication.
- [x] Give urban defensive structures distinct garrison roles and capacities: watchtowers prioritize archers (12), palisades infantry (12), stone walls infantry (20), curtain walls infantry (24), gatehouses infantry (16), fortresses mixed infantry/archers/cavalry/scouts (50), and bastions infantry/archers (24). Server validation enforces unit compatibility and capacity; stationed troops receive structure-specific defensive power, while archers in towers/bastions/fortresses add tower damage. These are first-pass gameplay balance values.

- [x] Add persistent armies grouping 2–4 nearby divisions, with country ownership, readiness and mission validation, owner-only army snapshots, collective land movement orders, army commanders, battle experience and Unity command controls.

- [x] Add persistent army capture operations with active-war and enemy-territory validation, official province-center targeting, land-route checks for every subordinate group, collective order dispatch, owner-only operation visibility, automatic completion on capture, and Unity planning controls.

- [x] Track live army operation march progress from subordinate group route costs; automatically complete on territory capture and fail operations if the war ends, the target changes hands, or the army becomes unavailable, with corresponding world events.

- [x] Add persistent national front sectors with one army per sector, active-war and province ownership checks, proximity validation, defensive/balanced/offensive postures, strategic reserve assignments, country-private snapshots, battlefield posture bonuses, and Unity general-staff controls.

- [x] Extend military supply convoys to deliver food, ammunition (iron reserves), and fuel (oil reserves) into persistent province stockpiles; consume ammunition and fuel during land battle rounds, apply bounded combat penalties to undersupplied specialist units, record shortage events, and expose convoy controls and forward stock levels in Unity.

- [x] Extend military logistics convoys to food, ammunition (iron) and fuel (oil), persist cargo types and forward stockpiles, expose cargo delivery and shortage events, and consume ammunition/fuel from nearby friendly depots during battles with combat penalties when supplies run low; add Unity dispatch controls and logistics stock display.

- [x] Give forward supply stockpiles a base capacity of 500 per resource, expanded by 2,500 per intact local supply depot (up to 20 depots); cap convoy deliveries, record overflow, and prevent delivery when the destination province has changed hands.

- [x] Resolve convoy interception against the combined combat power of all nearby enemy groups; an escort protects the convoy when its strength meets or exceeds the combined threat, otherwise the strongest hostile group is recorded as the interceptor.

- [x] Route battlefield ammunition and fuel from forward stockpiles over the geographic land router; supply lines are limited to 300 km and are interdicted when an enemy army approaches within 25 km of the route, generating a military supply-line event and removing the affected stockpile from combat supply selection.

- [x] On country claim, create the national capital city and deploy a starter force of 5 villagers, 5 infantry and 1 scout at the capital province when geographic mapping is available; spawn later completed recruitment at the same national spawn point instead of (0,0). Server-side tests pass. Unity Editor compilation and live playtest remain TODO.
