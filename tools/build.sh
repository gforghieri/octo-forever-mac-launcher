#!/bin/bash
# Builds the community macOS Octo Launcher from Octo's newest published launcher:
#   tools/build.sh               build and install it as ~/Applications/Octo Launcher.app
#   tools/build.sh --force       the same, even if that release is already installed
#   tools/build.sh --dist DIR    build only, and write DIR/Octo-Launcher-mac-<version>.zip (used by CI)
# <version> is Octo's version and the Mac release, from the git tag: 1.6.1-mac6. Without a tag on this exact
# code it is a local build: 1.6.1-local.
# Needs: curl, python3, unsquashfs and aria2c (brew install squashfs aria2).
#
# Downloads the Linux AppImage from dl.octowow.st (checked against the sha512 in Octo's own
# latest-linux.yml), takes the launcher code out of it, wraps it in the matching Electron for Apple silicon
# (checked against Electron's SHASUMS256.txt), adds mac/ and a self-contained aria2c, patches it for macOS
# (tools/patch.py), and installs it as ~/Applications/Octo Launcher.app (the old copy goes to the Trash).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TOOLS="$ROOT/tools"
MAC="$ROOT/mac"
WORK="$ROOT/work"
FEED="https://dl.octowow.st/launcher-updates"
DEST="$HOME/Applications/Octo Launcher.app"
FORCE=0; DIST=""
while [ $# -gt 0 ]; do
	case "$1" in
		--force) FORCE=1 ;;
		--dist) DIST="$(mkdir -p "$2" && cd "$2" && pwd)"; FORCE=1; shift ;;
		*) echo "unknown option $1"; exit 2 ;;
	esac
	shift
done

say() { printf '\n==> %s\n' "$*"; }

say "Checking the newest launcher version"
yml="$(curl -fsS "$FEED/latest-linux.yml")"
ver="$(printf '%s\n' "$yml" | awk '/^version:/ {print $2; exit}')"
file="$(printf '%s\n' "$yml" | awk '/^path:/ {print $2; exit}')"
sha="$(printf '%s\n' "$yml" | awk '/^sha512:/ {print $2; exit}')"
[ -n "$ver" ] && [ -n "$file" ] && [ -n "$sha" ] || { echo "could not read $FEED/latest-linux.yml"; exit 1; }
full="$ver-local"
if [ -z "$(git -C "$ROOT" status --porcelain 2>/dev/null)" ]; then
	tag="$(git -C "$ROOT" describe --tags --exact-match --match "v$ver-mac*" 2>/dev/null || true)"
	full="${tag#v}"; full="${full:-$ver-local}"
fi
have="$(defaults read "$DEST/Contents/Info" CFBundleShortVersionString 2>/dev/null || echo none)"
echo "newest from Octo: $ver   this build: $full   installed: $have"
if [ "$have" = "$full" ] && [ "$full" != "$ver-local" ] && [ $FORCE = 0 ]; then echo "Already up to date."; exit 0; fi

W="$WORK/v$ver"
mkdir -p "$W"
if [ ! -f "$W/$file" ] || [ "$(openssl dgst -sha512 -binary "$W/$file" | base64)" != "$sha" ]; then
	say "Downloading $file"
	curl -fL --progress-bar -o "$W/$file.part" "$FEED/$file"
	[ "$(openssl dgst -sha512 -binary "$W/$file.part" | base64)" = "$sha" ] || { echo "sha512 does not match latest-linux.yml"; rm -f "$W/$file.part"; exit 1; }
	mv "$W/$file.part" "$W/$file"
fi
echo "sha512 OK"

say "Unpacking"
rm -rf "$W/appimage" "$W/app-src"
# The AppImage is an ELF runtime followed by a squashfs image: it starts where the ELF ends.
off="$(python3 -I -c 'import sys,struct; h=open(sys.argv[1],"rb").read(64); print(struct.unpack_from("<Q",h,0x28)[0] + struct.unpack_from("<H",h,0x3A)[0]*struct.unpack_from("<H",h,0x3C)[0])' "$W/$file")"
unsquashfs -q -o "$off" -d "$W/appimage" "$W/$file" >/dev/null
python3 -I "$TOOLS/asar_extract.py" "$W/appimage/resources/app.asar" "$W/app-src"
ev="$(grep -ao 'Electron/[0-9][0-9.]*' "$W/appimage/octolauncher" | head -1 | cut -d/ -f2)"
echo "launcher $ver uses Electron $ev"

zip="$WORK/downloads/electron-v$ev-darwin-arm64.zip"
if [ ! -f "$zip" ]; then
	say "Downloading Electron $ev for Apple silicon"
	mkdir -p "$WORK/downloads"
	curl -fL --progress-bar -o "$zip.part" "https://github.com/electron/electron/releases/download/v$ev/electron-v$ev-darwin-arm64.zip"
	want="$(curl -fsSL "https://github.com/electron/electron/releases/download/v$ev/SHASUMS256.txt" | awk -v f="*electron-v$ev-darwin-arm64.zip" '$2==f || $2==substr(f,2) {print $1}')"
	[ -n "$want" ] && [ "$(shasum -a 256 "$zip.part" | cut -d' ' -f1)" = "$want" ] || { echo "Electron zip does not match SHASUMS256.txt"; rm -f "$zip.part"; exit 1; }
	mv "$zip.part" "$zip"
fi

say "Building the Mac app"
OUT="$W/build.noindex"          # .noindex: keeps this copy out of Spotlight and Launchpad
APP="$OUT/Octo Launcher.app"
rm -rf "$OUT"; mkdir -p "$OUT"
ditto -x -k "$zip" "$OUT/electron"
mv "$OUT/electron/Electron.app" "$APP"; rm -rf "$OUT/electron"
R="$APP/Contents/Resources"
rm -f "$R/default_app.asar"
cp -R "$W/app-src" "$R/app"

# StormLib has no macOS build; the launcher only uses it (inside a try/catch) to find old locale patches.
S="$R/app/node_modules/stormlib-node"
if [ -d "$S" ]; then
	mkdir -p "$S/dist"
	cat >"$S/dist/stub.js" <<'EOF'
// macOS stand-in for the native StormLib module (no macOS build ships with OctoLauncher).
// The launcher only uses it to spot its own old locale patch MPQs, inside a try/catch,
// so failing here just means those old patches are left in place.
const fail = () => { throw new Error("StormLib is not available in the macOS build"); };
module.exports = new Proxy({}, { get: (_t, name) => (name === "__esModule" ? false : fail) });
EOF
	python3 -I -c 'import json,sys; p=sys.argv[1]; d=json.load(open(p)); d["main"]="dist/stub.js"; json.dump(d,open(p,"w"),indent=2)' "$S/package.json"
fi

python3 -I "$TOOLS/patch.py" "$R/app" "$full"
python3 -I -c 'import json,sys; p=sys.argv[1]; d=json.load(open(p)); d["macVersion"]=sys.argv[2]; json.dump(d,open(p,"w"),indent=2)' "$R/app/package.json" "$full"
install -m 644 "$MAC/mac-support.js" "$MAC/hooks.js" "$MAC/mach9.js" "$MAC/mach9-install.js" "$R/app/out/main/"
install -m 755 "$MAC/octo-svptr.sh" "$R/"

# The launcher runs app/resources/aria2c (the app is unpackaged Electron).
mkdir -p "$R/app/resources" "$R/licenses"
python3 -I "$TOOLS/bundle_aria2.py" "$R/app/resources" "$R/licenses/third-party"
cp "$ROOT/LICENSE" "$R/licenses/octo-forever-mac-launcher-LICENSE.txt"
cp "$R/app/LICENSE" "$R/licenses/OctoLauncher-LICENSE.txt"

P="$APP/Contents/Info.plist"
plutil -replace CFBundleName -string "Octo Launcher" "$P"
plutil -replace CFBundleDisplayName -string "Octo Launcher" "$P"
plutil -replace CFBundleIdentifier -string "community.octoforever.mac-launcher" "$P"
plutil -replace CFBundleShortVersionString -string "$full" "$P"
plutil -replace CFBundleVersion -string "$ver" "$P"

ICON="$OUT/icon.iconset"; mkdir -p "$ICON"
for s in 16 32 128 256 512; do
	sips -z $s $s "$W/appimage/octolauncher.png" --out "$ICON/icon_${s}x${s}.png" >/dev/null
	sips -z $((s*2)) $((s*2)) "$W/appimage/octolauncher.png" --out "$ICON/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICON" -o "$R/electron.icns"; rm -rf "$ICON"

codesign --force --deep --sign - "$APP" 2>/dev/null
codesign --verify --deep --strict "$APP"
"$R/app/resources/aria2c" --version | head -1

if [ -n "$DIST" ]; then
	out="$DIST/Octo-Launcher-mac-$full.zip"
	rm -f "$out"
	ditto -c -k --keepParent "$APP" "$out"
	shasum -a 256 "$out" | tee "$out.sha256"
	echo "Built $out"
	exit 0
fi

say "Installing to $DEST"
if pgrep -f "Octo Launcher.app/Contents/MacOS/Electron" >/dev/null; then
	echo "Octo Launcher is open: quit it, then run this again (the build is ready at $APP)."; exit 1
fi
if [ -d "$DEST" ]; then
	osascript -e 'on run {p}' -e 'tell application "Finder" to delete (POSIX file p as alias)' -e 'end run' "$DEST" >/dev/null \
		|| mv "$DEST" "$HOME/.Trash/Octo Launcher $have $(date +%s).app"
fi
ditto "$APP" "$DEST"
echo "Installed Octo Launcher $full."
