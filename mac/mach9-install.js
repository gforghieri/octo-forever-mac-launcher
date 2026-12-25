// Installs Mach9 versions from Mach9's GitHub releases, each as its own app in ~/Applications. Every
// download is checked against the release's SHA-256 and Mach9's code signature. The window that shows it
// is in forever-tab.js; they talk over the "mac:mach9:*" IPC channels.
"use strict";
const electron = require("electron");
const { execFile, execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const mach9 = require("./mach9.js");

const RELEASES = "https://github.com/athei/mach9/releases";
const RELEASES_API = "https://api.github.com/repos/athei/mach9/releases?per_page=30";
const TEAM = "WLKUUJD25W"; // Mach9's Apple developer team
// The versions tested with the Forever client. Newer ones are read from Mach9's release list.
const TESTED = [
  { version: "0.4.0", size: 200499232, sha256: "3b5dd83ee7b08d55e6c4a84dabb32db994dc6a5bfb2a1500fb50d0b45436e6d9" },
  { version: "0.9.0-rc.1", size: 312396266, sha256: "3112852cea94e0b5240fc9390fb2367284098231caa7aac559a0a9e386d1b8af" },
];

// --- versions -----------------------------------------------------------------------------
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;
// Newest first; a test version ("0.9.0-rc.1") comes after its final version.
const newestFirst = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split("-")[0].split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i];
  if (a.includes("-") !== b.includes("-")) return a.includes("-") ? 1 : -1;
  return b.localeCompare(a, "en", { numeric: true });
};
const minOS = (version) => (mach9.hasMullion(version) ? "27.0" : "26.4");
const osAtLeast = (need) => {
  const [have, want] = [process.getSystemVersion(), need].map((v) => v.split(".").map(Number));
  return have[0] !== want[0] ? have[0] > want[0] : (have[1] || 0) >= (want[1] || 0);
};

let published = [];
let publishedAt = 0;
async function readReleases() {
  const res = await fetch(RELEASES_API, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "mach9-installer" },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()).flatMap((release) => {
    const version = String(release.tag_name).replace(/^v/, "");
    const dmg = release.assets?.find((a) => a.name === "Mach9.dmg");
    const sha256 = /^sha256:([0-9a-f]{64})$/.exec(dmg?.digest ?? "")?.[1];
    const ok = !release.draft && VERSION.test(version) && mach9.isUsable(version) && sha256 && dmg.size > 0;
    return ok ? [{ version, size: dmg.size, sha256 }] : [];
  });
}
async function versions() {
  let offline = false;
  if (Date.now() - publishedAt > 10 * 60_000) {
    try {
      published = await readReleases();
      publishedAt = Date.now();
    } catch {
      offline = true;
    }
  }
  const list = [...TESTED, ...published.filter((p) => !TESTED.some((t) => t.version === p.version))];
  const recommended = (v) => v.version === mach9.RECOMMENDED;
  list.sort((a, b) => recommended(b) - recommended(a) || newestFirst(a.version, b.version));
  return { offline, list };
}
async function versionsForWindow() {
  const { offline, list } = await versions();
  const { app, mach9: installed } = mach9.current();
  return {
    offline,
    list: list.map(({ version, size }) => {
      const have = installed.filter((m) => m.version === version);
      return {
        version,
        size,
        recommended: version === mach9.RECOMMENDED,
        tested: TESTED.some((t) => t.version === version),
        mullion: mach9.hasMullion(version),
        minOS: minOS(version),
        osOK: osAtLeast(minOS(version)),
        app: have[0]?.app ?? "",
        inUse: have.some((m) => m.app === app),
      };
    }),
  };
}

// --- installing ---------------------------------------------------------------------------
// broadcast(channel, data) sends to the window; changed() is called after the installed versions change.
// The tests use their own stallMs and team.
module.exports = ({ broadcast, changed, stallMs = 60_000, team = TEAM }) => {
  // What the window shows: null, or { version, stage, size, got, speed, failedAt, error, app, selected, graphics }.
  // stage: download, check, copy, verify, done or error.
  let install = null;
  let abort = null; // set while a download can be cancelled
  let cleanup = null; // set while there is something to undo
  let child = null;

  const installing = () => !!install && !["done", "error"].includes(install.stage);
  const setInstall = (next) => {
    install = next;
    broadcast("mac:mach9:install", install);
    const bar = !installing() ? -1 : install.stage === "download" ? install.got / install.size : 2; // 2: indeterminate
    for (const w of electron.BrowserWindow.getAllWindows()) w.setProgressBar(bar);
  };
  const run = (cmd, args) =>
    new Promise((resolve, reject) => {
      child = execFile(cmd, args, { maxBuffer: 1 << 24 }, (err, stdout, stderr) => {
        child = null;
        if (err) reject(new Error(`${path.basename(cmd)}: ${String(stderr || err.message).trim()}`));
        else resolve(String(stdout) + String(stderr)); // codesign -dv prints to stderr
      });
    });

  async function download({ version, size, sha256 }, file) {
    const stop = (abort = new AbortController());
    const hash = crypto.createHash("sha256");
    const out = await fs.promises.open(file, "w");
    let got = 0;
    let speed = 0;
    let last = { at: Date.now(), got: 0 };
    let heard = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      if (now - heard > stallMs) return stop.abort(new Error("the download stopped: no data for a minute"));
      const rate = ((got - last.got) * 1000) / (now - last.at);
      speed = speed ? speed * 0.8 + rate * 0.2 : rate;
      last = { at: now, got };
      setInstall({ ...install, got, speed });
    }, 300);
    try {
      const res = await fetch(`${RELEASES}/download/v${version}/Mach9.dmg`, { signal: stop.signal });
      if (!res.ok || !res.body) throw new Error(`the download failed: HTTP ${res.status}`);
      for await (const chunk of res.body) {
        heard = Date.now();
        got += chunk.length;
        if (got > size) throw new Error("the download is larger than the published file");
        hash.update(chunk);
        await out.writeFile(chunk);
      }
    } catch (e) {
      // While reading, Node 18 throws a plain AbortError for any abort: use the reason, to tell a stall from Cancel.
      throw stop.signal.aborted ? stop.signal.reason : e;
    } finally {
      clearInterval(timer);
      abort = null;
      await out.close();
    }
    setInstall({ ...install, stage: "check", got });
    if (hash.digest("hex") !== sha256) throw new Error("the download does not match the SHA-256 Mach9 published");
  }

  async function verify(app, version) {
    await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
    const signature = await run("/usr/bin/codesign", ["-dv", app]);
    if (!signature.split("\n").includes(`TeamIdentifier=${team}`)) throw new Error("the app is not signed by Mach9's developer");
    if (mach9.plistValue(app, "CFBundleIdentifier") !== "app.mach9" || mach9.plistValue(app, "CFBundleShortVersionString") !== version)
      throw new Error(`the app is not Mach9 ${version}`);
  }

  // Downloads and installs one version; returns the path of the app.
  async function fetchApp(item) {
    const { version, size } = item;
    const dest = path.join(mach9.USER_APPS, `Mach9 ${version}.app`);
    const staged = path.join(mach9.USER_APPS, `.Mach9 ${version}.app.part`);
    let tmp = "";
    let mnt = "";
    let mounted = false;
    cleanup = () => {
      cleanup = null;
      child?.kill();
      try {
        if (mounted) execFileSync("/usr/bin/hdiutil", ["detach", "-force", mnt], { stdio: "ignore" });
      } catch {}
      for (const p of [tmp, staged]) {
        try {
          if (p) fs.rmSync(p, { recursive: true, force: true });
        } catch {}
      }
    };
    try {
      if (!osAtLeast(minOS(version))) throw new Error(`Mach9 ${version} needs macOS ${minOS(version)} or newer`);
      const disk = fs.statfsSync(os.homedir());
      // The disk image, the app unpacked from it (four to five times that), and some room.
      if (disk.bavail * disk.bsize < size * 6) throw new Error(`not enough free disk space: about ${Math.ceil((size * 6) / 1e9)} GB is needed`);
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), "octo-mach9-"));
      mnt = path.join(tmp, "mnt");
      const dmg = path.join(tmp, "Mach9.dmg");
      await download(item, dmg);

      fs.mkdirSync(mnt);
      mounted = true;
      await run("/usr/bin/hdiutil", ["attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mnt, dmg]);
      const src = path.join(mnt, "Mach9.app");
      const needs = mach9.plistValue(src, "LSMinimumSystemVersion");
      if (needs && !osAtLeast(needs)) throw new Error(`Mach9 ${version} needs macOS ${needs} or newer`);

      setInstall({ ...install, stage: "copy" });
      fs.mkdirSync(mach9.USER_APPS, { recursive: true });
      fs.rmSync(staged, { recursive: true, force: true });
      await run("/usr/bin/ditto", [src, staged]);

      setInstall({ ...install, stage: "verify" });
      await verify(staged, version);
      if (fs.existsSync(dest)) {
        if ((await run("/bin/ps", ["-axo", "command="])).includes(`${dest}/`)) throw new Error(`"Mach9 ${version}.app" is in use: quit the game and Mach9 first`);
        await electron.shell.trashItem(dest); // for example one that updated itself to another version
      }
      fs.renameSync(staged, dest);
      return dest;
    } finally {
      cleanup?.();
    }
  }

  async function start(version, graphics) {
    if (installing()) return;
    const item = (await versions()).list.find((v) => v.version === version);
    if (!item || installing()) return;
    setInstall({ version, stage: "download", size: item.size, got: 0, speed: 0 });
    let app;
    try {
      app = await fetchApp(item);
    } catch (e) {
      // Cancelled: back to the list of versions.
      return setInstall(e.name === "AbortError" ? null : { ...install, stage: "error", failedAt: install.stage, error: e.cause?.message ?? e.message });
    }
    let state = mach9.current();
    try {
      state = mach9.choose({ app, graphics }); // use the new version from the next Play on
    } catch (e) {
      console.error("Mach9 is installed, but could not be selected:", e); // the window then says it is not selected
    }
    setInstall({ ...install, stage: "done", app, selected: state.app === app, graphics: state.graphics });
    changed();
  }

  electron.ipcMain.handle("mac:mach9:versions", versionsForWindow);
  electron.ipcMain.handle("mac:mach9:get", () => install);
  electron.ipcMain.handle("mac:mach9:start", (_event, version, graphics) => void start(version, graphics));
  electron.ipcMain.handle("mac:mach9:cancel", () => abort?.abort());
  electron.ipcMain.handle("mac:mach9:reset", () => {
    if (!installing()) setInstall(null);
  });
  electron.ipcMain.handle("mac:mach9:page", (_event, version) => {
    if (VERSION.test(version)) electron.shell.openExternal(`${RELEASES}/tag/v${version}`);
  });
  electron.app.on("will-quit", () => cleanup?.());
  return { installing };
};
