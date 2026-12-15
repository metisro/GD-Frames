"""Optional standalone GTK measurement. Never start the desktop or frame services."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def prepare(work):
    target = work / 'extension'
    shutil.copytree(ROOT / 'extension', target)
    source, marker, _ = (target / 'frame.js').read_text().partition('\nbindRenderer();')
    if not marker or 'application.run(' in source:
        raise ValueError('Cannot isolate the frame classes')
    (target / 'probe.js').write_text(source + '\nexport {ShortcutFrame, FrameWindows};\n')
    shutil.copy(ROOT / 'tests/measure.mjs', target)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', nargs='?', choices=['menus', 'panel', 'combined', 'all'], default='all')
    mode = parser.parse_args().mode
    if not os.environ.get('WAYLAND_DISPLAY'):
        parser.error('Run in a Wayland terminal')
    for case in (['menus', 'panel', 'combined'] if mode == 'all' else [mode]):
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            prepare(work)
            env = dict(os.environ, GDK_BACKEND='wayland', GSETTINGS_BACKEND='memory',
                       XDG_CONFIG_HOME=str(work / 'config'), XDG_CACHE_HOME=str(work / 'cache'))
            subprocess.run(['gjs', '-m', 'measure.mjs', case], cwd=work / 'extension',
                           env=env, check=True, timeout=180)
