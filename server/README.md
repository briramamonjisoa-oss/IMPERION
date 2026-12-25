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
- `POST /api/auth/register` — attach an email/password account to the authenticated guest player. Passwords are hashed with Node.js `scrypt` and a random salt.
- `POST /api/auth/login` — authenticate an existing account and issue a new bearer session.
- `POST /api/auth/logout` — revoke the current bearer session.
- `POST /api/claim-country` — claim a country using the `Authorization: Bearer <token>` header and JSON `{"countryCode":"FR"}`.
- All player-changing endpoints require the bearer token; the server resolves the player identity from the session and ignores client-supplied player IDs.
- `POST /api/construction` — start a country building after checking and deducting its resource costs.
- `POST /api/worker-order` — assign a villager group to gather `food`, `wood`, or `stone` in a province controlled by its country. The group must first be moved near the province centre with `/api/unit-order`. Send `{"groupId":"...","territoryId":"...","resource":"wood"}` to start; send `{"groupId":"...","action":"stop"}` to stop. Gathering is processed by server time at 2 resource units per villager per minute. Active jobs appear in the world snapshot as `workerOrders`. Building types: `farm`, `lumber_mill`, `quarry`, `mine`, `coal_mine`, `oil_well`, `market`.
- `GET /api/world` and `WS /ws` — include each country's resource stock, active construction, and building catalogue.

## First economic rules
- Each country starts with 250 food, 180 wood, 120 stone, 90 gold, and 0 iron/coal/oil.
- Completed buildings produce resources once per in-game server minute; elapsed time is caught up from timestamps after downtime.
- Construction consumes resources immediately. Farms produce food, lumber mills wood, quarries stone, mines iron/coal, oil wells oil, and markets gold.
- This is a first balancing prototype. The strategic resource map markers are not yet connected to mine placement or actual geological deposits.
- `WS /ws` — receive world snapshots and updates.

The SQLite database is created at `server/imperion.sqlite` by default. Set `IMPERION_DB` to change its location.

## Important security boundary
This is a **local development prototype**, not a public game server. Player actions require a server-issued bearer token. Only a SHA-256 hash of each token is stored in SQLite; tokens expire after 30 days. Players can register an email/password account to bind their current guest progress, then log in from another browser or device. Passwords use Node.js `scrypt` with a per-account random salt; login and registration attempts are throttled per IP in process memory. This is an initial account milestone, not yet production-ready: add email verification and a trusted email delivery provider before implementing password reset/recovery, persistent distributed rate limiting (the current development limiter stores up to 5,000 IP entries in process memory and is not suitable for multi-instance production), HTTPS, strict origin/CSRF policy, broader authorization tests, database migration/versioning, backups, monitoring, and production hosting configuration before exposing the server to the internet.

- `POST /api/construction-workers` — assign a nearby villager group to an active construction owned by its country with `{"groupId":"...","constructionId":"..."}`; stop with `{"groupId":"...","action":"stop"}`. Each worker contributes 10% construction-time reduction while assigned, capped at 80% for a group of eight or more. A group cannot gather and build at the same time. Assignments are persisted and included in `constructionWorkers` in the world snapshot.
