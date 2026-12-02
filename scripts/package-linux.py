#!/usr/bin/env python3
"""Build real DEB, RPM and type-2 AppImage packages from the tested payload."""
import argparse
import hashlib
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
VERSION = json.loads((ROOT / 'package.json').read_text())['version']
OUT = ROOT / 'deliverables'
STAGE = OUT / f'WASH-v{VERSION}-linux-x64'
WORK = OUT / 'native-linux'
GLIBC = None


def glibc_minimum():
    binaries = [STAGE / 'lib/wash-engine', STAGE / 'lib/wash-window', STAGE / 'tools/node/bin/node',
                STAGE / 'node_modules/@opentui/core-linux-x64/libopentui.so']
    versions = []
    for binary in binaries:
        output = subprocess.check_output(['readelf', '--version-info', str(binary)], text=True)
        versions += [tuple(map(int, v.split('.'))) for v in re.findall(r'GLIBC_(\d+(?:\.\d+)+)', output)]
    if not versions:
        raise RuntimeError('Could not determine native glibc requirements.')
    return '.'.join(map(str, max(versions)))


def run(*args, **kwargs):
    subprocess.run([str(a) for a in args], check=True, **kwargs)


def put(path, text, mode=0o644):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    path.chmod(mode)


def payload(destination):
    shutil.copytree(STAGE, destination / 'usr/lib/wash')
    for entry in ('wash-ssh', 'wash-app'):
        put(destination / f'usr/bin/{entry}', f'''#!/bin/sh
set -eu
wash_lib=$(CDPATH= cd -- "$(dirname -- "$0")/../lib/wash" && pwd)
exec "$wash_lib/bin/{entry}" "$@"
''', 0o755)
    for size in (32, 48, 64, 128, 256, 512):
        path = destination / f'usr/share/icons/hicolor/{size}x{size}/apps/wash-ssh.png'
        path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / f'assets/wash-{size}.png', path)
    icon = destination / 'usr/share/icons/hicolor/scalable/apps/wash-ssh.svg'
    icon.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(ROOT / 'assets/wash.svg', icon)
    desktop = destination / 'usr/share/applications/io.github.aliazadi1776.Wash.desktop'
    desktop.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(ROOT / 'packaging/linux/wash.desktop', desktop)
    run('desktop-file-validate', desktop)


def deb():
    directory = WORK / 'deb'
    payload(directory)
    put(directory / 'usr/lib/wash/installation.json', json.dumps({'kind': 'deb'}))
    size = sum(p.stat().st_size for p in directory.rglob('*') if p.is_file()) // 1024
    put(directory / 'DEBIAN/control', f'''Package: wash-ssh
Version: {VERSION}
Section: net
Priority: optional
Architecture: amd64
Maintainer: Aliazadi-1776 <141607541+Aliazadi-1776@users.noreply.github.com>
Installed-Size: {size}
Depends: libc6 (>= {GLIBC}), libstdc++6 (>= 13), libgcc-s1, libatomic1, openssh-client, libgtk-4-1 (>= 4.6), libvte-2.91-gtk4-0 (>= 0.76)
Recommends: libsecret-tools
Homepage: https://github.com/Aliazadi-1776/WASH
Description: Terminal-native SSH workspace with tabs and split panes
 WASH bundles its Node runtime and Rust PTY engine. System OpenSSH owns
 authentication and host-key checks. User profiles survive package removal.
''')
    for script in ('postinst', 'postrm'):
        put(directory / f'DEBIAN/{script}', '''#!/bin/sh
set -e
if command -v update-desktop-database >/dev/null 2>&1; then update-desktop-database -q /usr/share/applications || true; fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true; fi
exit 0
''', 0o755)
    run('dpkg-deb', '--root-owner-group', '-Zxz', '--build', directory, OUT / f'wash-ssh_{VERSION}_amd64.deb')


def rpm():
    directory = WORK / 'rpm-payload'
    payload(directory)
    put(directory / 'usr/lib/wash/installation.json', json.dumps({'kind': 'rpm'}))
    top = WORK / 'rpmbuild'
    for name in ('BUILD', 'BUILDROOT', 'RPMS', 'SOURCES', 'SPECS', 'SRPMS'):
        (top / name).mkdir(parents=True, exist_ok=True)
    spec = top / 'SPECS/wash-ssh.spec'
    put(spec, f'''%global debug_package %{{nil}}
%global _build_id_links none
%global __os_install_post %{{nil}}
Name: wash-ssh
Version: {VERSION}
Release: 1
Summary: Terminal-native SSH workspace with tabs and split panes
License: LicenseRef-Proprietary
URL: https://github.com/Aliazadi-1776/WASH
BuildArch: x86_64
AutoReqProv: no
Requires: glibc >= {GLIBC}, libstdc++ >= 13, libgcc, libatomic, openssh-clients, /bin/sh, gtk4 >= 4.6, vte291-gtk4 >= 0.76
Recommends: libsecret
%description
WASH bundles its Node runtime and Rust PTY engine. System OpenSSH owns
authentication and host-key checks. User profiles survive package removal.
%prep
%build
%install
mkdir -p "%{{buildroot}}"
cp -a "{directory}/." "%{{buildroot}}/"
%files
%defattr(-,root,root,-)
/usr/bin/wash-ssh
/usr/bin/wash-app
/usr/lib/wash
/usr/share/applications/io.github.aliazadi1776.Wash.desktop
/usr/share/icons/hicolor/*/apps/wash-ssh.*
%post
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q /usr/share/applications || :
%postun
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q /usr/share/applications || :
''')
    run('rpmbuild', '-bb', '--define', f'_topdir {top}', spec)
    shutil.copyfile(top / f'RPMS/x86_64/wash-ssh-{VERSION}-1.x86_64.rpm', OUT / f'wash-ssh-{VERSION}-1.x86_64.rpm')


def tool(name, spec):
    path = ROOT / 'tools/appimage' / name
    if not path.exists() or hashlib.sha256(path.read_bytes()).hexdigest() != spec['sha256']:
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_suffix('.download')
        with urllib.request.urlopen(spec['url'], timeout=60) as response, temporary.open('wb') as destination:
            shutil.copyfileobj(response, destination)
        if hashlib.sha256(temporary.read_bytes()).hexdigest() != spec['sha256']:
            temporary.unlink()
            raise RuntimeError(f'{name} checksum mismatch; refusing to execute it. Refresh the official tool pin explicitly.')
        temporary.replace(path)
    path.chmod(0o755)
    return path


def appimage():
    directory = WORK / 'WASH.AppDir'
    payload(directory)
    shutil.copyfile(ROOT / 'packaging/linux/AppRun', directory / 'AppRun')
    (directory / 'AppRun').chmod(0o755)
    shutil.copyfile(ROOT / 'packaging/linux/wash.desktop', directory / 'io.github.aliazadi1776.Wash.desktop')
    shutil.copyfile(ROOT / 'assets/wash-256.png', directory / 'wash-ssh.png')
    (directory / '.DirIcon').symlink_to('wash-ssh.png')
    pins = json.loads((ROOT / 'packaging/linux/appimage-tools.json').read_text())
    builder = tool('appimagetool.AppImage', pins['appimagetool'])
    runtime = tool('runtime-x86_64', pins['runtime'])
    env = {**os.environ, 'ARCH': 'x86_64', 'APPIMAGE_EXTRACT_AND_RUN': '1'}
    run(builder, '--runtime-file', runtime, directory, OUT / f'WASH-v{VERSION}-linux-x86_64.AppImage', env=env)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--formats', nargs='+', choices=['deb', 'rpm', 'appimage'], default=['deb', 'rpm', 'appimage'])
    options = parser.parse_args()
    if not (STAGE / 'package.json').is_file():
        raise SystemExit('Build the portable package first: npm run build:release && npm run package')
    if WORK.exists():
        shutil.rmtree(WORK)
    WORK.mkdir(parents=True)
    GLIBC = glibc_minimum()
    print(f'Native glibc dependency: >= {GLIBC}', flush=True)
    builders = {'deb': deb, 'rpm': rpm, 'appimage': appimage}
    for name in options.formats:
        builders[name]()
