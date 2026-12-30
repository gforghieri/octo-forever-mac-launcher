// The bundled aria2c must start on a Mac without Homebrew. The build Mac has Homebrew, which hides a library
// missing from the app, so these tests run aria2c in a sandbox that cannot read Homebrew's folders.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

// tools/test.sh runs this in the built app's Electron; without a build there is no aria2c to test.
const built = !!process.versions.electron;
const skip = built || process.env.CI ? false : "needs tools/build.sh first";
const app = path.resolve(process.execPath, "../../Resources/app");
const aria2c = path.join(app, "resources/aria2c");

const NO_HOMEBREW = '(version 1)(allow default)(deny file-read* (subpath "/opt/homebrew") (subpath "/usr/local"))';
const run = (env) =>
  spawnSync("/usr/bin/sandbox-exec", ["-p", NO_HOMEBREW, aria2c, "--no-conf", "--version"], { env, encoding: "utf8" });

test("the tests run in the built app", { skip }, () => assert.ok(built));

test("aria2c starts without Homebrew", { skip }, () => {
  const r = run(require(path.join(app, "out/main/aria2.js"))(aria2c));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^aria2 version /);
});

test("the sandbox hides Homebrew: without the bundled module aria2c fails", { skip }, () => {
  const env = { ...process.env };
  delete env.OPENSSL_MODULES;
  const r = run(env);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout + r.stderr, /OSSL_PROVIDER_load 'legacy' failed/);
});

test("the launcher starts every aria2c with that environment", { skip }, () => {
  const main = fs.readFileSync(path.join(app, "out/main/index.js"), "utf8");
  const starts = main.match(/spawn\(bin\(\).*/g) ?? [];
  assert.ok(starts.length > 0);
  for (const line of starts) assert.match(line, /env: require\("\.\/aria2\.js"\)\(bin\(\)\)/);
});
