# Cross-device contract

A .wnote is a ZIP containing UTF-8 page.json (version 1) and media/<file>. Preserve unknown fields. Page ID survives renames. Item IDs are unique within a page. For older notes establish one common snapshot before independent edits. Migrate missing IDs on read and persist with the next normal save.

Use logical units from the top-left of the writing surface, x right and y down. Exclude the title area. One unit equals one CSS pixel at Windows 100%. Store unscaled coordinates. The writing guides are at x = 41 and 1156.4. Ink paths are local to item origin. Preserve layer order, text baselines and wrap offsets (UTF-16). Keep editable paths alongside any platform-specific ink cache.

## Wi-Fi preview, build 8

Windows shares one page until stopped or the page changes. The Windows app listens on a private IPv4 interface. A QR invitation contains the address, port, SHA-256 certificate fingerprint and a random 16-byte bearer key. Treat it as a read/write credential. Never log or publish it. The Swift client verifies the pin before sending the key. No public server or library discovery is involved.

Each TLS connection carries one request and reply. The request starts with the 16-byte key. Both messages use a big-endian 32-bit byte count followed by UTF-8 JSON, at most 16 MiB per message including base64 media. The client polls while the page is active. Windows returns a change tag, the document when it has changed, and any missing image files. The client merges against a durable common snapshot in iPad Application Support. A conditional upload includes only changed items, removals, order, paper and missing media. A stale tag triggers another pull. Save before acknowledging a write. Unrelated changes merge, conflicting changes stop sync with each local copy intact. Incoming changes clear whole-page undo history.

Run `node shared/sync.test.mjs` and `node --test app/tests/*.mjs`. The production merge implementation is in app/ui/sync.js. The QR generator is qrcode-generator 2.0.4, bundled under MIT in app/ui/qrcode.js.

### Manual test on two devices

1. Build with app/windows/build.ps1 on Windows x64 with .NET Framework 4.8 and WebView2. Use an isolated writable folder with the app/ui and app/lib folders. Install the development app on iPad. Use the same trusted private LAN.
2. Create a disposable Windows page, paste a test image and choose Page options → Wi-Fi sync → Share this page. On iPad choose Page options → Wi-Fi sync → Scan QR code. Confirm the first join creates a separate local page. Choose Done on Windows.
3. Write over the image on iPad and move the image on Windows. Check both changes appear on both devices. Verify independent scroll, zoom and guide positions.
4. Disconnect Wi-Fi briefly and add distinct strokes on each device. Reconnect with both pages still open. Check for duplicates, then stop sharing and reopen both saved files. Repeat with conflicting edits to one object and verify both local versions survive.
5. Stop sync on Windows to invalidate the invitation. After a restart, share and join again. Keep the linked iPad page at its original path. Automatic discovery, linking renamed copies and background sync are outside this preview.
