// Repairing a download with a damaged progress file (mac/download.js).
"use strict";
const { beforeEach, test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { home } = require("./helpers.js");

const PROGRESS = path.join(home, "forever.aria2");
let runs;
const downloader = (...codes) =>
  require("../mac/download.js")({
    sync: async (opts) => {
      runs.push({ check: opts.checkIntegrity, progress: fs.existsSync(PROGRESS) });
      const code = codes.shift();
      if (code) throw Object.assign(new Error(`aria2c exited with code ${code}`), { code });
    },
    exitCode: (e) => e.code,
    controlFile: () => PROGRESS,
    log: () => {},
  });
beforeEach(() => {
  runs = [];
  fs.writeFileSync(PROGRESS, "");
});
const FIRST = { check: false, progress: true };
const REPAIR = { check: true, progress: false };

test("error 1: drops the progress file and checks the downloaded files", async () => {
  await downloader(1)({ checkIntegrity: false });
  assert.deepEqual(runs, [FIRST, REPAIR]);
});

test("it repairs once", async () => {
  await assert.rejects(downloader(1, 1)({ checkIntegrity: false }), { code: 1 });
  assert.deepEqual(runs, [FIRST, REPAIR]);
});

test("other errors, a cancelled download and a missing progress file are left alone", async () => {
  await assert.rejects(downloader(7)({ checkIntegrity: false }), { code: 7 });
  await assert.rejects(downloader(1)({ checkIntegrity: false, signal: AbortSignal.abort() }), { code: 1 });
  assert.ok(fs.existsSync(PROGRESS));
  fs.rmSync(PROGRESS);
  await assert.rejects(downloader(1)({ checkIntegrity: false }), { code: 1 });
  assert.equal(runs.length, 3);
});
