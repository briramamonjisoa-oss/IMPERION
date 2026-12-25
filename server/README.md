# IMPERION development server

This is the first local technical milestone for the persistent-world backend.

## Requirements
- Node.js 20 or newer
- npm

## Run locally
From the repository root:

```bash
npm install
npm start
```

Open http://127.0.0.1:8787/ to serve the browser prototype.

## Development endpoints
- `GET /api/health` — server status.
- `GET /api/countries` — demo country list and availability.
- `GET /api/world` — advance timestamp-based processes and return the shared world snapshot.
- `POST /api/claim-country` — claim a demo country with JSON `{"playerId":"demo-player-unique-id","countryCode":"FR"}`.
- `POST /api/construction` — start a country building after checking and deducting its resource costs. Building types: `farm`, `lumber_mill`, `quarry`, `mine`, `coal_mine`, `oil_well`, `market`.
- `GET /api/world` and `WS /ws` — include each country's resource stock, active construction, and building catalogue.

## First economic rules
- Each country starts with 250 food, 180 wood, 120 stone, 90 gold, and 0 iron/coal/oil.
- Completed buildings produce resources once per in-game server minute; elapsed time is caught up from timestamps after downtime.
- Construction consumes resources immediately. Farms produce food, lumber mills wood, quarries stone, mines iron/coal, oil wells oil, and markets gold.
- This is a first balancing prototype. The strategic resource map markers are not yet connected to mine placement or actual geological deposits.
- `WS /ws` — receive world snapshots and updates.

The SQLite database is created at `server/imperion.sqlite` by default. Set `IMPERION_DB` to change its location.

## Important security boundary
This is a **local development prototype**, not a public game server. Country claiming currently uses a client-provided demo player ID and is not secure authentication. Before public deployment, add real accounts/sessions, CSRF/origin protection, request limits, authorization hardening, database migration/versioning, operational backups, and production hosting configuration. Never expose this development server to the public internet.
