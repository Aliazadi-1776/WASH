#!/usr/bin/env python3
"""Optional local Ubuntu x86_64 libsecret CLI; no system installation or privileges."""
from pathlib import Path
import hashlib
import platform
import subprocess
import urllib.request

root = Path(__file__).resolve().parent.parent
if platform.system() != 'Linux' or platform.machine() != 'x86_64':
    raise SystemExit('Install your distribution libsecret-tools package; this bootstrap targets Ubuntu x86_64.')
name = 'libsecret-tools_0.21.7-2build1_amd64.deb'
digest = 'cd3de472a62ff3242abb12b08cf65a91eb5ce322ac4ad7545cc861e2640c68a93331799d89324a8ee6a243d008db1d1b9b668ef3726cddc9ef5903729a075c89'
path = root / 'tools' / name
path.parent.mkdir(exist_ok=True)
if not path.exists():
    with urllib.request.urlopen('https://archive.ubuntu.com/ubuntu/pool/universe/libs/libsecret/' + name, timeout=30) as response:
        data = response.read(1_000_001)
    if hashlib.sha512(data).hexdigest() != digest:
        raise SystemExit('Unexpected package checksum; nothing extracted.')
    path.write_bytes(data)
if hashlib.sha512(path.read_bytes()).hexdigest() != digest:
    raise SystemExit('Package checksum mismatch; nothing extracted.')
destination = root / 'tools/secret-tool'
subprocess.run(['dpkg-deb', '-x', str(path), str(destination)], check=True)
print('Prepared local secret-tool. Requires system libsecret and an unlocked desktop Secret Service.')
