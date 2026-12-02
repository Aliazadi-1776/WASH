#!/usr/bin/env python3
"""Opt-in identity/lifetime smoke test on a real Wayland desktop, no SSH data."""
import argparse
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[2]
APP_ID = 'io.github.aliazadi1776.Wash'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--host', choices=['ptyxis', 'kitty', 'foot'], default='ptyxis')
    options = parser.parse_args()
    if not os.environ.get('WAYLAND_DISPLAY'):
        raise SystemExit('Run on a real Wayland desktop with the selected host installed.')
    if not shutil.which(options.host):
        raise SystemExit(f'{options.host} is not installed.')
    with tempfile.TemporaryDirectory(prefix='wash desktop identity ') as temporary:
        directory = Path(temporary)
        (directory / 'bin').mkdir()
        shutil.copy2(ROOT / 'bin/wash-app', directory / 'bin/wash-app')
        child = directory / 'diagnostic.py'
        child.write_text('''import json, os, time
from pathlib import Path
directory = Path(__file__).parent
assert os.isatty(0) and os.isatty(1), 'No real host PTY'
size = os.get_terminal_size()
assert size.columns > 0 and size.lines > 0
print('WASH desktop identity check', flush=True)
(directory / 'ready').write_text(json.dumps({'columns': size.columns, 'rows': size.lines}))
deadline = time.monotonic() + 20
while not (directory / 'release').exists():
    if time.monotonic() > deadline:
        raise SystemExit('Parent did not release the diagnostic')
    time.sleep(0.05)
''')
        entry = directory / 'bin/wash-ssh'
        entry.write_text(f'#!/bin/sh\nexec {shlex.quote(sys.executable)} {shlex.quote(str(child))}\n')
        entry.chmod(0o755)
        log = directory / 'wayland.log'
        with log.open('w') as output:
            process = subprocess.Popen([str(directory / 'bin/wash-app')], cwd=directory,
                                       stdout=subprocess.DEVNULL, stderr=output,
                                       env={**os.environ, 'WAYLAND_DEBUG': 'client',
                                            'WASH_TERMINAL': options.host})
            try:
                deadline = time.monotonic() + 12
                while not ((directory / 'ready').exists() and f'set_app_id("{APP_ID}")' in log.read_text()):
                    if process.poll() is not None:
                        raise RuntimeError(f'Host exited before opening the diagnostic: {process.returncode}\n{log.read_text()[-4000:]}')
                    if time.monotonic() > deadline:
                        raise RuntimeError('Host did not start a PTY with the WASH Wayland app id within 12 seconds')
                    time.sleep(0.05)
                time.sleep(0.25)
                assert process.poll() is None, 'Host detached before the child exited (unsafe for AppImage mounts)'
                size = json.loads((directory / 'ready').read_text())
                (directory / 'release').touch()
                assert process.wait(timeout=8) == 0, 'Host failed to close normally'
                print(f'PASS: {options.host}: Wayland app id {APP_ID}, real PTY {size["columns"]}x{size["rows"]}, foreground lifetime and clean exit')
            finally:
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=3)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait()


if __name__ == '__main__':
    main()
