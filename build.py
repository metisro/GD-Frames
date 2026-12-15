#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-only
"""Package the integrated desktop from its own source, including on NTFS mounts."""
import json
from pathlib import Path
import subprocess
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "extension"
UUID = "gdframes@metisro.github.io"
SCHEMA = "org.gnome.shell.extensions.gdframes-integrated"
OUTPUT = ROOT / f"{UUID}.shell-extension.zip"


def build():
    meta = json.loads((SOURCE / "metadata.json").read_text())
    if ("version" in meta or meta["version-name"] != "1.0.0" or meta["uuid"] != UUID
            or meta["settings-schema"] != SCHEMA or meta["shell-version"] != ["50"]
            or meta.get("url") != "https://github.com/metisro/GD-Frames"
            or meta.get("donations") != {"kofi": "metisro"}):
        raise ValueError("Unexpected integrated extension identity")
    files = {"metadata.json", "extension.js", "COPYING", "NOTICE", "app/stylesheet.css",
             f"schemas/{SCHEMA}.gschema.xml"}
    files.update(("README.md", "frame.css", "frame-controller.js", "desktop-icons.js",
                  "frame.js", "frames.js", "prefs.js", "appearance-model.js", "icon-order.js",
                  "icon-loader.js", "frame-thumbnails.js", "settings-about.js", "settings-customization.js", "settings-organize.js",
                  "settings-welcome.js", "settings-window.js", "state.js", "storage.js", "tab-model.js"))
    files.update(f"app/{name}.js" for name in (
        "askRenamePopup", "autoAr", "dbusInterfaces", "dbusUtils",
        "desktopArtwork", "desktopGrid", "desktopIconItem", "desktopIconsUtil", "desktopManager",
        "ding", "enums", "fileItem", "fileItemMenu", "fileUtils", "frameBridge", "gdFramesLoader", "preferences",
        "prefswindow", "promiseUtils", "showErrorPopup", "signalManager", "stackItem",
        "templatesScriptsManager", "thumbnails",
    ))
    paths = sorted(SOURCE.rglob("*"))
    for path in paths:
        name = path.relative_to(SOURCE).as_posix()
        if path.is_symlink() or not (path.is_dir() and name in {"app", "schemas"}
                                     or path.is_file() and name in files):
            raise ValueError(f"Unexpected source entry {name}")
    missing = files - {p.relative_to(SOURCE).as_posix() for p in paths}
    if missing:
        raise ValueError(f"Missing sources {sorted(missing)}")
    subprocess.run(["glib-compile-schemas", "--strict", "--dry-run", SOURCE / "schemas"], check=True)
    with NamedTemporaryFile(dir=ROOT, delete=False) as temp:
        staging = Path(temp.name)
    try:
        with ZipFile(staging, "w") as archive:
            for path in paths:
                directory = path.is_dir()
                name = path.relative_to(SOURCE).as_posix() + ("/" if directory else "")
                entry = ZipInfo(name, (2026, 12, 15, 0, 0, 0))
                # Never propagate a share's synthetic 0777 mode into an installation.
                entry.create_system = 3
                entry.external_attr = (0o40755 << 16 | 0x10) if directory else (0o100644 << 16)
                archive.writestr(entry, b"" if directory else path.read_bytes(),
                                 compress_type=ZIP_STORED if directory else ZIP_DEFLATED)
        with ZipFile(staging) as archive:
            if archive.testzip() is not None:
                raise ValueError("Corrupt extension archive")
        staging.replace(OUTPUT)
    finally:
        staging.unlink(missing_ok=True)
    print(OUTPUT)


if __name__ == "__main__":
    build()
