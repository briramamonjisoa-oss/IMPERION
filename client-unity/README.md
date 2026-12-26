# IMPERION — Unity client

This directory is the beginning of the final PC-first Unity client. The browser prototype remains a reference prototype; it is not the final game client.

## Current integration milestone

The server exposes `GET /api/map/countries`, a read-only simplified outline feed generated from the protected Natural Earth country file. The Unity `WorldMapRenderer` draws the country outlines in an equirectangular strategic view, supports mouse-wheel zoom, middle/right-button panning, and Home to reset the camera. Attach it to the main Camera in a map scene. The original geographic source files are not modified.

`Assets/Scripts/Networking/ImperionApiClient.cs` provides the first HTTP connection to the authoritative Node.js server:

- create a guest session;
- log in with an existing account;
- attach an email/password account to the current guest session;
- retrieve the shared world snapshot;
- retrieve available countries;
- claim a country;
- log out;
- poll the authoritative world snapshot every five seconds and publish it through a Unity event;
- send validated unit movement orders.

The client sends commands only. Country ownership, account identity, resources, movement, construction and combat outcomes remain server-authoritative.

## Run locally

1. Start the server from the repository root with `npm install` and `npm start`.
2. Open the Unity project (Unity 2022.3 LTS or newer recommended).
3. Create a scene and an empty GameObject named `ImperionNetwork`.
4. Add the `ImperionApiClient` component.
5. Keep the API URL at `http://127.0.0.1:8787` for the same PC, or set the reachable server URL in the Inspector.
6. Call `CreateGuestSessionAsync()` or `LoginAsync(email, password)` from the login UI.

## Important current limits

- This is a networking foundation, not a finished Unity game.
- The session token currently lives in memory; it is not written to PlayerPrefs.
- The world snapshot is returned as JSON text so the Unity presentation layer can be built against the real server schema without inventing client-side game state.
- The first synchronization pass uses HTTP polling. WebSocket streaming, typed world models, map rendering, selection UI, combat UI, and production-ready deployment remain subsequent integration milestones.
- For a remote server, use HTTPS. Do not expose the local development server directly to the public internet.
