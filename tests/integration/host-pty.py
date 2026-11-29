"""Exercise the real CLI in a host PTY and compare its terminal attributes."""
import errno
import fcntl
import json
import os
import pty
import select
import signal
import struct
import subprocess
import sys
import termios
import time
from pathlib import Path

root, config = Path(sys.argv[1]), sys.argv[2]
mode = sys.argv[3]
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 30, 100, 0, 0))
before = termios.tcgetattr(slave)
env = {**os.environ, 'TERM': 'xterm-256color'}
env['WASH_CONFIG_DIR'] = str(Path(config).parent / 'private-wash-config')
if mode == 'clipboard':
    runtime = Path(config).parent / 'no-desktop-runtime'
    runtime.mkdir(mode=0o700, exist_ok=True)
    for name in ['DISPLAY', 'WAYLAND_DISPLAY', 'DBUS_SESSION_BUS_ADDRESS']:
        env.pop(name, None)
    env['XDG_RUNTIME_DIR'] = str(runtime)
    env['WASH_CONFIG_DIR'] = str(runtime / 'wash')
if mode == 'exception':
    wrapper = Path(config).parent / 'failure.mjs'
    wrapper.write_text(f"import {json.dumps((root / 'packages/tui/dist/main.js').as_uri())};\nsetTimeout(() => {{ throw new Error('WASH_TEST_HOST_FAILURE'); }}, 500);\n")
    command = [os.environ.get('WASH_NODE', str(root / 'tools/node/bin/node')), '--experimental-ffi', str(wrapper), '-F', config, 'wash-test']
else:
    command = [str(root / 'bin/wash'), '-F', config, 'wash-test']
    if mode in ('welcome', 'clipboard'):
        command.pop()
child = subprocess.Popen(command, cwd=root, env=env, stdin=slave, stdout=slave, stderr=slave, start_new_session=True)
output = bytearray()

def drain(timeout=0.05):
    if select.select([master], [], [], timeout)[0]:
        try:
            data = os.read(master, 65536)
            output.extend(data)
            if len(output) > 2 * 1024 * 1024:
                raise AssertionError('Unexpectedly large host terminal output')
        except OSError as error:
            if error.errno != errno.EIO:
                raise

def wait_for(needle, timeout=8, start=0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        drain()
        if needle in output[start:]:
            return
        if child.poll() is not None:
            break
    raise AssertionError(f'Host terminal never showed {needle!r}; exit={child.poll()} output={bytes(output[-1000:])!r}')

try:
    if mode in ('welcome', 'clipboard'):
        wait_for(b'Connect to a server')
        if mode == 'clipboard':
            os.write(master, b'\0')
            time.sleep(0.06)
            os.write(master, b'v')
            wait_for(b'Clipboard access')
            os.write(master, b'a')
            wait_for(b'\x1b]52;c;?\x07')
            os.write(master, b'\x1b]52;c;d2FzaC10ZXN0\x07')
            wait_for(b'wash-test')
            os.write(master, b'\r')
        else:
            os.write(master, b'wash-test\r')
    wait_for(b'WASH_TEST>')
    assert not (termios.tcgetattr(slave)[3] & termios.ICANON), 'TUI did not enable raw input'
    if mode == 'keyboard':
        start = len(output)
        os.write(master, b'\0')
        time.sleep(0.06)
        os.write(master, b't')
        wait_for(b'Connect to a server', start=start)
        start = len(output)
        os.write(master, b'wash-test\r')
        wait_for(b'WASH_TEST>', start=start)
        os.write(master, b"printf '__SECOND_%s__\\n' tab\r")
        wait_for(b'__SECOND_tab__')
        os.write(master, b'\0')
        time.sleep(0.06)
        os.write(master, b'1')
        time.sleep(0.06)
        os.write(master, b"printf '__FIRST_%s__\\n' restored\r")
        wait_for(b'__FIRST_restored__')
    if mode in ('normal', 'welcome', 'clipboard', 'keyboard'):
        os.write(master, b"printf '__HOST_%s__\\n' live\r")
        wait_for(b'__HOST_live__')
        os.write(master, b'\0')
        time.sleep(0.06)
        os.write(master, b'q')
    elif mode == 'signal':
        child.send_signal(signal.SIGTERM)
    deadline = time.monotonic() + 8
    while child.poll() is None and time.monotonic() < deadline:
        drain()
    assert child.poll() is not None, 'TUI did not exit'
    for _ in range(4):
        drain(0.01)
    assert child.returncode == (1 if mode == 'exception' else 0), f'Unexpected exit {child.returncode}'
    assert termios.tcgetattr(slave) == before, 'Host terminal attributes were not restored'
    assert b'\x1b[?1049l' in output, 'Host alternate screen was not restored'
    if mode == 'exception':
        assert b'WASH_TEST_HOST_FAILURE' in output
    print(json.dumps({'mode': mode, 'exit': child.returncode, 'raw_input': True, 'termios_restored': True, 'alternate_screen_restored': True}))
finally:
    if child.poll() is None:
        child.kill()
        child.wait()
    os.close(master)
    os.close(slave)
