// Which installed Mach9 runs the game, and with which DirectX. This is the only place that decides it:
// the Forever tab shows and changes it (mac-support.js, forever-tab.js), and octo-svptr.sh reads it from
// the environment variables set in current().
"use strict";
const electron = require("electron");
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const USER_APPS = path.join(os.homedir(), "Applications");
const FOLDERS = ["/Applications", USER_APPS];

// 0.5.0 to 0.8.1 crash the Forever client (https://github.com/athei/mach9/issues/357), so the launcher
// leaves them out. 0.9.0 and newer start it again, and add Mullion, which DirectX 12 needs.
const RECOMMENDED = "0.4.0";
const hasMullion = (version) => {
  const [major, minor] = version.split(".").map((n) => parseInt(n, 10));
  return major > 0 || minor >= 9;
};
const isUsable = (version) => version === RECOMMENDED || hasMullion(version);
// Newest first; a test version ("0.9.0-rc.1") comes after its final version.
const newestFirst = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split("-")[0].split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i];
  if (a.includes("-") !== b.includes("-")) return a.includes("-") ? 1 : -1;
  return b.localeCompare(a, "en", { numeric: true });
};

// --- settings (mac-settings.json: mach9App, graphics) -------------------------------------
const settingsFile = () => path.join(electron.app.getPath("userData"), "mac-settings.json");
const loadSettings = () => {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
  } catch {
    return {};
  }
};
const saveSettings = (settings) => {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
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
const isMach9 = (app) => {
  try {
    // Cheap check first: starting plutil for every installed app is slow.
    if (!fs.readFileSync(path.join(app, "Contents/Info.plist")).includes("app.mach9")) return false;
  } catch {
    return false;
  }
  return plistValue(app, "CFBundleIdentifier") === "app.mach9";
};
const listApps = (folder) => {
  try {
    return fs.readdirSync(folder).filter((name) => name.endsWith(".app"));
  } catch {
    return [];
  }
};
const findMach9 = () =>
  FOLDERS.flatMap((folder) => listApps(folder).map((name) => path.join(folder, name)))
    .filter(isMach9)
    .map((app) => ({ app, version: plistValue(app, "CFBundleShortVersionString") }))
    .filter((m) => isUsable(m.version))
    .map((m) => ({ ...m, mullion: hasMullion(m.version) }))
    .sort((a, b) => newestFirst(a.version, b.version));

// --- the choice ---------------------------------------------------------------------------
// { app, graphics, mach9: [{ app, version, mullion }] }; app is "" when no usable Mach9 is installed.
const current = (mach9 = findMach9()) => {
  const settings = loadSettings();
  const used = mach9.find((m) => m.app === settings.mach9App) ?? mach9.find((m) => m.version === RECOMMENDED) ?? mach9[0];
  const graphics = used?.mullion && settings.graphics === "d3d12" ? "d3d12" : "d3d11";
  process.env.OCTO_MACH9_APP = used?.app ?? "";
  process.env.OCTO_MACH9_VERSION = used?.version ?? "";
  process.env.OCTO_MACH9_MULLION = used?.mullion ? "1" : "";
  process.env.OCTO_GRAPHICS = graphics;
  return { app: used?.app ?? "", graphics, mach9 };
};

// change: { app, graphics }, either or both. Only an installed Mach9 and a known DirectX are saved.
const choose = (change) => {
  const { app, mach9 } = current();
  const settings = loadSettings();
  let used = mach9.find((m) => m.app === change?.app) ?? mach9.find((m) => m.app === app);
  let graphics = ["d3d11", "d3d12"].includes(change?.graphics) ? change.graphics : settings.graphics;
  if (change?.graphics === "d3d12" && !used?.mullion) used = mach9.find((m) => m.mullion) ?? used; // DirectX 12 needs one with Mullion
  if (!used?.mullion) graphics = "d3d11";
  saveSettings({ ...settings, mach9App: used?.app, graphics });
  return current(mach9);
};

module.exports = { FOLDERS, USER_APPS, RECOMMENDED, hasMullion, isUsable, newestFirst, plistValue, current, choose };
