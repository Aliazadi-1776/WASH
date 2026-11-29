# WASH v1.0 — Technical Architecture

## 1. Architecture decision

**Rust is the local process/PTY engine. Node.js + TypeScript is the TUI. OpenSSH is the SSH implementation. OpenTUI renders the interface and embedded terminal screens.**

Do not implement SSH protocol or cryptography in WASH v1.

```text
┌────────────────────────────────────────────────────────────┐
│                         WASH CLI                            │
│                    `wash` / Node launcher                   │
└──────────────────────────────┬─────────────────────────────┘
                               │
┌──────────────────────────────▼─────────────────────────────┐
│                 Node.js + TypeScript TUI                    │
│  OpenTUI Core | Tabs | Panes | Grid | Wizard | File Manager │
│          EmbeddedTerminalRenderable per SSH pane            │
└──────────────────────────────┬─────────────────────────────┘
                               │ IPC: JSON control + binary data
┌──────────────────────────────▼─────────────────────────────┐
│                        Rust Engine                          │
│  Process Manager | PTY Manager | Session Registry | Config  │
│  SFTP Adapter / Transfer Queue | Host/Process Diagnostics   │
└───────────────┬──────────────────────────────┬──────────────┘
                │                              │
        local PTY + ssh process          sftp process / adapter
                │                              │
┌───────────────▼──────────────┐    ┌──────────▼───────────────┐
│          OpenSSH             │    │          OpenSSH         │
│  ssh -tt <profile-or-host>   │    │ sftp <profile-or-host>   │
└───────────────┬──────────────┘    └──────────┬───────────────┘
                │                              │
                └──────────────┬───────────────┘
                               ▼
                         Remote server
```

## 2. Important terminal model

There are two distinct terminal concepts:

1. **Local PTY:** Rust creates a local PTY and starts the `ssh` executable inside it. This gives OpenSSH a real terminal-like stdin/stdout/stderr environment.
2. **Remote PTY:** OpenSSH requests a PTY on the remote host (`-tt`) for interactive shells and full-screen apps.

OpenTUI's `EmbeddedTerminalRenderable` is the terminal emulator/view. It parses VT output and renders cells; it does not create or own a process or PTY. WASH must connect the pieces.

Data path:
- Remote program writes VT bytes.
- OpenSSH transports those bytes.
- Local PTY reader in Rust receives them.
- Rust sends byte chunks to Node over IPC.
- Node calls `EmbeddedTerminalRenderable.write(bytes)`.
- OpenTUI renders the screen.
- OpenTUI `onData` emits encoded keyboard/paste/mouse response bytes.
- Node sends those bytes to Rust.
- Rust writes them to the local PTY master.
- OpenSSH forwards them to the remote PTY.

Resize path:
- OpenTUI reports pane columns/rows.
- Node sends `resize(session_id, cols, rows)`.
- Rust resizes local PTY master.
- OpenSSH receives the window-size change and propagates it to the remote PTY.

Set appropriate terminal environment for the child, e.g. `TERM=xterm-256color` (or a value validated against OpenTUI's supported behavior) and `COLORTERM=truecolor` when appropriate. Do not claim full xterm compatibility until tested.

## 3. Rust engine responsibilities

- Detect and resolve OpenSSH executable path.
- Spawn `ssh` processes safely (no shell interpolation).
- Create one local PTY per interactive SSH process.
- Own PTY reader/writer and child process handles.
- Maintain session IDs and lifecycle state.
- Forward byte streams without converting terminal data to UTF-8 strings.
- Resize PTYs.
- Terminate child processes gracefully; escalate only after timeout.
- Report process exit status and errors.
- Provide SFTP process/transfer adapter or a separately testable file-transfer backend.
- Read/write WASH config and saved layouts.
- Emit structured logs to stderr/file, never stdout if stdout is used for IPC.
- Enforce bounded buffers/backpressure so a noisy terminal cannot grow memory without limit.

Suggested Rust crates (verify latest compatible releases before pinning):
- `portable-pty` — cross-platform local PTY abstraction.
- `tokio` — async runtime and task orchestration.
- `serde`, `serde_json` — control message serialization.
- `thiserror` / `anyhow` — error handling.
- `tracing`, `tracing-subscriber` — diagnostics.
- `clap` only if the engine exposes a diagnostic CLI.
- `toml` — configuration parsing.
- `directories` or equivalent — platform config/data paths.

Do not force every blocking PTY reader into async APIs. Use dedicated blocking tasks/threads or a carefully designed bridge; do not block the Tokio executor.

## 4. Node TUI responsibilities

- Own application state and user interaction.
- Render all chrome: header, tabs, panes, file manager, wizard, dialogs, status bar, command palette.
- Create one `EmbeddedTerminalRenderable` per terminal pane.
- Route terminal input/output to the correct session ID.
- Route resize events.
- Maintain workspace layout tree and focus.
- Implement keyboard shortcuts and mouse interactions.
- Show process/connection state from engine events.
- Manage transfer queue presentation.
- Never spawn raw shell strings for SSH; use the Rust engine API.
- Never parse terminal output to infer connection state; use engine process lifecycle plus explicit connection heuristics where necessary.

Suggested packages:
- `@opentui/core` — use direct Core API for `EmbeddedTerminalRenderable`.
- Node.js 26.4+ with ESM and `--experimental-ffi` for the documented Node runtime path.
- TypeScript.
- `zod` or equivalent for runtime validation of IPC payloads.
- `vitest` for TUI unit tests (or another consistent test runner).

OpenTUI's embedded terminal is a Core renderable. Do not assume it is available through React or Solid bindings. Use `@opentui/core` directly unless the current docs explicitly change.

## 5. IPC protocol

Use a single local child-process pipe initially:
- Rust engine process exposes newline-delimited JSON control messages on stdout/stdin.
- Terminal byte payloads use a binary framing protocol on a dedicated inherited pipe or a multiplexed length-prefixed frame protocol.
- Do not base64 terminal output inside JSON.
- All messages include protocol version and request/session identifiers.
- Logs go to stderr, never stdout.

Recommended robust framing:
- Header: fixed-size binary header with magic bytes, protocol version, frame type, payload length, request/session ID length or numeric ID.
- Frame types: `ControlJson`, `TerminalOutput`, `TerminalInput`, `EngineEvent`.
- Control JSON validates against versioned schemas.
- Maximum frame size and backpressure limits are mandatory.
- If implementation simplicity requires NDJSON for control and a separate binary pipe for terminal streams, choose that over an ambiguous mixed stdout protocol.

Initial control message examples (illustrative, not final wire format):

```json
{"v":1,"id":"req-1","type":"session.create","payload":{"profile":"production","cols":120,"rows":34}}
{"v":1,"id":"req-2","type":"session.resize","sessionId":"s-123","payload":{"cols":120,"rows":34}}
{"v":1,"id":"req-3","type":"session.close","sessionId":"s-123"}
```

Events:
```json
{"v":1,"type":"session.state","sessionId":"s-123","state":"connected"}
{"v":1,"type":"session.exit","sessionId":"s-123","exitCode":255,"reason":"connection_lost"}
```

The protocol must distinguish:
- request/response correlation,
- unsolicited lifecycle events,
- terminal byte frames,
- errors with stable codes,
- protocol-version mismatch.

## 6. Session state model

Suggested states:
`created → starting → connecting → connected → reconnecting → disconnected → closing → closed`
with `failed` as a terminal state for unrecoverable startup errors.

Do not mark a session connected merely because the local `ssh` process spawned. OpenSSH may still be waiting for host-key confirmation, password input, MFA, or a network timeout. UI may use a provisional `connecting` state and then a carefully defined heuristic/event. Never scrape arbitrary shell output to detect success. If exact connected state cannot be determined without a protocol extension, display `SSH process running` / `interactive` rather than falsely claiming authenticated connection.

Each session record should include:
- stable session ID,
- profile ID or direct target,
- process PID where available,
- PTY size,
- state,
- created/connected timestamps,
- exit status/reason,
- associated pane ID,
- optional reconnect policy.

## 7. OpenSSH invocation and security

- Prefer invoking `ssh` with a profile alias so user's `~/.ssh/config` is respected.
- Use argument arrays, never shell concatenation.
- For interactive terminal sessions, request a remote PTY (`-tt`) unless the user explicitly selects a non-interactive command mode.
- Do not pass passwords on command line or environment variables.
- Do not use `sshpass`.
- Do not disable host-key checking.
- Preserve OpenSSH's first-use and changed-host-key warnings.
- Use the user's ssh-agent and normal identity selection.
- Provide an explicit way to inspect the exact resolved command/arguments, excluding secrets.
- Do not silently add `StrictHostKeyChecking=no`.
- Be careful with ProxyJump, ControlMaster and multiplexing interactions. Avoid conflicting options; allow OpenSSH config to remain the source of truth unless WASH explicitly overrides a setting.
- Support a user-configurable SSH executable path for non-standard installations.

### Password storage

Password-based SSH prompts can be entered interactively through the terminal. Saving passwords is not part of the secure default v1. Do not promise password autofill using OpenSSH alone. If implementing optional saved-password support later, use an OS credential store and a carefully reviewed askpass helper; never plaintext config, process args, environment variables, or `sshpass`.

## 8. SFTP/file-manager architecture

Preferred direction:
- Keep the remote file operations on the SFTP subsystem, not shell commands.
- Use an SFTP adapter with a clearly defined interface: list, stat, mkdir, rename, remove, rmdir, read/get, write/put.
- If using the OpenSSH `sftp` CLI, treat it as a subprocess adapter and test its output carefully; its human-readable interactive output is not a stable structured API.
- For robust directory listing and transfer progress, evaluate a machine-friendly SFTP protocol implementation or an OpenSSH-compatible library. Document the tradeoff and do not silently parse arbitrary localized shell `ls` output.
- Never build remote shell commands by interpolating user-controlled file names.
- Local filesystem paths must be handled using native path APIs.
- Detect collisions and require explicit overwrite confirmation.
- For directory transfers, define symlink behavior, recursion limits and permission handling.

This is a deliberate engineering decision point: OpenSSH `ssh` can power terminal sessions while the SFTP subsystem may need a dedicated adapter. Do not pretend the `ssh` terminal stream is itself a file-manager API.

## 9. Persistence

Use platform-specific user config/data directories:
- Linux: XDG config/data conventions.
- macOS: Application Support / Preferences conventions.
- Windows: AppData conventions.

Store:
- profiles (non-secret settings),
- saved layouts,
- UI preferences,
- recent profile IDs.

Do not store:
- passwords,
- private key contents,
- session terminal output by default,
- remote file contents.

Write files atomically; use restrictive permissions on Unix. Back up or preserve unsupported imported SSH directives rather than rewriting user's original SSH config.

## 10. Packaging

Development:
- `pnpm` or npm workspace for Node TUI.
- Cargo workspace for Rust engine.
- `wash` development script starts the engine and TUI.

Release:
- One user-facing `wash` command.
- Ship the Rust engine binary for each OS/architecture.
- Define a Node.js runtime requirement (Node 26.4+ for OpenTUI's documented Node path) or bundle a compatible runtime only after validating OpenTUI native asset loading and licensing.
- Check `ssh` and `sftp` availability and give install instructions; do not silently download or install OpenSSH.
- Linux glibc/musl and Windows/macOS target differences must be tested.
- Do not claim universal cross-platform support without CI coverage.

## 11. Reliability and performance

- One session failure must not crash the app.
- Bound terminal buffers and transfer queues.
- Apply backpressure.
- Avoid rendering every byte chunk as a separate expensive frame; batch updates safely.
- Keep terminal output as bytes until passed to terminal parser.
- Gracefully restore local terminal mode on normal exit, panic and signal.
- Ensure Ctrl-C behavior is deliberate and documented.
- Clean up child processes on application exit.
