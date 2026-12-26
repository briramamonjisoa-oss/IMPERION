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

module.exports = { assessPoliticalCrisis, assessPoliticalUpheaval };
