"""Patch Octo's launcher code for macOS: patch.py APP_DIR VERSION

APP_DIR is the unpacked app (with out/main and out/renderer), VERSION the full version to show in the window.

Octo's code runs on macOS nearly as it is: mac/hooks.js redirects the programs it starts. The patches here
load the Mac code, and keep only the News and Forever tabs, because the 1.12 client is not supported.

When Octo changes its code, a patch may no longer match exactly once. If it is REQUIRED, nothing is written and
the build stops with a list of all of them. If it is OPTIONAL (looks only), the build warns and goes on.
"""
import glob
import json
import os
import re
import sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
JSX = "/* @__PURE__ */ jsx("
JSXS = "/* @__PURE__ */ jsxs("


def read(path: str) -> str:
    with open(path, encoding="utf-8") as f:
        return f.read()


FOREVER_TAB = read(os.path.join(ROOT, "mac", "forever-tab.js"))

# Each patch is (what it does, old text, new text).
MAIN_REQUIRED = [
    ("load the Mac code", '"use strict";\n', '"use strict";\nrequire("./mac-support.js"); // macOS build\n'),
    ("offer the Forever client", "return (isWindows || linuxOn()) && !!feedUrl();", "return !!feedUrl();"),
    (
        "see a game that is already open",
        "    if (!isLinux && this.#running())\n      return true;\n",
        '    if (this.#running() || require("./hooks.js").gameOpen(dir))\n      return true;\n',
    ),
    (
        "see a 1.12 client that is open, and leave its files alone",
        "wineProcessRunning(path$1.basename(executablePath)) : false;",
        'wineProcessRunning(path$1.basename(executablePath)) : require("./hooks.js").anyWowOpen();',
    ),
]
UI_REQUIRED = [
    ("add the Mac options", "const ForeverTab = () => {\n", FOREVER_TAB + "const ForeverTab = () => {\n"),
    (
        "show the Mac options above Play",
        JSXS + '"div", { className: "mt-auto flex items-end gap-3", children: [',
        JSX + "MacOptions, {}),\n    " + JSXS + '"div", { className: "flex items-end gap-3", children: [',
    ),
    (
        "keep the News and Forever tabs",
        "const Tabs = {\n  news: NewsTab,\n  tweaks: TweaksTab,\n  addons: AddonsTab,\n  mods: ModsTab,\n  forever: ForeverTab\n};",
        "const Tabs = { news: NewsTab, forever: ForeverTab };",
    ),
    (
        "remove the 1.12 client's Play button",
        JSX + "TabsPanel, { activeTab }),\n          " + JSX + "LaunchPanel, {})",
        JSX + "TabsPanel, { activeTab })",
    ),
]


def ui_optional(version: str) -> list[tuple[str, str, str]]:
    return [
        (
            "open on the Forever tab",
            "const [activeTab, setActiveTab] = reactExports.useState();",
            'const [activeTab, setActiveTab] = reactExports.useState("forever");',
        ),
        (
            "show the Mac version",
            '          "v",\n          appVersion\n',
            f'          jsx("span", {{ style: {{ font: "inherit", color: "inherit", letterSpacing: "inherit", textTransform: "none" }}, children: {json.dumps("v" + version)} }})\n',
        ),
        (
            "say where addons go",
            'This is a beta so please expect bugs and report with /bug in game." }),',
            'This is a beta so please expect bugs and report with /bug in game. Addons go in its _forever_/Interface/AddOns folder." }),',
        ),
        (
            "hide the antivirus setting",
            '!isLinux && ' + JSXS + '"div", { className: "flex items-start", children: [',
            'false && ' + JSXS + '"div", { className: "flex items-start", children: [',
        ),
    ]


# Settings of the 1.12 client: (start of the element, text only it has).
HIDE = [
    (JSXS + '"div", { className: "flex items-center gap-3", children: [', 't2("prefs.installLocation")'),
    (JSXS + '"div", { className: "flex items-center gap-2 border border-blueGray/20 bg-darkGray/40 px-3 py-1"', 'pref?.clientDir ?? t2("prefs.notSelected")'),
    (JSX + '"div", { className: "mt-1 flex items-center gap-3"', 't2("prefs.downloadMirror")'),
    (JSXS + '"div", { className: "flex items-center gap-2 pl-2"', '"Iceland"'),
    (JSX, 't2("prefs.verifyGameFiles")'),
    (JSX, 't2("prefs.cleanWdb")'),
]


def replace(src: str, patches: list[tuple[str, str, str]], failed: list[str]) -> str:
    for what, old, new in patches:
        n = src.count(old)
        if n == 1:
            src = src.replace(old, new)
        else:
            failed.append(f"{what}: expected 1 match, found {n}")
    return src


def hide(src: str, failed: list[str]) -> str:
    for start, inside in HIDE:
        at = src.find(inside)
        begin = src.rfind(start, max(0, at - 1500), at) if src.count(inside) == 1 else -1
        if begin < 0:
            failed.append(f"hide the setting with {inside}")
        else:
            src = src[:begin] + "false && " + src[begin:]
    return src


def main(app: str, version: str) -> None:
    main_js = os.path.join(app, "out/main/index.js")
    ui = glob.glob(os.path.join(app, "out/renderer/assets/index-*.js"))
    if len(ui) != 1:
        raise SystemExit(f"expected one assets/index-*.js, found {ui}")
    main_src, ui_src = read(main_js), read(ui[0])
    if "mac-support.js" in main_src:
        raise SystemExit("already patched")

    required: list[str] = []
    optional: list[str] = []
    for name in re.search(r"/\* global (.*?) \*/", FOREVER_TAB).group(1).split(", "):
        if not re.search(rf"^(?:const|let|var) {name}\b", ui_src, re.M):
            required.append(f"mac/forever-tab.js uses {name}, which Octo's code no longer has")
    main_src = replace(main_src, MAIN_REQUIRED, required)
    ui_src = hide(ui_src, optional)  # first: it relies on the original text
    ui_src = replace(ui_src, UI_REQUIRED, required)
    ui_src = replace(ui_src, ui_optional(version), optional)

    prefix = "::warning::" if os.environ.get("GITHUB_ACTIONS") else "WARNING: "
    for what in optional:
        print(f"{prefix}optional patch skipped, {what}")
    if required:
        raise SystemExit("Octo's launcher changed. Update these patches in tools/patch.py:\n- " + "\n- ".join(required))
    for path, src in ((main_js, main_src), (ui[0], ui_src)):
        with open(path, "w", encoding="utf-8") as f:
            f.write(src)
    print("patched Octo's launcher")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
