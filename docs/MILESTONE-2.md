# Milestone 2 — real split workspace

Version 0.3.0. Read together with MILESTONE-1.md for the clipboard and usability correction requested by the user.

Implemented: independent tabs, vertical/horizontal nested split trees, a 2×2 grid preset, focus with mouse or Alt+Arrow, draggable dividers, pane close controls, middle-click tab close, terminal middle-click paste, right-click menus and visible toolbar actions. Split defaults to another independent SSH session for the current server. Change this pane server opens the connection form without affecting other panes. The workspace retains its split tree and terminal state when switching tabs.

Every pane owns its own native OpenTUI terminal and Rust/OpenSSH PTY. Layout changes propagate actual terminal dimensions. Nested split removal collapses only that branch. A pane that is too small displays an enlargement hint. Limits are four panes per tab and sixteen total panes. Remote output never becomes UI markup.

The full gate passed: Rust formatting/clippy/build, 6 Rust tests, strict TypeScript, 7 native/protocol/layout unit tests and 31 actual integration tests (44 total; zero skipped). New tests cover four SSH panes, remote stty dimensions, Alt+Arrow and mouse focus, dragging a divider, closing one pane, Vim editing in a split, retained split state across tabs, selection starting in an unfocused pane and middle-click paste without closing a pane. The M0 terminal/host-PTY restoration tests remain green.

Evidence: test-results/m2-checks.log. The three targeted workspace tests plus tab/clipboard regressions also pass in test-results/workspace-targeted.log.

Use toolbar Split for layouts. Keyboard: Ctrl+Shift+Right splits right, Ctrl+Shift+Down splits down, Ctrl+Shift+G opens grid, Ctrl+Shift+X closes the focused pane. Ctrl+Shift+T opens a tab; Ctrl+Shift+W closes a tab. Alt+1..9 switches tabs; Alt+Arrow changes pane. Select terminal text to copy; Copy / Ctrl+Shift+C, Paste / Ctrl+Shift+V, Shift+Insert and Linux PRIMARY middle-click are supported. Clipboard tests exercise the actual native desktop service and restore the prior clipboard text.

scripts/demo.mjs --grid launches the actual application against a temporary loopback SSH server. It is explicitly labeled a local test, not a production host. Its test HOME and keys are removed when the application exits. This is a development demonstration using real SSH, not simulated terminal output.

Still outstanding for WASH 1.0: persisted profiles and wizard enhancements, SSH config import UI, SFTP file manager/transfers, saved layouts, settings and release hardening. No inactive controls stand in for these features.
