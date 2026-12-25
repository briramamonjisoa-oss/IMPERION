"use strict";

function parseStreetNode(value) {
  const match = /^street-(\\d+)-(\\d+)$/.exec(String(value || ""));
  return match ? { x: Number(match[1]), y: Number(match[2]) } : null;
}

function resolveUrbanContact(firstNode, secondNode) {
  const first = parseStreetNode(firstNode);
  const second = parseStreetNode(secondNode);
  if (!first || !second) return null;
  const distance = Math.abs(first.x - second.x) + Math.abs(first.y - second.y);
  if (distance > 1) return null;
  return { nodeId: distance === 0 ? firstNode : secondNode, distance };
}

module.exports = { resolveUrbanContact };
