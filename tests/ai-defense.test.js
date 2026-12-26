"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DEFENSE_PRIORITY, selectAIDefenseBuilding } = require("../server/ai-defense");

const specs = {
  fortress: { cost: { wood: 180, stone: 260, gold: 100, iron: 60 } },
  bastion: { cost: { wood: 120, stone: 240, gold: 55, iron: 25 } },
  gatehouse: { cost: { wood: 100, stone: 180, gold: 35 } },
  curtain_wall: { cost: { wood: 90, stone: 220, gold: 25 } },
  stone_wall: { cost: { wood: 60, stone: 140 } },
  watchtower: { cost: { wood: 80, stone: 70, gold: 15 } },
  palisade: { cost: { wood: 90, stone: 10 } }
};

test("wartime AI selects the strongest affordable missing defense first", () => {
  const economy = { wood: 200, stone: 300, gold: 100, iron: 0 };
  assert.equal(selectAIDefenseBuilding([], economy, specs), "gatehouse");
});

test("wartime AI skips defenses already built and unaffordable options", () => {
  const economy = { wood: 200, stone: 300, gold: 100, iron: 0 };
  assert.equal(
    selectAIDefenseBuilding(["gatehouse"], economy, specs),
    "curtain_wall"
  );
});

test("wartime AI returns null when every defense is built or unaffordable", () => {
  const economy = { wood: 0, stone: 0, gold: 0, iron: 0 };
  assert.equal(selectAIDefenseBuilding([], economy, specs), null);
  assert.deepEqual(DEFENSE_PRIORITY, [
    "fortress", "bastion", "gatehouse", "curtain_wall",
    "stone_wall", "watchtower", "palisade"
  ]);
});
