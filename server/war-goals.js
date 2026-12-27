"use strict";

function calculateWarGoalProgress(goal, state) {
  if (!goal || !state) return { progress: 0, status: "active" };
  if (goal.goal_type === "capture_territory") {
    const territory = (state.territories || []).find(item => item.territory_id === goal.target_territory_id);
    const achieved = Boolean(territory && territory.owner_country === goal.country_code);
    return { progress: achieved ? 100 : 0, status: achieved ? "achieved" : "active" };
  }
  if (goal.goal_type === "eliminate_army") {
    const remaining = (state.units || [])
      .filter(unit => unit.country_code === goal.target_country)
      .reduce((sum, unit) => sum + Math.max(0, Number(unit.quantity) || 0), 0);
    const baseline = Math.max(1, Number(goal.baseline_quantity) || 1);
    const progress = Math.max(0, Math.min(100, Math.round((1 - remaining / baseline) * 100)));
    return { progress, status: remaining === 0 ? "achieved" : "active", remaining_enemy_units: remaining };
  }
  return { progress: 0, status: "invalid" };
}

module.exports = { calculateWarGoalProgress };
