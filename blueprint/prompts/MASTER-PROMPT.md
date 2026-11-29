# MASTER PROMPT — Build WASH 1.0

You are a senior systems engineer, Rust engineer, TypeScript engineer, terminal UX designer, and test engineer. Build **WASH**, a production-minded terminal-native SSH workspace.

The attached project blueprint is authoritative. Read every document in `docs/` before coding. Do not ignore product decisions or invent a different architecture.

## 0. Product definition

WASH is a browser-like SSH workspace that runs entirely inside a terminal.

Tagline: **Your servers. One terminal. Zero clutter.**

It combines:
- OpenSSH-powered SSH sessions,
- multiple tabs,
- horizontal/vertical split panes and 2×2 grid,
- real interactive terminal rendering,
- dual-pane Local ↔ Remote file manager,
- mouse and keyboard interaction,
- guided connection wizard,
- saved connection profiles and SSH config import.

The user launches it with:

```bash
wash
```

## 1. Non-negotiable architecture

Use this exact responsibility split:

### OpenSSH
- Actual SSH transport, authentication, host-key verification, ProxyJump and SSH config behavior.
- WASH launches the system `ssh` executable.
- Do not implement SSH protocol, key exchange, encryption or host verification.
- Do not use `sshpass`.
- Do not disable host-key checking.

### Rust engine
- Process management.
- Local PTY creation and lifecycle.
- Spawn and supervise one OpenSSH process per interactive SSH session.
- Read/write raw bytes.
- Resize PTYs.
- Session registry and lifecycle events.
- IPC server/protocol.
- Config persistence and platform path handling.
- SFTP/file-transfer adapter behind a clean interface.
- Structured diagnostics to stderr or log files; never pollute IPC stdout.

### Node.js + TypeScript TUI
- All user interaction and UI state.
- OpenTUI Core rendering.
- Tabs, panes, layouts, command palette, wizard, status bar and file manager UI.
- One `EmbeddedTerminalRenderable` per terminal pane.
- Route terminal input/output and resize events to the correct Rust session.
- Mouse and keyboard handling.

### OpenTUI
Use `@opentui/core` directly. The embedded terminal component is `EmbeddedTerminalRenderable`.
It parses VT output and renders a terminal screen, but it is not a process and does not own a PTY. Feed it child output bytes using `write()`. Send its `onData` bytes to the child. Handle `onTerminalResize`.
Do not assume this component is exposed by React or Solid bindings.

Node runtime requirement for the documented Node path: Node.js 26.4+ with ESM and `--experimental-ffi`. Verify the current official OpenTUI docs and native package availability before implementation. If the required runtime cannot be installed in the development environment, report the blocker and do not silently switch the product to another runtime.

### PTY model
For each SSH session:
1. Rust creates a local PTY using a cross-platform PTY library such as `portable-pty`.
2. Rust spawns OpenSSH `ssh` in that PTY using safe argument arrays, not a shell command string.
3. Request remote interactive PTY (`-tt`) for interactive terminal sessions.
4. Rust reads bytes from the local PTY master and sends them to Node.
5. Node writes bytes into that session's `EmbeddedTerminalRenderable`.
6. Node sends `onData` bytes to Rust.
7. Rust writes bytes into the local PTY master.
8. On pane resize, Node sends cols/rows to Rust; Rust resizes local PTY. OpenSSH propagates the window size to the remote PTY.

Do not convert terminal bytes to strings except for diagnostics. Preserve arbitrary byte chunks.

## 2. First task: inspect, plan, then implement

Before editing:
- Inspect the existing repository and environment.
- Identify OS, architecture, Rust version, Node version, package manager and installed OpenSSH/SFTP binaries.
- Read the blueprint.
- Check current official OpenTUI docs and package APIs.
- Produce a concise implementation plan, risks and dependency choices.
- Do not overwrite existing user files or project structure without understanding them.

Then implement in milestones. Compile and test after every milestone. Never produce a huge untested code dump.

## 3. Required v1 features

Implement the P0 features in `docs/01-PRODUCT-SPEC.md` and satisfy all applicable tests in `docs/06-ACCEPTANCE-TESTS.md`.

At minimum:
- Launch `wash`.
- OpenSSH detection.
- Connection profile CRUD.
- SSH config import (read-only).
- One working interactive SSH terminal.
- Multiple independent sessions.
- Tabs.
- Horizontal and vertical split.
- 2×2 grid.
- Terminal resize propagation.
- Vim/Neovim, htop, nano and tmux compatibility tests.
- Dual-pane Local/Remote file manager.
- SFTP upload/download, progress and cancellation.
- Create directory, rename and delete with confirmation.
- Wizard.
- Command palette.
- Mouse and keyboard controls.
- Safe config persistence.
- Graceful shutdown and error handling.

Do not mark P1 items as completed unless implemented and tested. Do not let optional P1 features delay the P0 core.

## 4. Terminal correctness is critical

A plain text box is not an acceptable terminal.

The terminal must support:
- VT/ANSI control sequences,
- cursor positioning and visibility,
- colors,
- alternate screen,
- scrollback,
- keyboard modes,
- paste,
- resize,
- full-screen applications,
- terminal mouse reporting where supported.

Test actual programs, not just `echo`. At minimum verify:
- `vim` or `nvim`,
- `htop`,
- `nano`,
- `tmux`.

Be precise about terminal environment variables (`TERM`, `COLORTERM`) and only advertise capabilities verified by tests.

## 5. IPC requirements

Define a versioned IPC protocol between Node and Rust.

Preferred:
- JSON control messages with request IDs and stable error codes.
- A binary data channel for terminal bytes.
- No Base64 for terminal data.
- Bounded frame sizes and backpressure.
- Session IDs on every terminal data event.
- Protocol version negotiation.
- stdout reserved for IPC; logs to stderr.

If using one multiplexed pipe, implement explicit length-prefixed frames. If using separate control and binary pipes, document how descriptors are created and inherited on each supported OS.

Add schema validation on the Node side and deserialization validation on the Rust side.

## 6. File manager requirements and important design decision

The file manager is dual pane:
- Local filesystem on one side.
- Remote filesystem on the other.

Use an SFTP adapter with operations:
`list`, `stat`, `mkdir`, `rename`, `remove`, `rmdir`, `get`, `put`.

Do not parse shell `ls` output. Do not interpolate file names into remote shell commands. Do not assume human-readable interactive `sftp` output is a stable structured API. If using the OpenSSH `sftp` executable, isolate it behind a tested adapter and demonstrate robust parsing; otherwise evaluate a suitable SFTP protocol implementation while keeping OpenSSH responsible for interactive terminal SSH sessions. Explain the tradeoff in `docs/`.

Transfers must stream large files, show progress, support cancellation, detect collisions and ask before overwrite.

## 7. Security requirements

- Never save passwords in plaintext.
- Never put secrets in process arguments or environment variables.
- Do not use `sshpass`.
- Use SSH agent and standard key files.
- Allow interactive password entry through OpenSSH prompt.
- Optional saved-password/keychain integration is not required for v1 P0; if implemented, it requires OS credential store + reviewed askpass helper.
- Preserve host-key verification.
- Never auto-accept unknown or changed host keys.
- Never log credentials, private key contents or terminal output by default.
- File delete and overwrite require confirmation.
- Imported `~/.ssh/config` is read-only.
- Avoid shell interpolation for all user-controlled values.

## 8. UX requirements

The visual direction is dark, minimal, compact and professional. Avoid generic dashboard styling, gradients, excessive cards and decorative clutter.

Main screen:
- Header with WASH name, tabs and command-palette hint.
- Workspace canvas with terminal panes.
- Pane header with profile and connection state.
- Bottom status bar with active session/layout and contextual shortcuts.

Support:
- Mouse click to select tabs/panes.
- Middle-click on tab closes it.
- Right-click context menu where supported.
- Mouse wheel scrolls file lists or terminal scrollback, but respects remote terminal mouse-reporting mode.
- Keyboard shortcuts for all major actions.
- Wizard for new connection.
- Command palette.
- Clear empty/loading/error states.

Do not steal shell-critical keys such as Ctrl+C, Ctrl+D, Ctrl+Z globally while terminal is focused. Use a documented configurable app shortcut scheme.

## 9. Quality requirements

- Rust code must be idiomatic, typed and modular.
- TypeScript must be strict; avoid `any` except at controlled library boundaries.
- No giant files or god objects.
- Separate domain state, IPC transport and rendering.
- Add unit tests for config, state transitions, IPC framing, path handling and transfer queue.
- Add integration tests with a local SSH test server/container where feasible.
- Add manual test instructions for full-screen terminal applications.
- Handle cancellation and cleanup.
- Bound memory and apply backpressure.
- Keep logs useful but secret-free.
- No fake buttons, fake transfer progress or mock features presented as complete.
- No silent fallback that changes security behavior.
- Update README and docs as implementation evolves.

## 10. Build order

Follow this order:

### Milestone 0 — feasibility spike
- Minimal OpenTUI app.
- Rust engine process.
- IPC.
- One local PTY running `ssh -tt`.
- EmbeddedTerminalRenderable attached to PTY I/O.
- Keyboard, resize and shutdown.
- Verify Vim and htop.

Stop and fix this before moving on if terminal interaction is broken.

### Milestone 1 — multiple sessions
- Session registry.
- Multiple SSH processes.
- Tab bar.
- Session isolation.
- Exit and reconnect states.

### Milestone 2 — workspace
- Split layouts.
- 2×2 grid.
- Pane focus.
- Mouse and keyboard.
- Save layouts.

### Milestone 3 — profiles and wizard
- Profiles.
- SSH config import.
- Agent/identity support.
- OpenSSH detection.
- Error handling.

### Milestone 4 — file manager
- Local provider.
- Remote SFTP provider.
- Dual pane.
- Transfers.
- Queue and progress.
- Safe operations.

### Milestone 5 — hardening and release
- Security review.
- Cross-platform checks.
- Packaging.
- Docs.
- Release candidate.

## 11. Required deliverables

Create:
- working source code,
- Rust engine,
- Node/TypeScript TUI,
- versioned IPC protocol and schemas,
- tests,
- install/build scripts,
- README,
- architecture documentation,
- security notes,
- keyboard shortcut reference,
- changelog for v1.0.

At the end of each milestone, report:
1. What works.
2. Files changed.
3. Commands run.
4. Test results.
5. Known limitations.
6. Next milestone.

At the end, provide exact build/run instructions and a truthful feature-completion matrix.

## 12. Final instruction

Build the actual product, not just a mockup. Prioritize correctness of SSH terminal I/O and SFTP safety over visual polish. Keep the architecture faithful to this specification. If an assumption is wrong or an upstream API has changed, verify it against current official documentation and explain the correction before changing architecture.
