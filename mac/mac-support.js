// macOS support for OctoLauncher (unofficial Mac build), loaded from the top of out/main/index.js.
// - Points the launcher at the script that runs the Forever client's helper under Mach9, and at Mach9's
//   Wine prefix. (This build supports only the Forever client: see tools/patch_renderer.py.)
// - Mach9 menu: pick which installed Mach9 runs the game (saved in the launcher's settings folder),
//   or download Mach9 0.4.0 from Mach9's GitHub release (checked against a fixed SHA-256 and
//   Mach9's code signature).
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
const MACH9_040 = {
  version: "0.4.0",
  url: "https://github.com/athei/mach9/releases/download/v0.4.0/Mach9.dmg",
  sha256: "3b5dd83ee7b08d55e6c4a84dabb32db994dc6a5bfb2a1500fb50d0b45436e6d9",
  size: 200499232,
  team: "WLKUUJD25W", // Mach9's Apple developer team
  dest: path.join(HOME, "Applications", "Mach9 0.4.0.app"),
};
const WORKS = (v) => v === MACH9_040.version; // 0.5.0+ crash the Forever client: see ISSUE

process.env.WINEPREFIX ??= path.join(M9_DIR, "prefix");
process.env.OCTO_SVPTR ??= path.join(process.resourcesPath, "octo-svptr.sh");
const envChoice = process.env.OCTO_MACH9_APP; // set before start: wins over the menu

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
  return found.find((m) => WORKS(m.version))?.app;
};
const applyChoice = () => {
  const found = findMach9();
  const app = chosenMach9(found);
  if (app) process.env.OCTO_MACH9_APP = app;
  else delete process.env.OCTO_MACH9_APP;
  return { found, app };
};

// --- downloading Mach9 0.4.0 --------------------------------------------------------------
let downloading = false;
const run = (cmd, args) =>
  new Promise((resolve, reject) =>
    execFile(cmd, args, { maxBuffer: 1 << 24 }, (err, stdout, stderr) =>
      err ? reject(new Error(`${path.basename(cmd)}: ${String(stderr || err.message).trim()}`)) : resolve(String(stdout))
    )
  );
const progress = (v) => {
  for (const w of electron.BrowserWindow.getAllWindows()) w.setProgressBar(v);
};

async function downloadMach9() {
  if (downloading) return;
  downloading = true;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "octo-mach9-"));
  const dmg = path.join(tmp, "Mach9.dmg");
  const mnt = path.join(tmp, "mnt");
  let mounted = false;
  try {
    const res = await fetch(MACH9_040.url);
    if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status}`);
    const hash = crypto.createHash("sha256");
    const out = fs.createWriteStream(dmg);
    let got = 0;
    for await (const chunk of res.body) {
      hash.update(chunk);
      got += chunk.length;
      if (!out.write(chunk)) await new Promise((r) => out.once("drain", r));
      progress(got / MACH9_040.size);
    }
    await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
    if (hash.digest("hex") !== MACH9_040.sha256) throw new Error("the download does not match Mach9 0.4.0's published SHA-256");
    progress(2); // indeterminate while copying

    fs.mkdirSync(mnt);
    await run("/usr/bin/hdiutil", ["attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mnt, dmg]);
    mounted = true;
    const src = path.join(mnt, "Mach9.app");
    const staged = path.join(path.dirname(MACH9_040.dest), ".Mach9 0.4.0.app.part");
    fs.mkdirSync(path.dirname(MACH9_040.dest), { recursive: true });
    fs.rmSync(staged, { recursive: true, force: true });
    await run("/usr/bin/ditto", [src, staged]);
    await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", staged]);
    // codesign -dv prints to stderr.
    const sig = await new Promise((r) => execFile("/usr/bin/codesign", ["-dv", staged], (_e, o, er) => r(String(o) + String(er))));
    if (!sig.includes(`TeamIdentifier=${MACH9_040.team}`)) throw new Error("the app is not signed by Mach9's developer");
    if (plistValue(staged, "CFBundleShortVersionString") !== MACH9_040.version) throw new Error("the app is not Mach9 0.4.0");
    if (fs.existsSync(MACH9_040.dest)) await electron.shell.trashItem(MACH9_040.dest);
    fs.renameSync(staged, MACH9_040.dest);

    const s = loadSettings();
    s.mach9App = MACH9_040.dest;
    saveSettings(s);
    refresh();
    electron.dialog.showMessageBox({
      type: "info",
      message: "Mach9 0.4.0 is installed",
      detail: `Installed to ${MACH9_040.dest.replace(HOME, "~")}. Press Play to start the game.`,
    });
  } catch (e) {
    electron.dialog.showMessageBox({
      type: "error",
      message: "Mach9 0.4.0 could not be installed",
      detail: `${e.message}\n\nYou can also download it yourself: ${MACH9_040.url}\nThen put Mach9.app in Applications as "Mach9 0.4.0.app".`,
    });
  } finally {
    if (mounted) await run("/usr/bin/hdiutil", ["detach", "-force", mnt]).catch(() => {});
    fs.rmSync(tmp, { recursive: true, force: true });
    progress(-1);
    downloading = false;
  }
}

async function offerDownload(reason) {
  const { response } = await electron.dialog.showMessageBox({
    type: "question",
    buttons: ["Download", "Not now"],
    defaultId: 0,
    cancelId: 1,
    message: "Download Mach9 0.4.0?",
    detail:
      `${reason}\n\nThe game runs through Mach9 0.4.0 (Wine for Apple silicon). Newer Mach9 versions crash the ` +
      `Forever client (${ISSUE}).\n\nThis downloads it (${Math.round(MACH9_040.size / 1e6)} MB) from Mach9's official ` +
      `GitHub release and installs it as ~/Applications/Mach9 0.4.0.app. Any other Mach9 you have stays as it is.`,
  });
  if (response === 0) downloadMach9();
}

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
  const { found, app } = applyChoice();
  const user = os.userInfo().username;
  const text = [
    "Octo Launcher (Mac) diagnostics. Contains no game error reports or crash dumps.",
    `Launcher ${electron.app.getVersion()}, macOS ${cmdOut("/usr/bin/sw_vers", ["-productVersion"])}, ${cmdOut("/usr/sbin/sysctl", ["-n", "machdep.cpu.brand_string"])}`,
    `Mach9 in use: ${app ?? "none"}`,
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

// --- menu ---------------------------------------------------------------------------------
function refresh() {
  const { found, app } = applyChoice();
  const pick = (m) => () => {
    const s = loadSettings();
    s.mach9App = m.app;
    saveSettings(s);
    refresh();
    if (!WORKS(m.version))
      electron.dialog.showMessageBox({
        type: "warning",
        message: `Mach9 ${m.version} crashes the Forever client`,
        detail: `Use it only for testing. Mach9 0.4.0 is the version that works (${ISSUE}).`,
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
        { label: downloading ? "Downloading Mach9 0.4.0…" : "Download Mach9 0.4.0…", enabled: !downloading, click: () => offerDownload("") },
        { label: "Show Selected Mach9 in Finder", enabled: !!app, click: () => electron.shell.showItemInFolder(app) },
        { label: "Rescan", click: refresh },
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
  return { found, app };
}

applyChoice(); // before the launcher reads the environment
electron.app.whenReady().then(() => {
  const { found, app } = refresh();
  electron.app.on("browser-window-focus", () => {
    if (!downloading) refresh();
  });
  if (!app)
    offerDownload(
      found.length
        ? `You have ${found.map((m) => `Mach9 ${m.version}`).join(", ")}, but not 0.4.0.`
        : "Mach9 is not installed."
    );
});
