# Contributing to GD Frames

During beta preparation, focus on reproducible bugs, accessibility, compatibility and documentation. Use disposable files for interaction tests. Keep personal paths, clipboard contents and configuration files out of reports.

## Local checks

On Ubuntu 26.04, use the packages listed in the [workflow](.github/workflows/checks.yml). From the repository root run

```bash
python3 -B build.py
python3 -B tests/test_beta.py
sha256sum *.shell-extension.zip
```

The builder validates the schema and file list, rejects unexpected entries and writes a ZIP with normalized permissions. Keep generated files outside `extension/`. The suite extracts the ZIP into temporary homes, disables the session and system buses for the child processes and uses an in-memory settings backend. Run the Python driver to set up the JavaScript fixtures. The workflow retains a tested build as an artifact. Publication is a separate decision.

## Source map

| Area | Entry points | Responsibility |
| --- | --- | --- |
| Shell | `extension/extension.js`, `frame-controller.js` | Own helper processes and place their Wayland windows |
| Desktop | `extension/app/ding.js`, `desktopManager.js`, `frameBridge.js` | Render GTK 3 icons and handle selection, menus and drops |
| D-Frames | `extension/frame.js`, `frames.js`, `desktop-icons.js` | Render GTK 4 windows and coordinate membership with the desktop |
| Data | `extension/state.js`, `storage.js` | Preserve version 1 records, original URIs and stored files |
| Settings | `extension/prefs.js`, `settings-window.js` | Open preferences and apply group or global appearance |

Keep GTK outside Shell. Check both ends of any D-Bus or drag change and preserve menu v8, window identity and saved layouts. Include a regression test with fixes. Preserve upstream license notices and mark modified upstream files.

## Review before distribution

Run `shexli gdframes@metisro.github.io.shell-extension.zip` in an environment with Shexli installed. The 0.99 scan returned zero errors and two findings.

- **EGO-A-005** requires manual review. Shell writes selected file URIs on Cut and Copy. Review the clipboard disclosure in metadata and the [user guide](extension/README.md#clipboard-and-file-actions) alongside the clipboard tests.
- **EGO-P-007** flags renderer modules outside the two Shell import graphs. Shell launches two GJS programs. The process-boundary test walks all four entry points, including the desktop's GJS imports. Check the actual helper launches when reviewing the warning.

Complete the [Wayland checklist](docs/testing.md), verify a clean checkout in hosted CI and confirm the project and issue links are publicly accessible before announcing a release. Keep GNOME submission separate from beta testing.
