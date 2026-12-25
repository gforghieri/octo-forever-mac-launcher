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

# Mach9: see octo-mach9.sh (OCTO_MACH9_APP, default Mach9 0.4.0). Test switches: OCTO_FEX_SMCCHECKS
# passes FEX_SMCCHECKS to the game. OCTO_DEBUG_CHANNELS (comma-separated, e.g. "+seh,+loaddll") adds
# WINEDEBUG channels for Wow.exe; they go to Mach9's gamelauncher.log. Mach9 0.4.0 only logs a process
# rule's debug_channels without applying them: there, OCTO_WINEDEBUG (same format) sets debug_channels
# for the whole game session instead.
. "$(dirname "$0")/octo-mach9.sh"
SMC="${OCTO_FEX_SMCCHECKS:-}"
DEBUG_CHANNELS="${OCTO_DEBUG_CHANNELS:-}"
GAME_WINEDEBUG="${OCTO_WINEDEBUG:-}"
GFX="${OCTO_GRAPHICS:-d3d11}"
ENTRY="Octo Forever"
LOG="$OCTO_LOG_DIR/svptr.log"

log() { printf '%s %s\n' "$(date '+%F %T')" "$*" >>"$LOG"; }
refuse() { echo "svptr: REFUSED: $*"; log "refused: $*"; exit 1; }
log "=== $*"

if [ $# -lt 3 ]; then echo "svptr: REFUSED: octo-svptr.sh needs <exe> <verb> ... <game folder>"; exit 2; fi
if [ ! -x "$WINE" ]; then echo "svptr: REFUSED: Mach9 0.4.0 not found. Choose or download it in the Mach9 menu."; log "no Mach9 (${M9_APP:-none})"; exit 127; fi
log "Mach9 $(m9_version): $M9_APP"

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
	if [ -n "$SMC" ]; then export FEX_SMCCHECKS="$SMC"; fi
	own_session=1; m9_session_running && own_session=0
	"$WINE" "$exe" "${args[@]}" 2>>"$LOG" | tr -d '\r' | tee -a "$LOG"
	code=${PIPESTATUS[0]}
	# Close the session this run started, so Play doesn't hand it to Mach9 (see octo-mach9.sh).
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

ver="$(m9_version)"
mullion=0; if m9_has_mullion "$ver"; then mullion=1; fi
log "graphics $GFX"

if [ "$GFX" = d3d12 ] && [ $mullion = 0 ]; then
	refuse "DirectX 12 needs Mach9 0.9.0 or newer. Pick one, or DirectX 11, under Play with."
fi

# The game reads its DirectX version from Config.wtf. Octo's helper sets DirectX 11 on a client's first
# two starts (it counts them in .octo-gxapi-starts) and keeps the player's own choice after that.
cfg="$game_unix/WTF/Config.wtf"
starts="$(head -c 8 "$game_unix/WTF/.octo-gxapi-starts" 2>/dev/null | tr -dc '0-9')"
if [ "$GFX" = d3d12 ] && [ "${starts:-0}" -lt 2 ]; then
	log "Octo's helper uses DirectX 11 for this start (${starts:-0} of 2 counted)"
	GFX=d3d11
fi
api=D3D11; if [ "$GFX" = d3d12 ]; then api=D3D12; fi
if [ -f "$cfg" ]; then
	# readlink: sed -i does not edit through a symbolic link.
	if ! sed -i '' 's/^SET GxApi "[^"]*"/SET GxApi "'$api'"/' "$(readlink -f "$cfg")" 2>>"$LOG"; then
		if [ $api = D3D12 ]; then refuse "could not write WTF/Config.wtf"; fi
		log "could not write WTF/Config.wtf"
	fi
fi

mkdir -p "$M9_DIR/games"
{
	cat <<EOF
# Written by Octo Launcher (Mac) each time you press Play in the Forever tab. Edits here are overwritten.
executable = $(toml_str "$exe")
arguments = $(toml_list "${args[@]}")
$(if [ -n "$GAME_WINEDEBUG" ]; then IFS=, read -ra ch <<<"$GAME_WINEDEBUG"; printf 'debug_channels = %s\n' "$(toml_list "${ch[@]}")"; fi)
$(if [ -n "$SMC" ]; then printf '\n[env]\nFEX_SMCCHECKS = %s\n' "$(toml_str "$SMC")"; fi)

[process."wowb-dx11"]
exe = "WowB.exe"
dll_overrides = ["d3d12,d3d12core=", "dxcore="]
EOF
	# Mach9 0.9.0-rc.1 gives the game DirectX 12 by itself; versions after it hide it unless asked
	# (https://github.com/athei/mach9/issues/357).
	ask_d3d12=0; if [ "$GFX" = d3d12 ] && [ "$ver" != 0.9.0-rc.1 ]; then ask_d3d12=1; fi
	if [ "$GFX" != d3d12 ] || [ $ask_d3d12 = 1 ] || [ -n "$DEBUG_CHANNELS" ]; then
		printf '\n[process."wow-forever"]\nexe = "Wow.exe"\n'
		if [ $ask_d3d12 = 1 ]; then
			printf 'company = "Blizzard Entertainment"\ndxgi = "mullion"\ndll_overrides = ["d3d12,d3d12core=default", "dxcore=default"]\n'
		elif [ "$GFX" != d3d12 ]; then
			if [ $mullion = 1 ]; then printf 'company = "Blizzard Entertainment"\ndxgi = "dxmt"\n'; fi
			printf 'dll_overrides = ["d3d12,d3d12core=", "dxcore="]\n'
		fi
		if [ -n "$DEBUG_CHANNELS" ]; then IFS=, read -ra ch <<<"$DEBUG_CHANNELS"; printf 'debug_channels = %s\n' "$(toml_list "${ch[@]}")"; fi
	fi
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
