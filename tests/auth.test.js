const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs/promises");

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

test("guest session, account registration, login and logout", async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "imperion-auth-"));
  const port = await freePort();
  const child = spawn(process.execPath, ["server/index.js"], {
    cwd: path.resolve(__dirname, ".."),
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(port), IMPERION_DB: path.join(directory, "test.sqlite") },
    stdio: "ignore"
  });
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    child.kill("SIGINT");
    await new Promise(resolve => {
      if (child.exitCode !== null) return resolve();
      child.once("exit", resolve);
      setTimeout(resolve, 3000);
    });
    await fs.rm(directory, { recursive: true, force: true });
  });

  let healthy = false;
  for (let attempt = 0; attempt < 80; attempt++) {
    if (child.exitCode !== null) throw new Error("IMPERION server exited before starting");
    try {
      const response = await fetch(base + "/api/health");
      if (response.ok) { healthy = true; break; }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(healthy, true, "server should start with an isolated SQLite database");

  const request = async (url, { token, body } = {}) => {
    const response = await fetch(base + url, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: response.status, data: await response.json() };
  };

  const playerId = "guest-" + "12345678-1234-4234-8234-123456789abc";
  const guest = await request("/api/auth/guest", { body: { playerId } });
  assert.equal(guest.status, 201);
  assert.equal(typeof guest.data.token, "string");

  const unauthorizedClaim = await request("/api/claim-country", { body: { countryCode: "FR" } });
  assert.equal(unauthorizedClaim.status, 401);

  const claim = await request("/api/claim-country", { token: guest.data.token, body: { countryCode: "FR" } });
  assert.equal(claim.status, 201);

  const registration = await request("/api/auth/register", {
    token: guest.data.token,
    body: { email: "player@example.test", password: "A-long-test-password-2026" }
  });
  assert.equal(registration.status, 201);

  const login = await request("/api/auth/login", {
    body: { email: "PLAYER@example.test", password: "A-long-test-password-2026" }
  });
  assert.equal(login.status, 200);
  assert.equal(login.data.playerId, playerId);

  const restoredProgress = await request("/api/claim-country", { token: login.data.token, body: { countryCode: "FR" } });
  assert.equal(restoredProgress.status, 409, "login token should resolve to the existing player's progress");

  const logout = await request("/api/auth/logout", { token: login.data.token, body: {} });
  assert.equal(logout.status, 200);

  const afterLogout = await request("/api/claim-country", { token: login.data.token, body: { countryCode: "FR" } });
  assert.equal(afterLogout.status, 401, "revoked token must no longer authorize player actions");

  const badLogin = await request("/api/auth/login", {
    body: { email: "player@example.test", password: "incorrect-password" }
  });
  assert.equal(badLogin.status, 401);
});
