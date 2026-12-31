// macOS support for Octo's launcher (community Mac build), loaded from the top of out/main/index.js.
// - Lets the launcher's own code run on macOS (hooks.js) and points it at octo-svptr.sh and Mach9's Wine prefix.
// - Connects the "Play with" options on the Forever tab (forever-tab.js) to mach9.js and mach9-install.js.
// - Adds the Mac menu bar: Mach9, diagnostics and logs.
"use strict";
const electron = require("electron");
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
require("./hooks.js");
const mach9 = require("./mach9.js");

const HOME = os.homedir();
const M9_DIR = path.join(HOME, "Library/Application Support/app.mach9");
const LOG_DIR = path.join(HOME, "Library/Logs/Octo Launcher Mac");

process.env.WINEPREFIX ??= path.join(M9_DIR, "prefix");
process.env.OCTO_SVPTR ??= path.join(process.resourcesPath, "octo-svptr.sh");
let choice = mach9.current(); // before the launcher starts anything

// --- the Forever tab ----------------------------------------------------------------------
// What the tab shows: the choice, every version that is installed or can be, and the install that runs.
const view = () => {
  const { releases, install } = installer.state;
  const installed = choice.installed.map((m) => ({ ...m, size: 0 }));
  const others = (releases ?? []).filter((r) => !installed.some((m) => m.version === r.version)).map(({ version, size }) => ({ app: "", version, size }));
  return {
    app: choice.app,
    directX: choice.directX,
    directX11Start: mach9.directX11Start(),
    install,
    offline: releases?.length === 0,
    versions: [...installed, ...others.sort((a, b) => mach9.newestFirst(a.version, b.version))].map((v) => ({
      ...v,
      tested: mach9.isTested(v.version),
      recommended: v.version === mach9.NEWEST_TESTED,
    })),
  };
};
const send = () => {
  for (const w of electron.BrowserWindow.getAllWindows()) w.webContents.send("mac:state", view());
};
// Looks for Mach9 again, unless only the progress of a download changed.
const changed = () => {
  if (!installer.installing()) choice = mach9.current();
  send();
};
const installer = require("./mach9-install.js")({ changed });
electron.ipcMain.handle("mac:get", () => {
  send(); // not as the answer: that could arrive after a newer state
  void installer.refresh();
});
electron.ipcMain.handle("mac:choose", (_event, change) => {
  choice = mach9.choose(change);
  if (change.app) installer.clearError();
  send();
});
electron.ipcMain.handle("mac:install", (_event, version) => void installer.start(version));
electron.ipcMain.handle("mac:cancel", () => installer.cancel());
electron.ipcMain.handle("mac:clear-error", () => installer.clearError());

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
  const { app, directX, installed } = mach9.current();
  const user = os.userInfo().username;
  const text = [
    "Octo Launcher (Mac) diagnostics. Contains no game error reports or crash dumps.",
    `Launcher ${require("../../package.json").macVersion}, macOS ${cmdOut("/usr/bin/sw_vers", ["-productVersion"])}, ${cmdOut("/usr/sbin/sysctl", ["-n", "machdep.cpu.brand_string"])}`,
    `Mach9 in use: ${app || "none"}`,
    `DirectX: ${directX}, forced DirectX 11 start: ${mach9.directX11Start() || "no"}`,
    `Mach9 found: ${installed.map((m) => `${m.version} at ${m.app}`).join("; ") || "none"}`,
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
      { label: "Show Mach9 in Finder", click: () => choice.app && electron.shell.showItemInFolder(choice.app) },
      { label: "Mach9 Release Notes", click: () => electron.shell.openExternal(installer.RELEASES) },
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
    changed();
    void installer.refresh();
  });
});
