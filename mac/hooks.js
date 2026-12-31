// Lets Octo's launcher code run on macOS without changing it. On a Mac that code takes its Windows paths:
// it runs svptr-install.exe directly and follows the game by its process id. This file redirects the
// programs it starts:
// - svptr-install.exe runs through octo-svptr.sh, which uses Mach9;
// - aria2c gets the OpenSSL module bundled with the app (aria2c ends with error 1 without it).
"use strict";
const child_process = require("child_process");
const fs = require("fs");
const path = require("path");

const { execFile, spawn } = child_process;

child_process.execFile = (file, args, ...rest) =>
  path.basename(file) === "svptr-install.exe" ? execFile(process.env.OCTO_SVPTR, [file, ...args], ...rest) : execFile(file, args, ...rest);

child_process.spawn = (file, args, options) => {
  if (path.basename(file) !== "aria2c") return spawn(file, args, options);
  const env = { ...process.env, OPENSSL_MODULES: path.join(path.dirname(file), "aria2-lib") };
  const child = spawn(file, args, { ...options, env });
  // Error 1 can mean that aria2c's saved progress (.aria2) is damaged, and then every Retry fails again.
  // Without that file, Octo's launcher checks the downloaded files on Retry and continues from there.
  const dir = args.find((arg) => arg.startsWith("--dir="))?.slice("--dir=".length);
  child.prependListener("close", (code) => {
    if (code !== 1 || !dir) return;
    try {
      for (const name of fs.readdirSync(dir)) if (name.endsWith(".aria2")) fs.rmSync(path.join(dir, name));
    } catch (e) {
      console.error("Could not remove aria2c's saved progress:", e);
    }
  });
  return child;
};

// The command line of every process, in lower case. Wine's processes show their Windows path: Z:\...\Wow.exe
const processes = () => child_process.execFileSync("/bin/ps", ["-axo", "command="], { encoding: "utf8", maxBuffer: 1 << 26 }).toLowerCase().split("\n");

// Whether the Forever client in this folder is open (WowB.exe in the first beta), also when an earlier run of
// the launcher started it.
exports.gameOpen = (dir) => {
  const start = `Z:${dir}/`.replaceAll("/", "\\").toLowerCase();
  const games = [`${start}wow.exe`, `${start}wowb.exe`];
  return processes().some((line) => games.some((game) => line.startsWith(game)));
};

// Whether any WoW.exe is open, in any folder: Octo's code asks this before it changes the files of a 1.12 client.
// The player starts that client some other way, so its path can also be C:\...\WoW.exe or only WoW.exe.
exports.anyWowOpen = () => processes().some((line) => /(^|[\\/])wow\.exe( |$)/.test(line));
