// Installing Mach9 versions (mac/mach9-install.js), from a small made-up release on a local server.
"use strict";
const { afterEach, before, test } = require("node:test");
const assert = require("node:assert");
const { execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { home, mach9, fakeMach9 } = require("./helpers.js");

const VERSION = "0.9.7";
const DEST = path.join(mach9.USER_APPS, `Mach9 ${VERSION}.app`);
const TMP = path.join(home, "tmp");
const SETTINGS = path.join(home, "userData");
fs.mkdirSync(TMP);
process.env.TMPDIR = TMP;

let dmg; // the release's disk image
let answer; // how the server answers the download
let sha256;
let server;
let installer;
let stages = []; // every stage the window was shown
let ended = () => {};
const makeInstaller = (options) => {
  const changed = () => {
    const { install } = installer.state;
    if (install) stages.push(install.stage);
    if (!installer.installing()) ended(install);
  };
  installer = require("../mac/mach9-install.js")({ changed, team: "not set", ...options }); // what codesign prints for the made-up app
  return installer.refresh(); // reads the release list
};
const send = (res) => res.end(dmg);

before(async () => {
  const src = path.join(home, "dmg");
  execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", fakeMach9(src, "Mach9", VERSION)], { stdio: "ignore" });
  const file = path.join(home, "release.dmg");
  execFileSync("/usr/bin/hdiutil", ["create", "-quiet", "-volname", "Mach9", "-srcfolder", src, file]);
  dmg = fs.readFileSync(file);
  server = http.createServer((_req, res) => answer(res)).listen(0, "127.0.0.1");
  server.unref(); // lets the test end
  server.on("connection", (socket) => socket.unref());
  await new Promise((resolve) => server.once("listening", resolve));
  const realFetch = fetch;
  globalThis.fetch = async (url, options) => {
    if (!url.startsWith("https://api.github.com/")) return realFetch(`http://127.0.0.1:${server.address().port}/`, options);
    const release = (version) => ({ tag_name: `v${version}`, assets: [{ name: "Mach9.dmg", size: dmg.length, digest: `sha256:${sha256}` }] });
    return new Response(JSON.stringify([release(VERSION), release("0.8.1"), release("0.9.8-rc.1")]));
  };
  sha256 = crypto.createHash("sha256").update(dmg).digest("hex");
  await makeInstaller();
});
afterEach(() => {
  assert.deepEqual(fs.readdirSync(TMP), [], "temporary files were left behind");
  const apps = fs.existsSync(mach9.USER_APPS) ? fs.readdirSync(mach9.USER_APPS) : [];
  assert.deepEqual(apps.filter((name) => name.endsWith(".part")), [], "a half-installed app was left behind");
  fs.rmSync(mach9.USER_APPS, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { recursive: true, force: true });
  ended = () => {};
});

// Installs, and returns how it ended: null when it is installed or cancelled, otherwise the error.
const run = async () => {
  stages = [];
  const end = new Promise((resolve) => (ended = resolve));
  installer.start(VERSION);
  return end;
};
const failed = (install, during, error) => {
  assert.equal(install.stage, "error");
  assert.equal(stages.at(-2), during);
  assert.match(install.error, error);
  assert.ok(!fs.existsSync(DEST));
};

test("the list leaves out versions before 0.9.0 and test versions", () => {
  assert.deepEqual(installer.state.releases, [{ version: VERSION, size: dmg.length, sha256 }]);
});

test("without the list there is nothing to install, and it is read again later", async (t) => {
  const online = globalThis.fetch;
  t.after(() => makeInstaller());
  t.mock.method(console, "error", () => {});
  globalThis.fetch = async () => new Response("", { status: 403 });
  await makeInstaller();
  assert.deepEqual(installer.state.releases, []);
  globalThis.fetch = online;
  await installer.refresh();
  assert.equal(installer.state.releases.length, 1);
});

test("installs and selects the version", async () => {
  answer = send;
  assert.equal(await run(), null);
  assert.deepEqual([...new Set(stages)], ["download", "install"]);
  assert.equal(mach9.current().app, DEST);
});

test("replaces an app of the same name", async () => {
  answer = send;
  fakeMach9(mach9.USER_APPS, `Mach9 ${VERSION}`, "0.9.9");
  assert.equal(await run(), null);
  assert.equal(mach9.plistValue(DEST, "CFBundleShortVersionString"), VERSION);
});

test("a changed file is refused", async () => {
  answer = (res) => res.end(Buffer.alloc(dmg.length));
  failed(await run(), "download", /does not match the SHA-256/);
});

test("a file that is too large is refused", async () => {
  answer = (res) => res.end(Buffer.concat([dmg, Buffer.from("more")]));
  failed(await run(), "download", /larger than the published file/);
});

test("an HTTP error is shown", async () => {
  answer = (res) => res.writeHead(404).end();
  failed(await run(), "download", /HTTP 404/);
});

test("an error can be cleared, a running install cannot", async () => {
  answer = (res) => res.writeHead(503).end();
  assert.equal((await run()).stage, "error");
  installer.clearError();
  assert.equal(installer.state.install, null);
  answer = (res) => {
    installer.clearError();
    assert.equal(installer.state.install.stage, "download");
    send(res);
  };
  assert.equal(await run(), null);
});

test("cancel leaves nothing behind", async () => {
  answer = (res) => {
    res.write(dmg.subarray(0, 1000));
    setTimeout(() => installer.cancel(), 100);
  };
  assert.equal(await run(), null);
  assert.ok(!fs.existsSync(DEST));
});

test("no disk space, then no temporary folder, then a retry that works", async (t) => {
  answer = send;
  const statfs = t.mock.method(fs, "statfsSync", () => ({ bavail: 0, bsize: 4096 }));
  failed(await run(), "download", /not enough free disk space/);
  statfs.mock.restore();
  process.env.TMPDIR = path.join(home, "missing");
  failed(await run(), "download", /ENOENT/);
  process.env.TMPDIR = TMP;
  assert.equal(await run(), null);
});

test("installed, but the choice cannot be saved", async () => {
  answer = send;
  fs.writeFileSync(SETTINGS, ""); // a file where the settings folder should be
  assert.match((await run()).error, /^it is installed, but could not be selected/);
  assert.ok(fs.existsSync(DEST));
});

test("a download that stops ends with an error", async () => {
  await makeInstaller({ stallMs: 500 });
  answer = (res) => res.write(dmg.subarray(0, 1000));
  failed(await run(), "download", /no data for a minute/);
});

test("an app not signed by Mach9's developer is refused", async () => {
  await makeInstaller({ team: undefined });
  answer = send;
  failed(await run(), "install", /not signed by Mach9's developer/);
});
