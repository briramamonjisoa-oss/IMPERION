"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  TECH_TREE,
  getTech,
  isTechUnlocked,
  calculateProductionMultiplier,
  getCurrentEra
} = require("../server/research");

test("technology tree covers every planned historical era", () => {
  assert.deepEqual([...new Set(TECH_TREE.map(tech => tech.era))], [
    "Antiquité",
    "Moyen Âge",
    "Renaissance",
    "Révolution industrielle",
    "Ère moderne",
    "Ère contemporaine",
    "Technologies du futur"
  ]);
});

test("unknown technologies cannot be researched", () => {
  assert.equal(getTech("invented_technology"), null);
  assert.equal(isTechUnlocked("invented_technology", []), false);
});

test("antiquity research starts immediately and later eras require prerequisites", () => {
  assert.equal(isTechUnlocked("agricultural_rotation", []), true);
  assert.equal(isTechUnlocked("masonry", []), false);
  assert.equal(isTechUnlocked("masonry", ["agricultural_rotation"]), true);
  assert.equal(isTechUnlocked("feudal_organization", ["agricultural_rotation", "masonry"]), false);
  assert.equal(isTechUnlocked("feudal_organization", ["agricultural_rotation", "masonry", "iron_working"]), true);
});

test("production bonuses stack only for completed technologies and matching resources", () => {
  assert.equal(calculateProductionMultiplier([], "food"), 1);
  assert.equal(calculateProductionMultiplier(["agricultural_rotation"], "food"), 1.15);
  assert.equal(calculateProductionMultiplier(["agricultural_rotation"], "wood"), 1);
  assert.equal(calculateProductionMultiplier(["agricultural_rotation", "electrification"], "food"), 1.25);
});

test("current era follows the furthest completed technology", () => {
  assert.equal(getCurrentEra([]), "Antiquité");
  assert.equal(getCurrentEra(["agricultural_rotation", "masonry", "iron_working"]), "Antiquité");
  assert.equal(getCurrentEra(["agricultural_rotation", "masonry", "iron_working", "feudal_organization", "mechanical_engineering"]), "Moyen Âge");
  assert.equal(getCurrentEra(["fusion_energy"]), "Technologies du futur");
});

test("advanced military and infrastructure unlocks are attached to research", () => {
  assert.ok(getTech("iron_working").unlocks.includes("siege"));
  assert.ok(getTech("masonry").unlocks.includes("stone_wall"));
  assert.ok(getTech("feudal_organization").unlocks.includes("fortress"));
  assert.ok(getTech("steam_power").unlocks.includes("oil_well"));
});
