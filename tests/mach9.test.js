// Which Mach9 the launcher uses (mac/mach9.js).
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
  assert.deepEqual(mach9.current(), { app: "", version: "", installed: [] });
  assert.equal(process.env.OCTO_MACH9_APP, "");
});

test("only final versions from 0.9.0 on are used, newest first", () => {
  for (const version of ["0.4.0", "0.8.1", "0.9.0-rc.1", "0.9.0", "0.9.2", "0.10.0", "1.0.0"]) install(version);
  assert.deepEqual(mach9.current().installed.map((m) => m.version), ["1.0.0", "0.10.0", "0.9.2", "0.9.0"]);
});

test("only versions newer than the recommended one are not tested yet", () => {
  assert.deepEqual(["0.9.0", mach9.NEWEST_TESTED, "0.9.99", "1.0.0"].map(mach9.isTested), [true, true, false, false]);
});

test("the recommended version is used until the user chooses, and the choice is kept", () => {
  const other = install("0.9.1");
  install(mach9.NEWEST_TESTED);
  install("0.9.99");
  assert.equal(mach9.current().version, mach9.NEWEST_TESTED);
  assert.equal(mach9.choose(other).version, "0.9.1");
  assert.equal(mach9.current().app, other);
  assert.deepEqual([process.env.OCTO_MACH9_APP, process.env.OCTO_MACH9_VERSION], [other, "0.9.1"]);
});

test("a removed or no longer supported Mach9, an unknown choice and broken settings fall back", () => {
  const good = install("0.9.1");
  const removed = install("0.9.0");
  mach9.choose(removed);
  fs.rmSync(removed, { recursive: true });
  assert.equal(mach9.current().app, good);
  fs.writeFileSync(settings, JSON.stringify({ mach9App: install("0.4.0"), graphics: "d3d11" })); // from an older launcher
  assert.equal(mach9.current().app, good);
  assert.equal(mach9.choose("/bin/sh").app, good);
  fs.writeFileSync(settings, "{");
  assert.equal(mach9.current().app, good);
});
