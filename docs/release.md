# GD Frames 1.0.0 release checklist

The extension targets Ubuntu 26.04, GNOME Shell 50 and Wayland. Its UUID is `gdframes@metisro.github.io`. Use `version-name` for 1.0.0 and leave the numeric version to GNOME Extensions.

## Evidence

- The [0.99 GitHub Actions run](https://github.com/metisro/GD-Frames/actions/runs/49618892873) passed 33 tests. The tester reported eight desktop checks passed on 0.99, including persistence on rapid disable, fresh installation and provider recovery.
- 1.0.0 keeps the same runtime behavior. The [review](review.md) covers the baseline and the version-only changes. See the [release notes](notes.md) for the expected extension checksum.
- The five approved [screenshots](../README.md#screenshots) show the 0.99 desktop. They contain no displayed version number.

## Before publishing

- [ ] Verify the [offline checks](../CONTRIBUTING.md) and hosted package workflow on the exact 1.0.0 commit. Compare the inner extension ZIP checksum with the release notes. The artifact wrapper has a different hash.
- [ ] Confirm the [Wayland checks](testing.md) on 1.0.0. Check About, Desktop Icons Settings, upgrade from 0.99, persistence, rollback and a clean sign-in. Keep the 0.99 ZIP in another folder.
- [ ] Confirm the project and issue pages load signed out. Check the README screenshots and About links.
- [ ] With maintainer approval, target the tested commit for tag v1.0.0. Use the [release notes](notes.md), attach the extension ZIP and SHA256SUMS, and verify the tag-specific guide link before announcing the release.
- [ ] Review the [submission text](gnome.md), [GNOME guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html) and [metadata reference](https://gjs.guide/extensions/overview/anatomy.html). Obtain separate approval for GNOME submission. Record the review outcome.
