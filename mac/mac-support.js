// macOS support for OctoLauncher (community Mac build), loaded from the top of out/main/index.js.
// - Points the launcher at the script that runs the Forever client's helper under Mach9, and at Mach9's
//   Wine prefix. (This build supports only the Forever client: see tools/patch_renderer.py.)
// - Mach9 menu: pick which installed Mach9 runs the game (saved in the launcher's settings folder).
// - Installs Mach9 versions from Mach9's GitHub releases, each as its own app in ~/Applications (checked
//   against the release's SHA-256 and Mach9's code signature). The install window is in
//   tools/patch_renderer.py and talks to this file over the "mac:mach9:*" IPC channels.
// - Graphics menu: DirectX 11 (default) or, on Mach9 0.9.0 and newer, DirectX 12. The Forever tab
//   shows the same two choices (tools/patch_renderer.py), over the "mac:launch:*" IPC channels.
// - Help menu: save a diagnostics file (usernames removed) and open the log folder.
"use strict";
const electron = require("electron");
const { execFile, execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const HOME = os.homedir();
const M9_DIR = path.join(HOME, "Library/Application Support/app.mach9");
const LOG_DIR = path.join(HOME, "Library/Logs/Octo Launcher Mac");
const ISSUE = "https://github.com/athei/mach9/issues/357";
const RELEASES = "https://github.com/athei/mach9/releases";
const RELEASES_API = "https://api.github.com/repos/athei/mach9/releases?per_page=30";
const MACH9_TEAM = "WLKUUJD25W"; // Mach9's Apple developer team
const RECOMMENDED = "0.4.0";
// The versions tested with the Forever client. Newer ones are read from Mach9's release list.
const TESTED = [
  { version: "0.4.0", size: 200499232, sha256: "3b5dd83ee7b08d55e6c4a84dabb32db994dc6a5bfb2a1500fb50d0b45436e6d9" },
  { version: "0.9.0-rc.1", size: 312396266, sha256: "3112852cea94e0b5240fc9390fb2367284098231caa7aac559a0a9e386d1b8af" },
];
// 0.5.0 to 0.8.1 crash the Forever client (see ISSUE); 0.9.0 and newer start it again and add Mullion.
const HAS_MULLION = (v) => {
  const [major, minor] = v.split(".").map((n) => parseInt(n, 10));
  return major > 0 || minor >= 9;
};
const WORKS = (v) => v === RECOMMENDED || HAS_MULLION(v);

process.env.WINEPREFIX ??= path.join(M9_DIR, "prefix");
process.env.OCTO_SVPTR ??= path.join(process.resourcesPath, "octo-svptr.sh");
const envChoice = process.env.OCTO_MACH9_APP; // set before start: wins over the menu
const envGraphics = process.env.OCTO_GRAPHICS; // the same, for the Graphics menu

// --- settings -----------------------------------------------------------------------------
const settingsFile = () => path.join(electron.app.getPath("userData"), "mac-settings.json");
const loadSettings = () => {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
  } catch {
    return {};
  }
};
const saveSettings = (s) => {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
};

// --- finding Mach9 ------------------------------------------------------------------------
const plistValue = (app, key) => {
  try {
    return execFileSync("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", path.join(app, "Contents/Info.plist")], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
};
const findMach9 = () => {
  const found = [];
  for (const dir of ["/Applications", path.join(HOME, "Applications")]) {
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch {}
    for (const n of names) {
      if (!n.endsWith(".app")) continue;
      const app = path.join(dir, n);
      try {
        // Cheap check first: starting plutil for every installed app is slow.
        if (!fs.readFileSync(path.join(app, "Contents/Info.plist")).includes("app.mach9")) continue;
      } catch {
        continue;
      }
      if (plistValue(app, "CFBundleIdentifier") !== "app.mach9") continue;
      found.push({ app, version: plistValue(app, "CFBundleShortVersionString") || "?" });
    }
  }
  return found;
};
const chosenMach9 = (found) => {
  if (envChoice) return envChoice;
  const saved = loadSettings().mach9App;
  if (saved && found.some((m) => m.app === saved)) return saved;
  return (found.find((m) => m.version === RECOMMENDED) ?? found.find((m) => WORKS(m.version)))?.app;
};
const applyChoice = (found = findMach9()) => {
  const app = chosenMach9(found);
  if (app) process.env.OCTO_MACH9_APP = app;
  else delete process.env.OCTO_MACH9_APP;
  const d3d12Possible = !!app && HAS_MULLION(plistValue(app, "CFBundleShortVersionString"));
  const graphics = envGraphics || (d3d12Possible && loadSettings().graphics === "d3d12" ? "d3d12" : "d3d11");
  process.env.OCTO_GRAPHICS = graphics; // read by octo-svptr.sh
  return { found, app, graphics, d3d12Possible };
};

// --- installing Mach9 versions ------------------------------------------------------------
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;
const dmgUrl = (version) => `${RELEASES}/download/v${version}/Mach9.dmg`;
// Newest first; a test version ("0.9.0-rc.1") comes after its final version.
const newestFirst = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split("-")[0].split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i];
  if (a.includes("-") !== b.includes("-")) return a.includes("-") ? 1 : -1;
  return b.localeCompare(a, "en", { numeric: true });
};
const osAtLeast = (need) => {
  const [have, want] = [process.getSystemVersion(), need].map((v) => v.split(".").map(Number));
  return have[0] !== want[0] ? have[0] > want[0] : (have[1] || 0) >= (want[1] || 0);
};
const minOS = (version) => (HAS_MULLION(version) ? "27.0" : "26.4");

let published = []; // from Mach9's release list; the tested versions keep the values above
let publishedAt = 0;
async function versions() {
  let offline = false;
  if (Date.now() - publishedAt > 10 * 60_000) {
    try {
      const res = await fetch(RELEASES_API, {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "mach9-installer" },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      published = (await res.json()).flatMap((r) => {
        const version = String(r.tag_name).replace(/^v/, "");
        const dmg = r.assets?.find((a) => a.name === "Mach9.dmg");
        const sha256 = /^sha256:([0-9a-f]{64})$/.exec(dmg?.digest ?? "")?.[1];
        if (r.draft || !VERSION.test(version) || !sha256 || !(dmg.size > 0)) return [];
        return newestFirst(version, RECOMMENDED) > 0 ? [] : [{ version, size: dmg.size, sha256 }]; // none older than 0.4.0
      });
      publishedAt = Date.now();
    } catch {
      offline = true;
    }
  }
  const list = [...TESTED, ...published.filter((p) => !TESTED.some((t) => t.version === p.version))];
  list.sort((a, b) => (b.version === RECOMMENDED) - (a.version === RECOMMENDED) || newestFirst(a.version, b.version));
  return { offline, list };
}

// What the install window shows: null, or { version, stage, size, got, speed, error, app, selected, graphics }.
// stage: download, check, copy, verify, done or error.
let install = null;
let abort = null; // set while a download can be cancelled
let cleanup = null; // set while there is something to undo
let child = null;
const installing = () => !!install && !["done", "error"].includes(install.stage);
const broadcast = (channel, data) => {
  for (const w of electron.BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, data);
};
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
    if (now - heard > 60_000) return stop.abort(new Error("the download stopped: no data for a minute"));
    const rate = ((got - last.got) * 1000) / (now - last.at);
    speed = speed ? speed * 0.8 + rate * 0.2 : rate;
    last = { at: now, got };
    setInstall({ ...install, got, speed });
  }, 300);
  try {
    const res = await fetch(dmgUrl(version), { signal: stop.signal });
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

async function installMach9(version, graphics) {
  if (installing()) return;
  const item = (await versions()).list.find((v) => v.version === version);
  if (!item || installing()) return;
  const dir = path.join(HOME, "Applications");
  const dest = path.join(dir, `Mach9 ${version}.app`);
  const staged = path.join(dir, `.Mach9 ${version}.app.part`);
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
  setInstall({ version, stage: "download", size: item.size, got: 0, speed: 0 });
  let end;
  try {
    refresh();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "octo-mach9-"));
    mnt = path.join(tmp, "mnt");
    const dmg = path.join(tmp, "Mach9.dmg");
    if (!osAtLeast(minOS(version))) throw new Error(`Mach9 ${version} needs macOS ${minOS(version)} or newer`);
    const disk = fs.statfsSync(HOME);
    // The disk image, the app unpacked from it (four to five times that), and some room.
    if (disk.bavail * disk.bsize < item.size * 6) throw new Error(`not enough free disk space: about ${Math.ceil((item.size * 6) / 1e9)} GB is needed`);
    await download(item, dmg);

    fs.mkdirSync(mnt);
    mounted = true;
    await run("/usr/bin/hdiutil", ["attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mnt, dmg]);
    const src = path.join(mnt, "Mach9.app");
    const needs = plistValue(src, "LSMinimumSystemVersion");
    if (needs && !osAtLeast(needs)) throw new Error(`Mach9 ${version} needs macOS ${needs} or newer`);

    setInstall({ ...install, stage: "copy" });
    fs.mkdirSync(dir, { recursive: true });
    fs.rmSync(staged, { recursive: true, force: true });
    await run("/usr/bin/ditto", [src, staged]);

    setInstall({ ...install, stage: "verify" });
    await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", staged]);
    const signature = await run("/usr/bin/codesign", ["-dv", staged]);
    if (!signature.split("\n").includes(`TeamIdentifier=${MACH9_TEAM}`)) throw new Error("the app is not signed by Mach9's developer");
    if (plistValue(staged, "CFBundleIdentifier") !== "app.mach9" || plistValue(staged, "CFBundleShortVersionString") !== version)
      throw new Error(`the app is not Mach9 ${version}`);
    if (fs.existsSync(dest)) {
      if ((await run("/bin/ps", ["-axo", "command="])).includes(`${dest}/`)) throw new Error(`"Mach9 ${version}.app" is in use: quit the game and Mach9 first`);
      await electron.shell.trashItem(dest); // for example one that updated itself to another version
    }
    fs.renameSync(staged, dest);
    end = { ...install, stage: "done", app: dest };
  } catch (e) {
    // Cancelled: back to the list of versions.
    end = e.name === "AbortError" ? null : { ...install, stage: "error", failedAt: install.stage, error: e.cause?.message ?? e.message };
  }
  cleanup?.();
  if (end?.app) {
    // Use the new version from the next Play on, unless it is one that crashes the game.
    let state = applyChoice();
    try {
      if (WORKS(version)) {
        state = setLaunch({ app: dest });
        if (graphics === "d3d12") state = setLaunch({ graphics });
      }
    } catch (e) {
      console.error("Mach9 is installed, but could not be selected:", e); // the window then says it is not selected
    }
    end = { ...end, selected: state.app === dest, graphics: state.graphics };
  }
  setInstall(end);
  refresh();
}

const installerState = async () => {
  const { offline, list } = await versions();
  const { found, app } = applyChoice();
  return {
    offline,
    locked: !!envChoice,
    list: list.map(({ version, size }) => {
      const have = found.filter((m) => m.version === version);
      return {
        version,
        size,
        recommended: version === RECOMMENDED,
        tested: TESTED.some((t) => t.version === version),
        works: WORKS(version),
        mullion: HAS_MULLION(version),
        minOS: minOS(version),
        osOK: osAtLeast(minOS(version)),
        app: have[0]?.app ?? "",
        inUse: have.some((m) => m.app === app),
      };
    }),
  };
};
electron.ipcMain.handle("mac:mach9:versions", installerState);
electron.ipcMain.handle("mac:mach9:get", () => install);
electron.ipcMain.handle("mac:mach9:start", (_event, version, graphics) => {
  installMach9(version, graphics).catch((e) => {
    if (install?.stage !== "done") setInstall({ ...install, version, stage: "error", failedAt: install?.stage, error: e.message });
  });
});
electron.ipcMain.handle("mac:mach9:cancel", () => abort?.abort());
electron.ipcMain.handle("mac:mach9:reset", () => {
  if (!installing()) setInstall(null);
});
electron.ipcMain.handle("mac:mach9:page", (_event, version) => {
  if (VERSION.test(version)) electron.shell.openExternal(`${RELEASES}/tag/v${version}`);
});
electron.app.on("will-quit", () => cleanup?.());

const openInstaller = () => {
  electron.BrowserWindow.getAllWindows()[0]?.show();
  broadcast("mac:mach9:open");
};

// --- diagnostics --------------------------------------------------------------------------
const tail = (file, lines) => {
  try {
    const all = fs.readFileSync(file, "utf8").replace(/\x1b\[[0-9;]*m/g, "").split("\n");
    return all.slice(-lines).join("\n");
  } catch {
    return "(none)";
  }
};
const cmdOut = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "?";
  }
};
async function saveDiagnostics() {
  const { found, app, graphics } = applyChoice();
  const user = os.userInfo().username;
  const text = [
    "Octo Launcher (Mac) diagnostics. Contains no game error reports or crash dumps.",
    `Launcher ${electron.app.getVersion()}, macOS ${cmdOut("/usr/bin/sw_vers", ["-productVersion"])}, ${cmdOut("/usr/sbin/sysctl", ["-n", "machdep.cpu.brand_string"])}`,
    `Mach9 in use: ${app ?? "none"}`,
    `Graphics: ${graphics}`,
    `Mach9 found: ${found.map((m) => `${m.version} at ${m.app}`).join("; ") || "none"}`,
    `Prefix .update-timestamp: ${tail(path.join(process.env.WINEPREFIX, ".update-timestamp"), 1)}`,
    "",
    "===== svptr.log (game checks and starts) =====",
    tail(path.join(LOG_DIR, "svptr.log"), 300),
    "",
    "===== Mach9 gamelauncher.log (last game start) =====",
    tail(path.join(M9_DIR, "gamelauncher.log"), 400),
    "",
  ]
    .join("\n")
    .split(HOME)
    .join("/Users/USER")
    .replace(new RegExp(`\\b${user.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi"), "USER");
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const file = path.join(electron.app.getPath("desktop"), `Octo-Mac-diagnostics-${stamp}.txt`);
  fs.writeFileSync(file, text);
  electron.shell.showItemInFolder(file);
}

// --- the Forever tab's choices ------------------------------------------------------------
const launchState = ({ found, app, graphics }) => ({
  graphics,
  app: app ?? "",
  graphicsLocked: !!envGraphics,
  mach9Locked: !!envChoice,
  mach9: found.map((m) => ({ app: m.app, version: m.version, works: WORKS(m.version), mullion: HAS_MULLION(m.version) })),
});
// change: { app } or { graphics }, from the tab or a menu. Only an installed Mach9 and a known value are saved.
const setLaunch = (change) => {
  const { found, app } = applyChoice();
  const s = loadSettings();
  const picked = !envChoice && found.find((m) => m.app === change?.app);
  if (picked) {
    s.mach9App = picked.app;
    if (!HAS_MULLION(picked.version)) s.graphics = "d3d11";
  }
  if (!envGraphics && change?.graphics === "d3d11") s.graphics = "d3d11";
  if (!envGraphics && change?.graphics === "d3d12") {
    // DirectX 12 needs a Mach9 with Mullion: switch to one if the selected one has none.
    const current = found.find((m) => m.app === app);
    const usable = current && HAS_MULLION(current.version) ? current : !envChoice && found.find((m) => HAS_MULLION(m.version));
    if (usable) {
      s.mach9App = usable.app;
      s.graphics = "d3d12";
    }
  }
  saveSettings(s);
  return refresh(found);
};
electron.ipcMain.handle("mac:launch:get", () => launchState(applyChoice()));
electron.ipcMain.handle("mac:launch:set", (_event, change) => launchState(setLaunch(change)));

// --- menu ---------------------------------------------------------------------------------
function refresh(scanned) {
  const state = applyChoice(scanned);
  const { found, app, graphics, d3d12Possible } = state;
  const pickGraphics = (value) => () => {
    setLaunch({ graphics: value });
    if (value === "d3d12")
      electron.dialog.showMessageBox({
        type: "info",
        message: "DirectX 12 is experimental",
        detail:
          "It runs on Mach9's Mullion. Octo starts a newly installed client with DirectX 11 the first two times, " +
          "whatever you pick here. If the game misbehaves, switch back to DirectX 11.",
      });
  };
  const graphicsItem = (value, label, enabled) => ({
    type: "radio",
    checked: graphics === value,
    enabled: enabled && !envGraphics,
    label,
    click: pickGraphics(value),
  });
  const pick = (m) => () => {
    setLaunch({ app: m.app });
    if (!WORKS(m.version))
      electron.dialog.showMessageBox({
        type: "warning",
        message: `Mach9 ${m.version} crashes the Forever client`,
        detail: `Use it only for testing. Mach9 0.4.0 works, and so does 0.9.0 or newer (${ISSUE}).`,
      });
  };
  const mach9Items = found.length
    ? found.map((m) => ({
        type: "radio",
        checked: m.app === app,
        enabled: !envChoice,
        label: `Mach9 ${m.version}${WORKS(m.version) ? "" : " (crashes Forever)"}`,
        sublabel: m.app.replace(HOME, "~"),
        click: pick(m),
      }))
    : [{ label: "No Mach9 found", enabled: false }];
  const template = [
    { role: "appMenu" },
    { role: "editMenu" },
    {
      label: "Mach9",
      submenu: [
        ...(envChoice ? [{ label: "Set by OCTO_MACH9_APP", enabled: false }] : []),
        ...mach9Items,
        { type: "separator" },
        { label: installing() ? `Installing Mach9 ${install.version}…` : "Install Mach9 Versions…", click: openInstaller },
        { label: "Show Selected Mach9 in Finder", enabled: !!app, click: () => electron.shell.showItemInFolder(app) },
        { label: "Rescan", click: () => refresh() },
      ],
    },
    {
      label: "Graphics",
      submenu: [
        graphicsItem("d3d11", "DirectX 11 (recommended)", true),
        graphicsItem("d3d12", `DirectX 12 (experimental)${d3d12Possible ? "" : ", needs Mach9 0.9.0 or newer"}`, d3d12Possible),
      ],
    },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        { label: "Save Diagnostics to Desktop", click: () => saveDiagnostics().catch((e) => electron.dialog.showErrorBox("Diagnostics", e.message)) },
        { label: "Open Logs Folder", click: () => (fs.mkdirSync(LOG_DIR, { recursive: true }), electron.shell.openPath(LOG_DIR)) },
        { type: "separator" },
        { label: "Mach9 Crash Issue (#357)", click: () => electron.shell.openExternal(ISSUE) },
      ],
    },
  ];
  electron.Menu.setApplicationMenu(electron.Menu.buildFromTemplate(template));
  broadcast("mac:launch:changed", launchState(state));
  return state;
}

applyChoice(); // before the launcher reads the environment
electron.app.whenReady().then(() => {
  refresh(); // with no usable Mach9, the Forever tab opens the install window
  electron.app.on("browser-window-focus", () => {
    if (!installing()) refresh();
  });
});
