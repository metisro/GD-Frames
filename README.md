# GD Frames

Group desktop items into movable, resizable D-Frames on **Ubuntu 26.04 with GNOME Shell 50 on Wayland**. Keep work and personal files on separate tabs, collapse a group to its title bar, or drag an item back to the wallpaper. Grouping keeps each file at its original path.

![An organized Ubuntu desktop with tabbed folders, an archive group and a collapsed D-Frame](docs/screenshots/desktop.png)

**0.99 · Release candidate for Ubuntu 26.04.** See the [user guide](extension/README.md) for installation and rollback. This package includes a desktop icon provider adapted from Desktop Icons NG (DING). Run only one provider at a time. Back up your settings and stored files before upgrading.

**Upgrading from 0.95?** Keep the old ZIP separately. Both builds use the same name and ID. Follow the [upgrade instructions](extension/README.md#upgrading-from-095).

**Coming from 0.92?** Disable `gdframes-suite@gdframes.local` first. The new ID is `gdframes@metisro.github.io`. Keep the old copy disabled for rollback. Both versions use your existing layout and settings.

## Try it

1. Read the [installation and recovery guide](extension/README.md). It covers dependencies, backups, conflicts, upgrades and removal.
2. Build from the repository root with Python 3 and `glib-compile-schemas` from `libglib2.0-bin`.

   ```bash
   python3 -B build.py
   ```

3. Install the generated `gdframes@metisro.github.io.shell-extension.zip` using the guide. The repository ZIP is source code.
4. Right-click the wallpaper and choose **New D-Frame**. Drop a few disposable files inside. Press **F1** for Getting Started or **Ctrl+,** for Settings.

## What changes on your desktop

GD Frames supplies the wallpaper menu and desktop icons while enabled. Files (Nautilus) handles file operations. Renaming, moving to a folder and moving to Trash change real files. Image previews inside frames are optional and off by default.

Cut and Copy write file URIs to the clipboard. The wallpaper menu checks available formats. Only Paste requests the file list. See the [user guide](extension/README.md#clipboard-and-file-actions) for limits and privacy controls.

## Screenshots

<details>
<summary>Before grouping the same desktop items</summary>

![Desktop files and folders arranged directly on the wallpaper](docs/screenshots/before.png)

</details>

Switch between Projects, Apps and Mix in the same D-Frame.

![Projects tab with two rows of folders](docs/screenshots/tabs.png)

Collapse a group to free up space. Use the chevron to reopen it.

![A collapsed D-Frame titled CV](docs/screenshots/collapsed.png)

| Adjust transparency, colors and image previews | Find shortcuts and instructions in Settings |
| --- | --- |
| ![Appearance controls](docs/screenshots/appearance.png) | ![Getting Started](docs/screenshots/getting-started.png) |

## Test and contribute

- [Review findings and remaining checks](docs/review.md)

- [Release checklist](docs/release.md) covers verification, screenshots and review notes.
- [Project repository](https://github.com/metisro/GD-Frames) and [issue tracker](https://github.com/metisro/GD-Frames/issues).
- [☕ Support GD Frames on Ko-fi](https://ko-fi.com/metisro)

- [Wayland test checklist](docs/testing.md) covers upgrades, drag and drop, recovery and memory measurements.
- [Development guide](CONTRIBUTING.md) explains the architecture, offline checks and review process.
- [Change log](CHANGELOG.md) records the current candidate and its baseline.

## License and credits

GD Frames is distributed under [GPL version 3 only](LICENSE). The integrated desktop uses modified Ubuntu Desktop Icons NG code. See [NOTICE](extension/NOTICE) for authors, source version and third-party terms.
