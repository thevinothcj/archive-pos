#!/bin/bash
# Checks that Archive Coffee is on the iPhone or iPad plugged in to this Mac, and opens it there. It changes nothing.
set -uo pipefail
stop() { printf '\nSTOPPED: %s\n' "$1"; exit 1; }
ID=com.thevinothcj.archivepos
XCODE=$(ls -d /Applications/Xcode*.app 2>/dev/null | sort -V | tail -1)
[ -n "$XCODE" ] || stop "Xcode is not in your Applications folder."
export DEVELOPER_DIR="$XCODE/Contents/Developer"
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
xcrun devicectl list devices --json-output "$WORK/d.json" >/dev/null 2>&1 </dev/null
UDID=$(xcrun python3 - "$WORK/d.json" <<'P'
import json, sys
for d in json.load(open(sys.argv[1])).get("result", {}).get("devices", []):
    if d.get("hardwareProperties", {}).get("platform") == "iOS" and d.get("connectionProperties", {}).get("transportType") == "wired":
        print(d["hardwareProperties"]["udid"]); break
P
)
[ -n "$UDID" ] || stop "No iPhone found by cable. Plug it in and unlock it, then run this again."
xcrun devicectl device info apps --device "$UDID" --bundle-id "$ID" --json-output "$WORK/a.json" >"$WORK/a.log" 2>&1 </dev/null || { tail -5 "$WORK/a.log"; stop "Could not check the iPhone. Unlock it and run this again."; }
grep -q "$ID" "$WORK/a.json" || stop "Archive Coffee is NOT on this iPhone. Run the install line again."
echo "Archive Coffee is on this iPhone. Opening it now, look at the phone."
xcrun devicectl device process launch --device "$UDID" "$ID" >"$WORK/l.log" 2>&1 </dev/null && echo "DONE. It is open on the phone." || { grep -iE "error|reason|locked" "$WORK/l.log" | head -8; stop "It is installed but did not open. Send Claude a screenshot of this."; }
