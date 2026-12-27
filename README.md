# WhyNote · Windows x64

[Download the latest Windows Wi-Fi preview](https://github.com/datmit2007/WhyNote/archive/refs/heads/windows-preview.zip) while signed in to GitHub. Extract the entire ZIP to a writable folder and open **WhyNote.exe**. This preview uses .NET Framework 4.8 and WebView2. For an upgrade, close WhyNote and back up the existing folder. Copy the new executable, app/ui and app/lib into the existing folder. Keep Notes, app/workspace.json and app/paired.dat (if present) in place.

## Wi-Fi preview · Build 10

1. Update both devices to Build 10. On the same private Wi-Fi, open **Wi-Fi** beside the bookmark on Windows and choose **Show QR code**. On iPad choose **Wi-Fi → Scan QR code**. Keep the invitation private. Pairing by itself shares no pages.
2. On either device, open the page you want, choose **Wi-Fi → Share…** and select **This page**, **This folder** (inside a folder) or **Entire notebook**. Review the scope and **Keep folder structure**, then choose **Start sync**. Open the received page from the sidebar. Folder and notebook shares also include new pages created there on the device that selected the scope.
3. Both copies are editable. Switch tabs freely. **Saved** means the local file was written. **Synced** means the other device has caught up. Use **Manage sharing** to check other pages. **Pause sync** is temporary. **Stop syncing this page** keeps both local copies.
4. Keep both apps running and WhyNote visible on iPad. Independent edits merge after reconnection. If the same object was changed differently, use **Review changes** on the indicated device. Keep a backup of important notes while testing this preview.

One Windows installation and one iPad can pair at a time. No account or internet connection is required to sync. See [testing and recovery](shared/README.md) for current limits.

## Writing

- **P** selects the pen. Hover over the nib to pick a width and smoothing level. **Natural** is the default. **Steady** filters more jitter. **Off** follows the input samples. New settings apply to new strokes only.
- **Hold to shape** in the Pen menu turns a single stroke into a line, circle, upright rectangle or square root sign with a top bar. Pause for 450 ms before lifting the pen. Continue moving to return to freehand.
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
- Drag a .wnote into WhyNote to import a copy. Existing page names and drawings are kept. Tabs, per-page positions and preferences live in **app/workspace.json**. WhyNote currently stores files locally on Windows.

## Source

- **app/ui/** contains the interface, drawing tools, stroke filter and PDF layout. **app/windows/** contains the C# host and file handling. Close WhyNote before running **app/windows/build.ps1** to rebuild the executable. To regenerate the icon resources after editing the mark, run **node app/windows/icon.cjs** with sharp installed before rebuilding.
- **app/lib/** contains the WebView2 SDK runtime files and licenses for WebView2, Lucide and iA Writer Quattro. Keep personal references in **app/design/** private.
- **node app/tests/headless.cjs** uses Playwright and Edge with a temporary notebook. **node app/tests/native.cjs** tests the WinForms host in a hidden WebView2 with a separate profile. Neither test operates the desktop or the real notebook. Node and Playwright are only needed for development.

