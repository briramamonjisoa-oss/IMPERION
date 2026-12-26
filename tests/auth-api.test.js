const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const Database = require("better-sqlite3");

let server;
let tempDir;
let baseUrl;
let startupOutput = "";

async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

async function waitForServer(url) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) {
      throw new Error("IMPERION server exited early: " + startupOutput);
    }
    try {
      const response = await fetch(url + "/api/health");
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error("IMPERION server did not start: " + startupOutput);
}

test("HTTP auth routes protect guest sessions, accounts and logout", async t => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "imperion-auth-"));
  const port = await freePort();
  baseUrl = "http://127.0.0.1:" + port;
  server = spawn(process.execPath, ["server/index.js"], {
    cwd: path.resolve(__dirname, ".."),
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: String(port),
      IMPERION_DB: path.join(tempDir, "test.sqlite")
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  server.stdout.on("data", chunk => { startupOutput += chunk.toString(); });
  server.stderr.on("data", chunk => { startupOutput += chunk.toString(); });

  t.after(async () => {
    if (server && server.exitCode === null) {
      server.kill("SIGINT");
      await new Promise(resolve => {
        const timer = setTimeout(resolve, 3000);
        server.once("exit", () => { clearTimeout(timer); resolve(); });
      });
    }
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true });
  });

  await waitForServer(baseUrl);
  const post = (route, body, token) => fetch(baseUrl + route, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: "Bearer " + token } : {})
    },
    body: JSON.stringify(body || {})
  });

  const invalidGuest = await post("/api/auth/guest", { playerId: "not-a-guest-id" });
  assert.equal(invalidGuest.status, 400);

  const guestId = "guest-" + crypto.randomUUID();
  const guestResponse = await post("/api/auth/guest", { playerId: guestId });
  assert.equal(guestResponse.status, 201);
  const guest = await guestResponse.json();
  assert.match(guest.token, /^[A-Za-z0-9_-]{43}$/);

  const unauthenticatedClaim = await post("/api/claim-country", { countryCode: "FR" });
  assert.equal(unauthenticatedClaim.status, 401);

  const weakPassword = await post("/api/auth/register", {
    email: "player@example.test",
    password: "short"
  }, guest.token);
  assert.equal(weakPassword.status, 400);

  const registration = await post("/api/auth/register", {
    email: "Player@Example.test",
    password: "imperion-test-password"
  }, guest.token);
  assert.equal(registration.status, 201);

  const duplicateRegistration = await post("/api/auth/register", {
    email: "player@example.test",
    password: "another-test-password"
  }, guest.token);
  assert.equal(duplicateRegistration.status, 409);

  const badLogin = await post("/api/auth/login", {
    email: "player@example.test",
    password: "wrong-password"
  });
  assert.equal(badLogin.status, 401);

  const login = await post("/api/auth/login", {
    email: "PLAYER@example.test",
    password: "imperion-test-password"
  });
  assert.equal(login.status, 200);
  const account = await login.json();
  assert.equal(account.playerId, guestId);
  assert.match(account.token, /^[A-Za-z0-9_-]{43}$/);

  // The world feed must publish a committed territory claim to connected clients.
  const WebSocket = require("ws");
  const socket = new WebSocket(baseUrl.replace("http://", "ws://") + "/ws");
  const receive = () => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for world update")), 5000);
    socket.once("message", data => { clearTimeout(timer); resolve(JSON.parse(data.toString())); });
    socket.once("error", error => { clearTimeout(timer); reject(error); });
  });
  const initialMessage = await receive();
  assert.equal(initialMessage.type, "world:snapshot");

  const claim = await post("/api/claim-country", { countryCode: "FR" }, account.token);
  assert.equal(claim.status, 201);

  // Army movement is authenticated and only targets provinces controlled by the player.
  const unauthenticatedMove = await post("/api/units/move", { groupId: "missing", x: 2, y: 46 }, null);
  assert.equal(unauthenticatedMove.status, 401);
  const missingArmyMove = await post("/api/units/move", { groupId: "missing", x: 2, y: 46 }, account.token);
  assert.equal(missingArmyMove.status, 403);

  const provinceGeo = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", "admin1-50m.geojson"), "utf8"));
  const frenchProvinces = provinceGeo.features.filter(feature => feature.properties && feature.properties.iso_a2 === "FR");
  const inRing = (lon, lat, ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if ((a[1] > lat) !== (b[1] > lat) && lon < (b[0] - a[0]) * (lat - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  };
  let movementStart = null, movementTarget = null;
  for (const feature of frenchProvinces) {
    const geometry = feature.geometry;
    const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
    for (const polygon of polygons) {
      if (!polygon.length) continue;
      const ring = polygon[0];
      const longitudes = ring.map(point => point[0]), latitudes = ring.map(point => point[1]);
      const west = Math.min(...longitudes), east = Math.max(...longitudes);
      const south = Math.min(...latitudes), north = Math.max(...latitudes);
      for (let lat = south + 0.03; lat < north - 0.03 && !movementStart; lat += 0.08) {
        for (let lon = west + 0.03; lon < east - 0.08; lon += 0.08) {
          const targetLon = lon + 0.04;
          if (!inRing(lon, lat, ring) || !inRing(targetLon, lat, ring)) continue;
          let inHole = false;
          for (let h = 1; h < polygon.length; h++)
            if (inRing(lon, lat, polygon[h]) || inRing(targetLon, lat, polygon[h])) { inHole = true; break; }
          if (!inHole) { movementStart = { x: lon, y: lat }; movementTarget = { x: targetLon, y: lat }; break; }
        }
      }
      if (movementStart) break;
    }
    if (movementStart) break;
  }
  assert.ok(movementStart, "expected an interior point in a French province");
  const testDb = new Database(path.join(tempDir, "test.sqlite"));
  const armyId = crypto.randomUUID();
  testDb.prepare("INSERT INTO unit_groups(id,country_code,unit_type,quantity,x,y,morale,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .run(armyId, "FR", "infantry", 100, movementStart.x, movementStart.y, 100, Date.now());
  const movementOrder = await post("/api/units/move", {
    groupId: armyId, x: movementTarget.x, y: movementTarget.y
  }, account.token);
  assert.equal(movementOrder.status, 200);
  const movementResult = await movementOrder.json();
  assert.equal(movementResult.ok, true);
  assert.equal(movementResult.groupId, armyId);
  assert.ok(Array.isArray(movementResult.snapshot.units));
  assert.ok(testDb.prepare("SELECT 1 FROM unit_orders WHERE group_id=? AND status='moving'").get(armyId));
  testDb.close();

  // Reconnecting clients can retrieve durable events from their last seen cursor.
  const eventResponse = await fetch(baseUrl + "/api/events?afterId=0&limit=10&type=country.claimed");
  assert.equal(eventResponse.status, 200);
  const eventPage = await eventResponse.json();
  const claimedEvent = eventPage.events.find(event => event.type === "country.claimed");
  assert.ok(claimedEvent);
  assert.equal(claimedEvent.payload.countryCode, "FR");
  assert.ok(eventPage.nextAfterId >= claimedEvent.id);
  const invalidEventLimit = await fetch(baseUrl + "/api/events?limit=999");
  const invalidEventType = await fetch(baseUrl + "/api/events?type=country%20claimed");
  assert.equal(invalidEventLimit.status, 400);
  assert.equal(invalidEventType.status, 400);

  const worldUpdate = await receive();
  assert.equal(worldUpdate.type, "world:update");
  assert.ok(worldUpdate.snapshot);
  socket.close();

  const rivalGuestId = "guest-" + crypto.randomUUID();
  const rivalGuestResponse = await post("/api/auth/guest", { playerId: rivalGuestId });
  assert.equal(rivalGuestResponse.status, 201);
  const rivalGuest = await rivalGuestResponse.json();
  const rivalClaim = await post("/api/claim-country", { countryCode: "FR" }, rivalGuest.token);
  assert.equal(rivalClaim.status, 409);

  // A client cannot impersonate another player by supplying their ID in a request body.
  const spoofedConstruction = await post("/api/construction", {
    playerId: guestId,
    buildingType: "farm"
  }, rivalGuest.token);
  assert.equal(spoofedConstruction.status, 400);

  // WebSocket accepts heartbeat messages but never executes client-supplied game commands.
  const heartbeatSocket = new WebSocket(baseUrl.replace("http://", "ws://") + "/ws");
  const heartbeatReceive = () => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for WebSocket heartbeat")), 5000);
    heartbeatSocket.once("message", data => { clearTimeout(timer); resolve(JSON.parse(data.toString())); });
    heartbeatSocket.once("error", error => { clearTimeout(timer); reject(error); });
  });
  await heartbeatReceive();
  heartbeatSocket.send(JSON.stringify({ type: "world:claim-country", countryCode: "DE", playerId: guestId }));
  heartbeatSocket.send(JSON.stringify({ type: "ping" }));
  const pong = await heartbeatReceive();
  assert.equal(pong.type, "pong");
  heartbeatSocket.close();

  const secondClaim = await post("/api/claim-country", { countryCode: "DE" }, account.token);
  assert.equal(secondClaim.status, 409);

  const logout = await post("/api/auth/logout", {}, account.token);
  assert.equal(logout.status, 200);
  const revokedClaim = await post("/api/claim-country", { countryCode: "FR" }, account.token);
  assert.equal(revokedClaim.status, 401);
});
