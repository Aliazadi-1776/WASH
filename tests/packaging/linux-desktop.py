#!/usr/bin/env python3
"""Run on a disposable X11/Wayland display: real WASH window, no terminal app."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

SOURCE = Path(__file__).resolve().parents[2]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=SOURCE)
    parser.add_argument('--capture', type=Path)
    parser.add_argument('--entry', type=Path, help='Actual AppImage to exercise instead of the bundle launcher')
    options = parser.parse_args()
    if os.environ.get('WASH_TEST_DESKTOP') != '1':
        raise SystemExit('Use WASH_TEST_DESKTOP=1 on a disposable display; this test exercises its clipboard.')
    with tempfile.TemporaryDirectory(prefix='wash native desktop ') as temporary:
        directory = Path(temporary)
        report = directory / 'report.json'
        env = {**os.environ, 'GSK_RENDERER': 'cairo', 'GDK_SCALE': '1', 'GDK_DPI_SCALE': '1'}
        if os.environ.get('WAYLAND_DISPLAY') and env.get('GDK_BACKEND') != 'x11':
            env['WAYLAND_DEBUG'] = 'client'
        if options.capture:
            options.capture.parent.mkdir(parents=True, exist_ok=True)
            env['WASH_DESKTOP_CAPTURE'] = str(options.capture.resolve())
        log = directory / 'window.log'
        with log.open('w') as stderr:
            command = [str(options.entry.resolve()), '--app'] if options.entry else [str(options.root.resolve() / 'bin/wash-app')]
            process = subprocess.Popen([*command, '--desktop-check', str(report)],
                                       env=env, stdout=subprocess.DEVNULL, stderr=stderr)
            try:
                process.wait(timeout=40)
            finally:
                if process.poll() is None:
                    process.terminate()
                    process.wait(timeout=5)
        if not report.exists():
            raise RuntimeError(f'Native window did not produce its report: {log.read_text()[-4000:]}')
        data = json.loads(report.read_text())
        if not data.get('passed'):
            raise RuntimeError(json.dumps(data, ensure_ascii=False))
        assert data['host'] == 'wash-window', data
        if not options.entry: assert data['pid'] == process.pid, data
        assert data['appId'] == 'io.github.aliazadi1776.Wash', data
        assert data['appName'] == data['title'] == 'WASH', data
        assert all(data[key] for key in ['realPty', 'resize', 'keyboardHelp', 'clipboardPaste', 'clipboardCopy', 'normalExit']), data
        assert data['columns'] >= 80 and data['rows'] >= 20, data
        if env.get('WAYLAND_DEBUG') == 'client':
            ids = re.findall(r'set_app_id\("([^"]+)"\)', log.read_text())
            assert ids and all(value == data['appId'] for value in ids), ids
        print('PASS: native WASH window/process/app identity, actual OpenTUI/PTTY, resize, keyboard help, clipboard copy/paste and close')


if __name__ == '__main__':
    main()
