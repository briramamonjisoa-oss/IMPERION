"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  TECH_TREE,
  getTech,
  isTechUnlocked,
  calculateProductionMultiplier,
  getCurrentEra,
  selectAffordableResearch,
  selectAIResearch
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


test("AI research selection chooses only the first affordable unlocked technology", () => {
  assert.equal(selectAffordableResearch([], { food: 99, wood: 180 }), null);
  const first = selectAffordableResearch([], { food: 250, wood: 180 });
  assert.equal(first.id, "agricultural_rotation");
  const next = selectAffordableResearch(["agricultural_rotation"], { wood: 100, stone: 120, food: 200 });
  assert.equal(next.id, "masonry");
  const noAffordable = selectAffordableResearch(["agricultural_rotation"], { wood: 20, stone: 20, food: 10 });
  assert.equal(noAffordable, null);
});

test("military AI prioritizes iron working while balanced AI follows the historical sequence", () => {
  const completed = ["agricultural_rotation"];
  const economy = { wood: 200, stone: 200, food: 200, iron: 100, gold: 100 };
  assert.equal(selectAIResearch(completed, economy, "military").id, "iron_working");
  assert.equal(selectAIResearch(completed, economy, "balanced").id, "masonry");
});

test("industrial AI prioritizes its infrastructure path and wartime military research", () => {
  const completed = ["agricultural_rotation", "masonry"];
  const economy = { wood: 500, stone: 500, food: 500, iron: 500, gold: 500, coal: 500, oil: 500 };
  assert.equal(selectAIResearch(completed, economy, "industrial").id, "iron_working");
  assert.equal(selectAIResearch(completed, economy, "military", true).id, "iron_working");
});

test("AI research never skips prerequisites or spends resources it cannot afford", () => {
  assert.equal(selectAIResearch([], { food: 99, wood: 1000 }, "military"), null);
  assert.equal(selectAIResearch(["agricultural_rotation"], { wood: 20, stone: 20, food: 20 }, "industrial"), null);
});
