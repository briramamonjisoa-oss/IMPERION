const test = require("node:test");
const assert = require("node:assert/strict");
const { assessPoliticalCrisis } = require("../server/political-stability");

test("no crisis when legitimacy and stability are healthy", () => {
  assert.equal(assessPoliticalCrisis(70, 65), null);
});

test("moderate crisis is triggered below 35", () => {
  assert.deepEqual(assessPoliticalCrisis(30, 50), { severity: "moderate", cause: "legitimacy" });
});

test("severe crisis is triggered below 20", () => {
  assert.deepEqual(assessPoliticalCrisis(60, 12), { severity: "severe", cause: "stability" });
});

test("invalid metrics do not create a crisis", () => {
  assert.equal(assessPoliticalCrisis(Number.NaN, 20), null);
});
