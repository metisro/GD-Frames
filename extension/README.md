# GD Frames 0.99 — Desktop and D-Frames

Release candidate for Ubuntu 26.04, GNOME 50 and Wayland. The single extension includes the GTK 3 desktop and the GTK 4 D-Frames. Requires Files (Nautilus), GVfs, GJS, GTK 3, GTK 4 and the usual Ubuntu desktop utilities, including flock. Desktop Icons NG is bundled with its license and credits. No additional extension, companion installer or reload script is needed.

## Before installing

**Only one desktop provider should be active.** Finish file operations, close Settings and save your work. Rename, Move to Trash, Restore and folder drops affect actual files. Grouping by itself keeps files at their original paths.

### Upgrading from 0.95

Both builds use the same ID and ZIP filename. Keep the 0.95 ZIP in a separate folder. Disable the installed copy and wait for both helpers to close before making the backup below.

```bash
gnome-extensions disable gdframes@metisro.github.io
```

### Switching from 0.92 or another suite build

0.92 uses a different extension ID from 0.95 and 0.99. The old installation can stay disabled for rollback. Both versions use the same configuration, stored files and desktop icon settings. No migration or file copying is required to switch versions. Keep the 0.92 ZIP as a backup.

If you have the earlier suite installed, disable it first and wait for its desktop icons and frames to disappear. Skip this command on a fresh installation.

```bash
gnome-extensions disable gdframes-suite@gdframes.local
```

### Back up before replacing a build

Back up your existing frame configuration with GD Frames stopped. Run these optional commands as your normal user. They copy the small configuration directory. Back up any files you keep in D-Frame storage separately.

```bash
config="${XDG_CONFIG_HOME:-$HOME/.config}/gdframes"
if [ -d "$config" ]; then
    backup=$(mktemp -d "$HOME/gdframes-before-099-XXXXXXXX") &&
        cp -a -- "$config" "$backup/" && printf 'Saved configuration in %s\n' "$backup"
fi
```

Files in `$XDG_DATA_HOME/gdframes/files` (normally `~/.local/share/gdframes/files`) remain in their original location. Desktop items grouped visually stay in the XDG Desktop folder.

## Install 0.99

In the Extensions app, note your current desktop icon provider and turn it off before enabling GD Frames. On Ubuntu this is often Desktop Icons NG (DING). You can turn it back on after disabling GD Frames.

From the directory containing the 0.99 extension ZIP, run **one** installation command as your normal user. Check active providers with `gnome-extensions list --active`.

**Upgrade from 0.95**

```bash
gnome-extensions install --force gdframes@metisro.github.io.shell-extension.zip
```

**First installation of this ID**

```bash
gnome-extensions install gdframes@metisro.github.io.shell-extension.zip
```

Sign out and back in so Shell loads the new code. Keep standalone icon providers and older GD Frames extensions disabled. Confirm that no other desktop provider is active before enabling GD Frames.

```bash
gnome-extensions enable gdframes@metisro.github.io
gnome-extensions info gdframes@metisro.github.io
```

The desktop and D-Frames are separate processes launched by the same extension. The desktop can appear first. Grouped items can briefly appear on the wallpaper until the frame service is ready. If the frame process stops, those items become visible on the desktop again during recovery. Wait for recovery before editing grouped files.

## Finding your way around

Right-click empty wallpaper and choose **New D-Frame** under **New Folder**. An empty D-Frame shows where to drop desktop items. With the D-Frame focused, press **F1** for Getting Started or **Ctrl+,** for Settings. Focus a tab and press **F2** to rename it. Enter saves and Escape cancels. The Add tab menu identifies renamed D-Frames by name and number.

Upgrading preserves your current colors. Under **Settings → Appearance**, Light and Dark replace all global colors after confirmation. Save a configuration backup first if you want to restore custom colors later. Group overrides, transparency and thumbnail preferences stay in place.

Select two desktop files and right-click **Create D-Frame** to group them. Drag another item into the frame, or drag an item onto blank wallpaper to return it. Dropping onto a folder can move the file into that folder.

Drag the ✥ handle to move a frame. Drag ⣿ onto another frame to combine them as tabs. Shift-drag to reorder tabs. Drag a tab onto empty wallpaper to separate it. Double-click a title to edit it. Use the gear for **Settings** and **Customize**. With the header hidden, use the footer gear.

## Image thumbnails in D-Frames

Enable **Settings → Appearance → Icons → Show image thumbnails** to preview images inside D-Frames. This is off by default. In **Customize → Appearance** choose **Use global setting**, **Always show** or **Never show** for the whole tab group or a standalone D-Frame. Joining a group adopts its setting. Older builds can discard this optional preference on save.

Files → Preferences controls the privacy and size limits even for Always show. Regular local images on supported filesystems use the GNOME Desktop 4 thumbnail library (`gir1.2-gnomedesktop-4.0` on Ubuntu). Links, remote and unrecognized mounts, oversized files, unavailable thumbnailers and damaged images keep their normal icons. GD Frames keeps a small in-memory preview cache. The desktop has separate thumbnail behavior.

## Clipboard and file actions

Use **Cut** or **Copy** in the file menu and **Paste** on the wallpaper. GD Frames sets no default desktop file shortcuts for Ctrl+X, Ctrl+C or Ctrl+V. Normal editing shortcuts in text fields and other applications are unchanged.

Cut and Copy write the selected file URIs to the system clipboard. Opening the wallpaper menu checks the offered formats. Only Paste requests the file list and forwards the requested move or copy to Files. GD Frames keeps no clipboard history. The clipboard remains available to other applications. Use selections of at most 10,000 files and 4 MiB of encoded URI data. An oversized Cut or Copy shows a warning and leaves the previous clipboard intact. Paste ignores malformed or oversized lists.

## Roll back to 0.95

Finish edits and close Settings. From the folder containing your saved **0.95** ZIP, disable the current build. Wait until its windows close before installing.

```bash
gnome-extensions disable gdframes@metisro.github.io
gnome-extensions install --force gdframes@metisro.github.io.shell-extension.zip
```

Sign out and back in. Run `gnome-extensions enable gdframes@metisro.github.io` and confirm About shows 0.95. Both builds share the same files and layout. Reinstalling an earlier version does not reverse edits.

## Roll back to 0.92

Finish file operations and close Settings. If 0.92 is still installed, disable 0.99, wait for the windows to disappear, then enable 0.92.

```bash
gnome-extensions disable gdframes@metisro.github.io
gnome-extensions enable gdframes-suite@gdframes.local
```

If you removed 0.92, disable 0.99 first. From the directory containing the saved 0.92 ZIP, run `gnome-extensions install gdframes-suite@gdframes.local.shell-extension.zip`, sign out and back in, then enable the old suite. Confirm version 0.92 in About. Switching back does not undo layout edits or file operations.

## Remove GD Frames

Finish file operations. Check the storage folder mentioned above and back up any files there. Disable GD Frames and wait for its windows to close.

```bash
gnome-extensions disable gdframes@metisro.github.io
gnome-extensions uninstall gdframes@metisro.github.io
```

Sign out and back in and turn your previous desktop provider back on in Extensions. Visually grouped files remain in the Desktop folder. Keep your configuration and storage directories if you plan to reinstall.

## Project and support

**Settings → About** links to the [project](https://github.com/metisro/GD-Frames) and [issue tracker](https://github.com/metisro/GD-Frames/issues). During private testing these require repository access. Include your GNOME version and steps to reproduce the issue. Remove personal files, paths and clipboard contents from reports.


In **Settings → About**, choose **☕ Support GD Frames on Ko-fi** to open [Ko-fi](https://ko-fi.com/metisro) in your browser. Support is optional.

## Diagnostics

If the wallpaper is empty, check for conflicting providers first. If you see duplicate icons, wait for startup to complete and check the active extensions. If the problem persists, disable GD Frames and restore your previous provider.

```bash
gnome-extensions list --active
gnome-extensions info gdframes@metisro.github.io
journalctl -b --since '10 minutes ago' --no-pager | grep -Ei 'gdframes@|gdframes-suite|GD Frames|ding[.]js|frame[.]js|Gjs-(WARNING|CRITICAL)'
```

Remove private paths before sharing logs. If a missing schema is reported, disable 0.99 and run `glib-compile-schemas --strict "$HOME/.local/share/gnome-shell/extensions/gdframes@metisro.github.io/schemas"` before signing out and back in.
