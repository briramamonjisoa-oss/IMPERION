# IMPERION — Unity client starter

This folder contains the first reusable Unity client networking layer. It is intentionally
an importable starter kit rather than a falsely complete Unity project: the Unity editor
version and final rendering pipeline have not yet been pinned.

## Import

1. Create a 3D Unity project in Unity Hub (the strategic map will use a 2D camera with 3D relief).
2. Copy `Assets/Imperion` into the project's `Assets` folder.
3. Create an empty scene object named `ImperionSession`.
4. Add `ImperionSessionController` and `ImperionWorldSocket` components to it.
5. Drag the `ImperionWorldSocket` component into the controller's World Socket field.
6. Add the `ImperionMapView` component to the same scene object and assign the session controller and camera (or leave the camera field empty to use Camera.main).
7. Start the IMPERION Node.js development server from the repository root with `npm install` and `npm start`.
8. Press Play in Unity.

## Server addresses

- Unity running on the same computer: `http://127.0.0.1:8787` and `ws://127.0.0.1:8787/ws`.
- Unity running on another device: replace `127.0.0.1` with the development computer's LAN IP and make sure the server is bound to an accessible interface (for local testing set `HOST=0.0.0.0`).

Do not expose the development server to the public internet. Its authentication and hosting
configuration are not production hardened.

## Included

- Guest session creation and local token persistence with PlayerPrefs.
- Country availability loading.
- Authenticated country claim.
- Initial world snapshot loading.
- Read-only WebSocket world updates and reconnect attempts.
- Basic serializable models for resources, countries, cities, units, construction and battles.

## Important limits

- The server's WebSocket is currently a read-only broadcast; all player commands must use
  authenticated HTTP endpoints.
- The current snapshot is large and contains many systems; the models intentionally expose
  only the first rendering/gameplay fields. Unknown JSON fields are ignored.
- This is networking foundation only. It does not yet include map rendering, selectable
  units, UI, 3D terrain, audio, mobile input, or a release build.
- The `ClientWebSocket` transport targets Unity platforms that support .NET WebSockets.
  WebGL needs a browser-compatible WebSocket transport and is not included in this first kit.
- Account registration/login, password recovery, and secure production configuration remain
  separate release requirements.

## First strategic map renderer

The `ImperionMapView` component loads the `countries` and `provinces` layers from
`GET /api/map/geography`. The server reads the existing protected Natural Earth GeoJSON
files and returns a normalized rendering payload; it does not edit, regenerate, or replace
those files.

- Country shapes are filled and outlined; province borders can be toggled in the Inspector.
- Left-click a country to inspect it and claim it when the server reports it available.
- Mouse wheel zooms; right or middle mouse drag pans the map.
- Cities are marked at the province geometry's approximate vertex-average center; army markers
  use the live server coordinates.
- Projection is a simple equirectangular strategic view. This first renderer does not yet
  perform dateline splitting, hole-aware mesh filling, terrain relief, or high-resolution
  local map streaming. It is a functional first map layer, not the finished visual art pass.

## Validated 3D relief layer

The map client now requests `GET /api/map/relief`. If the server has an explicitly
configured and validated Copernicus DEM grid through `IMPERION_ELEVATION_GRID`, it
samples a bounded 160 × 160 rendering grid and builds a raised Unity mesh. Missing
samples remain holes rather than receiving invented heights. If no DEM grid is configured,
the client clearly reports that relief data is unavailable and keeps the strategic map usable.

The renderer does not generate fictional mountain heights. The repository currently
contains the importer and sampler, but no validated Copernicus source tile is bundled;
therefore a real relief mesh will appear only after an operator imports and configures
licensed DEM data with its required attribution. Height exaggeration can be adjusted
through the `Relief Height Scale` field on `ImperionMapView`.

## Army selection and movement

Select one of your own army markers with a left click. With an army selected, right-click
inside a province you control to issue a movement order. The server verifies ownership,
checks that the army is not in an active battle, confirms that the destination belongs to
a province you control, calculates the land route and broadcasts the updated world snapshot.
Direct movement into foreign provinces is intentionally rejected; use the existing military
campaign system for wartime advances. Middle mouse drag pans the map.

## Territory coverage policy

The bundled Natural Earth admin-1 layer does not contain subnational divisions for every
country. For a country with no admin-1 feature, the server exposes its official country
polygon as one national-level playable territory. This is a coverage fallback, not an
invented province system: countries with available admin-1 data retain their real regional
features. The protected source GeoJSON files are not changed.
