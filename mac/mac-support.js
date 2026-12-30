// macOS support for OctoLauncher (community Mac build), loaded from the top of out/main/index.js.
// - Points the launcher at octo-svptr.sh, which runs the Forever client's helper under Mach9, and at
//   Mach9's Wine prefix. (This build supports only the Forever client: see tools/patch_renderer.py.)
// - Connects the Forever tab's "Play with" choices (forever-tab.js) to mach9.js and mach9-install.js.
// - Adds the Mac menu bar: install Mach9, diagnostics and logs.
"use strict";
const electron = require("electron");
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const mach9 = require("./mach9.js");

const HOME = os.homedir();
const M9_DIR = path.join(HOME, "Library/Application Support/app.mach9");
const LOG_DIR = path.join(HOME, "Library/Logs/Octo Launcher Mac");

process.env.WINEPREFIX ??= path.join(M9_DIR, "prefix");
process.env.OCTO_SVPTR ??= path.join(process.resourcesPath, "octo-svptr.sh");
mach9.current(); // before the launcher reads the environment

// --- the Forever tab ----------------------------------------------------------------------
const broadcast = (channel, data) => {
  for (const w of electron.BrowserWindow.getAllWindows()) w.webContents.send(channel, data);
};
const refresh = () => broadcast("mac:launch:changed", mach9.current());
const installer = require("./mach9-install.js")({ broadcast, changed: refresh });
electron.ipcMain.handle("mac:launch:get", () => mach9.current());
electron.ipcMain.handle("mac:launch:set", (_event, change) => {
  mach9.choose(change);
  refresh();
});

// --- diagnostics --------------------------------------------------------------------------
const tail = (file, lines, skip) => {
  try {
    const all = fs.readFileSync(file, "utf8").replace(/\x1b\[[0-9;]*m/g, "").split("\n");
    return all.filter((line) => !skip?.test(line)).slice(-lines).join("\n");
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
  const { app, graphics, mach9: found } = mach9.current();
  const user = os.userInfo().username;
  const text = [
    "Octo Launcher (Mac) diagnostics. Contains no game error reports or crash dumps.",
    `Launcher ${electron.app.getVersion()}, macOS ${cmdOut("/usr/bin/sw_vers", ["-productVersion"])}, ${cmdOut("/usr/sbin/sysctl", ["-n", "machdep.cpu.brand_string"])}`,
    `Mach9 in use: ${app || "none"}`,
    `Graphics: ${graphics}`,
    `Mach9 found: ${found.map((m) => `${m.version} at ${m.app}`).join("; ") || "none"}`,
    `Prefix .update-timestamp: ${tail(path.join(process.env.WINEPREFIX, ".update-timestamp"), 1)}`,
    "",
    "===== main.log (launcher and downloads, without the download progress) =====",
    tail(path.join(HOME, "Library/Logs/octo-launcher/main.log"), 200, /\[aria2\] (\[#|===|---|FILE: | \*\*\* )|Slow network is detected/),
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

// --- menu bar -----------------------------------------------------------------------------
const openInstaller = () => {
  electron.BrowserWindow.getAllWindows()[0]?.show();
  broadcast("mac:mach9:open");
};
const showMach9 = () => {
  const { app } = mach9.current();
  if (app) electron.shell.showItemInFolder(app);
  else openInstaller();
};
const openLogs = () => {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  electron.shell.openPath(LOG_DIR);
};
const menu = [
  { role: "appMenu" },
  { role: "editMenu" },
  {
    label: "Mach9",
    submenu: [
      { label: "Install Mach9 Versions…", click: openInstaller },
      { label: "Show Mach9 in Finder", click: showMach9 },
    ],
  },
  { role: "windowMenu" },
  {
    role: "help",
    submenu: [
      { label: "Save Diagnostics to Desktop", click: () => saveDiagnostics().catch((e) => electron.dialog.showErrorBox("Diagnostics", e.message)) },
      { label: "Open Logs Folder", click: openLogs },
    ],
  },
];

electron.app.whenReady().then(() => {
  electron.Menu.setApplicationMenu(electron.Menu.buildFromTemplate(menu));
  // Mach9 may have been added or removed in Finder meanwhile.
  electron.app.on("browser-window-focus", () => {
    if (!installer.installing()) refresh();
  });
});
