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
- `POST /api/auth/guest` — create a guest session with a browser-generated `guest-<UUID>` player ID; returns a random bearer token (30-day expiry).
- `POST /api/claim-country` — claim a country using the `Authorization: Bearer <token>` header and JSON `{"countryCode":"FR"}`.
- All player-changing endpoints require the bearer token; the server resolves the player identity from the session and ignores client-supplied player IDs.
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
This is a **local development prototype**, not a public game server. Player actions now require a server-issued guest bearer token. Only a SHA-256 hash of each token is stored in SQLite; tokens expire after 30 days. The browser keeps the guest identity and token in local storage. This is a device-bound guest session, **not a recoverable account**: there is no email/password login, account recovery, or multi-device identity yet. The public deployment boundary remains unchanged: add real accounts and recovery, HTTPS, strict origin/CSRF policy, rate limiting, stronger authorization checks, database migration/versioning, backups, monitoring, and production hosting configuration before exposing the server to the internet.
