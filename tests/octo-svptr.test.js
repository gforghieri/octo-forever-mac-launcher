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
const STARTS = path.join(GAME, "WTF/.octo-gxapi-starts");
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
  fs.writeFileSync(STARTS, "2\r\n");
});

const run = (verb, { version = "0.4.0", graphics = "d3d11", app = APP } = {}) => {
  const env = {
    HOME: home,
    PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`,
    WINEPREFIX: PREFIX,
    OCTO_MACH9_APP: app,
    OCTO_MACH9_VERSION: version,
    OCTO_MACH9_MULLION: version === "0.4.0" ? "" : "1",
    OCTO_GRAPHICS: graphics,
  };
  const { status, stdout } = spawnSync("/bin/bash", [SCRIPT, path.join(GAME, "svptr-install.exe"), verb, GAME], { env, encoding: "utf8" });
  return { status, stdout };
};
const STARTED = { status: 0, stdout: "svptr: started Wow.exe (process 4242)\n" };
const gxApi = () => /^SET GxApi "(.*)"$/m.exec(fs.readFileSync(CONFIG, "utf8"))[1];
// The lines of the Wow.exe rule in Mach9's game entry; null without one.
const rule = () => fs.readFileSync(ENTRY, "utf8").split('[process."wow-forever"]\nexe = "Wow.exe"\n')[1]?.trim().split("\n") ?? null;
const NO_DX12 = 'dll_overrides = ["d3d12,d3d12core=", "dxcore="]';
const COMPANY = 'company = "Blizzard Entertainment"';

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
  assert.match(stdout, /^svptr: REFUSED: Mach9 not found\. Click Install Mach9 versions/);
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

test("DirectX 11", () => {
  fs.writeFileSync(CONFIG, 'SET GxApi "D3D12"\n');
  run("launch");
  assert.equal(gxApi(), "D3D11");
  assert.deepEqual(rule(), [NO_DX12]);
  run("launch"); // already running: nothing changes
  fs.rmSync(OPENED);
  run("launch", { version: "0.9.0" });
  assert.deepEqual(rule(), [COMPANY, 'dxgi = "dxmt"', NO_DX12]);
});

test("DirectX 12", () => {
  assert.deepEqual(run("launch", { version: "0.9.0", graphics: "d3d12" }), STARTED);
  assert.equal(gxApi(), "D3D12");
  assert.equal(fs.readFileSync(CONFIG, "utf8"), 'SET locale "enUS"\nSET GxApi "D3D12"\nSET gxMaximize "1"\n');
  assert.equal(rule(), null); // Mach9's own rule
});

test("DirectX 12 waits for the first two starts, which Octo's helper runs with DirectX 11", () => {
  for (const count of [null, "1\r\n"]) {
    fs.rmSync(STARTS, { force: true });
    fs.rmSync(OPENED, { force: true });
    if (count) fs.writeFileSync(STARTS, count);
    assert.deepEqual(run("launch", { version: "0.9.0", graphics: "d3d12" }), STARTED);
    assert.equal(gxApi(), "D3D11");
    assert.deepEqual(rule(), [COMPANY, 'dxgi = "dxmt"', NO_DX12]);
  }
});

test("a Config.wtf that is a symbolic link stays one", () => {
  const real = path.join(home, "real.wtf");
  fs.renameSync(CONFIG, real);
  fs.symlinkSync(real, CONFIG);
  run("launch", { version: "0.9.0", graphics: "d3d12" });
  assert.ok(fs.lstatSync(CONFIG).isSymbolicLink());
  assert.equal(gxApi(), "D3D12");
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
    assert.deepEqual(run("launch", { version: "0.9.0", graphics: "d3d12" }), STARTED);
    assert.equal(fs.readFileSync(CONFIG, "utf8"), after);
  }
});

test("a locked Config.wtf stops DirectX 12, not DirectX 11", () => {
  fs.chmodSync(path.dirname(CONFIG), 0o555);
  try {
    assert.deepEqual(run("launch", { version: "0.9.0", graphics: "d3d12" }), { status: 1, stdout: "svptr: REFUSED: could not write WTF/Config.wtf\n" });
    assert.deepEqual(run("launch"), STARTED);
  } finally {
    fs.chmodSync(path.dirname(CONFIG), 0o755);
  }
});
