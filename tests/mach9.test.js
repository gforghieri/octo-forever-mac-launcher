// Which Mach9 and DirectX the launcher uses (mac/mach9.js).
"use strict";
const { beforeEach, test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { home, mach9, fakeMach9 } = require("./helpers.js");

const settings = path.join(home, "userData/mac-settings.json");
const install = (version) => fakeMach9(mach9.USER_APPS, `Mach9 ${version}`, version);
const save = (value) => {
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(settings, JSON.stringify(value));
};
const used = ({ version, graphics }) => [version, graphics];
beforeEach(() => {
  process.getSystemVersion = () => "27.0.0";
  fs.rmSync(mach9.USER_APPS, { recursive: true, force: true });
  fs.rmSync(settings, { force: true });
});

test("nothing installed", () => {
  assert.deepEqual(mach9.current(), { app: "", version: "", graphics: "d3d11", installed: [] });
  assert.equal(process.env.OCTO_MACH9_APP, "");
});

test("versions that crash the game are left out", () => {
  install("0.5.0");
  install("0.8.1");
  const good = install("0.4.0");
  assert.deepEqual(mach9.current().installed, [{ app: good, version: "0.4.0" }]);
});

test("only versions newer than the recommended one are not tested yet", () => {
  assert.deepEqual(["0.4.0", "0.9.0-rc.1", mach9.recommended(), "0.9.99", "1.0.0"].map(mach9.isTested), [true, true, true, false, false]);
});

test("until the user chooses: 0.9.2 with DirectX 12 on macOS 27, 0.4.0 with DirectX 11 before it", () => {
  for (const version of ["0.4.0", "0.9.2", "0.9.3"]) install(version);
  assert.deepEqual(used(mach9.current()), ["0.9.2", "d3d12"]);
  assert.deepEqual([process.env.OCTO_MACH9_VERSION, process.env.OCTO_MACH9_MULLION, process.env.OCTO_GRAPHICS], ["0.9.2", "1", "d3d12"]);
  process.getSystemVersion = () => "26.4";
  assert.deepEqual(used(mach9.current()), ["0.4.0", "d3d11"]);
  assert.deepEqual([process.env.OCTO_MACH9_MULLION, process.env.OCTO_GRAPHICS], ["", "d3d11"]);
});

test("every version works with DirectX 11, and choices are kept", () => {
  install("0.9.2");
  const other = install("0.9.1");
  assert.deepEqual(used(mach9.choose({ graphics: "d3d11" })), ["0.9.2", "d3d11"]);
  assert.deepEqual(used(mach9.choose({ app: other })), ["0.9.1", "d3d11"]);
  assert.deepEqual(used(mach9.current()), ["0.9.1", "d3d11"]);
});

test("DirectX 12 comes back after using a Mach9 without it", () => {
  const old = install("0.4.0");
  const recent = install("0.9.2");
  mach9.choose({ graphics: "d3d12" });
  assert.deepEqual(used(mach9.choose({ app: old })), ["0.4.0", "d3d11"]);
  assert.deepEqual(used(mach9.choose({ app: recent })), ["0.9.2", "d3d12"]);
});

test("choosing DirectX 12 switches to the newest Mach9 that has it", () => {
  const old = install("0.4.0");
  for (const version of ["0.9.0-rc.1", "0.9.0", "0.9.2"]) install(version);
  mach9.choose({ app: old });
  assert.deepEqual(used(mach9.choose({ graphics: "d3d12" })), ["0.9.2", "d3d12"]);
});

test("DirectX 12 is not used without a Mach9 that has it", () => {
  install("0.4.0");
  assert.deepEqual(used(mach9.choose({ graphics: "d3d12" })), ["0.4.0", "d3d11"]);
});

test("settings of older launchers keep their DirectX", () => {
  const app = install("0.9.2");
  save({ mach9App: app, graphics: "d3d12" });
  assert.equal(mach9.current().graphics, "d3d12");
  save({ mach9App: app }); // DirectX 11 was the default then
  assert.equal(mach9.current().graphics, "d3d11");
});

test("a removed Mach9, unknown choices and broken settings fall back", () => {
  install("0.4.0");
  const recent = install("0.9.1");
  mach9.choose({ app: recent, graphics: "d3d12" });
  fs.rmSync(recent, { recursive: true });
  assert.deepEqual(used(mach9.current()), ["0.4.0", "d3d11"]);
  assert.equal(mach9.choose({ app: "/bin/sh", graphics: "vulkan" }).version, "0.4.0");
  fs.writeFileSync(settings, "{");
  assert.equal(mach9.current().version, "0.4.0");
});
