#!/bin/sh
# Disposable compositor: exercise a real Wayland window without a user's desktop.
set -eu
wash_runtime=$(mktemp -d)
wash_compositor=
cleanup() {
  if [ -n "$wash_compositor" ]; then
    kill "$wash_compositor" 2>/dev/null || :
    wait "$wash_compositor" 2>/dev/null || :
  fi
  rm -rf -- "$wash_runtime"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
chmod 700 "$wash_runtime"
export XDG_RUNTIME_DIR="$wash_runtime" WAYLAND_DISPLAY=wayland-wash-ci
# The X11 backend provides a real wl_seat. Weston's headless backend has none,
# which correctly makes older supported foot versions refuse keyboardless windows.
weston --backend=x11-backend.so --width=1280 --height=900 --use-pixman --socket="$WAYLAND_DISPLAY" --idle-time=0 --log="$wash_runtime/weston.log" >/dev/null 2>&1 &
wash_compositor=$!
wash_attempt=0
until [ -S "$wash_runtime/$WAYLAND_DISPLAY" ]; do
  wash_attempt=$((wash_attempt + 1))
  if [ "$wash_attempt" -ge 100 ] || ! kill -0 "$wash_compositor" 2>/dev/null; then
    cat "$wash_runtime/weston.log" >&2
    exit 1
  fi
  sleep 0.1
done
WASH_TEST_DESKTOP=1 GSK_RENDERER=cairo python3 tests/packaging/linux-desktop.py --capture test-results/wash-native-window-wayland.png
