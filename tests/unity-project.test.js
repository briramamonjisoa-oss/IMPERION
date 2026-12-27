"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "..", "client-unity");
const scenePath = "Assets/Scenes/ImperionWorld.unity";

test("Unity project registers its launchable Imperion world scene", () => {
  const scene = fs.readFileSync(path.join(projectRoot, scenePath), "utf8");
  const sceneMeta = fs.readFileSync(path.join(projectRoot, scenePath + ".meta"), "utf8");
  const buildSettings = fs.readFileSync(path.join(projectRoot, "ProjectSettings/EditorBuildSettings.asset"), "utf8");
  const version = fs.readFileSync(path.join(projectRoot, "ProjectSettings/ProjectVersion.txt"), "utf8");

  const guid = sceneMeta.match(/^guid: ([a-f0-9]{32})$/m)?.[1];
  assert.ok(guid, "startup scene must have a stable Unity asset GUID");
  assert.ok(buildSettings.includes("path: " + scenePath), "startup scene must be included in build settings");
  assert.ok(buildSettings.includes("guid: " + guid), "build settings must reference the scene GUID");
  assert.match(version, /m_EditorVersion: 2022\.3\./, "project must target the documented Unity 2022.3 LTS editor");
  assert.match(scene, /m_Name: Main Camera/);
  assert.match(scene, /m_TagString: MainCamera/);
  assert.match(scene, /m_Orthographic: 1/);
  assert.match(scene, /m_OrthographicSize: 10\.4/);
  assert.match(scene, /m_NearClipPlane: 0\.3/);
  assert.match(scene, /m_FarClipPlane: 1000/);
});
