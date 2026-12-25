"""Patch OctoLauncher's UI bundle (out/renderer/assets/index-*.js) into a Forever-only launcher.

usage: patch_renderer.py path/to/out/renderer

The Mac build supports only the Forever client, so the UI keeps the News and Forever tabs and drops
everything that belongs to the 1.12 client:
- the Tweaks, Addons and Mods tabs;
- the 1.12 client's Install/Play panel at the bottom right (Forever has its own button in its tab);
- in Settings: the 1.12 install location, download mirror, "Verify game files", "Clean WDB" and the
  Windows-only "Allow through antivirus". Log file, tray, download sharing and crash reports stay.
The launcher opens on the Forever tab, and the Forever tab says where the Forever client's addons go.
Above its Play button the tab offers DirectX 11 or 12 and the Mach9 version, and a window installs Mach9
versions (both in mac/forever-tab.js).
Each anchor must match exactly once, and the bundle must have every name forever-tab.js uses, or nothing
is written.
"""
import glob
import os
import re
import sys

MARK = "/* macOS build (patched): Forever-only */"
NOTE = "Addons for the Forever client go in its _forever_/Interface/AddOns folder."


def read(path: str) -> str:
    with open(path, encoding="utf-8") as f:
        return f.read()


# The Mac parts of the Forever tab: normal JavaScript, put in front of ForeverTab.
FOREVER_TAB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "mac", "forever-tab.js")

# (old, new): plain replacements.
REPLACEMENTS = [
    ("const ForeverTab = () => {\n", read(FOREVER_TAB) + "const ForeverTab = () => {\n"),
    (
        '/* @__PURE__ */ jsxs("div", { className: "mt-auto flex items-end gap-3", children: [',
        '/* @__PURE__ */ jsx(MacLaunchOptions, {}),\n'
        '    /* @__PURE__ */ jsxs("div", { className: "flex items-end gap-3", children: [',
    ),
    (
        "const Tabs = {\n  news: NewsTab,\n  tweaks: TweaksTab,\n  addons: AddonsTab,\n  mods: ModsTab,\n  forever: ForeverTab\n};",
        f"const Tabs = {MARK} {{ news: NewsTab, forever: ForeverTab }};",
    ),
    (
        "const [activeTab, setActiveTab] = reactExports.useState();",
        "const [activeTab, setActiveTab] = reactExports.useState(\"forever\");",
    ),
    (
        "/* @__PURE__ */ jsx(TabsPanel, { activeTab }),\n          /* @__PURE__ */ jsx(LaunchPanel, {})",
        "/* @__PURE__ */ jsx(TabsPanel, { activeTab })",
    ),
    (
        "/* @__PURE__ */ jsx(AntivirusModal, {})\n",
        "/* @__PURE__ */ jsx(AntivirusModal, {}),\n        /* @__PURE__ */ jsx(MacMach9Installer, {})\n",
    ),
    (
        "This is a beta so please expect bugs and report with /bug in game.\" }),",
        "This is a beta so please expect bugs and report with /bug in game.\" }),\n"
        f"jsx(\"p\", {{ className: \"s1 text-blueGray\", children: \"{NOTE}\" }}),",
    ),
    (
        "!isLinux && /* @__PURE__ */ jsxs(\"div\", { className: \"flex items-start\", children: [",
        "false && /* @__PURE__ */ jsxs(\"div\", { className: \"flex items-start\", children: [",
    ),
]

# (element start, unique text inside it): the element is hidden by putting "false && " before it.
HIDE = [
    ('/* @__PURE__ */ jsxs("div", { className: "flex items-center gap-3", children: [', 't2("prefs.installLocation")'),
    ('/* @__PURE__ */ jsxs("div", { className: "flex items-center gap-2 border border-blueGray/20 bg-darkGray/40 px-3 py-1"', "pref?.clientDir ?? t2(\"prefs.notSelected\")"),
    ('/* @__PURE__ */ jsx("div", { className: "mt-1 flex items-center gap-3"', 't2("prefs.downloadMirror")'),
    ('/* @__PURE__ */ jsxs("div", { className: "flex items-center gap-2 pl-2"', '"Iceland"'),
    ("/* @__PURE__ */ jsx(", 't2("prefs.verifyGameFiles")'),
    ("/* @__PURE__ */ jsx(", 't2("prefs.cleanWdb")'),
]


def hide(src: str, start: str, inside: str) -> str:
    if src.count(inside) != 1:
        raise SystemExit(f"expected 1 match, found {src.count(inside)}: {inside!r}")
    at = src.index(inside)
    begin = src.rfind(start, 0, at)
    if begin < 0 or at - begin > 1500:
        raise SystemExit(f"no {start[:40]!r} shortly before {inside!r}")
    return src[:begin] + "false && " + src[begin:]


def main(renderer: str) -> None:
    files = glob.glob(os.path.join(renderer, "assets", "index-*.js"))
    if len(files) != 1:
        raise SystemExit(f"expected one assets/index-*.js, found {files}")
    path = files[0]
    src = read(path)
    if MARK in src:
        raise SystemExit("already patched")
    names = re.search(r"/\* global (.*?) \*/", read(FOREVER_TAB)).group(1).split(", ")
    missing = [n for n in names if not re.search(rf"^(?:const|let|var) {n}\b", src, re.M)]
    if missing:
        raise SystemExit(f"Octo's UI bundle no longer has {missing}, which mac/forever-tab.js uses")
    for start, inside in HIDE:  # before REPLACEMENTS: they rely on the original text
        src = hide(src, start, inside)
    for old, new in REPLACEMENTS:
        n = src.count(old)
        if n != 1:
            raise SystemExit(f"expected 1 match, found {n}: {old[:60]!r}")
        src = src.replace(old, new)
    open(path, "w", encoding="utf-8").write(src)
    print("patched", path)


if __name__ == "__main__":
    main(sys.argv[1])
