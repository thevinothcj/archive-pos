#!/bin/bash
# Builds Archive Coffee on this Mac and sends it to TestFlight, using the Apple account signed in to Xcode.
# It works in a temporary folder and deletes it afterwards.
set -uo pipefail
# which version of the project to use: the live one unless another is named
BRANCH=${1:-main}; case "$BRANCH" in *[!A-Za-z0-9._-]*) echo "STOPPED: bad version name"; exit 1;; esac
say() { printf '\n==> %s\n' "$1"; }
stop() { printf '\nSTOPPED: %s\n' "$1"; exit 1; }

XCODE=$(ls -d /Applications/Xcode*.app 2>/dev/null | sort -V | tail -1)
[ -n "$XCODE" ] || stop "Xcode is not in your Applications folder."
export DEVELOPER_DIR="$XCODE/Contents/Developer"
VERSION=$(xcodebuild -version 2>&1 </dev/null | head -1)
case "$VERSION" in "Xcode "*) ;; *) stop "Open Xcode once and accept what it asks, then run this again. ($VERSION)";; esac
MAJOR=${VERSION#Xcode }; MAJOR=${MAJOR%%.*}
[ "$MAJOR" -ge 26 ] || stop "Apple needs Xcode 26 or newer. This Mac has $VERSION."

WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
say "Downloading the app project"
curl -fsSL https://github.com/thevinothcj/archive-pos/archive/refs/heads/$BRANCH.tar.gz | tar -xz -C "$WORK" --strip-components 1 || stop "The download failed. Check your internet."

build() {
  xcodebuild archive -project "$WORK/ios/Archive.xcodeproj" -scheme Archive -configuration Release -destination 'generic/platform=iOS' \
    -archivePath "$WORK/a.xcarchive" -derivedDataPath "$WORK/dd" CURRENT_PROJECT_VERSION="$(date -u +%y%m%d%H%M)" CODE_SIGNING_ALLOWED=NO >"$WORK/build.log" 2>&1 </dev/null
}
say "Building with $VERSION (a few minutes)"
if ! build; then
  if grep -q "is not installed" "$WORK/build.log"; then
    say "Xcode needs Apple's iOS files first. This is a large download, so leave it running"
    xcodebuild -downloadPlatform iOS </dev/null || stop "The iOS files did not download."
    say "Building again"
    build || { grep -E "error:" "$WORK/build.log" | sort -u | head; stop "The build failed. Send Claude a screenshot of this."; }
  else
    grep -E "error:" "$WORK/build.log" | sort -u | head; stop "The build failed. Send Claude a screenshot of this."
  fi
fi

cat >"$WORK/o.plist" <<'X'
<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>method</key><string>app-store-connect</string><key>destination</key><string>upload</string><key>signingStyle</key><string>automatic</string><key>teamID</key><string>8P28R22U99</string></dict></plist>
X
say "Signing and sending to Apple"
if xcodebuild -exportArchive -archivePath "$WORK/a.xcarchive" -exportOptionsPlist "$WORK/o.plist" -exportPath "$WORK/x" -allowProvisioningUpdates >"$WORK/up.log" 2>&1 </dev/null; then
  say "DONE. Archive Coffee is with Apple. Tell Claude: uploaded"
else
  grep -E "error:|No Accounts|EXPORT FAILED" "$WORK/up.log" | sort -u | head
  grep -q "No Accounts\|No signing certificate\|no account" "$WORK/up.log" && echo "Check that your Apple account is added in Xcode > Settings > Accounts."
  stop "The upload failed. Send Claude a screenshot of this."
fi
