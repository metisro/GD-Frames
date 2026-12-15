# Change log

## 0.99 · Release candidate

- Give the D-Frame helper a chance to save pending Appearance edits when disabled or suspended.
- Document replacement and rollback for builds sharing the release UUID.
- Add desktop screenshots and a [code and security review](docs/review.md).
- Preserve the 0.95 layout, stored items, clipboard behavior and desktop integration.

## 0.95 · Release candidate · Unreleased

- Adopted `gdframes@metisro.github.io` and the display name GD Frames. Disable the previous suite before enabling this candidate.
- Added a conflict check for the previous suite, including when its activation is pending.
- Added project and issue links to About alongside Ko-fi. Kept the shared desktop schema, saved layouts and version 1 file records.
- Added release checks for metadata, archive naming, provider conflicts and rollback instructions.

## 0.92 · About page · Unreleased

- Added an optional Ko-fi link with a coffee cup in Settings → About. The link opens in the browser on activation.

## 0.91 · Appearance memory investigation · Unreleased

- Reuse the menu model and actions while a D-Frame is unchanged. Create a popup only for the gear used.
- Build group color controls when their section first opens. Keep edits when collapsing and reopening.
- Add isolated menu, window and combined tests plus an optional GTK measurement script. Wayland memory improvement remains to be verified.

## 0.90 · Beta candidate · Unreleased

- Added a standalone source tree, reproducible package checks, GitHub workflow and issue forms.
- Separated installation, rollback and removal instructions from Wayland acceptance tests.
- Retained 0.86 runtime behavior, the existing UUID and version 1 saved data. No migration is required.

## 0.86 · Internal test baseline

Reused icon widgets across tab switches and built settings menus on demand. A Wayland test showed less sustained memory growth. Repeated Settings and Customize cycles still need measurement.
