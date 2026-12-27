# IMPERION — Unity client

This directory is the beginning of the final PC-first Unity client. The browser prototype remains a reference prototype; it is not the final game client.

## Current integration milestone

The server exposes `GET /api/map/countries`, a read-only simplified outline feed generated from the protected Natural Earth country file. The Unity `WorldMapRenderer` draws the country outlines in an equirectangular strategic view, supports mouse-wheel zoom, middle-button panning, and Home to reset the camera. Attach it to the main Camera in a map scene. The original geographic source files are not modified.

`Assets/Scripts/Networking/ImperionApiClient.cs` provides the first HTTP connection to the authoritative Node.js server:

- create a guest session;
- restore a saved session, log in with an existing account, and retain the bearer token in Unity PlayerPrefs (not OS-secure storage);
- attach an email/password account to the current guest session;
- retrieve the shared world snapshot;
- retrieve available countries;
- claim a country;
- log out;
- receive authenticated, country-filtered world snapshots over WebSocket, with five-second HTTP polling as a reconnect fallback;
- send validated world-map movement orders and street-intersection movement orders during city battles;
- recruit military units and start construction;
- assign and stop villager groups on active construction sites;
- start national research from the in-game seven-era technology panel, with server-validated prerequisites, resource costs and completion.

The client sends commands only. Country ownership, account identity, resources, movement, construction and combat outcomes remain server-authoritative.

## Run locally

1. Start the server from the repository root with `npm install` and `npm start`.
2. Open the `client-unity/` folder directly in Unity Hub (Unity 2022.3 LTS recommended). The project includes a minimal startup scene at `Assets/Scenes/ImperionWorld.unity`, registered in the build settings.
3. Open `ImperionWorld` and press Play. The runtime bootstrap attaches the API client, world map, city/territory overlays and command HUD to the main camera automatically.
4. Start the Node.js server from the repository root before entering Play mode.
5. After claiming an available country, the server creates its capital city and deploys a starting force of 5 villagers, 5 infantry and 1 scout at the capital province (when a matching administrative province exists). Newly completed recruitment also appears at the national capital instead of the map origin. This provides an immediate first gameplay loop: select an army, issue a right-click movement order, recruit more units, and use villagers to develop owned provinces.
6. The map camera supports mouse-wheel zoom, middle-button panning, and Home to reset the view. `WorldSnapshotOverlay` synchronizes live land groups and naval fleets from `/api/world`, displays them as selectable markers, and provides a compact command HUD. Enter a two-letter country code (for example `FR` or `MG`) and claim it; left-click an army marker to select it, then right-click the map to send a server-validated movement order. Active battle markers can be selected before selecting one of the two engaged armies; the command HUD then exposes server-validated attack, defend, hold, retreat, unit-specific abilities, attacker-only ladder/breach assault commands, and a five-by-five schematic street movement grid with live district-control status during urban combat. Active army routes are drawn from the authoritative movement orders. The territorial information panel displays city population and local military details, exposes release actions for your own province garrisons, and provides economic development orders (farms, lumber mills, quarries, mines, markets, housing, town centers, ports and shipyards) plus fortifications (palisades, stone walls, watchtowers, fortresses, gatehouses, curtain walls and bastions) where permitted by the server. Province details also show city prosperity, active worksite progress, fortification defense score and the automatic tower damage contribution used by the server during battles. The command HUD offers recruitment orders for infantry, archers, cavalry, and scouts. It can also transfer one or all soldiers from a selected field group into the selected province. Released groups spawn at the province center, and empty field groups are removed by the server. The command HUD now reads the live economy stock (food, wood, stone, iron, gold), population, housing capacity, happiness and owned cities; lists active construction and recruitment orders; allows recruiting villagers; and exposes assignment/stop controls for villager groups on active construction sites. The server validates ownership and requires workers to be close to the selected worksite. A guest session is created automatically. The server remains authoritative for ownership, movement, routing, combat and world state.
7. In the command panel, enter the server address (for example `http://192.168.1.20:8787` for a PC on the same local network, or `https://game.example.com` for a hosted server) and select **Connecter**. The address is saved on that device; the client creates a fresh session on the selected server. All map, city, province, HTTP and WebSocket requests follow that same address.

For LAN play, start the server on the host PC with `HOST=0.0.0.0` and `PORT=8787`, allow TCP port 8787 through the host firewall, and enter the host PC's local IP address on each client. On Windows PowerShell, run `$env:HOST="0.0.0.0"; $env:PORT="8787"; npm start`. For an internet server, deploy behind HTTPS and enter its HTTPS address.

## First playable milestone status

The server-side country start and recruitment spawn flow are covered by automated Node.js tests. This is not yet a release build: the Unity project still needs to be opened in Unity 2022.3.20f1, compiled in the Editor, and exercised in a live session against the Node.js server before a playable PC build can be declared ready.

## Important current limits

- This is a networking foundation, not a finished Unity game.
- The session token is persisted in PlayerPrefs for convenience; it is not protected by an operating-system credential vault and should not be treated as secure storage on shared devices.
- The world snapshot is returned as JSON text so the Unity presentation layer can use the authoritative server schema without inventing client-side game state.
- Authenticated WebSocket streaming is the primary synchronization path; five-second HTTP polling is retained as a fallback when the socket is unavailable. Deeper city management (upgrades, happiness and housing controls), expanded era-specific production chains, AI research decisions, additional technology unlocks, production deployment, and security hardening remain open milestones. The current Unity scripts and startup scene have not yet been compiled or play-tested in the Unity Editor.
- For a remote server, use HTTPS. Do not expose the local development server directly to the public internet.
