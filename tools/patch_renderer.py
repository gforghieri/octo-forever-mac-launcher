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
A window over the launcher installs Mach9 versions and shows each step (MacMach9Installer).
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
  const [install, setInstall] = reactExports.useState(macInstall);
  reactExports.useEffect(() => {
    const update = () => setInstall(macInstall);
    window.addEventListener("mac-mach9-install", update);
    return () => window.removeEventListener("mac-mach9-install", update);
  }, []);
  if (!s) return null;
  const openInstaller = (graphics) => window.dispatchEvent(new CustomEvent("mac-mach9-open", { detail: graphics }));
  const change = (c) => ipc.invoke("mac:launch:set", c).then(setS);
  const current = s.mach9.find((m) => m.app === s.app);
  const mullion = current?.mullion ? current : s.mach9.find((m) => m.mullion);
  const option = (value, title, detail, enabled, onClick) => {
    const on = s.graphics === value;
    return jsxs("button", {
      type: "button",
      disabled: !enabled,
      "aria-pressed": on,
      onClick: onClick ?? (() => change({ graphics: value })),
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
      jsx("button", {
        type: "button",
        className: "s1 tw-hocus text-orange",
        style: { cursor: "pointer", textDecoration: "underline", textUnderlineOffset: 3 },
        onClick: () => openInstaller(),
        children: macInstalling(install) ? "Installing Mach9 " + install.version + (install.stage === "download" ? " (" + macPercent(install) + "%)" : "\u2026") : "Install Mach9 versions"
      }),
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
      option("d3d12", "DirectX 12", mullion ? "Experimental. Uses Mach9 " + mullion.version + "." : "Experimental. Click to install the Mach9 it needs.", !s.graphicsLocked && !(s.mach9Locked && !mullion), mullion ? void 0 : () => openInstaller("d3d12"))
    ] })
  ] });
};
"""

# The window that installs Mach9 versions: a list to choose from, then the steps with their progress.
# The work itself is in mac/mac-support.js; this only shows its state and sends the user's choices.
INSTALLER = """let macInstall = null;
const macInstalling = (i) => !!i && i.stage !== "done" && i.stage !== "error";
const macPercent = (i) => Math.min(100, Math.floor(i.got / i.size * 100));
const macMB = (bytes) => Math.round(bytes / 1e6);
const MacSteps = ({ install }) => {
  const names = ["Choose", "Download", "Check", "Install", "Ready"];
  const at = { download: 1, check: 2, copy: 3, verify: 3, done: 5 };
  const failed = install?.stage === "error";
  const now = !install ? 0 : at[failed ? install.failedAt : install.stage] ?? 1;
  return jsx("ol", { "aria-label": "Installation steps", style: { display: "flex", margin: "4px 0 8px" }, children: names.map((name, i) => {
    const done = i < now;
    const on = i === now;
    const color = on && failed ? "#ee3333" : done ? "#8dd958" : on ? "#f89c42" : "rgba(255,255,255,0.3)";
    return jsxs("li", { "aria-current": on ? "step" : void 0, style: { flex: 1, position: "relative", textAlign: "center" }, children: [
      i > 0 && jsx("div", { style: { position: "absolute", top: 15, left: "calc(-50% + 22px)", right: "calc(50% + 22px)", height: 2, borderRadius: 1, background: i <= now ? "#8dd958" : "rgba(255,255,255,0.18)" } }),
      jsx("div", {
        style: { boxSizing: "border-box", width: 32, height: 32, margin: "0 auto 6px", borderRadius: "50%", lineHeight: 1, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, border: "2px solid " + color, color: done ? "#12100f" : color, background: done ? color : "#12100f", boxShadow: on ? "0 0 12px " + color : "none" },
        children: done ? jsx(Check, { size: 18, strokeWidth: 3, style: { display: "block" } }) : on && failed ? jsx(X, { size: 18, strokeWidth: 3, style: { display: "block" } }) : on && install ? jsx(IconSpinner, { size: 18, style: { display: "block" } }) : i + 1
      }),
      jsx("span", { className: "s1", style: { color: done || on ? "#fff" : "rgba(255,255,255,0.45)" }, children: name })
    ] }, name);
  }) });
};
const MacMach9Installer = () => {
  const ipc = window.electron.ipcRenderer;
  const dialogRef = reactExports.useRef(null);
  const [open, setOpen] = reactExports.useState(false);
  const [graphics, setGraphics] = reactExports.useState();
  const [versions, setVersions] = reactExports.useState(null);
  const [showAll, setShowAll] = reactExports.useState(false);
  const [install, setInstall] = reactExports.useState(null);
  const show = (wanted) => {
    setGraphics(wanted);
    setOpen(true);
  };
  reactExports.useEffect(() => {
    const update = (state) => {
      macInstall = state;
      setInstall(state);
      if (state && !macInstalling(state)) setOpen(true); // show how an install in the background ended
      window.dispatchEvent(new Event("mac-mach9-install"));
    };
    const onOpen = (e2) => show(e2.detail);
    ipc.on("mac:mach9:install", (_event, state) => update(state));
    ipc.on("mac:mach9:open", () => show());
    window.addEventListener("mac-mach9-open", onOpen);
    ipc.invoke("mac:mach9:get").then(update);
    ipc.invoke("mac:launch:get").then((s) => !s.app && show()); // first start: nothing to run the game with
    return () => {
      ipc.removeAllListeners("mac:mach9:install");
      ipc.removeAllListeners("mac:mach9:open");
      window.removeEventListener("mac-mach9-open", onOpen);
    };
  }, []);
  reactExports.useEffect(() => {
    const dialog = dialogRef.current;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  const choosing = open && !install;
  reactExports.useEffect(() => {
    if (choosing) ipc.invoke("mac:mach9:versions").then(setVersions);
  }, [choosing]);
  const close = () => {
    setOpen(false);
    if (install && !macInstalling(install)) ipc.invoke("mac:mach9:reset");
  };
  const start = (version) => ipc.invoke("mac:mach9:start", version, graphics);
  const pick = (v) => ipc.invoke("mac:launch:set", { app: v.app }).then(() => graphics && v.mullion && ipc.invoke("mac:launch:set", { graphics })).then(close);
  const action = (text, onClick, main = true) => jsx("button", {
    type: "button",
    onClick,
    className: "s1",
    style: { cursor: "pointer", flexShrink: 0, padding: "6px 16px", borderRadius: 4, fontWeight: 700, whiteSpace: "nowrap", border: "1px solid " + (main ? "#f89c42" : "rgba(255,255,255,0.3)"), background: main ? "#f89c42" : "transparent", color: main ? "#12100f" : "#fff" },
    children: text
  });
  const tag = (text, color) => jsx("span", { style: { fontSize: 12, lineHeight: "18px", padding: "0 8px", borderRadius: 9, border: "1px solid " + color, color }, children: text });
  const card = (v) => jsxs("li", {
    style: { display: "flex", alignItems: "center", gap: 12, padding: "10px 12px", borderRadius: 6, border: "1px solid " + (v.inUse ? "#8dd958" : "rgba(255,255,255,0.18)"), background: "rgba(255,255,255,0.04)" },
    children: [
      jsxs("div", { style: { flexGrow: 1, minWidth: 0 }, children: [
        jsxs("div", { style: { display: "flex", alignItems: "center", gap: 8 }, children: [
          jsx("span", { style: { fontWeight: 700 }, children: "Mach9 " + v.version }),
          v.recommended && tag("Recommended", "#8dd958"),
          !v.works && tag("Crashes the game", "#ee5555"),
          v.works && v.version.includes("-") && tag("Test version", "#f1c22d"),
          v.works && !v.tested && tag("Not tested with Octo yet", "#f1c22d")
        ] }),
        jsxs("div", { className: "s1 text-blueGray", children: [
          !v.works ? "Stops at the start of the game. Only for testing." : v.mullion ? "DirectX 11, and DirectX 12 (experimental)." : "DirectX 11.",
          v.osOK ? null : jsx("span", { className: "text-orange", children: " Needs macOS " + v.minOS + " or newer." }),
          " ",
          jsx("button", { type: "button", className: "s1 tw-hocus", style: { cursor: "pointer", textDecoration: "underline" }, onClick: () => ipc.invoke("mac:mach9:page", v.version), children: "Release notes" })
        ] })
      ] }),
      v.inUse ? jsx("span", { className: "s1 text-green", style: { flexShrink: 0 }, children: "\u2713 In use" }) : v.app ? versions.locked ? jsx("span", { className: "s1 text-blueGray", children: "Installed" }) : action("Use this", () => pick(v), false) : v.osOK && action("Install (" + macMB(v.size) + " MB)", () => start(v.version))
    ]
  }, v.version);
  const chooser = () => {
    if (!versions) return jsx("p", { className: "s1 text-blueGray", children: "Reading Mach9's release list\u2026" });
    const wanted = versions.list.filter((v) => (graphics !== "d3d12" || v.mullion) && (v.works || showAll));
    const hidden = versions.list.filter((v) => !v.works).length;
    return jsxs(Fragment, { children: [
      jsx("p", { className: "s1 text-blueGray", children: graphics === "d3d12" ? "DirectX 12 needs one of these Mach9 versions. Your other versions stay installed." : "The game runs through Mach9. Install one or more versions and switch between them under Play with." }),
      versions.offline && jsx("p", { className: "s1 text-orange", children: "Mach9's release list could not be read, so newer versions may be missing here." }),
      jsx("ul", { className: "flex flex-col gap-2 overflow-y-auto", style: { maxHeight: 300 }, children: wanted.map(card) }),
      hidden > 0 && graphics !== "d3d12" && jsxs("label", { className: "s1 text-blueGray", style: { display: "flex", alignItems: "center", alignSelf: "flex-start", gap: 8, cursor: "pointer" }, children: [
        jsx("input", { type: "checkbox", style: { width: 16, height: 16, margin: 0, flexShrink: 0, accentColor: "#f89c42", cursor: "pointer" }, checked: showAll, onChange: (e2) => setShowAll(e2.currentTarget.checked) }),
        "Also show versions that crash the game (" + hidden + ")"
      ] })
    ] });
  };
  const progress = () => {
    const i = install;
    const left = i.speed > 0 ? Math.ceil((i.size - i.got) / i.speed) : 0;
    const [title, detail] = {
      download: ["Downloading from Mach9's GitHub release", macMB(i.got) + " of " + macMB(i.size) + " MB" + (i.speed > 0 ? " \u00b7 " + (i.speed / 1e6).toFixed(1) + " MB/s \u00b7 about " + (left < 60 ? left + " s" : Math.ceil(left / 60) + " min") + " left" : "")],
      check: ["Checking the download", "Comparing it with the checksum Mach9 published, then opening it."],
      copy: ["Installing into your Applications folder", "Copying Mach9 " + i.version + ". Your other versions stay as they are."],
      verify: ["Checking Mach9's signature", "Making sure the app really comes from Mach9's developer."]
    }[i.stage];
    const percent = macPercent(i);
    return jsxs("div", { role: "status", style: { padding: "8px 0" }, children: [
      jsxs("div", { style: { display: "flex", justifyContent: "space-between", fontWeight: 700 }, children: [
        jsx("span", { children: title }),
        i.stage === "download" && jsx("span", { children: percent + "%" })
      ] }),
      jsx("div", {
        role: "progressbar",
        "aria-valuenow": i.stage === "download" ? percent : void 0,
        style: { position: "relative", height: 12, margin: "8px 0", borderRadius: 6, overflow: "hidden", background: "rgba(255,255,255,0.12)" },
        children: i.stage === "download" ? jsx("div", { style: { width: percent + "%", height: "100%", borderRadius: 6, background: "linear-gradient(90deg,#f89c42,#f1c22d)", transition: "width 300ms linear" } }) : jsx("div", { className: "tw-loading tw-loading-unknown", style: { opacity: 0.8 } })
      }),
      jsx("div", { className: "s1 text-blueGray", children: detail })
    ] });
  };
  const result = () => install.stage === "done" ? jsxs("div", { role: "status", style: { padding: "8px 0" }, children: [
    jsx("p", { className: "text-green", style: { fontWeight: 700 }, children: "Mach9 " + install.version + " is installed" }),
    jsx("p", { className: "s1 text-blueGray", children: install.selected ? "Play now uses it, with DirectX " + (install.graphics === "d3d12" ? "12" : "11") + ". You can switch at any time under Play with." : "It is not selected. You can pick it under Play with." }),
    install.selected && jsx("p", { className: "s1 text-blueGray", children: "If Mach9 offers to update itself, click Skip This Version." })
  ] }) : jsxs("div", { role: "alert", style: { padding: "8px 0" }, children: [
    jsx("p", { className: "text-orange", style: { fontWeight: 700 }, children: "Mach9 " + install.version + " was not installed" }),
    jsx("p", { className: "s1", style: { overflowWrap: "anywhere", maxHeight: 120, overflowY: "auto" }, children: install.error[0].toUpperCase() + install.error.slice(1) + "." }),
    jsx("p", { className: "s1 text-blueGray", children: "Nothing was changed. Try again, or choose another version." })
  ] });
  const buttons = !install ? [action("Close", close, false)] : install.stage === "done" ? [action("Done", close)] : install.stage === "error" ? [action("Other versions", () => ipc.invoke("mac:mach9:reset"), false), action("Try again", () => start(install.version))] : [
    install.stage === "download" && action("Cancel", () => ipc.invoke("mac:mach9:cancel"), false),
    action("Continue in the background", close, false)
  ];
  return reactDomExports.createPortal(jsx("dialog", {
    ref: dialogRef,
    onClose: close,
    "aria-label": "Install Mach9",
    className: "h-full w-full items-center justify-center bg-[transparent] backdrop:backdrop-blur-sm [&[open]]:flex",
    children: open && jsxs("div", { className: "tw-dialog", style: { width: 640, background: "rgba(15,13,12,0.96)", gap: 12 }, children: [
      jsx("h3", { className: "tw-color", children: install ? "Install Mach9 " + install.version : "Install Mach9" }),
      jsx(MacSteps, { install }),
      !install ? chooser() : macInstalling(install) ? progress() : result(),
      jsx("div", { style: { display: "flex", justifyContent: "flex-end", gap: 12 }, children: buttons.map((b, i) => jsx(Fragment, { children: b }, i)) })
    ] })
  }), document.body);
};
"""

# (old, new): plain replacements.
REPLACEMENTS = [
    ("const ForeverTab = () => {\n", INSTALLER + LAUNCH_OPTIONS + "const ForeverTab = () => {\n"),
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
