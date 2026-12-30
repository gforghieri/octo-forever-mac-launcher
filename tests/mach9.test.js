// Which Mach9 and DirectX the launcher uses (mac/mach9.js).
"use strict";
const { beforeEach, test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { home, mach9, fakeMach9 } = require("./helpers.js");

const settings = path.join(home, "userData/mac-settings.json");
const install = (version) => fakeMach9(mach9.USER_APPS, `Mach9 ${version}`, version);
beforeEach(() => {
  fs.rmSync(mach9.USER_APPS, { recursive: true, force: true });
  fs.rmSync(settings, { force: true });
});

test("nothing installed", () => {
  assert.deepEqual(mach9.current(), { app: "", graphics: "d3d11", mach9: [] });
  assert.equal(process.env.OCTO_MACH9_APP, "");
});

test("versions that crash the game are left out", () => {
  install("0.5.0");
  install("0.8.1");
  const good = install("0.4.0");
  assert.deepEqual(mach9.current().mach9, [{ app: good, version: "0.4.0", mullion: false }]);
});

test("0.4.0 is used until the user chooses", () => {
  const rc = install("0.9.0-rc.1");
  const stable = install("0.4.0");
  assert.equal(mach9.current().app, stable);
  assert.equal(mach9.choose({ app: rc }).app, rc);
  assert.equal(mach9.current().app, rc);
  assert.equal(process.env.OCTO_MACH9_VERSION, "0.9.0-rc.1");
  assert.equal(process.env.OCTO_MACH9_MULLION, "1");
});

test("DirectX 12 switches to a Mach9 that has it, and 0.4.0 back to DirectX 11", () => {
  const rc = install("0.9.0-rc.1");
  const stable = install("0.4.0");
  let state = mach9.choose({ graphics: "d3d12" });
  assert.deepEqual([state.app, state.graphics, process.env.OCTO_GRAPHICS], [rc, "d3d12", "d3d12"]);
  state = mach9.choose({ app: stable });
  assert.deepEqual([state.app, state.graphics, process.env.OCTO_GRAPHICS], [stable, "d3d11", "d3d11"]);
});

test("DirectX 12 uses the newest version", () => {
  install("0.4.0");
  install("0.9.0-rc.1");
  install("0.9.0");
  const newest = install("0.9.2");
  assert.equal(mach9.choose({ graphics: "d3d12" }).app, newest);
});

test("DirectX 12 is not used without a Mach9 that has it", () => {
  install("0.4.0");
  assert.equal(mach9.choose({ graphics: "d3d12" }).graphics, "d3d11");
});

test("a removed Mach9, unknown choices and broken settings fall back", () => {
  const stable = install("0.4.0");
  const rc = install("0.9.0-rc.1");
  mach9.choose({ app: rc, graphics: "d3d12" });
  fs.rmSync(rc, { recursive: true });
  assert.deepEqual([mach9.current().app, mach9.current().graphics], [stable, "d3d11"]);
  assert.equal(mach9.choose({ app: "/bin/sh", graphics: "vulkan" }).app, stable);
  fs.writeFileSync(settings, "{");
  assert.equal(mach9.current().app, stable);
});
