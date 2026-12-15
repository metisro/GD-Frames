# GNOME Extensions submission · GD Frames 1.0.0

Use the [submission page](https://extensions.gnome.org/upload/) after maintainer approval. Upload only `gdframes@metisro.github.io.shell-extension.zip`. Use the [desktop overview](screenshots/desktop.png) for the listing. The [tabbed group](screenshots/tabs.png) is a smaller alternative. Keep screenshots outside the installable ZIP.

## Listing

**GD Frames** · GNOME Shell 50 · Wayland · Ubuntu 26.04

Organize desktop files into movable, tabbed D-Frames without moving the files. Includes an adapted Desktop Icons NG (DING) desktop. Requires GNOME 50 on Wayland and Files (Nautilus). Disable other desktop icon providers first.

Clipboard access: Cut and Copy write selected file URIs. The desktop menu checks available formats. Only Paste reads the file list and sends it to Files. GD Frames keeps no clipboard history.

[Project](https://github.com/metisro/GD-Frames) · [Issues](https://github.com/metisro/GD-Frames/issues) · [Optional support](https://ko-fi.com/metisro)

## Reviewer comments

This first submission integrates a modified Ubuntu Desktop Icons NG renderer. The extension takes over desktop icons while enabled. Please disable any separate DING or other desktop provider before testing. No companion installation is needed.

Shell starts two bundled GJS programs using private Wayland clients. GTK 3 in app/ding.js provides the desktop, wallpaper menu and file operations. GTK 4 in frame.js provides the frame windows. This separates incompatible GTK versions and keeps GTK out of Shell. See extension.js and frame-controller.js for launch, ownership, shutdown and recovery. The entry points explain Shexli EGO-P-007. The package tests check reachability across both programs, extension.js and prefs.js.

Shexli EGO-A-005 covers St.Clipboard in extension.js. Shell writes a bounded, validated URI list on Cut or Copy from the current desktop helper. The GTK desktop checks formats when opening its menu and requests file data on Paste for Nautilus. Clipboard use is disclosed in metadata. There is no clipboard history.

The package contains editable sources, COPYING and NOTICE with upstream credits. To test, create a D-Frame from the wallpaper menu, drag disposable items in and out, change appearance, then disable and re-enable. Restore the original provider only after disabling GD Frames.
