"""Offline checks for the packaged 1.0.0 suite. Never connect to a real session."""
from hashlib import sha256
import re
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile


BASE = Path(__file__).resolve().parents[1]
UUID = "gdframes@metisro.github.io"


def reachable(sources, root):
    """Walk relative ESM imports and the renderer's GJS imports namespace."""
    stack = [root]
    seen = set()
    while stack:
        name = stack.pop()
        if name in seen:
            continue
        seen.add(name)
        code = sources[name]
        stack.extend(re.findall(r"""\bfrom\s+['"]\./([^'"]+\.js)['"]""", code))
        for module in re.findall(r'\bimports\.(\w+)', code):
            if module not in {'gi', 'gettext', 'signals', 'searchPath'}:
                stack.append(f'app/{module}.js')
    return seen


class Beta(unittest.TestCase):
    root = BASE
    version_name = "1.0.0"

    @property
    def package(self):
        return self.root / f"{UUID}.shell-extension.zip"

    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        home = self.home = Path(work.name)
        self.env = dict(PATH=os.environ["PATH"], HOME=str(home), LC_ALL="C.UTF-8",
                        XDG_DATA_HOME=str(home / "data"), XDG_CACHE_HOME=str(home / "cache"),
                        XDG_CONFIG_HOME=str(home / "config"), XDG_RUNTIME_DIR=str(home),
                        XDG_STATE_HOME=str(home / "state"), GSETTINGS_BACKEND="memory",
                        DBUS_SESSION_BUS_ADDRESS="disabled:", DBUS_SYSTEM_BUS_ADDRESS="disabled:",
                        GD_FRAMES_TEST_HOME=str(home))
        self.desktop = home / "Desktop"
        self.desktop.mkdir()
        (home / "config").mkdir()
        (home / "config/user-dirs.dirs").write_text('XDG_DESKTOP_DIR="$HOME/Desktop"\n')
        self.ext = home / "extension"
        with zipfile.ZipFile(self.package) as bundle:
            bundle.extractall(self.ext)

    def invoke(self, *args):
        process = subprocess.run(args, cwd=self.home, env=self.env, stdout=subprocess.PIPE,
                                 stderr=subprocess.STDOUT, text=True, timeout=25)
        self.assertEqual(process.returncode, 0, process.stdout)
        self.assertNotIn("CRITICAL", process.stdout)
        return process.stdout

    def test_frame_termination(self):
        # Exercise the packaged signal handler with a real GApplication and no display.
        source = (self.ext / 'frame.js').read_text()
        handler = source[source.index('const shutdownSignal = '):]
        script = self.home / 'stop.mjs'
        script.write_text("""
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GLibUnix from 'gi://GLibUnix';
const application = new Gio.Application({flags: Gio.ApplicationFlags.NON_UNIQUE});
application.connect('activate', () => {
    application.hold();
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => { print('late'); application.quit(); return false; });
    print('ready');
});
application.connect('shutdown', () => print('saved'));
""" + handler)
        import selectors
        with subprocess.Popen(['gjs', '-m', script], cwd=self.home, env=self.env,
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) as child:
            try:
                with selectors.DefaultSelector() as events:
                    events.register(child.stdout, selectors.EVENT_READ)
                    self.assertTrue(events.select(5))
                self.assertEqual(child.stdout.readline().strip(), 'ready')
                child.terminate()
                output, _ = child.communicate(timeout=5)
                self.assertEqual(output.strip(), 'saved')
                self.assertEqual(child.returncode, 0)
            finally:
                if child.poll() is None:
                    child.kill()

    def test_about_support(self):
        self.invoke('gjs', '-m', BASE / 'tests/about.mjs', self.ext)
        self.assertIn('https://ko-fi.com/metisro', (self.ext / 'README.md').read_text())

    def test_package(self):
        src = self.root / "extension"
        with zipfile.ZipFile(self.package) as bundle:
            for entry in bundle.infolist():
                self.assertEqual(entry.external_attr >> 16, 0o40755 if entry.is_dir() else 0o100644)
            entries = [p for p in bundle.namelist() if not p.endswith("/")]
            self.assertCountEqual(entries, [str(p.relative_to(src)) for p in src.rglob("*") if p.is_file()])
            for name in entries:
                self.assertEqual(bundle.read(name), (src / name).read_bytes(), name)
        meta = json.loads((self.ext / "metadata.json").read_text())
        self.assertEqual((meta["uuid"], meta["version-name"]), (UUID, self.version_name))
        self.assertNotIn("version", meta)
        self.assertIn("clipboard", meta["description"].lower())
        self.assertIn("Desktop Icons NG", (self.ext / "NOTICE").read_text())
        self.assertIn("GNU GENERAL PUBLIC LICENSE", (self.ext / "COPYING").read_text())
        self.assertTrue((self.ext / "schemas" / (meta["settings-schema"] + ".gschema.xml")).exists())
        for script in (self.ext / "app").glob("*.js"):
            for name in ("com.rastersoft.ding", "org.gnome.shell.extensions.ding",
                         "metadata::nautilus-icon-position", "metadata::nautilus-drop-position",
                         "gdFramesFilter", "install-ding-integration", "ding@rastersoft.com"):
                self.assertNotIn(name, script.read_text(), script.name)

    def test_stable_labels(self):
        for name in ('settings-about.js', 'extension.js', 'app/preferences.js',
                     'metadata.json', 'NOTICE', 'README.md'):
            content = (self.ext / name).read_text()
            self.assertNotRegex(content, r'(?i)release candidate|test release|private testing', name)
            if name in ('extension.js', 'app/preferences.js', 'NOTICE'):
                self.assertIn('GD Frames ' + self.version_name, content, name)
                self.assertNotIn('GD Frames 0.99', content, name)

    def test_release_identity(self):
        meta = json.loads((self.ext / 'metadata.json').read_text())
        self.assertEqual(meta['uuid'], 'gdframes@metisro.github.io')
        self.assertEqual(meta['name'], 'GD Frames')
        self.assertEqual(meta['url'], 'https://github.com/metisro/GD-Frames')
        self.assertEqual(meta['donations'], {'kofi': 'metisro'})
        self.assertEqual(meta['settings-schema'], 'org.gnome.shell.extensions.gdframes-integrated')
        guide = (self.ext / 'README.md').read_text()
        old = 'gdframes-suite@gdframes.local'
        self.assertLess(guide.index(f'gnome-extensions disable {old}'),
                        guide.index(f'gnome-extensions enable {UUID}'))
        for heading in ['## Install 1.0.0', '## Roll back to 0.99 or 0.95']:
            section = guide.split(heading)[1].split('\n## ')[0]
            self.assertIn(f'gnome-extensions install --force {self.package.name}', section)
        rollback = guide.split('## Roll back to 0.92')[1]
        self.assertLess(rollback.index(f'gnome-extensions disable {UUID}'),
                        rollback.index(f'gnome-extensions enable {old}'))
        self.assertIn(f'gnome-extensions install {self.package.name}', guide)

    def test_reject_legacy_identity(self):
        destination = self.home / 'legacy'
        shutil.copytree(self.ext, destination / 'extension')
        builder = shutil.copy(BASE / 'build.py', destination)
        path = destination / 'extension/metadata.json'
        metadata = json.loads(path.read_text())
        for change in ({'uuid': 'gdframes-suite@gdframes.local'}, {'version': 95},
                       {'version-name': '0.92'}, {'version-name': '0.99'}, {'url': ''}):
            with self.subTest(change=change):
                path.write_text(json.dumps(metadata | change))
                result = subprocess.run([sys.executable, '-B', builder], env=self.env,
                                        capture_output=True, text=True, timeout=25)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('Unexpected integrated extension identity', result.stderr)
                self.assertFalse(list(destination.glob('*.zip')))

    def test_isolated_rebuild(self):
        destination = self.home / "rebuild"
        shutil.copytree(self.root / "extension", destination / "extension")
        builder = shutil.copy(self.root / "build.py", destination)
        self.invoke(sys.executable, "-B", builder)
        with zipfile.ZipFile(destination / self.package.name) as new, zipfile.ZipFile(self.package) as old:
            self.assertEqual(new.namelist(), old.namelist())
            for name in new.namelist():
                self.assertEqual(new.read(name), old.read(name), name)

        self.assertEqual((destination / self.package.name).read_bytes(), self.package.read_bytes())

    def test_source_boundary(self):
        self.assertEqual((BASE / "LICENSE").read_bytes(), (self.ext / "COPYING").read_bytes())
        destination = self.home / "rebuild"
        shutil.copytree(BASE / "extension", destination / "extension")
        builder = shutil.copy(BASE / "build.py", destination)
        output = destination / self.package.name
        output.write_bytes(b"previous build")
        for extra in ("personal.log", "app/unlisted.js", "schemas/gschemas.compiled"):
            with self.subTest(extra=extra):
                path = destination / "extension" / extra
                path.touch()
                result = subprocess.run([sys.executable, "-B", builder], env=self.env,
                                        capture_output=True, text=True, timeout=25)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Unexpected source entry", result.stderr)
                self.assertEqual(output.read_bytes(), b"previous build")
                path.unlink()

    def test_renderer(self):
        self.invoke("glib-compile-schemas", "--strict", self.ext / "schemas")
        (self.home / "report.txt").write_text("disposable target")
        (self.home / "folder").mkdir()
        for i in range(125):
            (self.desktop / f"link-{i}").symlink_to("../folder" if i % 2 else "../report.txt")
        (self.desktop / "broken").symlink_to("../missing")
        (self.desktop / "other.txt").write_text("unselected")
        (self.desktop / ".hidden").touch()
        output = self.invoke("gjs", "-I", self.ext / "app", "-m",
                             BASE / "tests/integrated-desktop.mjs", self.ext / "app")
        self.assertIn("renderer checks passed", output)
        self.assertEqual((self.home / "report.txt").read_text(), "disposable target")
        self.assertEqual(len(list(self.desktop.iterdir())), 128)

    def test_frame_state_and_drops(self):
        self.invoke("glib-compile-schemas", "--strict", self.ext / "schemas")
        config = self.home / "config/gdframes"
        config.mkdir(mode=0o700)
        for name in ("A B", "B", "C", "D"):
            (self.desktop / name).write_text(name)
        before = {p.name: p.stat().st_ino for p in self.desktop.iterdir()}
        alias = (self.desktop / "A B").as_uri().replace("%20B", "%20%42")
        (config / "shortcuts.json").write_text(json.dumps({
            "version": 1, "uris": [alias], "grouped": [alias], "iconOrder": [alias],
            "headerTitle": "Original", "nextId": 7, "collapseExpansion": "hover"}))
        (config / "shortcuts.json").chmod(0o600)
        # Load the actual GTK 4 classes without running Gtk.Application.
        source = (self.ext / "frame.js").read_text().split("\nbindRenderer();")[0]
        self.assertNotIn("application.run(", source)
        (self.ext / "headless.js").write_text(source + "\nexport {ShortcutFrame, FrameWindows};")
        output = self.invoke("gjs", "-m", BASE / "tests/suite-frames.mjs", self.ext)
        self.assertIn("frame checks passed", output)
        saved = json.loads((config / "shortcuts.json").read_text())
        self.assertEqual(saved["version"], 1)
        for key in ("uris", "grouped", "iconOrder"):
            self.assertEqual(saved[key], [alias])
        self.assertEqual(before, {p.name: p.stat().st_ino for p in self.desktop.iterdir()})
        for item in self.desktop.iterdir():
            self.assertEqual(item.read_text(), item.name)

    def test_bridge(self):
        for name in ("one", "two", "other"):
            (self.desktop / name).write_text(name)
        output = self.invoke("gjs", "-I", self.ext / "app", "-m", BASE / "tests/suite-bridge.mjs")
        self.assertIn("bridge checks passed", output)

    def test_wallpaper_drop(self):
        source = (BASE / "tests/wallpaper-drop.mjs").read_text()
        script = self.home / "drops.mjs"
        script.write_text(source)
        self.invoke("gjs", "-I", self.ext / "app", "-m", script)

    def test_shell(self):
        output = self.invoke("gjs", "-m", BASE / "tests/suite-shell.mjs", self.ext)
        self.assertIn("shell checks passed", output)

    def test_process_boundaries(self):
        scripts = {str(f.relative_to(self.ext)): f.read_text() for f in self.ext.rglob('*.js')}
        shell, prefs, desktop, frames = [reachable(scripts, entry) for entry in
                                         ['extension.js', 'prefs.js', 'app/ding.js', 'frame.js']]
        self.assertEqual(shell | prefs | desktop | frames, set(scripts))
        self.assertEqual(desktop, {s for s in scripts if s.startswith('app/')})
        for name in shell:
            self.assertNotRegex(scripts[name], r'gi://(Gtk|Gdk\b|Adw)')
        for name in prefs | frames | desktop:
            self.assertNotRegex(scripts[name], r'gi://(St\b|Shell|Meta|Clutter)')
        for name in ['app/ding.js', 'frame.js']:
            self.assertTrue(scripts[name].startswith('#!@GJS@ -m\n'))
        self.assertNotIn('app/createThumbnail.js', scripts)
        self.assertNotIn('shell_parse_argv', scripts['app/desktopIconsUtil.js'])
        self.assertIn('trySpawn(null, [execLine])', scripts['app/fileItemMenu.js'])
        self.assertNotIn("['nautilus', '--version']", scripts['app/desktopManager.js'])

    def test_disclosure_and_credits(self):
        metadata = json.loads((self.ext / 'metadata.json').read_text())
        self.assertEqual(metadata['shell-version'], ['50'])
        for word in ('Clipboard', 'Cut', 'Copy', 'Paste', 'formats', 'Files'):
            self.assertIn(word, metadata['description'])
        notice = (self.ext / 'NOTICE').read_text()
        for word in ('GPL-3.0-only', '2026-12-14', 'Sergio Costas', 'Carlos Soriano',
                     'Sundeep Mediratta', 'Marco Trevisan', '50.26.04.8ubuntu',
                     'Permission is hereby granted'):
            self.assertIn(word, notice)
        self.assertEqual(sha256((self.ext / 'COPYING').read_bytes()).hexdigest(),
                         '3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986')
        source = (self.ext / 'extension.js').read_text()
        self.assertEqual(source.count('St.Clipboard.get_default()'), 1)
        self.assertIn('St.Clipboard.get_default().set_content(', source)
        self.assertIn(self.version_name, (self.ext / 'README.md').read_text())

    def test_module_boot(self):
        self.env['GDF_DESKTOP_KEY'] = 'test'
        self.invoke('gjs', '-m', BASE / 'tests/release-boot.mjs', self.ext / 'app',
                    ':1.23', '[{"primaryMonitor":0}]')

    def test_clipboard(self):
        self.invoke('gjs', '-I', self.ext / 'app', '-m', BASE / 'tests/release-clipboard.mjs')

    def test_thumbnails(self):
        self.invoke('gjs', '-I', self.ext / 'app', '-m', BASE / 'tests/release-thumbnails.mjs')

    def test_frame_thumbnails(self):
        source = (self.ext / 'frame.js').read_text().split('\nbindRenderer();')[0]
        self.assertNotIn('application.run(', source)
        (self.ext / 'tiles.js').write_text(source + '\nexport {ShortcutFrame};')
        self.invoke('gjs', '-m', BASE / 'tests/frame-thumbnails.mjs', self.ext)

    def test_layout_labels(self):
        source = (self.ext / 'frame.js').read_text()
        self.assertIn("tabsAtBottom ? 'Move tabs to top' : 'Move tabs to bottom'", source)
        self.assertIn("tabPosition: tabsAtBottom ? 'top' : 'bottom'", source)
        self.assertIn("'Appearance…', 'frame-options.group-appearance'", source)

    def test_presentation(self):
        source = (self.ext / 'frame.js').read_text().split('\nbindRenderer();')[0]
        self.assertNotIn('application.run(', source)
        (self.ext / 'ui.js').write_text(source + '\nexport {ShortcutFrame, FrameWindows};')
        self.invoke('gjs', '-m', BASE / 'tests/presentation.mjs', self.ext)

    def test_wallpaper_create(self):
        self.invoke('gjs', '-I', self.ext / 'app', '-m',
                    BASE / 'tests/empty-frame.mjs', 'menu')

    def test_empty_frame(self):
        source = (self.ext / 'frame.js').read_text().split('\nbindRenderer();')[0]
        self.assertNotIn('application.run(', source)
        (self.ext / 'ui.js').write_text(source + '\nexport {FrameWindows};')
        self.invoke('gjs', '-m', BASE / 'tests/empty-frame.mjs', self.ext)

    def test_grouped_template_names(self):
        for name in ('Note.txt', 'Note.csv'):
            (self.home / name).write_text(name)
        self.invoke('gjs', '-I', self.ext / 'app', '-m',
                    BASE / 'tests/template-names.mjs')

    def test_cache(self):
        self.invoke('gjs', '-m', BASE / 'tests/performance.mjs', self.ext, 'cache')

    def test_scale(self):
        source = (self.ext / 'frame.js').read_text().split('\nbindRenderer();')[0]
        self.assertNotIn('application.run(', source)
        (self.ext / 'scale.js').write_text(source + '\nexport {ShortcutFrame, FrameWindows};')
        for mode in ('desktop', 'frames'):
            output = self.invoke('gjs', '-I', self.ext / 'app', '-m',
                              BASE / 'tests/performance.mjs', self.ext, mode)
            print('\n'.join(line for line in output.splitlines() if line.endswith(' ms')))

    def storage_case(self, case):
        script = self.ext / 'storage-test.mjs'
        source = (BASE / 'tests/storage.mjs').read_text()
        script.write_text(source)
        self.invoke('gjs', '-m', script, case)

    def test_restore_collision(self):
        storage = self.home / 'data/gdframes/files'
        storage.parent.mkdir(parents=True, mode=0o700)
        storage.mkdir(mode=0o700)
        (storage / 'sample').write_text('copy')
        original = self.home / 'config/sample'
        original.write_text('original')
        self.storage_case('restore')
        self.assertEqual(original.read_text(), 'original')
        self.assertEqual((self.home / 'config/sample (2)').read_text(), 'copy')

    def test_invalid_state_preserved(self):
        config = self.home / 'config/gdframes'
        config.mkdir(mode=0o700)
        path = config / 'shortcuts.json'
        path.write_text('{')
        path.chmod(0o600)
        self.storage_case('refuse')
        self.assertEqual(path.read_text(), '{')
        path.rename(config / 'copy')
        path.symlink_to(config / 'copy')
        self.storage_case('refuse')
        self.assertTrue(path.is_symlink())

    def test_tab_lifetime(self):
        source = (self.ext / 'frame.js').read_text().split('\nbindRenderer();')[0]
        self.assertNotIn('application.run(', source)
        (self.ext / 'audit.js').write_text(source + '\nexport {ShortcutFrame};')
        self.invoke('gjs', '-m', BASE / 'tests/lifetime.mjs', self.ext)

    def test_menu_lifetime(self):
        self.invoke('gjs', '-I', self.ext / 'app', '-m',
                    BASE / 'tests/lifetime.mjs', 'menu')

    def appearance_case(self, mode):
        source = (self.ext / 'frame.js').read_text().split('\nbindRenderer();')[0]
        self.assertNotIn('application.run(', source)
        (self.ext / 'probe.js').write_text(source + '\nexport {ShortcutFrame, FrameWindows};')
        self.invoke('gjs', '-m', BASE / 'tests/appearance.mjs', self.ext, mode)

    def test_menu_reuse(self):
        self.appearance_case('menus')

    def test_appearance_reuse(self):
        self.appearance_case('panel')

    def test_menu_and_appearance(self):
        self.appearance_case('combined')

    def test_tab_reuse(self):
        source = (self.ext / 'frame.js').read_text().split('\nbindRenderer();')[0]
        self.assertNotIn('application.run(', source)
        (self.ext / 'memory.js').write_text(source + '\nexport {ShortcutFrame};')
        self.invoke('gjs', '-m', BASE / 'tests/tile-reuse.mjs', self.ext)


if __name__ == "__main__":
    unittest.main()
