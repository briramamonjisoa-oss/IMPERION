function assessPoliticalCrisis(legitimacy, stability) {
  const score = Math.min(Number(legitimacy), Number(stability));
  if (!Number.isFinite(score)) return null;
  if (score < 20) return { severity: "severe", cause: legitimacy <= stability ? "legitimacy" : "stability" };
  if (score < 35) return { severity: "moderate", cause: legitimacy <= stability ? "legitimacy" : "stability" };
  return null;
}

module.exports = { assessPoliticalCrisis };
