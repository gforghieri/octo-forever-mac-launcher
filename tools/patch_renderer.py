"""Patch OctoLauncher's UI bundle (out/renderer/assets/index-*.js) into a Forever-only launcher.

usage: patch_renderer.py path/to/out/renderer

The Mac build supports only the Forever client, so the UI keeps the News and Forever tabs and drops
everything that belongs to the 1.12 client:
- the Tweaks, Addons and Mods tabs;
- the 1.12 client's Install/Play panel at the bottom right (Forever has its own button in its tab);
- in Settings: the 1.12 install location, download mirror, "Verify game files", "Clean WDB" and the
  Windows-only "Allow through antivirus". Log file, tray, download sharing and crash reports stay.
The launcher opens on the Forever tab, and the Forever tab says where the Forever client's addons go.
Above its Play button the tab offers DirectX 11 or 12 and the Mach9 version (mac/mac-support.js).
Each anchor must match exactly once, or nothing is written.
"""
import glob
import os
import sys

MARK = "/* macOS build (patched): Forever-only */"
NOTE = "Addons for the Forever client go in its _forever_/Interface/AddOns folder."

# The choices above the Forever tab's Play button. State and saving are in mac/mac-support.js.
# Inline styles: the compiled stylesheet only has the classes Octo's own UI uses.
LAUNCH_OPTIONS = """const MacLaunchOptions = () => {
  const ipc = window.electron.ipcRenderer;
  const [s, setS] = reactExports.useState(null);
  reactExports.useEffect(() => {
    ipc.invoke("mac:launch:get").then(setS);
    ipc.on("mac:launch:changed", (_event, state) => setS(state));
    return () => ipc.removeAllListeners("mac:launch:changed");
  }, []);
  if (!s) return null;
  const change = (c) => ipc.invoke("mac:launch:set", c).then(setS);
  const current = s.mach9.find((m) => m.app === s.app);
  const mullion = current?.mullion ? current : s.mach9.find((m) => m.mullion);
  const option = (value, title, detail, enabled) => {
    const on = s.graphics === value;
    return jsxs("button", {
      type: "button",
      disabled: !enabled,
      "aria-pressed": on,
      onClick: () => change({ graphics: value }),
      style: {
        flex: 1,
        textAlign: "left",
        padding: "8px 12px",
        borderRadius: 6,
        cursor: enabled ? "pointer" : "default",
        opacity: enabled || on ? 1 : 0.5,
        border: on ? "2px solid #5aa7ff" : "2px solid rgba(255,255,255,0.18)",
        background: on ? "rgba(90,167,255,0.18)" : "rgba(0,0,0,0.25)"
      },
      children: [
        jsx("div", { style: { fontWeight: 700 }, children: (on ? "\\u25cf " : "\\u25cb ") + title }),
        jsx("div", { className: "s1 text-blueGray", children: detail })
      ]
    });
  };
  const label = (m) => "Mach9 " + m.version + (!m.works ? " (crashes the game)" : m.version === "0.4.0" ? " (recommended)" : m.version.includes("-") ? " (test version)" : "");
  return jsxs("div", { style: { marginTop: "auto" }, className: "flex flex-col gap-2", children: [
    jsxs("div", { className: "flex items-center gap-3", children: [
      jsx("span", { className: "tw-color", children: "Play with" }),
      jsx("span", { style: { flexGrow: 1 } }),
      jsx("select", {
        "aria-label": "Mach9 version",
        value: s.app,
        disabled: s.mach9Locked || s.mach9.length === 0,
        onChange: (e2) => change({ app: e2.currentTarget.value }),
        style: { background: "#1b1d24", color: "#fff", border: "1px solid rgba(255,255,255,0.25)", borderRadius: 4, padding: "2px 8px" },
        children: s.mach9.length ? s.mach9.map((m) => jsx("option", { value: m.app, children: label(m) }, m.app)) : jsx("option", { value: "", children: "No Mach9 found" })
      })
    ] }),
    jsxs("div", { className: "flex gap-3", children: [
      option("d3d11", "DirectX 11", "Recommended. The stable choice.", !s.graphicsLocked),
      option("d3d12", "DirectX 12", mullion ? "Experimental. Uses Mach9 " + mullion.version + "." : "Needs Mach9 0.9.0 or newer (not installed).", !s.graphicsLocked && !!mullion)
    ] })
  ] });
};
"""

# (old, new): plain replacements.
REPLACEMENTS = [
    ("const ForeverTab = () => {\n", LAUNCH_OPTIONS + "const ForeverTab = () => {\n"),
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
    src = open(path, encoding="utf-8").read()
    if MARK in src:
        raise SystemExit("already patched")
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
