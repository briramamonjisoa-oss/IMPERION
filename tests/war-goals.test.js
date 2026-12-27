"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { calculateWarGoalProgress } = require("../server/war-goals");

test("capture territory objective completes only when the target territory is controlled", () => {
  const goal = { goal_type:"capture_territory", country_code:"FR", target_territory_id:"province-1" };
  assert.deepEqual(calculateWarGoalProgress(goal,{territories:[{territory_id:"province-1",owner_country:"DE"}]}),{progress:0,status:"active"});
  assert.deepEqual(calculateWarGoalProgress(goal,{territories:[{territory_id:"province-1",owner_country:"FR"}]}),{progress:100,status:"achieved"});
});

test("eliminate army objective tracks destroyed enemy strength and completes at zero", () => {
  const goal = { goal_type:"eliminate_army", target_country:"DE", baseline_quantity:100 };
  assert.deepEqual(calculateWarGoalProgress(goal,{units:[{country_code:"DE",quantity:25},{country_code:"FR",quantity:80}]}),{progress:75,status:"active",remaining_enemy_units:25});
  assert.deepEqual(calculateWarGoalProgress(goal,{units:[{country_code:"FR",quantity:80}]}),{progress:100,status:"achieved",remaining_enemy_units:0});
});

test("invalid or absent war goal state never reports a false victory", () => {
  assert.deepEqual(calculateWarGoalProgress(null,{}),{progress:0,status:"active"});
  assert.deepEqual(calculateWarGoalProgress({goal_type:"unknown"},{}),{progress:0,status:"invalid"});
});
