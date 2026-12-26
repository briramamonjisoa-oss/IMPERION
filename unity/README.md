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
6. Start the IMPERION Node.js development server from the repository root with `npm install` and `npm start`.
7. Press Play in Unity.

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
