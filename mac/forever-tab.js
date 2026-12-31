// "Play with", above the Play button on the Forever tab: the Mach9 version and DirectX 11 or 12. Choosing a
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
  const best = s.versions.find((v) => v.recommended);
  const megabytes = (bytes) => Math.round(bytes / 1e6);
  const start = (version) => ipc.invoke("mac:install", version);

  const name = (v) => {
    const notes = [v.recommended && "recommended", !v.tested && "not tested yet"].filter(Boolean);
    return `Mach9 ${v.version}${notes.length ? ` (${notes.join(", ")})` : ""}${v.app ? "" : ` \u2013 ${megabytes(v.size)} MB`}`;
  };
  const group = (label, versions) =>
    versions.length > 0 && jsx("optgroup", { label, children: versions.map((v) => jsx("option", { value: v.app || v.version, children: name(v) }, v.app || v.version)) });
  const pick = (value) => {
    const v = s.versions.find((x) => (x.app || x.version) === value);
    if (v) v.app ? ipc.invoke("mac:choose", { app: v.app }) : start(v.version);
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
    if (install) return line("alert", jsx("span", { className: "text-orange", style: { overflowWrap: "anywhere" }, children: `Mach9 ${install.version}: ${install.error}.` }), link("Try again", () => start(install.version)), link("Dismiss", () => ipc.invoke("mac:clear-error")));
    if (s.offline) return line("alert", jsx("span", { className: "text-orange", children: "Mach9's release list could not be read, so only installed versions are shown." }), link("Try again", () => ipc.invoke("mac:get")));
    if (!used && best) return line("status", jsx("span", { children: "The game needs Mach9 to run on a Mac." }), link(`Install Mach9 ${best.version} (${megabytes(best.size)} MB)`, () => start(best.version)));
    return null;
  };

  const forced = s.directX === "12" && s.directX11Start;
  const next = forced ? `Next start: DirectX 11 (${forced} of 2). Octo starts every new install this way twice, then it's DirectX 12.` : `Next start: DirectX ${s.directX}`;
  const selectStyle = { background: "#1b1d24", color: "#fff", border: "1px solid rgba(255,255,255,0.25)", borderRadius: 4, padding: "2px 8px" };

  return jsxs("div", { style: { marginTop: "auto" }, className: "flex flex-col gap-2", children: [
    jsxs("div", { className: "flex items-center gap-3", children: [
      jsx("label", { htmlFor: "macMach9", className: "tw-color", style: { flexGrow: 1 }, children: "Play with" }),
      jsxs("select", {
        id: "macMach9",
        value: s.app,
        disabled: busy || !s.versions.length,
        onChange: (e) => pick(e.currentTarget.value),
        style: selectStyle,
        children: [
          !used && jsx("option", { value: "", children: "No Mach9 installed" }),
          group("Installed", s.versions.filter((v) => v.app)),
          group("Download and install", s.versions.filter((v) => !v.app)),
        ],
      }),
      jsxs("select", {
        "aria-label": "DirectX",
        id: "macDirectXChoice",
        value: s.directX,
        onChange: (e) => ipc.invoke("mac:choose", { directX: e.currentTarget.value }),
        style: selectStyle,
        children: [jsx("option", { value: "12", children: "DirectX 12 (recommended)" }), jsx("option", { value: "11", children: "DirectX 11" })],
      }),
    ] }),
    used && jsx("p", { id: "macDirectX", className: "s1 text-blueGray", children: next }),
    status(),
  ] });
};
