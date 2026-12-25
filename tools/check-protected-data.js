"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const lock = JSON.parse(fs.readFileSync(path.join(root, "data/protected-data-lock.json"), "utf8"));
const failures = [];

for (const [relativePath, expectedSha] of Object.entries(lock.files)) {
  const absolutePath = path.join(root, relativePath);
  if (!fs.existsSync(absolutePath)) {
    failures.push(`${relativePath}: missing protected file`);
    continue;
  }
  const content = fs.readFileSync(absolutePath);
  const actualSha = crypto.createHash("sha1")
    .update(`blob ${content.length}\0`)
    .update(content)
    .digest("hex");
  if (actualSha !== expectedSha) {
    failures.push(`${relativePath}: protected data changed (expected ${expectedSha}, got ${actualSha})`);
  }
}

if (failures.length) {
  console.error("IMPERION protected geographic/gameplay data check failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  console.error("Do not modify these datasets without explicit user authorization.");
  process.exitCode = 1;
} else {
  console.log(`Protected data check passed (${Object.keys(lock.files).length} files unchanged).`);
}
