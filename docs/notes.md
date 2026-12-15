# GD Frames 1.0.0

Group related desktop items without moving the files. Drag a folder or file back to the wallpaper to take it out of a D-Frame. Combine frames into tabs, rearrange them with Shift-drag, or collapse a group to its title bar.

## Getting started

1. Use Ubuntu 26.04, GNOME Shell 50 on Wayland and Files (Nautilus). GD Frames includes an adapted Desktop Icons NG desktop. Disable other desktop icon providers first.
2. Keep any earlier extension ZIP in a separate folder. Back up your settings and stored files. Follow the [installation and rollback guide](https://github.com/metisro/GD-Frames/blob/v1.0.0/extension/README.md).
3. Install the **gdframes@metisro.github.io.shell-extension.zip** asset. GitHub's source archives are for developers.
4. Right-click the wallpaper and choose **New D-Frame**, or select several desktop items and choose **Create D-Frame**.

## Upgrading from 0.99

The extension ID and saved layout format stay the same. No migration is needed. The version labels now show 1.0.0. The desktop and frame behavior match the accepted 0.99 build.

## Privacy and support

Grouping leaves files at their existing paths. Rename and Trash affect real files. Cut and Copy write file URIs to the clipboard. The desktop menu checks formats and Paste requests the file list. GD Frames keeps no clipboard history. D-Frame image previews are optional and off by default.

[Report issues](https://github.com/metisro/GD-Frames/issues) with your GNOME version, display scaling and steps to reproduce. Remove personal data from logs and screenshots.

## Verify the extension ZIP

Run this command in the download directory to check the file.

```bash
echo '620dccfadee354bd6c2bacaf81160b3b0859da582725623ddb8f086ec0bd8983  gdframes@metisro.github.io.shell-extension.zip' | sha256sum --check
```
