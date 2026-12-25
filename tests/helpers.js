// Shared by the tests: a temporary home folder, made-up Mach9 apps, and a stand-in for Electron.
"use strict";
const fs = require("fs");
const Module = require("module");
const os = require("os");
const path = require("path");

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "octo-test-")));
process.on("exit", () => fs.rmSync(home, { recursive: true, force: true }));
process.env.HOME = home;
process.getSystemVersion = () => "27.0.0";

const handlers = {};
const electron = {
  app: { getPath: (name) => path.join(home, name), on: () => {} },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: (channel, handler) => (handlers[channel] = handler) },
  shell: { trashItem: async (p) => fs.rmSync(p, { recursive: true }) },
};
const load = Module._load;
Module._load = (request, ...rest) => (request === "electron" ? electron : load(request, ...rest));

const mach9 = require("../mac/mach9.js");
mach9.FOLDERS.splice(0, mach9.FOLDERS.length, mach9.USER_APPS); // not the real /Applications

const fakeMach9 = (folder, name, version) => {
  const app = path.join(folder, `${name}.app`);
  fs.mkdirSync(path.join(app, "Contents/MacOS"), { recursive: true });
  fs.writeFileSync(path.join(app, "Contents/MacOS/Mach9"), "#!/bin/sh\n", { mode: 0o755 });
  fs.writeFileSync(
    path.join(app, "Contents/Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>app.mach9</string>
<key>CFBundleExecutable</key><string>Mach9</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
</dict></plist>`,
  );
  return app;
};
const invoke = (channel, ...args) => handlers[channel]({}, ...args);

module.exports = { home, mach9, fakeMach9, invoke };
