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
// recommended one on macOS 27; newer versions are offered as "not tested yet".
const NEWEST_TESTED = "0.9.2";
// 0.9.0 and newer have Mullion, which DirectX 12 needs. They need macOS 27.
const hasDX12 = (version) => {
  const [major, minor] = version.split(".").map((n) => parseInt(n, 10));
  return major > 0 || minor >= 9;
};
// 0.5.0 to 0.8.1 crash the Forever client: https://github.com/athei/mach9/issues/357
const isUsable = (version) => version === "0.4.0" || hasDX12(version);
const minOS = (version) => (hasDX12(version) ? "27.0" : "26.4");
const osAtLeast = (need) => {
  const [have, want] = [process.getSystemVersion(), need].map((v) => v.split(".").map(Number));
  return have[0] !== want[0] ? have[0] > want[0] : (have[1] || 0) >= (want[1] || 0);
};
const recommended = () => (osAtLeast(minOS(NEWEST_TESTED)) ? NEWEST_TESTED : "0.4.0");
// Newest first; a test version ("0.9.0-rc.1") comes after its final version.
const newestFirst = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split("-")[0].split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i];
  if (a.includes("-") !== b.includes("-")) return a.includes("-") ? 1 : -1;
  return b.localeCompare(a, "en", { numeric: true });
};
const isTested = (version) => newestFirst(version, NEWEST_TESTED) >= 0;

// --- settings (mac-settings.json: mach9App, graphics) -------------------------------------
const settingsFile = () => path.join(electron.app.getPath("userData"), "mac-settings.json");
const loadSettings = () => {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), "utf8"));
  } catch {
    return {};
  }
};
// The DirectX the user wants, also while the Mach9 in use only has DirectX 11. DirectX 12 is the default;
// settings with a Mach9 but no DirectX are from an older launcher, which then used DirectX 11.
const wantedGraphics = ({ graphics, mach9App }) => graphics ?? (mach9App ? "d3d11" : "d3d12");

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
// { app, version, graphics, installed: [{ app, version }] }; app is "" when no usable Mach9 is installed.
const current = (installed = findMach9()) => {
  const settings = loadSettings();
  const used = installed.find((m) => m.app === settings.mach9App) ?? installed.find((m) => m.version === recommended()) ?? installed[0];
  const { app, version } = used ?? { app: "", version: "" };
  const dx12 = !!used && hasDX12(version);
  const graphics = dx12 && wantedGraphics(settings) === "d3d12" ? "d3d12" : "d3d11";
  process.env.OCTO_MACH9_APP = app;
  process.env.OCTO_MACH9_VERSION = version;
  process.env.OCTO_MACH9_MULLION = dx12 ? "1" : "";
  process.env.OCTO_GRAPHICS = graphics;
  return { app, version, graphics, installed };
};

// change: { app, graphics }, either or both. Only an installed Mach9 and a known DirectX are saved.
const choose = (change) => {
  const { app, installed } = current();
  const settings = loadSettings();
  const graphics = ["d3d11", "d3d12"].includes(change.graphics) ? change.graphics : wantedGraphics(settings);
  let used = installed.find((m) => m.app === change.app) ?? installed.find((m) => m.app === app);
  // DirectX 12 chosen with a Mach9 that doesn't have it: use the newest one that does.
  if (change.graphics === "d3d12" && used && !hasDX12(used.version)) used = installed.find((m) => hasDX12(m.version)) ?? used;
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify({ ...settings, mach9App: used?.app, graphics }, null, 2));
  return current(installed);
};

module.exports = { FOLDERS, USER_APPS, hasDX12, isUsable, isTested, minOS, osAtLeast, recommended, newestFirst, plistValue, current, choose };
