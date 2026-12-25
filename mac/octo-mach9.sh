# Sourced by octo-svptr.sh (not run on its own): finds Mach9 and keeps its
# Wine prefix matching that Mach9's Wine.
#
# Which Mach9: OCTO_MACH9_APP (the launcher sets it from its Mach9 menu), else "Mach9 0.4.0.app" in
# ~/Applications or /Applications. Mach9 0.5.0 and newer stop the Forever client with a breakpoint
# in Wow_loader.dll (https://github.com/athei/mach9/issues/357), so 0.4.0 is the default.

M9_DIR="$HOME/Library/Application Support/app.mach9"
OCTO_LOG_DIR="$HOME/Library/Logs/Octo Launcher Mac"
mkdir -p "$OCTO_LOG_DIR"

M9_APP="${OCTO_MACH9_APP:-}"
if [ -z "$M9_APP" ]; then
	for c in "$HOME/Applications/Mach9 0.4.0.app" "/Applications/Mach9 0.4.0.app"; do
		if [ -d "$c" ]; then M9_APP="$c"; break; fi
	done
fi
M9_WINE_DIR="$M9_APP/Contents/Resources/wine"
WINE="$M9_WINE_DIR/bin/wine"
WINESERVER="$M9_WINE_DIR/bin/wineserver"
export WINEPREFIX="${WINEPREFIX:-$M9_DIR/prefix}"

m9_version() {
	/usr/bin/plutil -extract CFBundleShortVersionString raw -o - "$M9_APP/Contents/Info.plist" 2>/dev/null || echo unknown
}

# A Wine session (wineserver) for the prefix is running while its socket exists. Mach9 reuses a running
# session instead of booting its own, and the game then finds no GPU ("No suitable gpu found") when that
# session was started by running Wine directly (the launcher's file checks). So those direct runs close
# the session they started, and Play waits for any such session to end before starting Mach9.
m9_session_socket() {
	printf '/tmp/.wine-%s/server-%x-%x/socket' "$(id -u)" $(stat -f '%d %i' "$WINEPREFIX" 2>/dev/null || echo 0 0)
}
m9_session_running() { [ -S "$(m9_session_socket)" ]; }
m9_wait_session_end() {  # <seconds>: 0 once no session runs, 1 if one is still running then
	local i
	for i in $(seq 1 "$1"); do m9_session_running || return 0; sleep 1; done
	! m9_session_running
}

# Wine updates a prefix when its .update-timestamp differs from wine.inf's modification time. Switching
# between Mach9 versions makes them differ; do that update here, before the game starts, so it does
# not happen in the middle of the launcher's start-up timeout.
m9_prefix_sync() {
	local inf="$M9_WINE_DIR/share/wine/wine.inf" want have
	[ -f "$inf" ] && [ -d "$WINEPREFIX" ] || return 0
	m9_session_running && return 0   # a running session already uses this prefix as it is
	want="$(stat -f %m "$inf")"
	have="$(head -c 64 "$WINEPREFIX/.update-timestamp" 2>/dev/null | tr -dc '0-9a-z')"
	[ "$have" = "$want" ] || [ "$have" = "disable" ] && return 0
	echo "$(date '+%F %T') updating the Wine prefix for Mach9 $(m9_version) ($have -> $want)"
	WINEDEBUG=-all "$WINE" wineboot -u >/dev/null 2>&1
	"$WINESERVER" -w 2>/dev/null   # until the session it started has ended
}

# Mach9 0.9.0 and newer: Mullion is there, and is the default for the 64-bit game client.
m9_has_mullion() {
	local major="${1%%.*}" rest="${1#*.}"
	local minor="${rest%%.*}"
	case "$major$minor" in ''|*[!0-9]*) return 1 ;; esac
	[ "$major" -gt 0 ] || [ "$minor" -ge 9 ]
}
