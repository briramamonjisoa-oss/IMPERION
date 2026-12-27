"use strict";

const PEACE_TREATY_DURATION_MS = 24 * 60 * 60 * 1000;

function shouldAIGrantPeace({ personality = "balanced", requesterStrength = 0, defenderStrength = 0 }) {
  const requester = Math.max(0, Number(requesterStrength) || 0);
  const defender = Math.max(0, Number(defenderStrength) || 0);
  if (requester <= 0) return false;
  const ratio = defender / requester;
  if (personality === "military") return ratio <= 0.8;
  if (personality === "balanced" || personality === "industrial") return ratio <= 1.25;
  return ratio <= 1;
}

function peaceTreatyExpiry(now = Date.now()) {
  return now + PEACE_TREATY_DURATION_MS;
}

module.exports = { PEACE_TREATY_DURATION_MS, shouldAIGrantPeace, peaceTreatyExpiry };
