# Cross-device contract

A .wnote is a ZIP containing UTF-8 page.json (version 1) and media/<file>. Preserve unknown fields. Page ID survives renames. Item IDs are unique within a page. For older notes establish one common snapshot before independent edits. Migrate missing IDs on read and persist with the next normal save.

Use logical units from the top-left of the writing surface, x right and y down. Exclude the title area. One unit equals one CSS pixel at Windows 100%. Store unscaled coordinates. The writing guides are at x = 41 and 1156.4. Ink paths are local to item origin. Preserve layer order, text baselines and wrap offsets (UTF-16). Keep editable paths alongside any platform-specific ink cache.

## Wi-Fi preview, build 10

Use the same preview build on both devices. Windows listens on private IPv4 Wi-Fi or Ethernet. iPad initiates the transport. Either device can select content and both can edit. Pairing and page links are independent. A folder or notebook rule includes future pages on the device that selected it. Selecting a single page recreates its parent folders by default without sharing siblings.

A Windows invitation includes an endpoint, certificate pin and a random key. The iPad verifies the pin before sending the key. As an alternative, use **Show QR code** on iPad and **Enter invitation** on Windows. Paste the iPad invitation within two minutes. Windows authenticates its endpoint and pin to the tablet with the invitation key. Treat invitations as private credentials. Never log or publish them. Windows stores its pairing in app/paired.dat protected for the current user. iPad uses the device Keychain. Keep both pairing files and device settings out of Git.

Each TLS connection carries one request and reply. Requests begin with the 16-byte key. Both frames use a big-endian 32-bit byte count and UTF-8 JSON, up to 16 MiB each including base64 media. A heartbeat exchanges device state and linked page IDs, link keys, portable names, revision tags, acknowledgements, issues and stopped links. A shared folder can also announce empty subfolders. Keep both apps open with WhyNote in the foreground on iPad. Reconnection tries the remembered endpoint and then the Windows computer name on the local network. Use **Forget device** on both sides before a fresh pairing if the network or installation has changed and reconnection fails.

The iPad keeps a common revision per page ID. Matching names alone never authorize replacement. On reconnect, merge independent edits against the common revision. Reject stale writes and retry. Changes to the same item may require a choice. Incoming changes clear whole-page undo history. Choosing one version saves a local recovery copy on iPad and, before replacing Windows content, on Windows. **Leave unlinked** keeps the separate files. Deleting a whole page or stopping its link never deletes the other copy. Moves can leave empty folders on the other device.

Run `node shared/sync.test.mjs` and `node --test app/tests/*.mjs`. The merge implementation is in app/ui/sync.js. The QR generator is qrcode-generator 2.0.4, bundled under MIT in app/ui/qrcode.js.

### Manual test with disposable notes

1. Use the Windows x64 preview in a writable folder with .NET Framework 4.8 and WebView2, or build with app/windows/build.ps1. Install the iPad development app. Pair from Windows and confirm no documents transfer without selection.
2. Share a nested page containing a test image. Check the name, folder and image on iPad. Write on iPad while changing tabs on Windows. Move the image on Windows and check the closed iPad page. Confirm independent scroll, zoom and guides.
3. Pause, edit both copies independently and resume. Repeat with Wi-Fi disabled, then restore Wi-Fi. Verify disconnect indicators, automatic recovery and no duplicate strokes. Restart both apps and verify automatic reconnection.
4. Move a linked page. Stop its link, edit both copies and share it again from the other device. Try unrelated pages with matching names and conflicting edits to the same object. Check the review prompts and recovery files.
5. Share a test folder from iPad. Add another page inside it and one outside. Check the selected folder only. Test both stop options in **Manage sharing**. Repeat with a disposable notebook and **Entire notebook**.
6. Disconnect, reconnect, forget the pairing on both sides and exercise the iPad invitation flow. Check that all local pages survive.
