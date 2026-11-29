#!/bin/sh
# Ubuntu development fixture only. Download/extract; never install a service.
set -eu
wash_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
mkdir -p "$wash_root/tools/test-tools"
cd "$wash_root/tools/test-tools"
apt-get download htop neovim neovim-runtime openssh-server libluajit-5.1-2 libluajit-5.1-common libtree-sitter0.26 libvterm0 lua-luv lua-lpeg libunibilium4
for wash_deb in ./*.deb; do dpkg-deb -x "$wash_deb" root; done
# A separate loopback password-authentication peer; never a runtime dependency.
python3 -m venv --system-site-packages "$wash_root/tools/password-tests"
"$wash_root/tools/password-tests/bin/python" -m pip install --disable-pip-version-check --no-cache-dir -r "$wash_root/tests/requirements.txt"
