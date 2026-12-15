# GNOME 50 Wayland acceptance checklist

Record the build, Ubuntu version, monitor layout, scale and previous desktop provider. Mark each check passed, failed or untested. Use a disposable desktop account for first install and removal.

## Installation and recovery

Follow the [user guide](../extension/README.md). Check a fresh installation and an upgrade from 0.95 separately. Compare the saved layout, URI spelling, tab order, appearance and files after login. Confirm rollback to 0.95, uninstall and recovery of the original provider. Keep backups outside the checkout.

## Desktop interactions

Use disposable items. Do not rename or delete your existing grouped files while testing.

1. Check for a single wallpaper grid, your saved D-Frames and tabs, and no duplicates after startup. On a fresh configuration expect one primary D-Frame. Open a normal application and confirm it stays above the frames and desktop.
2. Select two ordinary desktop items, right-click one and choose **Create D-Frame**. Check in Files that both still have their original paths. A single item or a selection containing Home or Trash should not offer this command.
3. Drag an additional desktop item into the D-Frame. Drag it back onto empty wallpaper. Check the original location, the drop position and the absence of a duplicate. Repeat with Escape during the drag. Check selection clears between the desktop and D-Frames.
4. Right-click a grouped test file. Check its menu, including Properties. Test rename on a disposable item. Check ordinary wallpaper operations, multi-selection and Delete to Trash using disposable items only.
5. Drag the ⣿ handle onto another D-Frame, then switch tabs, Shift-drag to reorder and drag a tab onto empty wallpaper to detach it. Check item order, resizing, collapse, group appearance and positions after signing out and in.
6. Right-click the wallpaper. **Desktop Icons Settings** opens desktop icon controls. **GD Frames Settings** opens the D-Frame settings. Try the extension preferences gear as well. Check that icon size and link emblems agree across both views and About shows 0.99.
7. Test suspend and resume, workspace switches, monitor changes, scaling and slow links. Check that the frames and desktop return once each.
8. In Files, create two disposable files in a temporary folder. Copy them and use **Paste** on the wallpaper. Check names with spaces and non-ASCII characters. Use the desktop **Cut** menu and paste back into a different folder in Files. Try Copy from a D-Frame as well. Text alone should leave wallpaper Paste disabled. With desktop icons focused, check Ctrl+X, Ctrl+C and Ctrl+V leave the files and clipboard alone.
9. Check image thumbnails and a broken image, then add a valid image and make sure it still gets a thumbnail. Older libraries without asynchronous thumbnail generation use existing cached previews or the file icon. Check that opening and closing menus repeatedly and disabling the extension during a pending preview do not leave duplicate windows.

10. Group a small local JPEG or PNG. Verify the default file icon, enable previews and try each group override. Switch tabs, sign in again and check persistence. Disable thumbnails in Files and check the fallback, then restore the setting.
11. In Customize → Layout check **Move tabs to bottom** and **Move tabs to top** in both positions.

12. Right-click empty wallpaper and choose **New D-Frame**. Confirm that no desktop icons disappear. Sign out and back in to check the empty frame persists. Drop onto the empty hint with the header hidden. Return the item to the wallpaper. Check the hint disappears and returns without resizing the window.
13. Try F1 and Ctrl+, from a D-Frame. Follow the Getting Started links. Tab through controls and check visible focus, screen reader names and status feedback. Rename a focused tab with F2, cancel once and save once. Check the Add tab menu from another D-Frame.
14. Cancel a palette change, then apply Light and Dark. Check selected text, group overrides, transparency and thumbnails after reopening Settings. Try fractional scaling and a small window. Verify you can reach every control by scrolling.

15. Use New Document five times with one template. Group those five files into a D-Frame. Create a sixth from the same template. Check that it appears on the desktop with the next free number. Create a different type, drag it into the frame and create another of that type. Verify the originals remain intact and both new files are visible.

## Reused icons and menus

Repeat the 0.95 workload with the same images and thumbnail settings. Check the header and footer gears and right-click menu after switching. Open each item and confirm the right file launches. Reset the thumbnail override to global and verify the image changes back. Verify Remove tab, layout and appearance choices for the current tab. Switch between tabs of different sizes, including an empty one. Confirm a reused tile has the correct label, tooltip, thumbnail and context menu. Test drag and keyboard actions with disposable files.

### Measuring memory

Try 30 switches between the same two image tabs, wait one minute and record each GJS process ID and resident memory. Repeat twice without restarting or suspending. Check for continued growth after warm-up. Then detach a tab, rejoin it and check icons, previews, selection and order. Close a file menu, open another immediately and verify the action applies only to the current file. Use disposable files. Check clipboard Paste, linked launcher handling, disable and re-enable, sign-in and resume. Record post-resume processes separately.

## Performance checks

Compare the same layout on 0.95 and 0.99. Record the time from enabling to usable desktop icons and D-Frames. In System Monitor watch CPU and resident memory for both GD Frames GJS processes after a minute idle, after switching tabs 30 times, and after another idle minute. Look for sustained CPU use or memory that keeps climbing across repeated cycles.

Try a large selection during a desktop redraw. Check tab switching with more than 32 local images, then suspend and resume. If OneDrive is naturally unavailable, check local icons still load and linked artwork recovers when the mount returns. Do not disconnect a working mount for this test.

The offline scale test measures JavaScript processing with substitute windows, metadata and desktop items. It does not measure login time, real disk or network delays, rendering or idle resource use.

## Settings memory

After warm-up, open and close Settings ten times, wait one minute and record both PIDs and resident memory. Repeat twice, then repeat with Customize. Keep the same tabs and images. Compare the same process across rounds using the command line in System Monitor to distinguish frame.js from app/ding.js. Restart the measurement if either PID changes. Report continued growth with the sequence of readings.

See the [0.99 Appearance test](appearance.md) for separate menu and window measurements.

## About page

Open Settings → About and confirm version 0.99, credits, Getting Started and the local guide. Check that the coffee icon and support link are readable in light and dark themes. Opening About should leave the browser closed. Focus the link with Tab and press Enter. Check the browser opens https://ko-fi.com/metisro. Repeat with a click. No payment is needed.

For 0.99, verify the project and issue links by mouse and keyboard. During private testing use an authorized GitHub account. Verify public access separately before publishing. Check that the release appears as GD Frames and the disabled 0.92 installation remains available. Only one provider should own the desktop after sign-in and after rollback.
