"""Patch OctoLauncher's main-process bundle (out/main/index.js) to run natively on macOS.

usage: patch_main.py path/to/out/main/index.js

- macOS takes the launcher's Linux code paths (game started through a Wine wrapper, Wine paths).
- mac-support.js (copied next to index.js) sets WINEPREFIX, OCTO_SVPTR and
  OCTO_MACH9_APP, and adds the Mach9 and Help menus.
- "Is the game running?" uses ps on macOS (Linux reads /proc, which macOS lacks).
- Forever file check: skips the font caches the game rewrites (_forever_/Fonts/*.slugo).
- Forever tab (1.6.0+): shown on macOS too (upstream: Windows only), and its Windows helper
  svptr-install.exe runs through octo-svptr.sh (Mach9) instead of directly.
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
        'const wineProcessRunning = async (exeName) => {\n',
        'const wineProcessRunning = async (exeName) => {\n'
        '  if (process.platform === "darwin") {\n'
        '    // macOS: no /proc; Wine processes show their Windows command line in ps.\n'
        '    const want = exeName.toLowerCase();\n'
        '    try {\n'
        '      const out = require("child_process").execFileSync("/bin/ps", ["-axo", "command="], { encoding: "utf8" });\n'
        '      return out.split("\\n").some((l) => {\n'
        '        const exe = l.trim().split(/ +(?=[-\\/])/)[0].toLowerCase();\n'
        '        return exe === want || exe.endsWith("\\\\" + want) || exe.endsWith("/" + want);\n'
        '      });\n'
        '    } catch {\n'
        '      return false;\n'
        '    }\n'
        '  }\n',
    ),
    (
        # The Forever client rewrites its font caches (_forever_/Fonts/*.slugo) when it starts, so after
        # every game session the size check failed and the launcher asked for a repair. Skip them on macOS.
        '  async #treeIntact(torrent) {\n'
        '    const root = this.#settings.installDir;\n'
        '    if (!root)\n'
        '      return false;\n'
        '    for (const f2 of torrent.files) {\n',
        '  async #treeIntact(torrent) {\n'
        '    const root = this.#settings.installDir;\n'
        '    if (!root)\n'
        '      return false;\n'
        '    for (const f2 of torrent.files) {\n'
        '      if (process.platform === "darwin" && f2.path.length >= 2 && f2.path[f2.path.length - 2] === "Fonts" && f2.path[f2.path.length - 1].endsWith(".slugo")) continue; // macOS: patched, game-rewritten font cache\n',
    ),
    (
        'return isWindows && !!feedUrl();',
        'return (isWindows || process.platform === "darwin") && !!feedUrl(); // macOS: patched, Forever tab via Mach9',
    ),
    (
        '        path.join(dir, INSTALLER),\n        [...args, game],\n',
        '        process.platform === "darwin" ? process.env.OCTO_SVPTR : path.join(dir, INSTALLER),\n'
        '        process.platform === "darwin" ? [path.join(dir, INSTALLER), ...args, game] : [...args, game],\n',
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
