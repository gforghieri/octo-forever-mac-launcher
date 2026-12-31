// Lists Mach9's GitHub releases and installs one, as its own app in ~/Applications. Every download is
// checked against the SHA-256 GitHub gives for it, and the app against Mach9's code signature.
"use strict";
const electron = require("electron");
const { execFile, execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const mach9 = require("./mach9.js");

const RELEASES = "https://github.com/athei/mach9/releases";
const RELEASES_API = "https://api.github.com/repos/athei/mach9/releases?per_page=100";
const TEAM = "WLKUUJD25W"; // Mach9's Apple developer team

// changed() is called when the list or the install changes. The tests use their own stallMs and team.
module.exports = ({ changed, stallMs = 60_000, team = TEAM }) => {
  // releases: [{ version, size, sha256 }]; null until they are read, [] when that failed.
  // install: null, or { version, size, got, speed, stage, error }; stage: download, install or error.
  const state = { releases: null, install: null };
  let readAt = 0;
  let abort = null; // set while a download can be cancelled
  let cleanup = null; // set while there is something to undo
  let child = null;

  const installing = () => !!state.install && state.install.stage !== "error";
  const setInstall = (install) => {
    state.install = install;
    const bar = !installing() ? -1 : install.stage === "download" ? install.got / install.size : 2; // 2: indeterminate
    for (const w of electron.BrowserWindow.getAllWindows()) w.setProgressBar(bar);
    changed();
  };

  // --- the list of releases ---
  async function refresh() {
    if (Date.now() - readAt < 10 * 60_000) return;
    readAt = Date.now();
    try {
      const res = await fetch(RELEASES_API, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "mach9-installer" },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      state.releases = (await res.json()).flatMap((release) => {
        const version = String(release.tag_name).replace(/^v/, "");
        const dmg = release.assets?.find((a) => a.name === "Mach9.dmg");
        const sha256 = /^sha256:([0-9a-f]{64})$/.exec(dmg?.digest ?? "")?.[1];
        const ok = !release.draft && mach9.isUsable(version) && sha256 && dmg.size > 0;
        return ok ? [{ version, size: dmg.size, sha256 }] : [];
      });
    } catch (e) {
      console.error("Could not read Mach9's releases:", e);
      state.releases ??= [];
      readAt = 0; // try again next time
    }
    changed();
  }

  // --- installing ---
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
      setInstall({ ...state.install, got, speed });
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
    if (hash.digest("hex") !== sha256) throw new Error("the download does not match the SHA-256 of the release");
  }

  async function verify(app, version) {
    await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
    const signature = await run("/usr/bin/codesign", ["-dv", app]);
    if (!signature.split("\n").includes(`TeamIdentifier=${team}`)) throw new Error("the app is not signed by Mach9's developer");
    if (mach9.plistValue(app, "CFBundleIdentifier") !== "app.mach9" || mach9.plistValue(app, "CFBundleShortVersionString") !== version)
      throw new Error(`the app is not Mach9 ${version}`);
  }

  // Downloads and installs one release; returns the path of the app.
  async function fetchApp(release) {
    const { version, size } = release;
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
      const disk = fs.statfsSync(os.homedir());
      // The disk image, the app unpacked from it (four to five times that), and some room.
      if (disk.bavail * disk.bsize < size * 6) throw new Error(`not enough free disk space: about ${Math.ceil((size * 6) / 1e9)} GB is needed`);
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), "octo-mach9-"));
      mnt = path.join(tmp, "mnt");
      const dmg = path.join(tmp, "Mach9.dmg");
      await download(release, dmg);

      setInstall({ ...state.install, stage: "install" });
      fs.mkdirSync(mnt);
      mounted = true;
      await run("/usr/bin/hdiutil", ["attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mnt, dmg]);
      const src = path.join(mnt, "Mach9.app");
      const needs = mach9.plistValue(src, "LSMinimumSystemVersion");
      if (parseFloat(process.getSystemVersion()) < parseFloat(needs)) throw new Error(`Mach9 ${version} needs macOS ${needs} or newer`);
      fs.mkdirSync(mach9.USER_APPS, { recursive: true });
      fs.rmSync(staged, { recursive: true, force: true });
      await run("/usr/bin/ditto", [src, staged]);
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

  // Installs a version and uses it from the next Play on.
  async function start(version) {
    const release = state.releases?.find((r) => r.version === version);
    if (!release || installing()) return;
    setInstall({ version, size: release.size, got: 0, speed: 0, stage: "download" });
    try {
      const app = await fetchApp(release);
      try {
        mach9.choose({ app });
      } catch (e) {
        throw new Error(`it is installed, but could not be selected: ${e.message}`);
      }
      setInstall(null);
    } catch (e) {
      const cancelled = e.name === "AbortError";
      setInstall(cancelled ? null : { ...state.install, stage: "error", error: e.cause?.message ?? e.message });
    }
  }

  const clearError = () => {
    if (state.install?.stage === "error") setInstall(null);
  };
  electron.app.on("will-quit", () => cleanup?.());
  return { state, installing, refresh, start, clearError, cancel: () => abort?.abort(), RELEASES };
};
