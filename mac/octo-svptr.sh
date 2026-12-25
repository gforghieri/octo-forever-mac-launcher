#!/bin/bash
# Octo Launcher (macOS build): runs the Forever tab's Windows helper, svptr-install.exe, under
# Mach9. The launcher calls this instead of running the .exe directly:
#   octo-svptr.sh <unix path to svptr-install.exe> <verb> [args...] <unix path to the game folder>
#
# - install / verify / anything else: runs the helper with Mach9's own wine binary, passing its
#   output and exit code straight back to the launcher (it reads "VERIFY OK" etc. from stdout).
# - launch: starts the game through Mach9's game launcher (Mach9 game entry "Octo Forever"). The
#   launcher's choice of DirectX 11 or 12 sets OCTO_GRAPHICS:
#     d3d11 (default): starts the helper, which selects Direct3D 11 and starts Wow.exe. On Mach9
#       0.9.0 and newer the Wow.exe rule also asks for DXMT (the default there, Mullion, strobes).
#     d3d12: the helper always selects Direct3D 11, so this starts Wow.exe -d3d12 itself, on Mach9's
#       Mullion (0.9.0 and newer).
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

# Through the helper, the game's process shows its Windows path in ps: Z:\...\<game folder>\Wow.exe.
# Started directly (Direct3D 12) it shows "Wow.exe -d3d12".
want="$(printf '%s\\wow.exe' "$game_win" | tr '[:upper:]' '[:lower:]')"
game_pid() {
	# Pass the path through the environment: awk -v would eat its backslashes.
	ps -axo pid=,command= | WANT="$want" awk '{ pid = $1; sub(/^ *[0-9]+ /, ""); c = tolower($0); if (index(c, ENVIRON["WANT"]) == 1 || index(c, "wow.exe -d3d12") == 1) { print pid; exit } }'
}

if pid=$(game_pid) && [ -n "$pid" ]; then
	echo "svptr: started Wow.exe (process $pid)"; log "already running: $pid"; exit 0
fi

ver="$(m9_version)"
mullion=0; if m9_has_mullion "$ver"; then mullion=1; fi
log "graphics $GFX"

if [ "$GFX" = d3d12 ]; then
	[ $mullion = 1 ] || refuse "DirectX 12 needs Mach9 0.9.0 or newer. Pick one, or DirectX 11, under Play with."
	game_dir="$(cd "$game_unix" && pwd)" || refuse "game folder not found"
	cfg="$game_dir/WTF/Config.wtf"
	# The password goes to the portal named here: only start the client if it is Octo's local bridge.
	portal="$(tr -d '\r' <"$cfg" 2>/dev/null | awk 'tolower($1) == "set" && tolower($2) == "portal" { p = $3 } END { print p }')"
	[ "$portal" = '"127.0.0.1"' ] || refuse "Play once with DirectX 11 first (WTF/Config.wtf is not set up for Octo)."
	sed -i '' 's/^SET GxApi "[^"]*"/SET GxApi "D3D12"/' "$cfg" || refuse "could not write WTF/Config.wtf"
	entry_exe="$game_dir/Wow.exe"
	entry_args=("-d3d12")
else
	entry_exe="$exe"
	entry_args=("${args[@]}")
fi

mkdir -p "$M9_DIR/games"
{
	cat <<EOF
# Written by Octo Launcher (Mac) each time you press Play in the Forever tab. Edits here are overwritten.
executable = $(toml_str "$entry_exe")
arguments = $(toml_list "${entry_args[@]}")
$(if [ -n "$GAME_WINEDEBUG" ]; then IFS=, read -ra ch <<<"$GAME_WINEDEBUG"; printf 'debug_channels = %s\n' "$(toml_list "${ch[@]}")"; fi)
$(if [ -n "$SMC" ]; then printf '\n[env]\nFEX_SMCCHECKS = %s\n' "$(toml_str "$SMC")"; fi)

[process."wowb-dx11"]
exe = "WowB.exe"
dll_overrides = ["d3d12,d3d12core=", "dxcore="]
EOF
	if [ "$GFX" != d3d12 ] || [ -n "$DEBUG_CHANNELS" ]; then
		printf '\n[process."wow-forever"]\nexe = "Wow.exe"\n'
		if [ "$GFX" != d3d12 ]; then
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
