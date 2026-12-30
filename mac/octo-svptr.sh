#!/bin/bash
# Octo Launcher (macOS build): runs the Forever tab's Windows helper, svptr-install.exe, under
# Mach9. The launcher calls this instead of running the .exe directly:
#   octo-svptr.sh <unix path to svptr-install.exe> <verb> [args...] <unix path to the game folder>
#
# - install / verify / anything else: runs the helper with Mach9's own wine binary, passing its
#   output and exit code straight back to the launcher (it reads "VERIFY OK" etc. from stdout).
# - launch: starts the game through Mach9's game launcher (Mach9 game entry "Octo Forever"). The
#   launcher's choice of DirectX 11 or 12 sets OCTO_GRAPHICS:
#     d3d11 (default): on Mach9 0.9.0 and newer the Wow.exe rule also asks for DXMT (the default
#       there, Mullion, strobes).
#     d3d12: on Mach9's Mullion (0.9.0 and newer).
#   Both write the choice to WTF/Config.wtf and start Octo's helper, which starts Wow.exe: Octo only
#   accepts logins from a client its helper started.
#   Waits for the game's Wow.exe to appear, then prints "started Wow.exe (process <macOS pid>)": the
#   launcher watches that pid to know when the game has closed.
set -u

# The launcher sets OCTO_MACH9_APP, OCTO_MACH9_VERSION, OCTO_MACH9_MULLION (1: this Mach9 has Mullion),
# OCTO_GRAPHICS and WINEPREFIX: see mach9.js.
M9_APP="${OCTO_MACH9_APP:-}"
M9_VERSION="${OCTO_MACH9_VERSION:-}"
MULLION="${OCTO_MACH9_MULLION:-}"
GFX="${OCTO_GRAPHICS:-d3d11}"
M9_DIR="$HOME/Library/Application Support/app.mach9"
M9_WINE_DIR="$M9_APP/Contents/Resources/wine"
WINE="$M9_WINE_DIR/bin/wine"
WINESERVER="$M9_WINE_DIR/bin/wineserver"
ENTRY="Octo Forever"
LOG_DIR="$HOME/Library/Logs/Octo Launcher Mac"
LOG="$LOG_DIR/svptr.log"
mkdir -p "$LOG_DIR"

log() { printf '%s %s\n' "$(date '+%F %T')" "$*" >>"$LOG"; }
refuse() { echo "svptr: REFUSED: $*"; log "refused: $*"; exit 1; }
log "=== $*"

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

# The prefix is the folder with Mach9's Windows files. Mach9 makes it at its first start, so it is missing
# when the launcher has just installed Mach9; Wine makes the files, but not the folders above them.
# Wine updates a prefix when its .update-timestamp differs from wine.inf's modification time. Switching
# between Mach9 versions makes them differ; do that update here, before the game starts, so it does
# not happen in the middle of the launcher's start-up timeout.
m9_prefix_sync() {
	local inf="$M9_WINE_DIR/share/wine/wine.inf" want have
	[ -f "$inf" ] || return 0
	mkdir -p "$WINEPREFIX" || return
	m9_session_running && return 0   # a running session already uses this prefix as it is
	want="$(stat -f %m "$inf")"
	have="$(head -c 64 "$WINEPREFIX/.update-timestamp" 2>/dev/null | tr -dc '0-9a-z')"
	[ "$have" = "$want" ] || [ "$have" = "disable" ] && return 0
	echo "$(date '+%F %T') updating the Wine prefix for Mach9 $M9_VERSION (${have:-new} -> $want)"
	WINEDEBUG=-all "$WINE" wineboot -u >/dev/null 2>&1
	"$WINESERVER" -w 2>/dev/null   # until the session it started has ended
}

if [ $# -lt 3 ]; then echo "svptr: REFUSED: octo-svptr.sh needs <exe> <verb> ... <game folder>"; exit 2; fi
if [ ! -x "$WINE" ]; then refuse "Mach9 not found. Click Install Mach9 versions on the Forever tab."; fi
log "Mach9 $M9_VERSION: $M9_APP"

exe="$1"; verb="$2"; shift
args=("$@")
last=$((${#args[@]} - 1))
game_unix="${args[$last]}"
winpath() { local p; p="$(cd "$1" 2>/dev/null && pwd || printf '%s' "$1")"; printf 'Z:%s' "${p//\//\\}"; }
game_win="$(winpath "$game_unix")"
args[$last]="$game_win"

cd "$(dirname "$exe")" || exit 2
m9_prefix_sync >>"$LOG" 2>&1

if [ "$verb" != "launch" ]; then
	export WINEDEBUG=-all
	own_session=1; m9_session_running && own_session=0
	out="$("$WINE" "$exe" "${args[@]}" 2>>"$LOG" | tr -d '\r'; exit "${PIPESTATUS[0]}")"
	code=$?
	# The helper always says something: no output means that Wine could not run it.
	if [ -z "$out" ] && [ $code != 0 ]; then out="svptr: REFUSED: Mach9 could not run Octo's helper. Help > Save Diagnostics in the menu bar collects the logs"; fi
	printf '%s\n' "$out" | tee -a "$LOG"
	# Close the session this run started, so Play doesn't hand it to Mach9 (see m9_session_socket).
	if [ $own_session = 1 ]; then "$WINESERVER" -k 2>/dev/null; m9_wait_session_end 5 >/dev/null; fi
	log "exit $code"
	exit "$code"
fi

toml_str() { local s="${1//\\/\\\\}"; s="${s//\"/\\\"}"; printf '"%s"' "$s"; }
toml_list() { local out="" a; for a in "$@"; do out+="${out:+, }$(toml_str "$a")"; done; printf '[%s]' "$out"; }

# The game's process shows its Windows path in ps: Z:\...\<game folder>\Wow.exe.
want="$(printf '%s\\wow.exe' "$game_win" | tr '[:upper:]' '[:lower:]')"
game_pid() {
	# Pass the path through the environment: awk -v would eat its backslashes.
	ps -axo pid=,command= | WANT="$want" awk '{ pid = $1; sub(/^ *[0-9]+ /, ""); c = tolower($0); if (index(c, ENVIRON["WANT"]) == 1) { print pid; exit } }'
}

if pid=$(game_pid) && [ -n "$pid" ]; then
	echo "svptr: started Wow.exe (process $pid)"; log "already running: $pid"; exit 0
fi

log "graphics $GFX"

# The game reads its DirectX version from Config.wtf. Octo's helper sets DirectX 11 on a client's first
# two starts (it counts them in .octo-gxapi-starts) and keeps the player's own choice after that.
cfg="$game_unix/WTF/Config.wtf"
starts="$(head -c 8 "$game_unix/WTF/.octo-gxapi-starts" 2>/dev/null | tr -dc '0-9')"
if [ "$GFX" = d3d12 ] && [ "${starts:-0}" -lt 2 ]; then
	log "Octo's helper uses DirectX 11 for this start (${starts:-0} of 2 counted)"
	GFX=d3d11
fi
api=D3D11; if [ "$GFX" = d3d12 ]; then api=D3D12; fi
set_gxapi() {  # changes the GxApi line, or adds it when the line or the whole file is missing
	if grep -qi '^SET GxApi "' "$cfg" 2>/dev/null; then
		# readlink: sed -i does not edit through a symbolic link.
		sed -i '' 's/^SET GxApi "[^"]*"/SET GxApi "'$api'"/I' "$(readlink -f "$cfg")"
	else
		mkdir -p "${cfg%/*}" || return 1
		# The file's last line may have no line break.
		if [ -n "$(tail -c 1 "$cfg" 2>/dev/null)" ]; then printf '\r\n' >>"$cfg" || return 1; fi
		printf 'SET GxApi "%s"\r\n' $api >>"$cfg"
	fi
}
if ! set_gxapi 2>>"$LOG"; then
	if [ $api = D3D12 ]; then refuse "could not write WTF/Config.wtf"; fi
	log "could not write WTF/Config.wtf"
fi

# How Mach9 draws the game. DirectX 12: Mach9's own rule for the game is right (Mullion). DirectX 11: hide
# DirectX 12, which the game otherwise prefers, and ask for DXMT, because 0.9.0-rc.1 would use Mullion
# (https://github.com/athei/mach9/issues/357).
hide_dx12='dll_overrides = ["d3d12,d3d12core=", "dxcore="]'
if [ "$GFX" = d3d12 ]; then
	rule=()
elif [ -n "$MULLION" ]; then
	rule=('company = "Blizzard Entertainment"' 'dxgi = "dxmt"' "$hide_dx12")
else
	rule=("$hide_dx12")
fi

mkdir -p "$M9_DIR/games"
{
	cat <<EOF
# Written by Octo Launcher (Mac) each time you press Play in the Forever tab. Edits here are overwritten.
executable = $(toml_str "$exe")
arguments = $(toml_list "${args[@]}")

[process."wowb-dx11"]
exe = "WowB.exe"
$hide_dx12
EOF
	if [ ${#rule[@]} -gt 0 ]; then printf '%s\n' '' '[process."wow-forever"]' 'exe = "Wow.exe"' "${rule[@]}"; fi
} >"$M9_DIR/games/$ENTRY.toml"

if ! m9_wait_session_end 15; then log "a Wine session is still running in the prefix; Mach9 will reuse it"; fi
open -n "$M9_APP" --args --config "game=\"$ENTRY\"" || { echo "svptr: REFUSED: Mach9 did not open"; exit 1; }

while [ $SECONDS -lt 170 ]; do   # the launcher gives this script 180 s; the first start under Mach9 can be slow
	pid=$(game_pid)
	if [ -n "$pid" ]; then
		echo "svptr: started Wow.exe (process $pid)"
		log "started: $pid"
		exit 0
	fi
	sleep 2
done
echo "svptr: REFUSED: the game did not start under Mach9 (Help > Save Diagnostics in the menu bar collects the logs)"
log "game never appeared"
exit 1
