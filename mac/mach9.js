// Which Mach9 runs the game, and with which DirectX. The rules about Mach9 versions are all here.
// octo-svptr.sh reads the choice from the environment variables set in current().
"use strict";
const electron = require("electron");
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const USER_APPS = path.join(os.homedir(), "Applications");
const FOLDERS = ["/Applications", USER_APPS];

// --- rules about versions -----------------------------------------------------------------
// The newest version tested with the Forever client: the only thing to change for a new Mach9. It is the
// recommended one; newer versions are offered as "not tested yet".
const NEWEST_TESTED = "0.9.2";
const newestFirst = (a, b) => b.localeCompare(a, "en", { numeric: true });
// 0.9.0 is the first that draws this game's DirectX 12 with Mullion, the only driver tested with it. (Older
// versions have vkd3d-proton.) 0.5.0 to 0.8.1 crash the game: https://github.com/athei/mach9/issues/357
// Only final versions, no "0.9.0-rc.1".
const isUsable = (version) => /^\d+\.\d+\.\d+$/.test(version) && newestFirst(version, "0.9.0") <= 0;
const isTested = (version) => newestFirst(version, NEWEST_TESTED) >= 0;

// --- settings (mac-settings.json: mach9App, directX) --------------------------------------
const settingsFile = () => path.join(electron.app.getPath("userData"), "mac-settings.json");
const loadSettings = () => {
  try {
    const { mach9App, directX } = JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
    return { mach9App, directX: directX === "11" ? "11" : "12" };
  } catch {
    return { directX: "12" };
  }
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
    .sort((a, b) => newestFirst(a.version, b.version));

// --- the choice ---------------------------------------------------------------------------
// { app, version, directX: "11" or "12", installed: [{ app, version }] }; app is "" when no usable Mach9 is installed.
const current = () => {
  const installed = findMach9();
  const { mach9App, directX } = loadSettings();
  const used = installed.find((m) => m.app === mach9App) ?? installed.find((m) => m.version === NEWEST_TESTED) ?? installed[0];
  const { app, version } = used ?? { app: "", version: "" };
  process.env.OCTO_MACH9_APP = app;
  process.env.OCTO_MACH9_VERSION = version;
  process.env.OCTO_DIRECTX = directX;
  return { app, version, directX, installed };
};
// change: { app } or { directX }. Only an installed Mach9 and a known DirectX are saved.
const choose = ({ app, directX }) => {
  const settings = loadSettings();
  if (findMach9().some((m) => m.app === app)) settings.mach9App = app;
  if (["11", "12"].includes(directX)) settings.directX = directX;
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
  return current();
};

// --- DirectX ------------------------------------------------------------------------------
// Whatever is chosen, Octo's helper starts a new client with DirectX 11 twice, and counts those starts in this file.
// 1 or 2: the next start is that one. 0: the next start uses the chosen DirectX.
const directX11Start = () => {
  let starts = 0;
  try {
    const { installDir, gameFolder } = JSON.parse(fs.readFileSync(path.join(electron.app.getPath("userData"), "forever-beta.json"), "utf8"));
    starts = parseInt(fs.readFileSync(path.join(installDir, gameFolder, "WTF/.octo-gxapi-starts"), "utf8"), 10) || 0;
  } catch {} // not installed or never started
  return starts < 2 ? starts + 1 : 0;
};

module.exports = { directX11Start, FOLDERS, USER_APPS, NEWEST_TESTED, isUsable, isTested, newestFirst, plistValue, current, choose };
