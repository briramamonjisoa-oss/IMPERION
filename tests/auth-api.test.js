const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const WebSocket = require("ws");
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

  const restoredSession = await fetch(baseUrl + "/api/auth/session", {
    headers: { authorization: "Bearer " + account.token }
  });
  assert.equal(restoredSession.status, 200);
  const restoredSessionData = await restoredSession.json();
  assert.equal(restoredSessionData.playerId, guestId);
  assert.equal(restoredSessionData.claimedCountryCode, null);
  const invalidRestoredSession = await fetch(baseUrl + "/api/auth/session", {
    headers: { authorization: "Bearer invalid-session-token" }
  });
  assert.equal(invalidRestoredSession.status, 401);

  const playerSocketUrl = baseUrl.replace("http://", "ws://") + "/ws/player";
  const unauthorizedPlayerSocket = new WebSocket(playerSocketUrl);
  const unauthorizedHandshake = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out checking protected WebSocket")), 5000);
    unauthorizedPlayerSocket.once("unexpected-response", (_request, response) => {
      clearTimeout(timer);
      resolve(response.statusCode);
    });
    unauthorizedPlayerSocket.once("open", () => {
      clearTimeout(timer);
      reject(new Error("Unauthenticated player WebSocket must be rejected"));
    });
    unauthorizedPlayerSocket.once("error", error => {
      if (error.message.includes("Unexpected server response: 401")) {
        clearTimeout(timer);
        resolve(401);
      }
    });
  });
  assert.equal(unauthorizedHandshake, 401);

  const authenticatedPlayerSocket = new WebSocket(playerSocketUrl, {
    headers: { authorization: "Bearer " + account.token }
  });
  const authenticatedSnapshot = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out receiving authenticated player snapshot")), 5000);
    authenticatedPlayerSocket.once("message", data => {
      clearTimeout(timer);
      resolve(JSON.parse(data.toString()));
    });
    authenticatedPlayerSocket.once("error", error => {
      clearTimeout(timer);
      reject(error);
    });
  });
  assert.equal(authenticatedSnapshot.type, "world:snapshot");

  // The world feed must publish a committed territory claim to connected clients.
  const socket = new WebSocket(baseUrl.replace("http://", "ws://") + "/ws");
  const receive = () => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for world update")), 5000);
    socket.once("message", data => { clearTimeout(timer); resolve(JSON.parse(data.toString())); });
    socket.once("error", error => { clearTimeout(timer); reject(error); });
  });
  const initialMessage = await receive();
  assert.equal(initialMessage.type, "world:snapshot");
  assert.equal("units" in initialMessage.snapshot, false);
  assert.equal("economies" in initialMessage.snapshot, false);
  assert.equal("intelligenceReports" in initialMessage.snapshot, false);

  const publicWorldResponse = await fetch(baseUrl + "/api/world");
  assert.equal(publicWorldResponse.status, 200);
  const publicWorld = await publicWorldResponse.json();
  assert.equal("units" in publicWorld, false);
  assert.equal("battles" in publicWorld, false);
  assert.equal("economies" in publicWorld, false);
  assert.equal("intelligenceReports" in publicWorld, false);

  const visibilityDb = new Database(path.join(tempDir, "test.sqlite"));
  visibilityDb.prepare("INSERT INTO unit_groups(id,country_code,unit_type,quantity,x,y,morale,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .run("ws-visible-fr-group","FR","infantry",20,2,2,90,Date.now());
  visibilityDb.prepare("INSERT INTO unit_groups(id,country_code,unit_type,quantity,x,y,morale,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .run("ws-hidden-us-group","US","infantry",20,120,45,90,Date.now());
  visibilityDb.close();

  const personalizedUpdatePromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for personalized player world update")), 5000);
    authenticatedPlayerSocket.once("message", data => {
      clearTimeout(timer);
      resolve(JSON.parse(data.toString()));
    });
    authenticatedPlayerSocket.once("error", error => {
      clearTimeout(timer);
      reject(error);
    });
  });
  const claim = await post("/api/claim-country", { countryCode: "FR" }, account.token);
  assert.equal(claim.status, 201);
  const personalizedUpdate = await personalizedUpdatePromise;
  assert.equal(personalizedUpdate.type, "world:update");
  assert.ok(personalizedUpdate.snapshot.units.some(unit => unit.id === "ws-visible-fr-group"));
  assert.equal(personalizedUpdate.snapshot.units.some(unit => unit.id === "ws-hidden-us-group"), false);

  const unauthenticatedResearch = await post("/api/research", { techId: "agricultural_rotation" });
  assert.equal(unauthenticatedResearch.status, 401);

  const firstResearch = await post("/api/research", { techId: "agricultural_rotation" }, account.token);
  assert.equal(firstResearch.status, 201);
  const firstResearchBody = await firstResearch.json();
  assert.equal(firstResearchBody.techId, "agricultural_rotation");
  assert.ok(firstResearchBody.completesAt > Date.now());

  const blockedResearchQueue = await post("/api/research", { techId: "masonry" }, account.token);
  assert.equal(blockedResearchQueue.status, 409);

  const researchDb = new Database(path.join(tempDir, "test.sqlite"));
  researchDb.prepare("UPDATE country_research SET completes_at=? WHERE country_code='FR' AND tech_id='agricultural_rotation'")
    .run(Date.now() - 1);
  researchDb.close();

  const completedResearchSnapshot = await (await fetch(baseUrl + "/api/world", {
    headers: { authorization: "Bearer " + account.token }
  })).json();
  assert.ok(completedResearchSnapshot.research.some(item =>
    item.country_code === "FR" && item.tech_id === "agricultural_rotation" && item.completed
  ));
  assert.equal(completedResearchSnapshot.technologyTree.length, 15);

  const nextResearch = await post("/api/research", { techId: "masonry" }, account.token);
  assert.equal(nextResearch.status, 201);
  const blockedAdvancedRecruitment = await post("/api/recruit", { unitType: "siege", quantity: 1 }, account.token);
  assert.equal(blockedAdvancedRecruitment.status, 403);
  assert.ok(personalizedUpdate.snapshot.units.every(unit => unit.country_code === "FR" || unit.id === "ws-visible-fr-group"));

  const peaceWithoutWar = await post("/api/diplomacy", {
    targetCountry: "US",
    relation: "peace"
  }, account.token);
  assert.equal(peaceWithoutWar.status, 409);

  const invalidPeaceReparations = await post("/api/diplomacy", {
    targetCountry: "US",
    relation: "peace",
    reparationsGold: 10001
  }, account.token);
  assert.equal(invalidPeaceReparations.status, 400);

  const dbForGoal = new Database(path.join(tempDir, "test.sqlite"));
  dbForGoal.prepare("INSERT OR REPLACE INTO territory_control(territory_id,owner_country,updated_at) VALUES(?,?,?)")
    .run("test-province-us","US",Date.now());
  dbForGoal.close();
  const warDeclaration = await post("/api/diplomacy", {
    targetCountry: "US",
    relation: "war"
  }, account.token);
  assert.equal(warDeclaration.status, 201);
  const warGoalResponse = await post("/api/war-goals", {
    targetCountry: "US",
    goalType: "capture_territory",
    targetTerritoryId: "test-province-us"
  }, account.token);
  assert.equal(warGoalResponse.status, 201);
  const warGoalSnapshot = await (await fetch(baseUrl + "/api/world", {
    headers: { authorization: "Bearer " + account.token }
  })).json();
  assert.ok(warGoalSnapshot.warGoals.some(goal =>
    goal.country_code === "FR" && goal.target_country === "US" &&
    goal.target_territory_id === "test-province-us"
  ));

  const createdWarGoal = warGoalSnapshot.warGoals.find(goal =>
    goal.country_code === "FR" && goal.target_country === "US" &&
    goal.target_territory_id === "test-province-us"
  );
  const cancelWarGoal = await fetch(baseUrl + "/api/war-goals/" + encodeURIComponent(createdWarGoal.id), {
    method: "DELETE",
    headers: { authorization: "Bearer " + account.token }
  });
  assert.equal(cancelWarGoal.status, 200);
  const repeatedCancel = await fetch(baseUrl + "/api/war-goals/" + encodeURIComponent(createdWarGoal.id), {
    method: "DELETE",
    headers: { authorization: "Bearer " + account.token }
  });
  assert.equal(repeatedCancel.status, 409);

  const dbForPeaceLock = new Database(path.join(tempDir, "test.sqlite"));
  dbForPeaceLock.prepare("INSERT INTO diplomacy(id,from_country,to_country,relation,status,created_at,expires_at) VALUES(?,?,?,?,?,?,?)")
    .run("test-peace-treaty","FR","US","peace","active",Date.now(),Date.now()+60*60*1000);
  dbForPeaceLock.close();
  const warDuringPeace = await post("/api/diplomacy", {
    targetCountry: "US",
    relation: "war"
  }, account.token);
  assert.equal(warDuringPeace.status, 409);

  const restoredAfterClaim = await fetch(baseUrl + "/api/auth/session", {
    headers: { authorization: "Bearer " + account.token }
  });
  assert.equal(restoredAfterClaim.status, 200);
  assert.equal((await restoredAfterClaim.json()).claimedCountryCode, "FR");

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
  const rivalUSClaim = await post("/api/claim-country", { countryCode: "US" }, rivalGuest.token);
  assert.equal(rivalUSClaim.status, 201);

  const dbForReparations = new Database(path.join(tempDir, "test.sqlite"));
  dbForReparations.prepare("UPDATE country_economy SET gold=100 WHERE country_code='FR'").run();
  dbForReparations.prepare("UPDATE country_economy SET gold=500 WHERE country_code='US'").run();
  dbForReparations.prepare("INSERT OR REPLACE INTO territory_control(territory_id,owner_country,updated_at) VALUES(?,?,?)")
    .run("test-concession-us","US",Date.now());
  dbForReparations.prepare("INSERT INTO garrisons(id,territory_id,owner_country,unit_type,quantity,created_at) VALUES(?,?,?,?,?,?)")
    .run("test-concession-garrison","test-concession-us","US","infantry",20,Date.now());
  dbForReparations.prepare("INSERT INTO diplomacy(id,from_country,to_country,relation,status,created_at,reparations_gold,concession_territory_id) VALUES(?,?,?,?,?,?,?,?)")
    .run("test-peace-reparations","FR","US","peace","pending",Date.now(),125,"test-concession-us");
  dbForReparations.close();

  const acceptReparations = await post("/api/diplomacy/resolve", {
    proposalId: "test-peace-reparations",
    accept: true
  }, rivalGuest.token);
  assert.equal(acceptReparations.status, 200);
  const dbAfterReparations = new Database(path.join(tempDir, "test.sqlite"));
  assert.equal(dbAfterReparations.prepare("SELECT gold FROM country_economy WHERE country_code='US'").get().gold, 375);
  assert.equal(dbAfterReparations.prepare("SELECT gold FROM country_economy WHERE country_code='FR'").get().gold, 225);
  assert.equal(dbAfterReparations.prepare("SELECT reparations_gold FROM diplomacy WHERE id='test-peace-reparations'").get().reparations_gold, 125);
  assert.equal(dbAfterReparations.prepare("SELECT owner_country FROM territory_control WHERE territory_id='test-concession-us'").get().owner_country, "FR");
  assert.equal(dbAfterReparations.prepare("SELECT COUNT(*) AS n FROM garrisons WHERE id='test-concession-garrison'").get().n, 0);
  dbAfterReparations.prepare("INSERT INTO diplomacy(id,from_country,to_country,relation,status,created_at,reparations_gold) VALUES(?,?,?,?,?,?,?)")
    .run("test-unaffordable-reparations","FR","US","peace","pending",Date.now(),9999);
  dbAfterReparations.close();

  const rejectUnaffordable = await post("/api/diplomacy/resolve", {
    proposalId: "test-unaffordable-reparations",
    accept: true
  }, rivalGuest.token);
  assert.equal(rejectUnaffordable.status, 409);
  const dbAfterRejectedReparations = new Database(path.join(tempDir, "test.sqlite"));
  assert.equal(dbAfterRejectedReparations.prepare("SELECT gold FROM country_economy WHERE country_code='US'").get().gold, 375);
  assert.equal(dbAfterRejectedReparations.prepare("SELECT status FROM diplomacy WHERE id='test-unaffordable-reparations'").get().status, "pending");
  dbAfterRejectedReparations.prepare("INSERT OR REPLACE INTO territory_control(territory_id,owner_country,updated_at) VALUES(?,?,?)")
    .run("test-unaffordable-concession","US",Date.now());
  dbAfterRejectedReparations.prepare("INSERT INTO garrisons(id,territory_id,owner_country,unit_type,quantity,created_at) VALUES(?,?,?,?,?,?)")
    .run("test-unaffordable-garrison","test-unaffordable-concession","US","infantry",12,Date.now());
  dbAfterRejectedReparations.prepare("INSERT INTO diplomacy(id,from_country,to_country,relation,status,created_at,reparations_gold,concession_territory_id) VALUES(?,?,?,?,?,?,?,?)")
    .run("test-atomic-unaffordable-peace","FR","US","peace","pending",Date.now(),9999,"test-unaffordable-concession");
  dbAfterRejectedReparations.close();

  const rejectAtomicPeace = await post("/api/diplomacy/resolve", {
    proposalId: "test-atomic-unaffordable-peace",
    accept: true
  }, rivalGuest.token);
  assert.equal(rejectAtomicPeace.status, 409);
  const dbAfterAtomicReject = new Database(path.join(tempDir, "test.sqlite"));
  assert.equal(dbAfterAtomicReject.prepare("SELECT owner_country FROM territory_control WHERE territory_id='test-unaffordable-concession'").get().owner_country, "US");
  assert.equal(dbAfterAtomicReject.prepare("SELECT COUNT(*) AS n FROM garrisons WHERE id='test-unaffordable-garrison'").get().n, 1);
  assert.equal(dbAfterAtomicReject.prepare("SELECT gold FROM country_economy WHERE country_code='US'").get().gold, 375);
  dbAfterAtomicReject.close();

  // The bearer token determines ownership; a spoofed playerId in the body is ignored.
  const dbForSpoofCheck = new Database(path.join(tempDir, "test.sqlite"));
  dbForSpoofCheck.prepare("UPDATE country_economy SET food=10000,wood=10000,stone=10000,gold=10000,iron=10000,coal=10000,oil=10000 WHERE country_code='US'").run();
  dbForSpoofCheck.close();
  const spoofedConstruction = await post("/api/construction", {
    playerId: guestId,
    buildingType: "farm"
  }, rivalGuest.token);
  assert.equal(spoofedConstruction.status, 201);
  const spoofedConstructionResult = await spoofedConstruction.json();
  const dbAfterSpoofCheck = new Database(path.join(tempDir, "test.sqlite"));
  assert.equal(dbAfterSpoofCheck.prepare("SELECT country_code FROM construction WHERE id=?").get(spoofedConstructionResult.constructionId).country_code, "US");
  dbAfterSpoofCheck.close();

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

  // Urban street movement is available only to the authenticated country and its engaged squad.
  const urbanDb = new Database(path.join(tempDir, "test.sqlite"));
  urbanDb.prepare("INSERT INTO unit_groups(id,country_code,unit_type,quantity,x,y,morale,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .run("urban-fr-group","FR","infantry",24,0,0,90,Date.now());
  urbanDb.prepare("INSERT INTO unit_groups(id,country_code,unit_type,quantity,x,y,morale,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .run("urban-us-group","US","infantry",24,1,1,90,Date.now());
  urbanDb.prepare("INSERT INTO battles(id,attacker_group_id,defender_group_id,attacker_country,defender_country,territory_id,x,y,status,started_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .run("urban-test-battle","urban-fr-group","urban-us-group","FR","US",null,0,0,"active",Date.now());
  urbanDb.prepare("INSERT INTO battle_city_entries(battle_id,attacker_country,method,progress,status,updated_at) VALUES(?,?,?,?,?,?)")
    .run("urban-test-battle","FR","breach",100,"inside_city",Date.now());
  urbanDb.prepare("INSERT INTO battle_urban_positions(battle_id,group_id,country_code,current_node,updated_at) VALUES(?,?,?,?,?)")
    .run("urban-test-battle","urban-fr-group","FR","street-0-2",Date.now());
  urbanDb.prepare("INSERT INTO battle_urban_positions(battle_id,group_id,country_code,current_node,updated_at) VALUES(?,?,?,?,?)")
    .run("urban-test-battle","urban-us-group","US","street-4-2",Date.now());
  urbanDb.close();

  const unauthorizedUrbanMove = await post("/api/battle/urban-move", {
    battleId: "urban-test-battle",
    groupId: "urban-fr-group",
    targetNodeId: "street-2-2"
  }, rivalGuest.token);
  assert.equal(unauthorizedUrbanMove.status, 403);
  const validUrbanMove = await post("/api/battle/urban-move", {
    battleId: "urban-test-battle",
    groupId: "urban-fr-group",
    targetNodeId: "street-2-2"
  }, account.token);
  assert.equal(validUrbanMove.status, 200);
  const urbanAfterMove = new Database(path.join(tempDir, "test.sqlite"));
  const urbanOrder = urbanAfterMove.prepare("SELECT target_node,path_json FROM battle_urban_positions WHERE battle_id=? AND group_id=?")
    .get("urban-test-battle","urban-fr-group");
  assert.equal(urbanOrder.target_node,"street-2-2");
  assert.deepEqual(JSON.parse(urbanOrder.path_json),["street-0-2","street-1-2","street-2-2"]);
  urbanAfterMove.close();

  const unauthorizedBattleCommand = await post("/api/battle-command", {
    battleId: "urban-test-battle",
    groupId: "urban-fr-group",
    action: "attack"
  }, rivalGuest.token);
  assert.equal(unauthorizedBattleCommand.status, 403);
  const invalidUnitAbility = await post("/api/battle-command", {
    battleId: "urban-test-battle",
    groupId: "urban-fr-group",
    action: "bombard"
  }, account.token);
  assert.equal(invalidUnitAbility.status, 400);
  const validBattleCommand = await post("/api/battle-command", {
    battleId: "urban-test-battle",
    groupId: "urban-fr-group",
    action: "defend"
  }, account.token);
  assert.equal(validBattleCommand.status, 200);

  // Capitulation keeps the defeated capital, cedes the other provinces and disarms the country.
  const capitulationDb = new Database(path.join(tempDir, "test.sqlite"));
  capitulationDb.prepare("UPDATE diplomacy SET status='ended' WHERE relation IN ('peace','capitulation') AND ((from_country='FR' AND to_country='US') OR (from_country='US' AND to_country='FR'))").run();
  capitulationDb.prepare("INSERT OR REPLACE INTO territory_control(territory_id,owner_country,updated_at) VALUES(?,?,?)")
    .run("cap-fr-capital","FR",Date.now());
  capitulationDb.prepare("INSERT OR REPLACE INTO territory_control(territory_id,owner_country,updated_at) VALUES(?,?,?)")
    .run("cap-fr-front","FR",Date.now());
  capitulationDb.prepare("INSERT OR REPLACE INTO territory_control(territory_id,owner_country,updated_at) VALUES(?,?,?)")
    .run("cap-us-land","US",Date.now());
  capitulationDb.prepare("INSERT OR REPLACE INTO cities(id,country_code,territory_id,name,population,level,prosperity,era,founded_at,last_growth_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .run("cap-fr-capital-city","FR","cap-fr-capital","Paris test",1000,2,70,"Antiquité",1,Date.now());
  capitulationDb.prepare("INSERT OR REPLACE INTO cities(id,country_code,territory_id,name,population,level,prosperity,era,founded_at,last_growth_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .run("cap-fr-front-city","FR","cap-fr-front","Front test",500,1,55,"Antiquité",2,Date.now());
  capitulationDb.prepare("INSERT INTO buildings(id,country_code,building_type,territory_id,level,durability,created_at) VALUES(?,?,?,?,?,?,?)")
    .run("cap-fr-front-fort","FR","palisade","cap-fr-front",1,100,Date.now());
  capitulationDb.prepare("INSERT INTO garrisons(id,territory_id,owner_country,unit_type,quantity,created_at) VALUES(?,?,?,?,?,?)")
    .run("cap-fr-garrison","cap-fr-front","FR","infantry",15,Date.now());
  capitulationDb.prepare("INSERT INTO unit_groups(id,country_code,unit_type,quantity,x,y,morale,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .run("cap-fr-army","FR","infantry",10,0,0,80,Date.now());
  capitulationDb.prepare("INSERT INTO unit_groups(id,country_code,unit_type,quantity,x,y,morale,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .run("cap-us-army","US","infantry",20,1,1,90,Date.now());
  capitulationDb.prepare("INSERT INTO battles(id,attacker_group_id,defender_group_id,attacker_country,defender_country,territory_id,x,y,status,started_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .run("cap-fr-battle","cap-fr-army","cap-us-army","FR","US","cap-fr-front",0,0,"active",Date.now());
  capitulationDb.prepare("INSERT INTO battle_group_orders(group_id,battle_id,country_code,order_type,updated_at) VALUES(?,?,?,?,?)")
    .run("cap-fr-army","cap-fr-battle","FR","attack",Date.now());
  capitulationDb.prepare("INSERT INTO diplomacy(id,from_country,to_country,relation,status,created_at) VALUES(?,?,?,?,?,?)")
    .run("cap-fr-us-war","FR","US","war","active",Date.now());
  capitulationDb.close();

  const surrenderProposal = await post("/api/diplomacy", {
    targetCountry: "US",
    relation: "capitulation"
  }, account.token);
  assert.equal(surrenderProposal.status, 202);
  const surrenderProposalBody = await surrenderProposal.json();
  const surrenderDecision = await post("/api/diplomacy/resolve", {
    proposalId: surrenderProposalBody.proposalId,
    accept: true
  }, rivalGuest.token);
  assert.equal(surrenderDecision.status, 200);
  const afterCapitulation = new Database(path.join(tempDir, "test.sqlite"));
  assert.equal(afterCapitulation.prepare("SELECT owner_country FROM territory_control WHERE territory_id='cap-fr-capital'").get().owner_country, "FR");
  assert.equal(afterCapitulation.prepare("SELECT owner_country FROM territory_control WHERE territory_id='cap-fr-front'").get().owner_country, "US");
  assert.equal(afterCapitulation.prepare("SELECT country_code FROM cities WHERE id='cap-fr-front-city'").get().country_code, "US");
  assert.equal(afterCapitulation.prepare("SELECT country_code FROM buildings WHERE id='cap-fr-front-fort'").get().country_code, "US");
  assert.equal(afterCapitulation.prepare("SELECT COUNT(*) AS n FROM unit_groups WHERE country_code='FR'").get().n, 0);
  assert.equal(afterCapitulation.prepare("SELECT COUNT(*) AS n FROM garrisons WHERE owner_country='FR'").get().n, 0);
  assert.equal(afterCapitulation.prepare("SELECT status FROM battles WHERE id='cap-fr-battle'").get().status, "resolved");
  assert.equal(afterCapitulation.prepare("SELECT COUNT(*) AS n FROM battle_group_orders WHERE country_code='FR'").get().n, 0);
  const protectorate = afterCapitulation.prepare("SELECT * FROM diplomacy WHERE id=?").get(surrenderProposalBody.proposalId);
  assert.equal(protectorate.relation, "capitulation");
  assert.equal(protectorate.status, "active");
  assert.ok(protectorate.expires_at > Date.now());
  assert.ok(afterCapitulation.prepare("SELECT 1 FROM events WHERE type='country.capitulated'").get());
  afterCapitulation.close();

  const blockedProtectorateRecruitment = await post("/api/recruit", {
    unitType: "infantry",
    quantity: 1
  }, account.token);
  assert.equal(blockedProtectorateRecruitment.status, 403);
  const blockedProtectorateWarship = await post("/api/naval/build", {
    cityId: "cap-fr-capital-city",
    shipType: "warship",
    quantity: 1
  }, account.token);
  assert.equal(blockedProtectorateWarship.status, 403);
  const blockedProtectorateWar = await post("/api/diplomacy", {
    targetCountry: "DE",
    relation: "war"
  }, account.token);
  assert.equal(blockedProtectorateWar.status, 409);

  const secondClaim = await post("/api/claim-country", { countryCode: "DE" }, account.token);
  assert.equal(secondClaim.status, 409);

  const logout = await post("/api/auth/logout", {}, account.token);
  assert.equal(logout.status, 200);
  const revokedSocketCode = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Authenticated player socket stayed open after logout")), 5000);
    authenticatedPlayerSocket.once("close", code => {
      clearTimeout(timer);
      resolve(code);
    });
  });
  assert.equal(revokedSocketCode, 4001);

  const expiringSocket = new WebSocket(playerSocketUrl, {
    headers: { authorization: "Bearer " + rivalGuest.token }
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out opening expiring player stream")), 5000);
    expiringSocket.once("message", () => { clearTimeout(timer); resolve(); });
    expiringSocket.once("error", error => { clearTimeout(timer); reject(error); });
  });
  const testDatabase = new Database(path.join(tempDir, "test.sqlite"));
  const tokenHash = crypto.createHash("sha256").update(rivalGuest.token).digest("hex");
  testDatabase.prepare("UPDATE auth_sessions SET expires_at=? WHERE token_hash=?").run(Date.now() - 1, tokenHash);
  testDatabase.close();
  const expiredSocketCode = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Expired player stream remained connected")), 7000);
    expiringSocket.once("close", code => { clearTimeout(timer); resolve(code); });
    expiringSocket.once("error", error => { clearTimeout(timer); reject(error); });
  });
  assert.equal(expiredSocketCode, 4001);
  const revokedClaim = await post("/api/claim-country", { countryCode: "FR" }, account.token);
  assert.equal(revokedClaim.status, 401);
});
