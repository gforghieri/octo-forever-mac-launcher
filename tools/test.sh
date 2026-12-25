#!/bin/bash
# Checks the code in mac/ and tools/: syntax, then the tests in tests/. They need macOS, use temporary
# folders only, and start neither the game nor Mach9.
# After tools/build.sh they run in the built launcher's own Node version, otherwise in the installed node.
set -euo pipefail
cd "$(dirname "$0")/.."

electron="$(ls -t work/v*/build.noindex/"Octo Launcher.app"/Contents/MacOS/Electron 2>/dev/null | head -1 || true)"
if [ -n "$electron" ]; then
	node() { ELECTRON_RUN_AS_NODE=1 "$electron" "$@"; }
fi
echo "Node $(node -p process.versions.node)"

for f in mac/*.sh tools/*.sh; do bash -n "$f"; done
for f in mac/*.js tests/*.js; do node --check "$f"; done
for f in tools/*.py; do python3 -I -c 'import ast, sys; ast.parse(open(sys.argv[1], encoding="utf-8").read(), sys.argv[1])' "$f"; done

failed=0
for f in tests/*.test.js; do
	echo "== $f"
	node "$f" || failed=1
done
exit $failed
