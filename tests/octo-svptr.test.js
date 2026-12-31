// The script that starts the game (mac/octo-svptr.sh), with stand-ins for Wine, Mach9 and ps.
"use strict";
const { beforeEach, test } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { home } = require("./helpers.js");

const SCRIPT = path.join(__dirname, "../mac/octo-svptr.sh");
const GAME = path.join(home, "Games/Octo Forever");
const CONFIG = path.join(GAME, "WTF/Config.wtf");
const ENTRY = path.join(home, "Library/Application Support/app.mach9/games/Octo Forever.toml");
const APP = path.join(home, "Mach9.app");
const BIN = path.join(home, "bin");
const OPENED = path.join(home, "opened");
const PREFIX = path.join(home, "Library/Application Support/app.mach9/prefix");
const WOW = `Z:${GAME}/Wow.exe`.replaceAll("/", "\\");

const program = (file, body) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/bin/bash\n${body}\n`, { mode: 0o755 });
};
program(path.join(BIN, "open"), `printf '%s\\n' "$@" >"${OPENED}"`);
program(path.join(BIN, "ps"), `echo "  11 /sbin/launchd"; if [ -f "${OPENED}" ]; then printf '%s\\n' '4242 ${WOW}'; fi`);
// Like Wine: fails without a word on stdout when the folder above the prefix is missing.
const WINE = path.join(APP, "Contents/Resources/wine");
program(
  path.join(WINE, "bin/wine"),
  `mkdir "$WINEPREFIX" 2>/dev/null || [ -d "$WINEPREFIX" ] || exit 1
if [ "$1" = wineboot ]; then stat -f %m "${WINE}/share/wine/wine.inf" >"$WINEPREFIX/.update-timestamp"; exit; fi
printf 'ran %s\\r\\n' "$2" "$3"; exit 3`,
);
fs.mkdirSync(path.join(WINE, "share/wine"), { recursive: true });
fs.writeFileSync(path.join(WINE, "share/wine/wine.inf"), "");
program(path.join(APP, "Contents/Resources/wine/bin/wineserver"), "");

beforeEach(() => {
  for (const p of [GAME, OPENED, path.join(home, "Library")]) fs.rmSync(p, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
  fs.writeFileSync(CONFIG, 'SET locale "enUS"\nSET GxApi "D3D11"\nSET gxMaximize "1"\n');
});

const run = (verb, { app = APP, directX = "12" } = {}) => {
  const env = {
    HOME: home,
    PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`,
    WINEPREFIX: PREFIX,
    OCTO_MACH9_APP: app,
    OCTO_MACH9_VERSION: "0.9.2",
    OCTO_DIRECTX: directX,
  };
  const { status, stdout } = spawnSync("/bin/bash", [SCRIPT, path.join(GAME, "svptr-install.exe"), verb, GAME], { env, encoding: "utf8" });
  return { status, stdout };
};
const STARTED = { status: 0, stdout: "svptr: started Wow.exe (process 4242)\n" };
test("other verbs run the helper and pass on its output and exit code", () => {
  assert.deepEqual(run("verify"), { status: 3, stdout: `ran verify\nran Z:${GAME.replaceAll("/", "\\")}\n` });
});

test("the Windows files are made when Mach9 was never opened", () => {
  assert.ok(!fs.existsSync(path.dirname(PREFIX)));
  assert.equal(run("install").status, 3);
  assert.ok(fs.existsSync(path.join(PREFIX, ".update-timestamp")));
});

test("when Wine cannot start it says so", () => {
  fs.mkdirSync(path.dirname(path.dirname(PREFIX)), { recursive: true });
  fs.writeFileSync(path.dirname(PREFIX), ""); // a file where the folder should be
  const { status, stdout } = run("install");
  assert.equal(status, 1);
  assert.match(stdout, /^svptr: REFUSED: Mach9 could not run Octo's helper\./);
});

test("without Mach9 it says what to do", () => {
  const { status, stdout } = run("launch", { app: "" });
  assert.equal(status, 1);
  assert.match(stdout, /^svptr: REFUSED: Mach9 not found\. Install it under Play with/);
});

test("starts Octo's helper through Mach9", () => {
  assert.deepEqual(run("launch"), STARTED);
  assert.equal(fs.readFileSync(OPENED, "utf8"), `-n\n${APP}\n--args\n--config\ngame="Octo Forever"\n`);
  const entry = fs.readFileSync(ENTRY, "utf8");
  assert.ok(entry.includes(`executable = "${GAME}/svptr-install.exe"\n`));
  assert.ok(entry.includes(`arguments = ["launch", "Z:${GAME.replaceAll("/", "\\\\")}"]\n`));
});

test("a running game is not started again", () => {
  fs.writeFileSync(OPENED, "");
  assert.deepEqual(run("launch"), STARTED);
  assert.ok(!fs.existsSync(ENTRY));
});

test("sets DirectX 12, and leaves the drawing to Mach9's own rule for the game", () => {
  assert.deepEqual(run("launch"), STARTED);
  assert.equal(fs.readFileSync(CONFIG, "utf8"), 'SET locale "enUS"\nSET GxApi "D3D12"\nSET gxMaximize "1"\n');
  assert.doesNotMatch(fs.readFileSync(ENTRY, "utf8"), /process|dll_overrides|dxgi/);
});

test("sets DirectX 11 when that is chosen", () => {
  fs.writeFileSync(CONFIG, 'SET GxApi "D3D12"\r\n');
  assert.deepEqual(run("launch", { directX: "11" }), STARTED);
  assert.equal(fs.readFileSync(CONFIG, "utf8"), 'SET GxApi "D3D11"\r\n');
});

test("a Config.wtf that is a symbolic link stays one", () => {
  const real = path.join(home, "real.wtf");
  fs.renameSync(CONFIG, real);
  fs.symlinkSync(real, CONFIG);
  run("launch");
  assert.ok(fs.lstatSync(CONFIG).isSymbolicLink());
  assert.match(fs.readFileSync(CONFIG, "utf8"), /^SET GxApi "D3D12"$/m);
});

test("a missing DirectX line, or a missing Config.wtf, is added", () => {
  for (const [before, after] of [
    ['SET locale "enUS"\r\n', 'SET locale "enUS"\r\nSET GxApi "D3D12"\r\n'],
    ['SET locale "enUS"', 'SET locale "enUS"\r\nSET GxApi "D3D12"\r\n'],
    ['SET gxapi "D3D11"\r\n', 'SET GxApi "D3D12"\r\n'],
    [null, 'SET GxApi "D3D12"\r\n'],
  ]) {
    fs.rmSync(CONFIG);
    fs.rmSync(OPENED, { force: true });
    if (before !== null) fs.writeFileSync(CONFIG, before);
    assert.deepEqual(run("launch"), STARTED);
    assert.equal(fs.readFileSync(CONFIG, "utf8"), after);
  }
});

test("a locked Config.wtf stops the start only when it has another DirectX", () => {
  const lock = (flag) => assert.equal(spawnSync("/usr/bin/chflags", [flag, CONFIG]).status, 0); // as Finder does
  lock("uchg");
  try {
    assert.deepEqual(run("launch"), { status: 1, stdout: "svptr: REFUSED: could not write WTF/Config.wtf\n" });
    lock("nouchg");
    fs.writeFileSync(CONFIG, 'SET GxApi "D3D12"\r\n');
    lock("uchg");
    assert.deepEqual(run("launch"), STARTED);
  } finally {
    lock("nouchg");
  }
});
