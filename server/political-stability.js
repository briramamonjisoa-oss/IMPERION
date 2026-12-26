function assessPoliticalCrisis(legitimacy, stability) {
  const score = Math.min(Number(legitimacy), Number(stability));
  if (!Number.isFinite(score)) return null;
  if (score < 20) return { severity: "severe", cause: legitimacy <= stability ? "legitimacy" : "stability" };
  if (score < 35) return { severity: "moderate", cause: legitimacy <= stability ? "legitimacy" : "stability" };
  return null;
}

function assessPoliticalUpheaval(legitimacy, stability) {
  const l = Number(legitimacy);
  const s = Number(stability);
  if (!Number.isFinite(l) || !Number.isFinite(s)) return null;
  if (s <= 8 && l <= 20) return "civil_war";
  if (l <= 10) return "revolution";
  if (s <= 10) return "coup";
  return null;
}

function resolveCivilWarFront(governmentStrength, rebelStrength) {
  const government = Math.max(0, Math.floor(Number(governmentStrength) || 0));
  const rebels = Math.max(0, Math.floor(Number(rebelStrength) || 0));
  const losses = (strength, rate) => strength > 0 ? Math.min(strength, Math.max(1, Math.floor(strength * rate))) : 0;
  if (rebels === 0 && government === 0) return { governmentLosses: 0, rebelLosses: 0, controller: null, status: "abandoned" };
  if (rebels === 0) return { governmentLosses: 0, rebelLosses: 0, controller: "government", status: "government_victory" };
  if (government === 0) return { governmentLosses: 0, rebelLosses: 0, controller: "rebel", status: "rebel_victory" };
  if (rebels > government * 1.2) return { governmentLosses: losses(government, 0.08), rebelLosses: losses(rebels, 0.02), controller: "rebel", status: "rebel_advantage" };
  if (government > rebels * 1.2) return { governmentLosses: losses(government, 0.02), rebelLosses: losses(rebels, 0.08), controller: "government", status: "government_advantage" };
  return { governmentLosses: losses(government, 0.03), rebelLosses: losses(rebels, 0.03), controller: null, status: "contested" };
}

module.exports = { assessPoliticalCrisis, assessPoliticalUpheaval, resolveCivilWarFront };
