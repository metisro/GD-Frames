# GD Frames 0.99 release checklist

This candidate targets Ubuntu 26.04, GNOME Shell 50 and Wayland. The source is intended for pre-release testing. No public release or GNOME approval is implied.

## Candidate identity

| Field | Expected value |
| --- | --- |
| Display name | GD Frames |
| UUID | `gdframes@metisro.github.io` |
| Package | `gdframes@metisro.github.io.shell-extension.zip` |
| User-facing version | `0.99` |
| Previous suite | `gdframes-suite@gdframes.local` |
| Shared settings schema | `org.gnome.shell.extensions.gdframes-integrated` |

Keep the numeric submission version under GNOME Extensions control. Use the user-facing version in About. For the final build update the release candidate label, version text and tests together.

## Before offering downloads

- [x] Rebuild from clean source, run the [offline checks](../CONTRIBUTING.md) and compare the ZIP digest with the intended candidate.
- [ ] Run the GitHub workflow on the exact commit intended for publication. Review the artifact contents.
- [ ] Complete the [Wayland checklist](testing.md) on a fresh account and with the old suite disabled. Verify rollback and removal using the [guide](../extension/README.md).
- [ ] Confirm the original provider returns after removal. Check multi-monitor placement, scaling, resume and recovery from an unavailable mount when possible.
- [ ] Check the project and issue links while signed out after the repository is made public. Verify Ko-fi opens only on request.
- [x] Capture actual screenshots using disposable files and a neutral wallpaper. Show the desktop, tabbed and collapsed groups, Settings and appearance controls. Remove personal filenames and notifications. Include an accurate caption for each image. Keep screenshots outside the installable ZIP.
- [ ] Review the licenses, upstream attribution and every helper entry point. Rerun Shexli and review its full output. Obtain maintainer approval before publishing or submitting.

## Candidate notes

See [review findings](review.md) and [draft release notes](notes.md). Keep the 0.95 rollback ZIP in a separate directory. Both packages have the same filename.

## Reviewer notes

The Shell controller uses private Wayland clients for two bundled GJS helpers. GTK 3 renders the adapted Desktop Icons NG desktop in `app/ding.js`. GTK 4 renders D-Frames in `frame.js`. Keeping them in separate processes isolates the two GTK versions and keeps GTK out of Shell. Inspect `extension.js` and `frame-controller.js` for ownership checks, startup and shutdown. Test disabling while a helper is starting and after a pending appearance edit. On ordinary shutdown the frame controller sends SIGTERM. Failed startup recovery can still force termination.

The two Shell import graphs alone omit helper modules. The package test walks all four entry points, including GJS namespace imports. This explains the EGO-P-007 warning. The EGO-A-005 manual review covers direct clipboard writes for Cut and Copy. The wallpaper menu checks formats and Paste requests file URIs. The metadata and user guide disclose these actions. Check both findings manually.

Consult the [GNOME review guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html) and [metadata reference](https://gjs.guide/extensions/overview/anatomy.html) before submission.
