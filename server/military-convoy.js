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

function canEscortRepel(escortType, escortQuantity, enemyType, enemyQuantity) {
  const power = { villager: 1, infantry: 5, archer: 4, cavalry: 7, scout: 2, siege: 9, knight: 10, trebuchet: 12, musket: 8, tank: 16, artillery: 14 };
  const escort = Math.max(0, Number(escortQuantity) || 0) * (power[escortType] || 1);
  const enemy = Math.max(0, Number(enemyQuantity) || 0) * (power[enemyType] || 1);
  return escort > 0 && escort >= enemy;
}

function unitCombatPower(type, quantity) {
  const power = { villager: 1, infantry: 5, archer: 4, cavalry: 7, scout: 2, siege: 9, knight: 10, trebuchet: 12, musket: 8, tank: 16, artillery: 14 };
  return Math.max(0, Number(quantity) || 0) * (power[type] || 1);
}

function resolveConvoyEscort(escort, nearbyEnemies = []) {
  const escortPower = escort ? unitCombatPower(escort.unit_type, escort.quantity) : 0;
  const enemyPower = nearbyEnemies.reduce((sum, enemy) => sum + unitCombatPower(enemy.unit_type, enemy.quantity), 0);
  return { escortPower, enemyPower, protected: escortPower > 0 && escortPower >= enemyPower };
}

function convoyProgress(dispatchedAt, arrivesAt, now) {
  const duration = Math.max(1, Number(arrivesAt) - Number(dispatchedAt));
  return Math.max(0, Math.min(1, (Number(now) - Number(dispatchedAt)) / duration));
}

module.exports = { distanceKm, pointToSegmentDistance, convoyProgress, canEscortRepel, unitCombatPower, resolveConvoyEscort };
