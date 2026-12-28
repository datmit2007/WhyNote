# WhyNote 1.1 · Windows and iPad

**[Download WhyNote 1.1 for Windows x64](https://github.com/datmit2007/WhyNote/archive/refs/heads/windows-1.1.zip)** · Build 12

Sign in to GitHub and extract the entire ZIP to a writable folder. Open **WhyNote.exe**. Windows requires .NET Framework 4.8 and WebView2.

**Updating from 1.0 or a preview** — Close WhyNote and back up the existing folder. Copy only `WhyNote.exe`, `app/ui` and `app/lib` into that folder, replacing the matching files. Keep `Notes`, `Exports`, `app/workspace.json` and `app/paired.dat` in place. Open the updated executable there to keep your notebook and pairing.

**iPad** — Open `ipad/WhyNote.xcodeproj` on a Mac, choose your signing team and iPad, and run the WhyNote scheme. Use the same signing team and bundle ID to update in place. Development builds need to be signed again when their provisioning profile expires.

## What changed in 1.1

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

1. Update both devices to WhyNote 1.1. If the devices are already paired, keep the current pairing. On the same private Wi-Fi, open **Wi-Fi** beside the bookmark on Windows and choose **Show QR code**. On iPad choose **Wi-Fi → Scan QR code**. Keep the invitation private. Pairing by itself shares no pages.
2. On either device, open the page you want, choose **Wi-Fi → Share…** and select **This page**, **This folder** (inside a folder) or **Entire notebook**. Review the scope and **Keep folder structure**, then choose **Start sync**. Open the received page from the sidebar. Folder and notebook shares also include new pages created there on the device that selected the scope.
3. Both copies are editable. Switch tabs freely. **Saved** means the local file was written. **Synced** means the other device has caught up. Use **Manage sharing** to check other pages. **Pause sync** is temporary. **Stop syncing this page** keeps both local copies.
4. Keep both apps running and WhyNote visible on iPad. Independent edits merge after reconnection. If the same object was changed differently, use **Review changes** on the indicated device. Keep a separate backup of important notes.

One Windows installation and one iPad can pair at a time. No account or internet connection is required to sync. See [testing and recovery](shared/README.md) for current limits.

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
- **Ctrl+Z** undoes the last change. **Ctrl+Y** redoes it. History is local to the open page.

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

The `main` branch contains both platforms. The `windows-1.1` branch holds the ready-to-run Windows package. The older development branches are retained for reference.

- **app/ui/** contains the interface, drawing tools, stroke filter and PDF layout. **app/windows/** contains the C# host and file handling. Close WhyNote before running **app/windows/build.ps1** to rebuild the executable. To regenerate the icon resources after editing the mark, run **node app/windows/icon.cjs** with sharp installed before rebuilding.
- **app/lib/** contains the WebView2 SDK runtime files and licenses for WebView2, Lucide and iA Writer Quattro. Keep personal references in **app/design/** private.
- **node app/tests/headless.cjs** uses Playwright and Edge with a temporary notebook. **node app/tests/native.cjs** tests the WinForms host in a hidden WebView2 with a separate profile. Neither test operates the desktop or the real notebook. Node and Playwright are only needed for development.

