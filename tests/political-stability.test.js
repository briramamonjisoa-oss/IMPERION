const test = require("node:test");
const assert = require("node:assert/strict");
const { assessPoliticalCrisis, assessPoliticalUpheaval } = require("../server/political-stability");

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

test("civil war takes precedence when legitimacy and stability collapse", () => {
  assert.equal(assessPoliticalUpheaval(15, 5), "civil_war");
});

test("revolution follows an extreme legitimacy collapse", () => {
  assert.equal(assessPoliticalUpheaval(8, 40), "revolution");
});

test("a coup follows an extreme stability collapse", () => {
  assert.equal(assessPoliticalUpheaval(45, 9), "coup");
});

test("healthy or invalid indicators do not trigger upheaval", () => {
  assert.equal(assessPoliticalUpheaval(50, 50), null);
  assert.equal(assessPoliticalUpheaval("bad", 2), null);
});
