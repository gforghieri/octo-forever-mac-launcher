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
const { home, mach9, fakeMach9, invoke } = require("./helpers.js");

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
let shown = []; // every state the window was sent
let onState = () => {};
const broadcast = (_channel, state) => {
  shown.push(state);
  onState(state);
};
const makeInstaller = (options) => require("../mac/mach9-install.js")({ broadcast, changed: () => {}, ...options });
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
    return new Response(JSON.stringify([release(VERSION), release("0.8.1")]));
  };
  sha256 = crypto.createHash("sha256").update(dmg).digest("hex");
  makeInstaller({ team: "not set" }); // what codesign prints for the made-up app
  await invoke("mac:mach9:versions"); // reads the release list
});
afterEach(() => {
  assert.deepEqual(fs.readdirSync(TMP), [], "temporary files were left behind");
  const apps = fs.existsSync(mach9.USER_APPS) ? fs.readdirSync(mach9.USER_APPS) : [];
  assert.deepEqual(apps.filter((name) => name.endsWith(".part")), [], "a half-installed app was left behind");
  fs.rmSync(mach9.USER_APPS, { recursive: true, force: true });
  fs.rmSync(SETTINGS, { recursive: true, force: true });
  onState = () => {};
});

// Starts an install and waits until it ends: done, error, or null (cancelled).
const run = async (graphics) => {
  shown = [];
  const end = new Promise((resolve) => {
    const also = onState;
    onState = (state) => {
      also(state);
      if (!state || ["done", "error"].includes(state.stage)) resolve(state);
    };
  });
  await invoke("mac:mach9:start", VERSION, graphics);
  return end;
};
const failed = (state, stage, error) => {
  assert.deepEqual([state.stage, state.failedAt], ["error", stage]);
  assert.match(state.error, error);
  assert.ok(!fs.existsSync(DEST));
};

test("the list has the tested and the published versions, without those that crash", async () => {
  const { list, offline } = await invoke("mac:mach9:versions");
  assert.equal(offline, false);
  assert.deepEqual(list.map((v) => [v.version, v.recommended, v.tested]), [["0.4.0", true, true], [VERSION, false, false], ["0.9.2", false, true], ["0.9.1", false, true], ["0.9.0", false, true], ["0.9.0-rc.1", false, true]]);
});

test("installs and selects the version", async () => {
  answer = send;
  const state = await run("d3d12");
  assert.deepEqual([state.stage, state.selected, state.graphics], ["done", true, "d3d12"]);
  assert.deepEqual([...new Set(shown.map((s) => s.stage))], ["download", "check", "copy", "verify", "done"]);
  assert.equal(mach9.current().app, DEST);
});

test("replaces an app of the same name", async () => {
  answer = send;
  fakeMach9(mach9.USER_APPS, `Mach9 ${VERSION}`, "0.9.9");
  assert.equal((await run()).stage, "done");
  assert.equal(mach9.plistValue(DEST, "CFBundleShortVersionString"), VERSION);
});

test("a changed file is refused", async () => {
  answer = (res) => res.end(Buffer.alloc(dmg.length));
  failed(await run(), "check", /does not match the SHA-256/);
});

test("a file that is too large is refused", async () => {
  answer = (res) => res.end(Buffer.concat([dmg, Buffer.from("more")]));
  failed(await run(), "download", /larger than the published file/);
});

test("an HTTP error is shown", async () => {
  answer = (res) => res.writeHead(404).end();
  failed(await run(), "download", /HTTP 404/);
});

test("cancel goes back to the list", async () => {
  answer = (res) => {
    res.write(dmg.subarray(0, 1000));
    setTimeout(() => invoke("mac:mach9:cancel"), 100);
  };
  assert.equal(await run(), null);
});

test("no disk space, then no temporary folder, then a retry that works", async (t) => {
  answer = send;
  const statfs = t.mock.method(fs, "statfsSync", () => ({ bavail: 0, bsize: 4096 }));
  failed(await run(), "download", /not enough free disk space/);
  statfs.mock.restore();
  process.env.TMPDIR = path.join(home, "missing");
  failed(await run(), "download", /ENOENT/);
  process.env.TMPDIR = TMP;
  assert.equal((await run()).stage, "done");
});

test("installed, but the choice cannot be saved", async (t) => {
  answer = send;
  t.mock.method(console, "error", () => {});
  fs.writeFileSync(SETTINGS, ""); // a file where the settings folder should be
  const state = await run();
  assert.deepEqual([state.stage, state.selected], ["done", true]); // the only Mach9 there is, so it is used anyway
  fakeMach9(mach9.USER_APPS, "Mach9 0.4.0", "0.4.0");
  assert.equal((await run()).selected, false);
});

test("a download that stops ends with an error", async () => {
  makeInstaller({ stallMs: 500 });
  answer = (res) => res.write(dmg.subarray(0, 1000));
  failed(await run(), "download", /no data for a minute/);
});

test("an app not signed by Mach9's developer is refused", async () => {
  makeInstaller({});
  answer = send;
  failed(await run(), "verify", /not signed by Mach9's developer/);
});
