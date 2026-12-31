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
  assert.deepEqual(mach9.current(), { app: "", version: "", directX: "12", installed: [] });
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
  assert.equal(mach9.choose({ app: other }).version, "0.9.1");
  assert.equal(mach9.current().app, other);
  assert.deepEqual([process.env.OCTO_MACH9_APP, process.env.OCTO_MACH9_VERSION], [other, "0.9.1"]);
});

test("a removed or no longer supported Mach9, an unknown choice and broken settings fall back", () => {
  const good = install("0.9.1");
  const removed = install("0.9.0");
  mach9.choose({ app: removed });
  fs.rmSync(removed, { recursive: true });
  assert.equal(mach9.current().app, good);
  fs.writeFileSync(settings, JSON.stringify({ mach9App: install("0.4.0"), graphics: "d3d11" })); // from an older launcher
  assert.equal(mach9.current().app, good);
  assert.equal(mach9.choose({ app: "/bin/sh" }).app, good);
  fs.writeFileSync(settings, "{");
  assert.equal(mach9.current().app, good);
});

test("a new client's first two starts use DirectX 11, later ones DirectX 12", () => {
  assert.equal(mach9.directX11Start(), 1); // no game yet
  const game = path.join(home, "Games/Octo Forever");
  const saved = path.join(home, "userData/forever-beta.json");
  fs.mkdirSync(path.dirname(saved), { recursive: true });
  fs.writeFileSync(saved, JSON.stringify({ installDir: game, gameFolder: "_forever_" }));
  assert.equal(mach9.directX11Start(), 1); // never started
  fs.mkdirSync(path.join(game, "_forever_/WTF"), { recursive: true });
  for (const [count, start] of [["1\r\n", 2], ["2\r\n", 0], ["3", 0], ["", 1]]) {
    fs.writeFileSync(path.join(game, "_forever_/WTF/.octo-gxapi-starts"), count);
    assert.equal(mach9.directX11Start(), start);
  }
});

test("DirectX 12 is used until the user chooses 11, and each choice keeps the other", () => {
  install(mach9.NEWEST_TESTED);
  const other = install("0.9.1");
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(settings, JSON.stringify({ mach9App: other, graphics: "d3d11" })); // from an older launcher
  assert.equal(mach9.current().directX, "12");
  mach9.choose({ directX: "11" });
  assert.deepEqual([mach9.current().app, mach9.current().directX, process.env.OCTO_DIRECTX], [other, "11", "11"]);
  assert.equal(mach9.choose({ app: other }).directX, "11");
  assert.equal(mach9.choose({ directX: "vulkan" }).directX, "11");
  assert.equal(mach9.choose({ directX: "12" }).directX, "12");
});
