// Octo's own launcher code with the Mac patches and hooks (mac/hooks.js), in the built app: this is what tells
// whether a new version of Octo's launcher still works on a Mac. The game, its helper and Electron are stand-ins;
// aria2c is the bundled one, in a sandbox without Homebrew, which the build Mac has and players may not have.
"use strict";
const { before, test } = require("node:test");
const assert = require("node:assert");
const { spawn, spawnSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const Module = require("module");
const path = require("path");
const { home } = require("./helpers.js");

// tools/test.sh runs this in the built app's Electron; without a build there is nothing to test.
const built = !!process.versions.electron;
const skip = built || process.env.CI ? false : "needs tools/build.sh first";
const APP = path.resolve(process.execPath, "../../Resources/app");
const INSTALL = path.join(home, "Games/Forever");
const GAME = path.join(INSTALL, "_forever_");
const ARIA2C = path.join(APP, "resources/aria2c");
const NO_HOMEBREW = '(version 1)(allow default)(deny file-read* (subpath "/opt/homebrew") (subpath "/usr/local"))';

const write = (file, text, mode) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode });
};
let octo; // parts of Octo's launcher

before(() => {
  if (skip) return;
  assert.ok(built, "run tools/build.sh before tools/test.sh");
  write(path.join(GAME, "Wow.exe"), "");
  write(path.join(INSTALL, "_piece/svptr-install.exe"), "");
  const settings = JSON.stringify({ installDir: INSTALL, gameFolder: "_forever_" });
  for (const dir of ["userData", "appData"]) write(path.join(home, dir, "forever-beta.json"), settings);
  process.env.OCTO_SVPTR = path.join(home, "octo-svptr.sh");
  write(process.env.OCTO_SVPTR, `#!/bin/bash\n[ "$2" = launch ] && echo "svptr: started Wow.exe (process $PPID)"\nprintf '%s\\n' "$@"\n`, 0o755);

  // A copy of the app whose aria2c cannot see Homebrew, and that lets the tests reach private parts.
  const copy = path.join(home, "app");
  for (const file of ["node_modules", "package.json"]) {
    fs.mkdirSync(copy, { recursive: true });
    fs.symlinkSync(path.join(APP, file), path.join(copy, file));
  }
  fs.mkdirSync(path.join(copy, "resources"));
  fs.symlinkSync(path.join(APP, "resources/aria2-lib"), path.join(copy, "resources/aria2-lib"));
  write(path.join(copy, "resources/aria2c"), `#!/bin/bash\nexec /usr/bin/sandbox-exec -p '${NO_HOMEBREW}' '${ARIA2C}' "$@"\n`, 0o755);
  const main = path.join(copy, "out/main");
  write(path.join(main, "mac-support.js"), 'require("./hooks.js");');
  fs.copyFileSync(path.join(APP, "out/main/hooks.js"), path.join(main, "hooks.js"));
  const code = fs.readFileSync(path.join(APP, "out/main/index.js"), "utf8");
  const open = "  async #clientOpen() {";
  assert.equal(code.split(open).length, 2, "Octo's code changed: this test needs an update");
  write(
    path.join(main, "index.js"),
    code.replace(open, `  test = { helper: (a) => this.#svptr(a), open: () => this.#clientOpen(), alive: () => this.#alive(), pid: (p) => (this.#pid = p) };\n${open}`) +
      "\nmodule.exports = { Forever, isGameRunning, syncChecked, controlFile, STAGING, NAME };\n",
  );

  // Electron and the logger: every property is a function that does nothing.
  const nothing = () => new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : k === Symbol.toPrimitive ? () => "" : nothing()), apply: nothing, construct: nothing });
  const withRest = (known) => new Proxy(known, { get: (t, k) => (k in t ? t[k] : nothing()) });
  const electron = withRest({
    app: withRest({ isPackaged: false, getAppPath: () => copy, getPath: (name) => path.join(home, name), getVersion: () => "1.0.0", whenReady: () => new Promise(() => {}), requestSingleInstanceLock: () => true }),
  });
  const load = Module._load;
  Module._load = (request, ...rest) => (request === "electron" ? electron : request.startsWith("electron-log") ? nothing() : load(request, ...rest));
  octo = require(path.join(main, "index.js"));
});

test("the Forever client is offered", { skip }, () => assert.equal(octo.Forever.available, true));

test("Octo's helper runs through octo-svptr.sh", { skip }, async () => {
  const { code, out } = await octo.Forever.test.helper(["verify"]);
  assert.equal(code, 0);
  assert.deepEqual(out.trim().split("\n"), [path.join(INSTALL, "_piece/svptr-install.exe"), "verify", GAME]);
});

test("a started game is followed by its process id", { skip }, async () => {
  const { out } = await octo.Forever.test.helper(["launch"]);
  octo.Forever.test.pid(Number(/started \S+ \(process (\d+)\)/.exec(out)[1]));
  assert.equal(await octo.Forever.test.alive(), true);
  octo.Forever.test.pid(undefined);
  assert.equal(await octo.Forever.test.alive(), false);
});

test("a game that was already open is seen", { skip }, async () => {
  assert.equal(await octo.Forever.test.open(), false);
  const game = spawn("/bin/bash", ["-c", 'exec -a "$0" sleep 30', `Z:${GAME}/Wow.exe`.replaceAll("/", "\\")]);
  try {
    for (let i = 0; i < 50 && !(await octo.Forever.test.open()); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(await octo.Forever.test.open(), true);
  } finally {
    game.kill();
  }
});

test("an open 1.12 client is seen, whatever its path looks like", { skip }, async (t) => {
  const exe = path.join(home, "Games/WoW 1.12/WoW.exe");
  if (await octo.isGameRunning(exe)) return t.skip("a WoW.exe is open on this Mac");
  for (const name of [`Z:${exe}`.replaceAll("/", "\\"), "C:\\Games\\WoW 1.12\\WoW.exe", "WoW.exe"]) {
    const game = spawn("/bin/bash", ["-c", 'exec -a "$0" sleep 30', name]);
    try {
      for (let i = 0; i < 50 && !(await octo.isGameRunning(exe)); i++) await new Promise((r) => setTimeout(r, 100));
      assert.equal(await octo.isGameRunning(exe), true, name);
    } finally {
      game.kill();
      await new Promise((r) => game.once("close", r));
    }
    assert.equal(await octo.isGameRunning(exe), false);
  }
});

test("a damaged download progress file: the first try fails, Retry finishes", { skip }, async () => {
  const data = crypto.randomBytes(100_000);
  const clientDir = path.join(home, "download");
  write(path.join(clientDir, "a.bin"), data);
  const pieces = [];
  for (let i = 0; i < data.length; i += 65536) pieces.push(crypto.createHash("sha1").update(data.subarray(i, i + 65536)).digest());
  const hashes = Buffer.concat(pieces);
  const torrent = path.join(home, "test.torrent");
  const info = `d5:filesld6:lengthi${data.length}e4:pathl5:a.bineee4:name${octo.NAME.length}:${octo.NAME}12:piece lengthi65536e6:pieces${hashes.length}:`;
  write(torrent, Buffer.concat([Buffer.from(`d4:info${info}`), hashes, Buffer.from("ee")]));

  const options = { torrent, clientDir, staging: octo.STAGING, name: octo.NAME, onWrite: async () => {}, extraArgs: ["--enable-dht=false", "--bt-enable-lpd=false"] };
  const progress = octo.controlFile(options);
  write(progress, "damaged");
  await assert.rejects(octo.syncChecked({ ...options, checkIntegrity: false }), /aria2c exited with code 1$/);
  assert.ok(!fs.existsSync(progress));
  await octo.syncChecked({ ...options, checkIntegrity: true }); // what Octo's code does without a progress file
  assert.deepEqual(fs.readFileSync(path.join(clientDir, "a.bin")), data);
});

test("without the bundled OpenSSL module aria2c fails, so the sandbox really hides Homebrew", { skip }, () => {
  const env = { ...process.env };
  delete env.OPENSSL_MODULES;
  const { status, stdout, stderr } = spawnSync("/usr/bin/sandbox-exec", ["-p", NO_HOMEBREW, ARIA2C, "--no-conf", "--version"], { env, encoding: "utf8" });
  assert.equal(status, 1);
  assert.match(stdout + stderr, /OSSL_PROVIDER_load 'legacy' failed/);
});
