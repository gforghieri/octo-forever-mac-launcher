// "Play with", above the Play button on the Forever tab: the Mach9 version and the DirectX version. Choosing a
// Mach9 that is not installed installs it. This only shows the state from mac-support.js and sends choices back.
//
// Not loaded as a file: tools/patch.py puts it inside Octo's UI bundle, so it can use the bundle's own React.
// Inline styles, because the bundle's stylesheet only has the classes Octo's UI uses.
/* global jsx, jsxs, reactExports */

const MacOptions = () => {
  const ipc = window.electron.ipcRenderer;
  const [s, setS] = reactExports.useState(null);
  reactExports.useEffect(() => {
    ipc.on("mac:state", (_event, state) => setS(state));
    ipc.invoke("mac:get"); // the state comes back as mac:state
    return () => ipc.removeAllListeners("mac:state");
  }, []);
  if (!s) return null;

  const { install } = s;
  const busy = !!install && install.stage !== "error";
  const used = s.versions.find((v) => v.app && v.app === s.app);
  const best = s.versions.find((v) => v.recommended && !v.needsOS);
  const megabytes = (bytes) => Math.round(bytes / 1e6);
  const choose = (change) => ipc.invoke("mac:choose", change);
  const start = (version) => ipc.invoke("mac:install", version);

  const name = (v) => {
    const notes = [v.recommended && "recommended", v.version.includes("-") && "test version", !v.tested && "not tested yet", v.needsOS && `needs macOS ${v.needsOS}`].filter(Boolean);
    return `Mach9 ${v.version}${notes.length ? ` (${notes.join(", ")})` : ""}${v.app ? "" : ` \u2013 ${megabytes(v.size)} MB`}`;
  };
  const group = (label, versions) =>
    versions.length > 0 && jsx("optgroup", { label, children: versions.map((v) => jsx("option", { value: v.app || v.version, disabled: !!v.needsOS, children: name(v) }, v.app || v.version)) });
  const pick = (value) => {
    const v = s.versions.find((x) => (x.app || x.version) === value);
    if (v) v.app ? choose({ app: v.app }) : start(v.version);
  };
  const link = (text, onClick) =>
    jsx("button", { type: "button", className: "s1 tw-hocus text-orange", style: { cursor: "pointer", textDecoration: "underline", textUnderlineOffset: 3 }, onClick, children: text });

  // One line about Mach9: the install that runs or failed, or what to do when there is none.
  const percent = install ? Math.floor((install.got / install.size) * 100) : 0;
  const speed = install?.speed > 0 ? `, ${(install.speed / 1e6).toFixed(1)} MB/s` : "";
  const bar = jsx("div", { style: { flexGrow: 1, height: 8, borderRadius: 4, overflow: "hidden", background: "rgba(255,255,255,0.12)" }, children: jsx("div", { style: { width: `${percent}%`, height: "100%", background: "#f89c42" } }) });
  const line = (role, ...children) => jsxs("div", { role, className: "s1 flex items-center gap-3", children });
  const status = () => {
    if (install?.stage === "download") return line("status", bar, jsx("span", { children: `Downloading Mach9 ${install.version}: ${percent}% of ${megabytes(install.size)} MB${speed}` }), link("Cancel", () => ipc.invoke("mac:cancel")));
    if (install?.stage === "install") return line("status", jsx("span", { children: `Checking and installing Mach9 ${install.version}\u2026` }));
    if (install) return line("alert", jsx("span", { className: "text-orange", style: { overflowWrap: "anywhere" }, children: `Mach9 ${install.version}: ${install.error}.` }), link("Try again", () => start(install.version)));
    if (s.offline) return line("alert", jsx("span", { className: "text-orange", children: "Mach9's release list could not be read, so only installed versions are shown." }), link("Try again", () => ipc.invoke("mac:get")));
    if (!used && best) return line("status", jsx("span", { children: "The game needs Mach9 to run on a Mac." }), link(`Install Mach9 ${best.version} (${megabytes(best.size)} MB)`, () => start(best.version)));
    return null;
  };

  const directX = (value, title, detail, disabled) => {
    const on = !!used && s.graphics === value;
    return jsxs("button", {
      type: "button",
      "aria-pressed": on,
      disabled,
      onClick: () => choose({ graphics: value }),
      style: { flex: 1, textAlign: "left", padding: "8px 12px", borderRadius: 6, cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.5 : 1, border: `2px solid ${on ? "#5aa7ff" : "rgba(255,255,255,0.18)"}`, background: on ? "rgba(90,167,255,0.18)" : "rgba(0,0,0,0.25)" },
      children: [jsx("div", { style: { fontWeight: 700 }, children: `${on ? "\u25cf" : "\u25cb"} ${title}` }), jsx("div", { className: "s1 text-blueGray", children: detail })],
    });
  };
  const dx12 = s.versions.some((v) => v.app && v.dx12);
  const dx12Possible = s.versions.some((v) => v.dx12 && !v.needsOS);

  return jsxs("div", { style: { marginTop: "auto" }, className: "flex flex-col gap-2", children: [
    jsxs("div", { className: "flex items-center gap-3", children: [
      jsx("label", { htmlFor: "macMach9", className: "tw-color", style: { flexGrow: 1 }, children: "Play with" }),
      jsxs("select", {
        id: "macMach9",
        value: s.app,
        disabled: busy || !s.versions.length,
        onChange: (e) => pick(e.currentTarget.value),
        style: { background: "#1b1d24", color: "#fff", border: "1px solid rgba(255,255,255,0.25)", borderRadius: 4, padding: "2px 8px" },
        children: [
          !used && jsx("option", { value: "", children: "No Mach9 installed" }),
          group("Installed", s.versions.filter((v) => v.app)),
          group("Download and install", s.versions.filter((v) => !v.app)),
        ],
      }),
    ] }),
    status(),
    jsxs("div", { className: "flex gap-3", children: [
      directX("d3d11", "DirectX 11", "Works with every Mach9 version.", !used),
      directX("d3d12", "DirectX 12", dx12 ? "Recommended. Used from the third start on." : dx12Possible ? "Recommended. Needs Mach9 0.9 or newer." : "Needs macOS 27 and Mach9 0.9 or newer.", !dx12),
    ] }),
  ] });
};
