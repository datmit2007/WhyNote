#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
out="${1:-$PWD/macos/.build}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
scratch="${WHYNOTE_DEPS:-$out/Notebook}"
swift build --package-path ipad/Notebook --scratch-path "$scratch" -c release --skip-update
lib="$scratch/release"
bundle="$out/WhyNote.app/Contents"
res="$bundle/Resources"
mkdir -p "$bundle/MacOS" "$res/ui" "$out/WhyNote.iconset"
objects=("$lib/libWhyNoteFiles.a")
if [ ! -f "${objects[0]}" ]; then
  objects=("$lib"/WhyNoteFiles.build/*.o "$lib"/ZIPFoundation.build/*.o)
fi
xcrun swiftc -swift-version 5 -target arm64-apple-macos15.0 -O -I "$lib" -I "$lib/Modules" \
  macos/*.swift ipad/WhyNote/EditorResources.swift ipad/WhyNote/LanExchange.swift \
  "${objects[@]}" -o "$bundle/MacOS/WhyNote"
cp macos/Info.plist "$bundle/"
cp app/ui/* "$res/ui/"
cp app/lib/{Lucide.txt,Quattro-LICENSE.md} "$res/"
cp -R "$lib/ZIPFoundation_ZIPFoundation.bundle" "$res/"
for n in 16 32 128 256 512; do
  for factor in 1 2; do
    suffix=""
    if [ "$factor" = 2 ]; then suffix="@2x"; fi
    sips -Z "$((n*factor))" ipad/WhyNote/Assets.xcassets/AppIcon.appiconset/WhyNote.png --out "$out/WhyNote.iconset/icon_${n}x${n}$suffix.png" >/dev/null
  done
done
iconutil -c icns "$out/WhyNote.iconset" -o "$res/WhyNote.icns"
codesign -fs - "$out/WhyNote.app"
codesign --verify --strict --deep "$out/WhyNote.app"
ditto -c -k --norsrc --keepParent "$out/WhyNote.app" "$out/macos.zip"
