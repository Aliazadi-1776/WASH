#!/bin/bash
# Disposable container only. Never installs a package on the developer's host.
set -euo pipefail
if [ "$WASH_FORMAT" = deb ]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y "/work/deliverables/wash-ssh_${WASH_VERSION}_amd64.deb" xvfb xauth dbus-daemon python3 fonts-dejavu-core
else
  dnf -y install "/work/deliverables/wash-ssh-${WASH_VERSION}-1.x86_64.rpm" xorg-x11-server-Xvfb xorg-x11-xauth dbus-daemon python3 dejavu-sans-mono-fonts
fi
test "$(wash-ssh --version)" = "WASH $WASH_VERSION"
test "$(wash-app --version)" = "WASH $WASH_VERSION"
test -f /usr/share/applications/io.github.aliazadi1776.Wash.desktop
grep -qx 'Terminal=false' /usr/share/applications/io.github.aliazadi1776.Wash.desktop
grep -qx 'Exec=wash-app' /usr/share/applications/io.github.aliazadi1776.Wash.desktop
grep -qx 'StartupWMClass=io.github.aliazadi1776.Wash' /usr/share/applications/io.github.aliazadi1776.Wash.desktop
test -f /usr/share/icons/hicolor/scalable/apps/wash-ssh.svg
WASH_NODE=/usr/lib/wash/tools/node/bin/node /work/target/debug/examples/host-smoke /usr/lib/wash
WASH_TEST_DESKTOP=1 GDK_BACKEND=x11 GSK_RENDERER=cairo xvfb-run -a -s "-screen 0 1280x900x24" dbus-run-session -- python3 /work/tests/packaging/linux-desktop.py --root /usr/lib/wash
mkdir -p "$HOME/.config/wash"
printf 'preserve profile data\n' > "$HOME/.config/wash/installer-sentinel"
printf 'keep user-created files\n' > /usr/lib/wash/user-note.txt
if [ "$WASH_FORMAT" = deb ]; then
  apt-get remove --purge -y wash-ssh
else
  dnf -y remove wash-ssh
fi
test ! -e /usr/bin/wash-ssh
test ! -e /usr/bin/wash-app
test ! -e /usr/lib/wash/tools/node/bin/node
test ! -e /usr/share/applications/io.github.aliazadi1776.Wash.desktop
grep -q 'preserve profile data' "$HOME/.config/wash/installer-sentinel"
grep -q 'keep user-created files' /usr/lib/wash/user-note.txt
printf 'PASS: %s installation, native PTY, icon and removal preserve user data\n' "$WASH_FORMAT"
