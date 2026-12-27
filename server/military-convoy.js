"use strict";

function distanceKm(a, b) {
  const lat1 = Number(a.y) * Math.PI / 180;
  const lat2 = Number(b.y) * Math.PI / 180;
  const dLat = lat2 - lat1;
  const dLon = (Number(b.x) - Number(a.x)) * Math.PI / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

function pointToSegmentDistance(point, start, end, progress = 1) {
  const t = Math.max(0, Math.min(1, Number(progress) || 0));
  const dx = (Number(end.x) - Number(start.x)) * t;
  const dy = (Number(end.y) - Number(start.y)) * t;
  const px = Number(point.x) - Number(start.x);
  const py = Number(point.y) - Number(start.y);
  const lengthSquared = dx * dx + dy * dy;
  const projection = lengthSquared ? Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSquared)) : 0;
  return Math.hypot(px - projection * dx, py - projection * dy);
}

function convoyProgress(dispatchedAt, arrivesAt, now) {
  const duration = Math.max(1, Number(arrivesAt) - Number(dispatchedAt));
  return Math.max(0, Math.min(1, (Number(now) - Number(dispatchedAt)) / duration));
}

module.exports = { distanceKm, pointToSegmentDistance, convoyProgress };
