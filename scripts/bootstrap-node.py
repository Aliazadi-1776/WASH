#!/usr/bin/env python3
"""Install a checksum-verified, project-local Node runtime; no system changes."""
import hashlib
import io
import platform
import tarfile
import urllib.request
from pathlib import Path

VERSION = '26.13.1'
root = Path(__file__).resolve().parent.parent
system = {'Linux': 'linux', 'Darwin': 'darwin'}.get(platform.system())
arch = {'x86_64': 'x64', 'aarch64': 'arm64', 'arm64': 'arm64'}.get(platform.machine())
if not system or not arch:
    raise SystemExit('Automatic runtime bootstrap supports Linux/macOS x64/arm64. Install Node >=26.4 manually on this platform.')
name = f'node-v{VERSION}-{system}-{arch}'
archive = name + '.tar.xz'
base = f'https://nodejs.org/dist/v{VERSION}/'
checksums = urllib.request.urlopen(base + 'SHASUMS256.txt', timeout=30).read().decode()
expected = next(line.split()[0] for line in checksums.splitlines() if line.endswith('  ' + archive))
data = urllib.request.urlopen(base + archive, timeout=120).read()
if hashlib.sha256(data).hexdigest() != expected:
    raise SystemExit('Node checksum mismatch; nothing installed.')
tools = root / 'tools'
tools.mkdir(exist_ok=True)
with tarfile.open(fileobj=io.BytesIO(data), mode='r:xz') as bundle:
    bundle.extractall(tools, filter='data')
link = tools / 'node'
if link.is_symlink():
    link.unlink()
elif link.exists():
    raise SystemExit(f'Refusing to replace existing {link}')
link.symlink_to(name, target_is_directory=True)
print(f'Installed Node {VERSION}: {link / "bin/node"}')
