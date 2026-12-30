"""Copy Homebrew's aria2c and the Homebrew libraries it needs into the app, so players need no Homebrew.

usage: bundle_aria2.py <dest dir for aria2c> <licenses dir>

- aria2c goes to <dest>/aria2c, its Homebrew libraries to <dest>/aria2-lib/, rewritten to load from there
  (@rpath); system libraries stay as they are. Everything is re-signed ad hoc.
- OpenSSL's legacy.dylib goes there too. aria2c loads it by name when it starts and ends with error 1
  without it; otool does not list it. mac/hooks.js tells aria2c where it is.
- For aria2 and every bundled library, the formula's license files go to <licenses>/<formula>-<version>/,
  and <licenses>/SOURCES.txt lists each source archive (aria2 is GPL-2.0-or-later: its source must be
  offered with the binary; the libraries are MIT/BSD/Apache-2.0/LGPL/public domain).
"""
import json
import os
import shutil
import subprocess
import sys

BREW_PREFIXES = ("/opt/homebrew/", "/usr/local/")


def run(*args: str) -> str:
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout


def deps(binary: str) -> list[str]:
    lines = run("otool", "-L", binary).splitlines()[1:]
    return [l.strip().split(" (")[0] for l in lines if l.strip()]


def rpaths(binary: str) -> list[str]:
    lines = run("otool", "-l", binary).splitlines()
    return [lines[i + 2].strip().removeprefix("path ").rsplit(" (offset", 1)[0]
            for i, l in enumerate(lines) if l.strip() == "cmd LC_RPATH"]


def is_brew(p: str) -> bool:
    return p.startswith(BREW_PREFIXES)


def formula_of(path: str) -> tuple[str, str]:
    # /opt/homebrew/Cellar/<formula>/<version>/...
    parts = os.path.realpath(path).split("/")
    i = parts.index("Cellar")
    return parts[i + 1], parts[i + 2]


def main(dest: str, licenses: str) -> None:
    src = shutil.which("aria2c") or "/opt/homebrew/bin/aria2c"
    if not os.path.exists(src):
        raise SystemExit("aria2c missing: brew install aria2")
    libdir = os.path.join(dest, "aria2-lib")
    exe = os.path.join(dest, "aria2c")
    # dest is filled from the downloaded app.asar: drop any aria2c or aria2-lib it brought, so all
    # that aria2c loads from there is a Homebrew copy made below (the build runs aria2c).
    for p in (exe, libdir):
        if os.path.isdir(p) and not os.path.islink(p):
            shutil.rmtree(p)
        elif os.path.lexists(p):
            os.remove(p)
    os.makedirs(libdir)
    shutil.copy2(os.path.realpath(src), exe)
    os.chmod(exe, 0o755)

    formulas = {formula_of(src)}
    todo, done = [exe], set()
    while todo:
        f = todo.pop()
        if f in done:
            continue
        done.add(f)
        for r in rpaths(f):  # e.g. @loader_path/../lib would search app/resources, which is not ours
            if r.startswith("@"):
                run("install_name_tool", "-delete_rpath", r, f)
        for d in deps(f):
            if not is_brew(d):
                continue
            name = os.path.basename(d)
            local = os.path.join(libdir, name)
            if not os.path.exists(local):
                shutil.copy2(os.path.realpath(d), local)
                os.chmod(local, 0o755)
                run("install_name_tool", "-id", f"@rpath/{name}", local)
                formulas.add(formula_of(d))
                todo.append(local)
                if name.startswith("libcrypto."):
                    module = os.path.join(os.path.dirname(os.path.realpath(d)), "ossl-modules", "legacy.dylib")
                    legacy = os.path.join(libdir, "legacy.dylib")
                    shutil.copy2(module, legacy)
                    os.chmod(legacy, 0o755)
                    todo.append(legacy)
            run("install_name_tool", "-change", d, f"@rpath/{name}", f)
    run("install_name_tool", "-add_rpath", "@executable_path/aria2-lib", exe)
    ours = {f"@rpath/{os.path.basename(f)}" for f in done if f != exe}
    for f in done:
        left = [d for d in deps(f) if d not in ours and not d.startswith(("/usr/lib/", "/System/"))]
        left += [r for r in rpaths(f) if r.startswith("@") and (f, r) != (exe, "@executable_path/aria2-lib")]
        if left:
            raise SystemExit(f"{f} still loads {left}")
        run("codesign", "--force", "--sign", "-", f)

    os.makedirs(licenses, exist_ok=True)
    sources = ["Source code of the third-party programs and libraries bundled with this app:", ""]
    for name, version in sorted(formulas):
        cellar = os.path.join(run("brew", "--cellar").strip(), name, version)
        out = os.path.join(licenses, f"{name}-{version}")
        os.makedirs(out, exist_ok=True)
        for entry in os.listdir(cellar):
            if entry.upper().startswith(("COPYING", "LICENSE", "LICENCE", "NOTICE")):
                shutil.copy2(os.path.join(cellar, entry), out)
        info = json.loads(run("brew", "info", "--json=v2", name))["formulae"][0]
        sources.append(f"{name} {version} ({info.get('license')}): {info['urls']['stable']['url']}")
        if not os.listdir(out):
            sources.append(f"  (no license file in the Homebrew package; see the source archive)")
    with open(os.path.join(licenses, "SOURCES.txt"), "w") as f:
        f.write("\n".join(sources) + "\n")
    print("bundled aria2c with", ", ".join(sorted(n for n, _ in formulas)))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
