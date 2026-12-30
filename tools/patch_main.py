"""Patch OctoLauncher's main-process bundle (out/main/index.js) to run natively on macOS.

usage: patch_main.py path/to/out/main/index.js

- macOS takes the launcher's Linux code paths (game started through a Wine wrapper, Wine paths).
- mac-support.js (copied next to index.js) sets WINEPREFIX, OCTO_SVPTR and
  OCTO_MACH9_APP, and adds the Mach9 and Help menus.
- "Is the game running?" uses ps on macOS (Linux reads /proc, which macOS lacks).
- Forever tab (1.6.1+, where upstream shows it on Linux too): its Windows helper svptr-install.exe
  runs through octo-svptr.sh (Mach9) instead of Wine or Proton, and the game is followed by its pid.
- A download whose saved progress is damaged repairs itself (download.js) instead of failing on every Retry.
- aria2c, for the download and for seeding, starts with the OpenSSL module bundled in the app (aria2.js).
Each replacement must match exactly once, or nothing is written.
"""
import sys

PROLOGUE = '''// --- macOS build (patched): Mach9 setup, Mach9 menu and Help menu, see mac-support.js.
if (process.platform === "darwin") require("./mac-support.js");
// --- end macOS build
'''

REPLACEMENTS = [
    (
        'const isLinux = process.platform === "linux";',
        'const isLinux = process.platform === "linux" || process.platform === "darwin"; // macOS: patched to use the Linux (Wine) paths',
    ),
    (
        '}) : os$1.platform() === "linux" ? wineProcessRunning(',
        '}) : os$1.platform() === "linux" || os$1.platform() === "darwin" ? wineProcessRunning(',
    ),
    (
        'const wineProcessPids = async (exeName) => {\n'
        '  const want = exeName.toLowerCase();\n',
        'const wineProcessPids = async (exeName) => {\n'
        '  const want = exeName.toLowerCase();\n'
        '  if (process.platform === "darwin") {\n'
        '    // macOS: no /proc; Wine processes show their Windows command line in ps. A game started\n'
        '    // directly (DirectX 12) shows as a bare "Wow.exe", so that name counts for any folder.\n'
        '    const bare = want.split(/[\\\\/]/).pop();\n'
        '    try {\n'
        '      const out = require("child_process").execFileSync("/bin/ps", ["-axo", "pid=,command="], { encoding: "utf8" });\n'
        '      return out.split("\\n").flatMap((l) => {\n'
        '        const m = /^\\s*(\\d+)\\s+(.*)$/.exec(l);\n'
        '        if (!m) return [];\n'
        '        const exe = m[2].trim().split(/ +(?=[-\\/])/)[0].toLowerCase();\n'
        '        return exe === want || exe === bare || exe.endsWith("\\\\" + want) || exe.endsWith("/" + want) ? [Number(m[1])] : [];\n'
        '      });\n'
        '    } catch {\n'
        '      return [];\n'
        '    }\n'
        '  }\n',
    ),
    (
        # octo-svptr.sh reports the game's macOS process id, so the pid check used on Windows works here.
        '    const dir = this.#gameDir();\n'
        '    if (!isLinux)\n'
        '      return this.#running();\n',
        '    const dir = this.#gameDir();\n'
        '    if (!isLinux || process.platform === "darwin") // macOS: patched, the pid is known\n'
        '      return this.#running();\n',
    ),
    (
        '    if (!isLinux && this.#running())\n'
        '      return true;\n',
        '    if ((!isLinux || process.platform === "darwin") && this.#running())\n'
        '      return true;\n',
    ),
    (
        '    let command = path.join(dir, INSTALLER);\n'
        '    let argv = [...args, game];\n'
        '    let env;\n'
        '    if (isLinux) {\n',
        '    let command = path.join(dir, INSTALLER);\n'
        '    let argv = [...args, game];\n'
        '    let env;\n'
        '    if (process.platform === "darwin") {\n'
        '      // macOS: patched, the Windows helper runs through octo-svptr.sh (Mach9)\n'
        '      argv = [command, ...argv];\n'
        '      command = process.env.OCTO_SVPTR;\n'
        '    } else if (isLinux) {\n',
    ),
    (
        '    if (isLinux && args[0] === "launch")\n',
        '    if (isLinux && process.platform !== "darwin" && args[0] === "launch")\n',
    ),
    (
        # Upstream ends a Linux client that hangs on exit with SIGKILL. Not on macOS: a directly started
        # game shows no folder in ps, so another copy of the game could be the one that is ended.
        '        if (isLinux)\n'
        '          await this.#hungExit(launchedAt, exit);\n',
        '        if (isLinux && process.platform !== "darwin")\n'
        '          await this.#hungExit(launchedAt, exit);\n',
    ),
    (
        'const syncClient = (opts) => new Promise((resolve, reject) => {\n',
        'const syncClientOnce = (opts) => new Promise((resolve, reject) => { // macOS: patched, see syncClient below\n',
    ),
    (
        'const syncResuming = async (opts) => {\n',
        'const syncClient = require("./download.js")({ // macOS: patched\n'
        '  sync: syncClientOnce,\n'
        '  exitCode: aria2ExitCode,\n'
        '  controlFile,\n'
        '  log: (line) => Logger.warn(line)\n'
        '});\n'
        'const syncResuming = async (opts) => {\n',
    ),
    (
        '    child = child_process.spawn(bin(), args, { windowsHide: true });\n',
        '    child = child_process.spawn(bin(), args, { windowsHide: true, env: require("./aria2.js")(bin()) }); // macOS: patched\n',
    ),
    (
        '      const child = child_process.spawn(bin(), args, { windowsHide: true });\n',
        '      const child = child_process.spawn(bin(), args, { windowsHide: true, env: require("./aria2.js")(bin()) }); // macOS: patched\n',
    ),
]


def main(path: str) -> None:
    src = open(path, encoding="utf-8").read()
    if "macOS build (patched)" in src:
        raise SystemExit("already patched")
    for old, new in REPLACEMENTS:
        n = src.count(old)
        if n != 1:
            raise SystemExit(f"expected 1 match, found {n}: {old[:60]!r}")
        src = src.replace(old, new)
    # Insert the prologue after the "use strict" line so it runs before anything reads the env.
    head, sep, rest = src.partition('"use strict";\n')
    if not sep:
        raise SystemExit('no "use strict" line found')
    src = head + sep + PROLOGUE + rest
    open(path, "w", encoding="utf-8").write(src)
    print("patched", path)


if __name__ == "__main__":
    main(sys.argv[1])
