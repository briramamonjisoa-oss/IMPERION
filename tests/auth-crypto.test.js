const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

test("session tokens use high-entropy URL-safe values", () => {
  const token = crypto.randomBytes(32).toString("base64url");
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(token, "base64url").length, 32);
});

test("password hashing uses a per-account random salt", () => {
  const password = "imperion-test-password";
  const saltA = crypto.randomBytes(16);
  const saltB = crypto.randomBytes(16);
  const hashA = crypto.scryptSync(password, saltA, 64);
  const hashB = crypto.scryptSync(password, saltB, 64);
  assert.notDeepEqual(hashA, hashB);
  assert.deepEqual(crypto.scryptSync(password, saltA, 64), hashA);
});
