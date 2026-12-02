# SFTP and file workspace — 0.9.0

The existing terminal and native host paths are retained. The engine's `files/`
modules provide native local filesystem operations and a bounded SFTP v3 codec
over system `ssh -T -s … sftp`. SSH transport and authentication stay with OpenSSH.
`auth` bridges askpass via private local sockets (Interprocess); `wire`, `transport`
and `sftp` validate binary packets. `catalog` exposes opaque, paginated path IDs.
`provider` unifies file operations; `copy` plans bounded recursive work and streams
16 × 32 KiB batches. `queue`/`worker` own two cancellable transfer workers, isolated
job states, collision decisions and partial-file reporting. A server context has
at most three SSH connections (browse + two transfers); four contexts are allowed.
File control tasks are capped at four. No shell command parses filenames.

Strict TypeScript file schemas extend the existing framed engine IPC and route
file events independently of PTY data. `files/model` retains pane locations,
history, selection and queue events. `workspace`, `pane`, `queue-view`, `actions`,
`dialog` and `auth` render the native UI and route keyboard/mouse interaction.
Leaving files hides its view; SSH terminals and queued work keep running. Hidden
authentication waits for the user to reopen files, and never captures shell input.
The updater counts file work in its installation guard. See MILESTONE-4.md and
SECURITY.md for bounds, cancellation and trust limits.

# Desktop window — 0.9.0

The Linux desktop entry launches `wash-app`, which execs WASH's own `wash-window`
GTK4 application. Its VTE widget owns the outer PTY and runs the existing Node /
OpenTUI application. No Ptyxis, GNOME Terminal, kitty, foot or xterm process is
started. The CLI remains independently buildable with `--cli-only` and runs in
an existing terminal. Windows retains its native app/console launcher.

This outer VTE widget is the desktop host. OpenTUI's EmbeddedTerminalRenderable
still renders each SSH pane, and Rust still owns each OpenSSH PTY. Session state,
transport, config, authentication and the SSH protocol do not move into GTK.

The focused GTK window owns the native clipboard. A private 0700 directory holds
a Unix socket; only its pathname is passed to the Node child. Requests are JSON
lines with text limited to 1 MiB, bounded queues and deadlines. A background socket
worker wakes the GTK main context through an FD, so it never blocks the GUI or
polls while idle. GTK performs clipboard/PRIMARY operations; Node retains its
existing focus checks, masked fields and permission-retry UI. No clipboard text
is stored on disk or logged. The listener/socket directory are removed on exit.

Closing the window first sends the normal WASH quit command. A bounded SIGHUP
fallback applies only to its own VTE child. Existing engine EOF cleanup closes
that window's SSH sessions. Other application windows and user sessions are not
addressed by the host.

The earlier CLI architecture follows.

# Implemented architecture — 0.5.0

`bin/wash` resolves a compatible runtime. `scripts/launch.mjs` handles version/help, validates Node >=26.4 and replaces itself with the TypeScript build using `--experimental-ffi`. The TUI spawns `wash-engine` with pipes; the engine spawns system OpenSSH in a separate local PTY per session. OpenSSH requests the remote PTY with `-tt`.

## Modules

- `crates/wash-engine/src/protocol.rs`: bounded frame parsing, JSON controls, typed errors.
- `ssh.rs`: OpenSSH detection, validated safe argument arrays. No shell.
- `session.rs`: portable-pty ownership, dedicated reader/writer threads, bounded queues, window size, process exit and close escalation.
- `main.rs`: protocol negotiation, session registry, request routing and EOF/shutdown cleanup.
- `packages/tui/src/ipc/`: incremental frame decoder, strict Zod schemas, correlated requests and lifecycle routing.
- `terminal/bridge.ts`: attaches native output, both onData sources, resize and lifecycle. Reconnect resets terminal modes.
- `app.ts`: tab/workspace orchestration and application commands.
- `workspace/`: independent session views, split tree/cell geometry, mouse dividers and saved-layout snapshots/remapping.
- `ui/`: toolbar/menus, native clipboard routing, connection form, server sidebar, profile editor, confirmations and tab strip.
- `ui/command-picker.ts` searches existing actions and metadata; `ui/status-bar.ts` renders actual process state and workspace counts. Neither parses terminal output.
- `crates/wash-engine/src/config/`: strict metadata model, private atomic TOML store and read-only SSH alias import.
- `main.ts`: renderer startup, signals, error cleanup and host terminal restoration.

No server, HTTP API, database, cache, telemetry, daemon or remote agent is introduced. Backend-patterns informed validation, small responsibilities and stable error handling; its web-service patterns do not apply to this local pipe architecture.

Every pane owns an independent native VT instance and OpenSSH PTY. Each tab retains its split tree and pane state while hidden. Pane limits are four per tab/sixteen total. Opening a saved layout remaps its pane/split IDs and starts fresh processes in a new tab. Profiles/layouts hold only connection metadata. The Rust store serializes writers using a kernel file lock and atomically replaces a private TOML file. SSH import discovers names, then leaves actual directives/authentication to OpenSSH. The UI never labels process startup as authentication success.

## Data path and ordering

PTY chunks remain bytes from Rust to `EmbeddedTerminalRenderable.write(Uint8Array)`. No UTF-8 conversion, base64 or remote markup is used on that path. The terminal's `onData` forwards both keyboard/mouse/paste input and generated replies. Controls alone use JSON. The engine queues `created` before enabling the PTY reader; the TypeScript client installs its sink synchronously when decoding that response, before processing later frames in the same pipe chunk. The reader queues exit after final PTY output.

The native terminal is constructed with explicit initial columns/rows and the PTY starts at those dimensions. Layout changes call `onTerminalResize`; the bridge coalesces resize requests and Rust resizes the local master. OpenSSH propagates the remote window-change. Native grids are limited to 250000 cells and at most 1000 rows/columns; the current UI uses at most 999×250.

## Bounds and backpressure

- One frame: at most 65536 payload bytes, validated before allocation.
- Rust output queue: 32 frames; PTY data chunks are at most 16384 bytes (about 512 KiB of queued data globally).
- Rust input: 16 bounded chunks per session. At most 16 engine sessions.
- TypeScript input: writable queue capped at 2 MiB, with an explicit visible error on overload; no silent unbounded queue.
- Pending controls: at most 128, each with a 10-second timeout.
- Native scrollback: 1 MiB per terminal, measured in bytes, not lines.
- Native rendering: up to 60 fps; writes request paints through Core rather than forcing a frame per byte.

A blocked output pipe blocks the output thread, then the bounded queue, then PTY reads, propagating transport backpressure. A paused-consumer integration test measures engine RSS and verifies recovery. This is a bounded stress check, not a long-duration performance certification.

## Lifecycle

UI status distinguishes starting, SSH process running, exited, failed and closing. Process spawn never claims successful authentication. OpenSSH warnings/password prompts stay in the terminal. Normal close drops the input sender, sends SIGHUP to the verified child process group on Unix, waits up to 500 ms and escalates to SIGKILL if needed. The PTY reader reaps the process. Engine stdin EOF closes every registered session. The client drains stdout through shutdown.

The TUI restores the host terminal through `renderer.destroy()` and awaits `renderer.closed`. SIGTERM, SIGHUP, SIGINT, renderer errors and unhandled exceptions use this path. Tests cover normal quit, SIGTERM, an injected exception, engine stdin EOF and session close.

Remaining hardening: Rust engine process-level signal handling, deadlines for a child that refuses input, platform-specific emergency process-tree cleanup, more failure/race testing and long-running load tests belong to later lifecycle/release gates. The client has a final engine-kill timeout; abrupt SIGKILL or machine failure cannot guarantee restoration. Do not treat this development milestone as a hardened 1.0 release.

## Upstream verification

Official OpenTUI [embedded terminal](https://opentui.com/docs/components/embedded-terminal/) and [runtime support](https://opentui.com/docs/getting-started/runtime-support/) were fetched before implementation. Installed Core 0.9.9 declarations and native behavior were inspected. [portable-pty 0.9.0](https://docs.rs/portable-pty/0.9.0/portable_pty/) supplies the PTY. Dependency resolutions are committed in the lockfiles.

Core 0.9.9 declares optional selection colors differently on `CliRenderer` and `RenderContext` under TypeScript exactOptionalPropertyTypes. A single documented type assertion at the render-context boundary handles this declaration mismatch; strict type checking remains enabled. Native colors, cursor and mode behavior are tested rather than assumed. Core currently combines host selection with application mouse input for some gestures; no broader mouse compatibility is claimed.


## Optional saved passwords and pane zoom — 0.5.0

Rust credentials.rs owns OS-vault dispatch (Linux libsecret CLI and Windows Credential Manager) and public profile/endpoint bindings; askpass.rs handles the OpenSSH private reply pipe and manual PTY fallback. Linux uses a 0700 directory with a secret-free one-use marker; Windows uses a random session-local one-permit semaphore with an owner/SYSTEM-only DACL. Each belongs to one saved-password SSH session. Profile credential operations run as at most four cancellable workers, so keyring unlock cannot block input, resize or shutdown. Sensitive values enter only transient profile_save IPC and never config reads, argv, env or application logs. SecretInput keeps only bullets in the native editor and clears private drafts on save/cancel. Detailed limits/review: PASSWORD-SECURITY-REVIEW.md.

Zoom is workspace-local transient state. Canvas renders the focused leaf at the workspace size while retaining the original split tree and navigation rectangles. PTY resizing still uses native terminal callbacks; hidden SSH processes remain alive. Double-click header and Ctrl+Space Z toggle it; splits/grid/close restore the split view. Saved layouts retain the original geometry, without persisting zoom state.


Automatic updates run in the frontend's separate update modules; they never receive
SSH connection data or credentials. Public GitHub release metadata chooses a
strict platform filename and SHA-256. Network reads, redirects, file size and
download lifetime are bounded. Updates use an independent updates.json preference
file and updates/ cache beside config.toml. The UI remains responsive and does not
open a modal during automatic checks. See UPDATES.md for platform installation,
trust boundaries and limits.
