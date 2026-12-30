// What the build does when Octo changes its code (tools/patch.py).
"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { home } = require("./helpers.js");

const script = path.join(__dirname, "../tools/patch.py");
const app = path.join(home, "app");
const main = path.join(app, "out/main/index.js");
const ui = path.join(app, "out/renderer/assets/index-1.js");
// The texts the patches look for, from the script itself.
const lists = 'import json,runpy,sys; m=runpy.run_path(sys.argv[1]); print(json.dumps([m["MAIN_REQUIRED"], m["UI_REQUIRED"], m["ui_optional"]("1"), m["HIDE"]]))';
const [mainRequired, uiRequired, uiOptional, hidden] = JSON.parse(spawnSync("python3", ["-I", "-B", "-c", lists, script], { encoding: "utf8" }).stdout);

const patch = (change = (text) => text) => {
  fs.rmSync(app, { recursive: true, force: true });
  for (const file of [main, ui]) fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(main, change(mainRequired.map(([, old]) => old).join("\n")));
  const names = "const jsx = 1;\nconst jsxs = 1;\nconst reactExports = 1;\n";
  fs.writeFileSync(ui, change(names + [...uiRequired, ...uiOptional].map(([, old]) => old).join("\n") + hidden.map((parts) => parts.join("")).join("\n")));
  const { status, stdout, stderr } = spawnSync("python3", ["-I", "-B", script, app, "1.6.1-mac6"], { encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "" } });
  return { status, stdout, stderr, main: fs.readFileSync(main, "utf8"), ui: fs.readFileSync(ui, "utf8") };
};

test("everything matches", () => {
  const { status, stdout, main, ui } = patch();
  assert.deepEqual([status, stdout], [0, "patched Octo's launcher\n"]);
  assert.ok(main.includes('require("./mac-support.js")'));
  assert.ok(ui.includes('"v1.6.1-mac6"'));
});

test("a change in looks only gives a warning", () => {
  const { status, stdout, ui } = patch((text) => text.replace("prefs.cleanWdb", "prefs.clean").replace("appVersion", "version"));
  assert.equal(status, 0);
  assert.match(stdout, /WARNING: optional patch skipped, hide the setting with t2\("prefs\.cleanWdb"\)\nWARNING: optional patch skipped, show the Mac version/);
  assert.ok(ui.includes("MacOptions, {}"));
});

test("required changes stop the build, list everything, and write nothing", () => {
  const { status, stderr, main, ui } = patch((text) => text.replace("linuxOn()", "linux()").replace("mods: ModsTab", "").replace("const jsxs", "const jsxz"));
  assert.equal(status, 1);
  for (const what of [/offer the Forever client: expected 1 match, found 0/, /keep the News and Forever tabs/, /uses jsxs, which/]) assert.match(stderr, what);
  assert.ok(!main.includes("mac-support.js") && !ui.includes("MacOptions"));
});
