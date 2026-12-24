#!/bin/bash
# Installs Archive Coffee straight onto an iPhone or iPad plugged in to this Mac, using the Apple account signed in to Xcode.
# It adds that device to the Apple developer team, works in a temporary folder and deletes it afterwards.
set -uo pipefail
# which version of the project to use: the live one unless another is named
BRANCH=${1:-main}; case "$BRANCH" in *[!A-Za-z0-9._-]*) echo "STOPPED: bad version name"; exit 1;; esac
say() { printf '\n==> %s\n' "$1"; }
stop() { printf '\nSTOPPED: %s\n' "$1"; exit 1; }

XCODE=$(ls -d /Applications/Xcode*.app 2>/dev/null | sort -V | tail -1)
[ -n "$XCODE" ] || stop "Xcode is not in your Applications folder."
export DEVELOPER_DIR="$XCODE/Contents/Developer"
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT

say "Looking for your iPhone"
xcrun devicectl list devices --json-output "$WORK/d.json" >"$WORK/list.log" 2>&1 </dev/null || { tail -5 "$WORK/list.log"; stop "Could not look for devices."; }
FOUND=$(xcrun python3 - "$WORK/d.json" <<'P'
import json, sys
for d in json.load(open(sys.argv[1])).get("result", {}).get("devices", []):
    h, p, c = (d.get(k, {}) for k in ("hardwareProperties", "deviceProperties", "connectionProperties"))
    if h.get("platform") == "iOS" and c.get("transportType") == "wired":
        print("|".join(str(x) for x in (h.get("udid"), c.get("pairingState"), p.get("developerModeStatus"), h.get("marketingName"), p.get("name"))))
P
) || stop "Could not read the device list."
[ -n "$FOUND" ] || stop "No iPhone found by cable. Plug it in, unlock it, tap Trust on it, then run this again."
[ "$(printf '%s\n' "$FOUND" | wc -l)" -eq 1 ] || stop "More than one device is plugged in. Leave only your iPhone connected."
IFS='|' read -r UDID PAIRED DEVMODE MODEL NAME <<<"$FOUND"
echo "Found: $NAME ($MODEL)"
[ "$PAIRED" = paired ] || stop "Unlock the iPhone, tap Trust and enter its passcode, then run this again."
[ "$DEVMODE" != disabled ] || stop "Turn on Developer Mode on the iPhone: Settings > Privacy & Security > Developer Mode. It restarts. Then run this again."

say "Downloading the app project"
curl -fsSL https://github.com/thevinothcj/archive-pos/archive/refs/heads/$BRANCH.tar.gz | tar -xz -C "$WORK" --strip-components 1 || stop "The download failed. Check your internet."

say "Building it for your iPhone (a few minutes, keep it unlocked)"
if ! xcodebuild build -project "$WORK/ios/Archive.xcodeproj" -scheme Archive -configuration Release -destination "id=$UDID" -derivedDataPath "$WORK/dd" \
  CURRENT_PROJECT_VERSION="$(date -u +%y%m%d%H%M)" -allowProvisioningUpdates -allowProvisioningDeviceRegistration >"$WORK/build.log" 2>&1 </dev/null; then
  grep -E "error:" "$WORK/build.log" | sort -u | head; stop "The build failed. Send Claude a screenshot of this."
fi

say "Installing it"
if xcrun devicectl device install app --device "$UDID" "$WORK/dd/Build/Products/Release-iphoneos/Archive.app" >"$WORK/in.log" 2>&1 </dev/null; then
  say "DONE. Archive Coffee is on $NAME"
else
  grep -iE "error|reason" "$WORK/in.log" | head; stop "The install failed. Send Claude a screenshot of this."
fi
