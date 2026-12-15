# 1.0.0 · Appearance memory check

The same-frame 0.90 run grew from 44.9 to 71.4 MB in the second GJS process. Its role was unconfirmed. Compare the same workload with unchanged PIDs before drawing conclusions.

## Installed extension

Use the [upgrade and rollback guide](../extension/README.md). Retain the 0.99 ZIP separately. Run the following in a terminal after startup and at each checkpoint. It prints PID, resident KiB and the helper script for matching processes.

```bash
ps -u "$USER" -o pid=,rss=,args= | awk '$3 ~ /gjs$/ && $4 == "-m" && $5 ~ /gdframes@metisro[.]github[.]io\/(app\/ding|frame)[.]js$/ {print $1, $2, $5}'
```

1. Wait one minute and record both helpers. On one unchanged D-Frame open the gear, choose Customize → Appearance and close it. Leave color sections collapsed. Repeat for three sets of ten. Wait one minute after each set and record both helpers again. Avoid suspend, tab changes and restarts.
2. Open each color section for the first time, change a color, collapse and reopen. Check that edits persist. Check group reset and inheritance after changing a global color. Try thumbnails and transparency.
3. Switch tabs, rename a target, collapse and expand the frame, hide and restore its header. Verify both gears and right-click show current labels, actions and group settings. Check Settings still opens normally.

## Optional standalone GTK benchmark

From the extracted 1.0.0 source root in a Wayland terminal run

```bash
python3 -B tests/measure.py
```

Let the test windows open and close automatically. Each mode runs in a fresh GJS process. The script uses temporary source copies with the extension startup removed, a sample frame, default colors and in-memory settings. It does not install or activate an extension. No files are grouped. Use Ctrl+C to stop.

- `menus` opens and dismisses the gear 30 times.
- `panel` presents and closes the group window directly 30 times.
- `combined` opens the gear and activates the Appearance action programmatically 30 times.

Each mode prints its PID, RSS in MiB, menu build count and retained group window count. Expect one menu build except in panel mode and one group window except in menus mode after warm-up. Compare trends within each mode. The script uses three-second pauses and skips manual submenu navigation. Its readings complement the full one-minute desktop checks. Continued growth warrants investigation even if the object counts stay flat.
