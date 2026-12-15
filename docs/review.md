# GD Frames 0.99 code and security review

15 December 2026 · Ubuntu 26.04, GNOME 50 Wayland

## Scope and decision

The 0.95 tester reported 12 successful acceptance checks. This review compared that baseline with the 0.99 build, inspected the boundaries below and exercised the packaged code offline. See the [release checklist](release.md) for publication checks. This is a maintainer review with simulated Shell and desktop services. It does not certify the live Wayland session.

## Finding addressed

The frame controller forcibly stopped the GTK 4 child on normal disable and sleep. A group edit can wait 250 ms and a global edit 300 ms before saving. Forced exit bypassed both editor cleanup functions.

On normal close the controller now sends SIGTERM. The frame helper handles it in GLib, quits the application and runs its existing shutdown handlers. Failed startup recovery retains forced termination. The Shell test checks the signal on sleep. A real headless GJS process runs the packaged handler, receives SIGTERM and emits shutdown before its timer fires. This proves signal delivery and application shutdown. The desktop test below must still verify disk persistence. A hung main loop may delay termination. A crash or forced kill can still lose an uncommitted edit.

## Reviewed boundaries

| Area | Evidence and limits |
| --- | --- |
| Helper ownership | Shell launches separate GTK 3 and GTK 4 helpers through Wayland clients. The menu bridge checks the renderer owner and menu signatures. The controller checks the frame service PID and ignores stale exits. Test rapid disable and re-enable on the compositor. |
| Clipboard | Cut and Copy require the current launch key and validated URI lines. Shell restricts the count to 10,000 and the encoded payload to 4 MiB. The wallpaper menu checks formats. Paste requests the selected file list for Files. Metadata discloses the behavior. EGO-A-005 remains a manual review. |
| File operations | Storage checks ownership and file types without following final symlinks. Saves check entity tags. Layout writes use a directory lock. Grouping retains original paths. Trash, rename, folder drops and Restore operate on real files. Test with disposable data. |
| Previews and launchers | The frame preview policy checks local paths, privacy and size. The desktop uses its own DING settings. Keep launcher trust checks and test unavailable mounts separately. |
| Distribution | The builder checks metadata, filters source files and validates schemas. Tests traverse the Shell, preferences and both helper entry points. EGO-P-007 flags modules outside the two Shell roots. Check helper launches manually. The package includes GPL text and upstream notices. CI requests read access to repository contents and disables checkout credential persistence. |

## Offline evidence

The 33 candidate checks passed. Shexli reported zero errors, one warning and one manual review. The two findings above remain visible. Inspect [GNOME review guidance](https://gjs.guide/extensions/review-guidelines/review-guidelines.html) before submission.

## Baseline desktop test plan

1. On a disposable account install, sign in, disable, uninstall and restore the original provider.
2. Upgrade from 0.95 and roll back using separate ZIP directories. Keep 0.92 disabled.
3. Adjust group transparency and immediately disable GD Frames. Re-enable, confirm one desktop and check the saved value. Repeat with global transparency and suspend. Check that the old helper exits and no duplicate process remains.
4. Repeat [functional checks](testing.md), including thumbnails, clipboard actions, mixed scaling, reconnecting a monitor and recovery when an unavailable mount returns. Record unavailable hardware as untested.
5. Confirm hosted CI, download the artifact and compare its digest. Check signed-out access to the project and issue tracker before announcing a release.


## 1.0.0 verification

The tester reported eight passes on 0.99, including global and group persistence after immediate disable, suspend and resume, fresh installation and restoration of the original provider. Scaling and unavailable mounts passed where tested. A hung helper was not separately tested.

The 1.0.0 extension changes version text in metadata, Shell messages, Desktop Icons Settings and About. The packaged guide and notice were updated. Other files retain their 0.99 contents. The offline suite now includes a check for obsolete labels. All 34 tests passed. Shexli returned EGO-A-005 and EGO-P-007 with zero errors. These findings still require review. Desktop results from 0.99 do not establish live acceptance of 1.0.0.
