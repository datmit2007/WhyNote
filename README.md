# WhyNote 1.4 · Windows, Mac and iPad

**[Download WhyNote 1.4 for Windows x64](https://github.com/datmit2007/WhyNote/archive/refs/heads/windows-1.4.zip)** · Build 20

Sign in to GitHub and extract the entire ZIP to a writable folder. Open **WhyNote.exe**. Windows requires .NET Framework 4.8 and WebView2.

**Manually updating Windows** — Close WhyNote and back up the existing folder. Copy only `WhyNote.exe`, `app/ui` and `app/lib` into that folder, replacing the matching files. Keep `Notes`, `Exports`, `app/workspace.json`, `app/paired.dat` and any `app/paired-2.dat` in place. Open the updated executable there to keep your notebook and pairing.

**Mac** — On Apple silicon with macOS 15 or later, use the locally built app in `~/Applications`. To build it from source with Xcode installed, run `bash macos/build.sh` and copy `macos/.build/WhyNote.app` to that folder. This personal build uses local signing. Notes, exports, recently deleted items and settings are under `~/Library/Application Support/WhyNote`. Use Command in place of Ctrl for keyboard shortcuts.

**iPad** — Open `ipad/WhyNote.xcodeproj` on a Mac, choose your signing team and iPad, and run the WhyNote scheme. Use the same signing team and bundle ID to update in place. Development builds need to be signed again when their provisioning profile expires.

## Build 20 · 1.4

- In **Wi-Fi**, each device shows its connection and the current page's sharing scope. Tap the paper once to dismiss this panel. The next Pencil contact writes as usual. The three speed choices, particles and lightning are still available.
- A large page can transfer in pieces between 1.4 devices. If a connection drops, the incomplete transfer is discarded and retried. Check each receiving device before removing your original.
- Moving a page out of a shared folder offers **Keep syncing** or **Stop syncing**. Stopping here leaves existing copies on other devices. A page and a folder with the same name can be managed independently.
- Mac and iPad offer **Undo** immediately after deleting a page and **Settings → Library → Recently Deleted** for later recovery. A restored page has a new identity and a unique name. Share it again when ready. On Windows, open **Recycle Bin** from Library.
- Search accepts Vietnamese names without accents. Recent unchanged pen strokes remain undoable after another device edits unrelated content. Settings and PDF preview adapt to narrow iPad windows.

### Desktop updates

Windows and Mac check for a higher build at launch, verify the download and restart automatically after saving. Finish writing and close any open menus or dialogs. If a save fails, the update stops. The installed version and build appear in **Settings → Library** and **Settings → Updates**. Keep the app in a writable folder. An older build can use its previous updater when the feed is published, or you can install 1.4 manually.

Public updates need no account. For a private feed, **Settings → Updates → Connect GitHub** accepts a fine-grained token restricted to this repository with read-only Contents access. Writing and local sync work offline. iPad installations still use Xcode.

## Build 19

- Drag the Wi-Fi speed knob freely. It eases toward nearby stops and applies the selected speed when you release it.
- The white particles keep moving in **Continuous** and **Per stroke** while the panel is open, even after the lightning ends. Reduce Motion disables both effects.

## Build 18

- The Wi-Fi speed slider has a thicker track. White particles move toward the left at **Continuous** and accelerate at **Per stroke**. Choosing **Per stroke** sends a brief lightning effect along the slider and around the speed controls. Tap the label again to replay it. Reduce Motion turns off both effects.
- Sync timing and existing pairings are unchanged.

## Build 17

- Choose **Wi-Fi** and select a device. Drag the speed slider or tap a label. **Per stroke** briefly lights up in the current theme. Reduced Motion disables the effect.
- With **Entire notebook** and **Keep folder structure** enabled, newly created pages and folders sync in both directions. The receiving device keeps its older private pages local. To stop returning new entries, open **Manage sharing** and switch off **Share new pages and folders from here**. Update both devices for this behavior.
- Right-click blank space in the sidebar to create a page or folder at the top level. **Select** and **Lasso select** both offer **Center** and **Delete**.
- Tap the zoom control once for presets or twice for 100%. Eraser sizes appear only under **Partial**.

## What changed in 1.3

- Keep your iPad connected to Windows and Mac at the same time. Select a device in the Wi-Fi panel to see its page status, scope, speed and controls.
- On iPad, flick again in the same direction while the page is moving to scroll farther. Tap to stop. Reverse direction to discard the previous momentum.
- The Windows updater uses TLS 1.2 for GitHub. If 1.2 cannot connect, install this Windows build manually once using the instructions above, then reconnect GitHub in **Settings → Updates**.

## What changed in 1.2

- Choose **Lasso select** and loop around the formula. **Center** moves the group horizontally between the left margin and writing guide, even when the guide is hidden. **Delete** removes it. Both actions support Undo.
- Open **Wi-Fi** on either paired device. **Standard** keeps the previous pace. **Continuous** checks for changes about every third of a second. **Per stroke** sends on pen lift when a connection is available. Choose this for teaching. Faster modes use more battery and bandwidth. A busy peer or weak connection can delay delivery.


## Changes in 1.1

- Choose **Lasso select** from Select or press **Q**. Loop around ink, images or text and drag the selection. On iPad, tap the active Select tool again to open its menu.
- Ruling and ink now share page coordinates at every zoom level. New strokes use Steady. Hold a shape and drag to adjust it. The whole-stroke eraser catches small marks within four screen points of the ink.
- iPad filters broad contacts while writing. The favourite color editor stays open as the keyboard appears.
- Look beside **Synced** for **Page**, **Folder** or **Notebook**. Open **Wi-Fi → Sharing scope…** to check the active choice or expand it. Already included choices are disabled. Use **Manage sharing** to stop sharing.
- With folder structure enabled, a rename carries over to the paired device. A folder containing private files stays in place. Previously duplicated folders are left alone.

## Changes in 1.0

- Hold a page, tab or folder for half a second to open its menu. Right-click works too. Export or copy a different page without first switching to it.
- Renaming and moving pages keeps Back and Forward available. Esc closes search without changing the active tool.
- On Windows, **Ctrl+Z** undoes a received Pencil stroke. **Ctrl+Y** restores it. Both edits sync back to iPad. Wait for **Synced** before undoing a stroke that was just written on another device. The initial page transfer establishes a baseline. Undo history lives in memory during the session.

## Local Wi-Fi sync

1. Update every participating device to 1.4. Keep existing pairings in place. A copy of the first existing workspace settings is kept next to the preferences as `workspace-before-1.3.json`. Back up important pages separately.
2. On the same private Wi-Fi, choose **Wi-Fi → Show QR code** on a computer. On iPad, choose **Scan QR code**. If a device is already paired, use **Add device** first. Keep invitations private. Pairing alone shares no pages.
3. To use the Mac when Windows is off, pair the iPad directly with the Mac and share the desired page between them. To use the two computers when the iPad is off, choose **Add device → Show QR code → Copy invitation** on Windows. On Mac choose **Add Windows PC** or **Pair with Windows**, then **Enter Windows invitation**.
4. Select a device, open **Share…** or **Manage sharing**, choose **This page**, **This folder** or **Entire notebook**, then **Start sync**. Repeat for each desired connection. For a page to sync with any one device offline, link that page on all three pairs. Use the received page on each computer. Making a copy creates a new identity.
5. Each device has its own editable copy. **Saved** confirms a local save. **Synced** refers to the device or devices shown. Open Wi-Fi to check each connection, especially if one device is offline. A paused or stopped connection affects only that pair. If two other connections still share the same page, edits can travel through them. To isolate a device, disconnect both of its links.
6. Keep the apps open and WhyNote visible on iPad. Independent edits merge after reconnection. If two devices change the same object differently, open **Review changes** on the indicated device. Check the copies before choosing which version to keep. A recovery page is kept locally. **Stop syncing this page** preserves the files.

Use **Forget device** on both ends only when you intend to erase the pairing and its links. No account or internet connection is required to sync. See [testing and recovery](shared/README.md) for current limits.

## Writing

- **P** selects the pen. Open the pen menu to pick a width. **Steady** smoothing applies to new strokes only.
- **Hold to shape** in the Pen menu turns a single stroke into a line, circle, upright rectangle or square root sign with a top bar. Pause for 450 ms before lifting the pen. After it snaps, drag to change the direction and length of the line, resize the circle or rectangle, or adjust the bar above the square root. Lift to finish.
- In the eraser menu, choose **Whole stroke** or **Partial**. Select Small, Medium or Large to cut ink only. Ctrl+Z restores the entire sweep.
- **H** highlights, **E** selects the eraser, **L** draws a straight line. Hold **Shift** while starting a pen stroke for a temporary line.
- The palette button keeps **Ink** and **Highlighter** colors separate. Ink also applies to text and straight lines. Under **Favourite colors**, use **+** to enter a value like `#E4B86F` or `228, 184, 111`. Choose **Edit** to remove a favourite.
- **V** selects objects. Drag a box for multiple objects. Drag the selection to move it, press **Delete** to remove it. Double-click text to edit it.
- Press **T**, then click the line where you want to start. Text begins just inside the left margin. Click below an image to start a separate paragraph without filling the space above it. **Enter** advances one line, **Ctrl+Enter** finishes and **Esc** cancels. Use **Shift+T** to type at an exact position.
- While typing, use the size controls above the page or change the ink color. In **Settings → Paper**, choose **Realign** to follow new spacing or **Keep position** to preserve existing text positions.
- **Ctrl+V**, drag a file into the window or use Insert image. The image appears below existing content. Images fit between the margin and the writing guide when space permits. Smaller windows keep the upper corners in view.
- With **Pen** or **Select**, drag inside an image with the mouse to move it. Drag any corner to resize proportionally. Hold **Ctrl** to ignore snapping to guides and ruling. A stylus writes on top with Pen. Use **Alt + drag** to write on top with the mouse.
- With **V**, select strokes, text, and images together. **Ctrl+X** cuts the selection, **Ctrl+C** copies it and **Ctrl+V** pastes it in this or another WhyNote page. Drag the pasted selection to place it.
- **Ctrl+Z** undoes the last change. **Ctrl+Y** redoes it. Recent unchanged strokes can also be undone after returning to a page during this session.

## Canvas and window

- The canvas fills the writing area and extends down and to the right. Hold **Space** and drag, use a trackpad or use **Shift + wheel** to move sideways. **Ctrl + wheel** zooms at the pointer. **Fit content** shows the width of your notes.
- The scrollbars follow the content. Pull a thumb to the end and keep holding to move farther. Return to the start to bring the range back to the current content. An axis with no overflow stays clear until you pan.
- **Ctrl+,** opens Settings. **Appearance** has a choice of Light or Dark for each of Default, Typewriter, Crimson and Lavender. **Appearance → Writing guide** marks the usual right edge for exercise images without restricting handwriting. **Paper → Follow theme** matches the canvas, ruling and left margin to the active theme. WhyNote adjusts ink contrast on screen without changing the stored color. Custom paper settings belong to the page.
- Drag the empty title bar to the top of the screen to maximize. Double-click it to maximize or restore. **F11** hides the sidebar and title bar for writing. **Esc** exits focus mode.
- **Ctrl+P** previews the PDF. Choose a size, background and ruling. Exports scale to include the full content width. Very tall objects can span several sheets. New files go into **Exports** and use a numbered suffix if needed.

## Pages

- **Ctrl+Enter** creates a page. Click the page title to rename it. The date and time below the title show when the page was created. Pages without a saved timestamp use the file creation date. The heading also appears on the first sheet of a PDF. Use the folder menu for subfolders, **F2** to rename and **Ctrl+K** to find a page. Open the page menu for **Save a copy** or **Move to**.
- WhyNote saves automatically after edits, when changing pages and on exit. **Ctrl+S** saves immediately. Check for **Saved**. If a file changed elsewhere, use **Save a copy**. Close the app before reorganizing files in Explorer.
- Each **Notes/** subfolder is a real folder. Each **.wnote** is a ZIP with **page.json** and embedded PNG or JPEG images in **media/**. Strokes use SVG paths relative to each object's origin. Note coordinates are independent of screen zoom. The image limit is 32 MB per image and 100 MB per page.
- Double-click a local .wnote in Explorer with WhyNote set as its opener. A page under Notes opens in place. For other files, confirm a name to import an editable copy.
- Drag a .wnote into WhyNote to import a copy. Existing page names and drawings are kept. Tabs, per-page positions and preferences live in **app/workspace.json**. Both devices store their files locally.

## Source

The `main` branch contains all three platforms. The `windows-1.4` branch holds the ready-to-run Windows package. The `desktop-updates` branch contains only `latest.json`, `windows.zip` and `macos.zip`. Publish them together. Increase the build number on each release, set the version, and record the SHA-256 digest of each package in the corresponding manifest field. The Windows archive must contain a single WhyNote-version folder with WhyNote.exe, app/ui and app/lib. The Mac archive must contain WhyNote.app. Never include a local workspace or pairing data.

- **app/ui/** contains the interface, drawing tools, stroke filter and PDF layout. **app/windows/** contains the C# host and file handling. Close WhyNote before running **app/windows/build.ps1** to rebuild the executable. To regenerate the icon resources after editing the mark, run **node app/windows/icon.cjs** with sharp installed before rebuilding.
- **app/lib/** contains the WebView2 SDK runtime files and licenses for WebView2, Lucide and iA Writer Quattro. Keep personal references in **app/design/** private.
- **node app/tests/headless.cjs** uses Playwright and Edge with a temporary notebook. **node app/tests/native.cjs** tests the WinForms host in a hidden WebView2 with a separate profile. Neither test operates the desktop or the real notebook. Node and Playwright are only needed for development.

