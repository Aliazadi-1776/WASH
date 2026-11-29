# Milestone 1 — usability correction and independent tabs

Implemented after reading the revised complete product specification. The earlier M0 interface was insufficient as a usable workspace: clipboard actions were not wired to the desktop, middle-click had no paste action, and basic controls were hidden behind a leader.

The revised UI has a labeled connection form with normal Tab/Enter navigation, visible Connect/New tab/Copy/Paste/Reconnect/Help/Quit actions, terminal context menus, copy-on-selection, native desktop CLIPBOARD/PRIMARY integration, middle-click paste and conventional clipboard shortcuts. Shell Ctrl+C/D/Z/W remain unchanged. Blank port respects SSH config instead of overriding alias ports with 22.

Tabs each own a native terminal, bridge and independent SSH process. Mouse/Alt+number selection, rename, ×/middle-click close, reconnect and background output are implemented. Closing during SSH startup is covered and does not orphan a process. Closing the last tab returns to a new connection form.

Validation: the complete `scripts/test.sh` gate passed Rust formatting/clippy, 6 Rust tests, strict TypeScript compilation, 7 TypeScript/native/layout tests and 28 integration tests. Native desktop clipboard text was round-tripped and restored; UI tests exercised real selection, input and mouse events; four SSH tabs preserved different shell variables, and closing/exiting one left the others usable. A test caught menu click/selection ordering; actions now fire on mouse release and rename selects its initial text correctly.

Evidence: `test-results/m1-checks.log`. Next gate: split panes, nested layouts, 2×2 grid, pane focus and resizing. Profiles and SFTP are still outstanding and are not represented by inactive controls.
