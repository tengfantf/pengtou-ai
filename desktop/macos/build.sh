#!/bin/bash
set -euo pipefail
cd "$(cd -P "$(dirname "$0")" && pwd)/../.."
npm --prefix prototype run build
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
bundle="$tmp/碰头 AI.app"
contents="$bundle/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources" "$tmp/AppIcon.iconset"
cp desktop/macos/{engine,local,team,distill,assist,host_platform}.py "$contents/Resources/"
python3 -B cloud/bundle.py "$contents/Resources"
# Match the Windows desktop's authenticated encryption dependency.
uv pip install --target "$contents/Resources" --python-version 3.12 --only-binary :all: --no-compile \
  cryptography==48.0.1 cffi==2.1.1 pycparser==3.12
find "$contents/Resources" -name '*.so' -exec codesign --force --sign - {} \;
swiftc -swift-version 5 -target arm64-apple-macosx14.0 -O desktop/update/Verify.swift -o "$contents/Resources/pt-verify"
codesign --force --sign - "$contents/Resources/pt-verify"
swiftc -swift-version 5 -target arm64-apple-macosx14.0 -O desktop/macos/Artwork.swift -o "$contents/Resources/pt-artwork"
codesign --force --sign - "$contents/Resources/pt-artwork"
swiftc -parse-as-library -swift-version 5 -target arm64-apple-macosx14.0 -O desktop/macos/{Doubao,ImageTask}.swift -o "$contents/Resources/pt-doubao-image"
codesign --force --sign - "$contents/Resources/pt-doubao-image"
py="$(uv python find --managed-python 3.12)"
lib="$(dirname "$py")/../lib/python3.12"
rt="$contents/Resources/runtime"
mkdir -p "$rt/bin" "$rt/lib/python3.12"
cp "$py" "$rt/bin/python3.12"
rsync -a --exclude 'site-packages' --exclude '__pycache__' --exclude 'lib-dynload' --exclude 'test' --exclude 'config-*' "$lib/" "$rt/lib/python3.12/"
mkdir -p "$rt/lib/python3.12/lib-dynload"
touch "$rt/lib/python3.12/lib-dynload/.keep"
codesign --force --sign - "$rt/bin/python3.12"
"$rt/bin/python3.12" -I -B -S -c 'import ssl,sqlite3,hashlib,ipaddress,socketserver,subprocess,http.client'
cp desktop/macos/Info.plist "$contents/"
"$rt/bin/python3.12" -I -B -S -c 'import sys;sys.path.insert(0,sys.argv[1]);from cryptography.hazmat.primitives.ciphers.aead import AESGCM' "$contents/Resources"
node - "$contents/Resources/index.html" <<'NODE'
const fs = require('node:fs')
const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'"
const html = fs.readFileSync('prototype/index.html', 'utf8')
fs.writeFileSync(process.argv[2], html.replace('<meta charset="utf-8">', '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + policy + '">'))
NODE
swiftc -parse-as-library -swift-version 5 -target arm64-apple-macosx14.0 -O desktop/macos/main.swift desktop/macos/Bridge.swift desktop/macos/Doubao.swift desktop/macos/TeamBridge.swift -o "$contents/MacOS/Pengtou"
cp brand/MenuTemplate.svg "$contents/Resources/"
swift desktop/macos/icon.swift "$tmp/AppIcon.iconset"
iconutil --convert icns -o "$contents/Resources/AppIcon.icns" "$tmp/AppIcon.iconset"
codesign --force --sign - "$bundle"
codesign --verify --strict "$bundle"
"$contents/MacOS/Pengtou" --smoke-test
dest="${PENGTOU_OUTPUT_DIR:-$PWD}/碰头 AI.app"
mkdir -p "$(dirname "$dest")"
if [[ -e "$dest" ]]; then
  [[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$dest/Contents/Info.plist")" == local.pengtou.desktop.preview ]]
  mv "$dest" "$tmp/previous.app"
fi
mv "$bundle" "$dest" || { [[ ! -e "$tmp/previous.app" ]] || mv "$tmp/previous.app" "$dest"; exit 1; }
echo "$dest"
