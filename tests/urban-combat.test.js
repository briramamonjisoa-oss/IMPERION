"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveUrbanContact } = require("../server/urban-combat");

test("groups on the same intersection make contact", () => {
  assert.deepEqual(resolveUrbanContact("street-2-2", "street-2-2"), { nodeId: "street-2-2", distance: 0 });
});

test("groups on adjacent intersections make contact", () => {
  assert.deepEqual(resolveUrbanContact("street-1-2", "street-2-2"), { nodeId: "street-2-2", distance: 1 });
});

test("groups separated by more than one street do not make contact", () => {
  assert.equal(resolveUrbanContact("street-0-0", "street-3-3"), null);
});

test("unknown street nodes cannot create contact", () => {
  assert.equal(resolveUrbanContact("street-0-0", "unknown"), null);
});
