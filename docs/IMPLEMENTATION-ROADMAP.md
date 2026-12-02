# WASH implementation roadmap

Current progress: 0.9.0 implements milestones 0–4 core functionality plus native Linux/Windows applications, installers, saved layouts, command picker and automatic updates. See MILESTONE-4.md for SFTP scope, limits and evidence. Configurable bindings, wider compatibility/performance work and remaining 1.0 hardening stay open. The analysis below records the original baseline.

## Analysis — 2026-11-28

The supplied archive contains 11 reference documents/design assets and no implementation. Every file was read before implementation. The original archive is unchanged; `blueprint/` is a reference copy. Unrelated Wrench projects and synced `sources/` are outside this implementation.

Baseline: Linux x86_64/glibc, Rust/Cargo 1.97.0, Node 24.19.0, npm 11.16.0, OpenSSH 10.5p1. Bash, Zsh, Vim, Nano and Tmux are installed. Neovim, htop, Bun and sshd are absent. Node 24 cannot run the documented OpenTUI native FFI path. Use a checksum-verified project-local Node 26 release, without changing the system runtime. OpenTUI official docs and npm metadata confirm Core 0.9.9 and Node >=26.4.0, ESM, `--experimental-ffi`. portable-pty's current stable release is 0.9.0.

## Architecture assessment

Keep the blueprint's three responsibilities intact: Rust owns local PTYs and OpenSSH child lifecycle; TypeScript owns presentation/input using OpenTUI Core; system OpenSSH owns SSH authentication, host verification and remote PTYs. `EmbeddedTerminalRenderable` owns VT state and input encoding, never the process. Forward both `input` and `response` bytes from `onData`. Create the initial PTY at the numeric initial terminal dimensions; do not rely on an initial resize callback. Status says “SSH process running”, never “connected” based only on process spawn.

Use one multiplexed, length-prefixed binary pipe in each direction with a versioned fixed header. JSON controls and raw terminal bytes are separate frame types. Validate messages on both sides, enforce length bounds before allocating, and apply stream backpressure. Logs and terminal content never share a channel. Avoid introducing an HTTP service, database, cache or daemon: none is needed here.

## Missing decisions and risks

- Native runtime/package compatibility must be exercised, not inferred from a successful install.
- PTY ownership, EOF versus EIO, child exit/output ordering, resize, application mouse modes, bracketed paste and host terminal restoration need actual tests.
- Noisy output and stopped consumers must have bounded queues. A slow child may stall its own input, never grow buffers without limit.
- Ctrl-C/D/Z/W belong to the child. Reserve a documented application leader (Ctrl+Space) and let OpenTUI encode child keys.
- Unauthenticated OpenSSH startup cannot be labeled authenticated. Preserve host-key/password prompts as terminal interaction.
- SFTP requires a structured subsystem adapter. Evaluate Rust `openssh-sftp-client` over an OpenSSH subsystem stream at M4; verify APIs and behavior then. Do not parse `ls` or human-facing sftp output.
- Password/MFA, changed host keys, SSH config directives, arbitrary file names, symlinks and collision races need explicit later gates.
- Linux is the initial tested target. macOS/Windows remain unverified until target CI passes.
- A license was not supplied. Do not invent a license grant.

## Visual plan

Audience: developers and administrators operating real remote shells. The workspace's job is to keep terminal content legible while making focus and session state unmistakable. Use the supplied wireframe: ink #0b0d10, surface #101419, rule #29313a, text #e7ebef, muted #87919c, signal amber #e7a64b. Connection health may use the reference green #70c69a with a text label. Typography is the user's terminal monospace, with bold WASH/active titles, regular shell cells and dim utility text. No bundled web fonts, cards, gradients or decorative motion. The distinctive element is a compact amber focus rail and restrained textual process status.

```
 WASH    target                         Ctrl+Space commands
 target · SSH process running
 ┌ real terminal grid, full remaining width/height ──────┐
 └───────────────────────────────────────────────────────┘
 SSH process running             Ctrl+Space q quit
```

Design critique: preserve the blueprint's sparse chrome and native grid; do not copy its illustrative fake server output into the application. The frontend-design typography plan adapts to terminal constraints. Stageshow was read as requested, but its authored faux UI kit, filler and marketing animations conflict with this task's actual product requirement and are not runtime dependencies.

## Milestone gates

Follow the user's seven milestones, which supersede the archive's shorter numbering.

| Milestone | Implementation | Exit gate |
|---|---|---|
| 0 | Local runtime; Rust PTY/OpenSSH; binary IPC; one OpenTUI embedded terminal; keyboard/resize/exit | Compile, protocol and PTY tests, real loopback SSH, Vim and htop, terminal restoration, documented actual results |
| 1 | Independent sessions, tab create/select/close/rename, lifecycle and manual reconnect | Four sessions; close/failure isolation; tab switching preserves live state; bounded-output stress |
| 2 | Workspace layout tree, horizontal/vertical splits, 2x2 preset, focus and minimum-size policy | Actual four-pane interaction and resize with keyboard and mouse; no hidden session corruption |
| 3 | Versioned TOML profiles, atomic restrictive writes, guided review/save/test, SSH alias import | Profile CRUD; source SSH config unchanged; host-key/agent/password cases; useful validation/errors |
| 4 | Structured SFTP provider, local provider, dual panes, streaming transfer queue | Weird filenames; small/large checksummed transfers; progress/cancel; collisions; safe mkdir/rename/delete; failure isolation |
| 5 | Configurable leader/shortcuts, context menus, palette, saved layouts | All major actions keyboard reachable; mouse event scope; save/restore layout metadata without claiming live process persistence |
| 6 | Security review, performance, packaging, platform CI, docs/changelog | All applicable acceptance tests recorded; Linux install tested; other targets explicitly gated; no false 1.0 completion claim |

After every milestone run builds/tests, exercise actual functionality, fix issues, update evidence and report incomplete requirements. Do not advance beyond broken M0 terminal behavior.

## Milestone 0 implementation sequence

1. Verify and pin OpenTUI/Core native package, Node runtime, portable-pty and serialization dependencies; inspect installed declarations and official APIs.
2. Define/test the 16-byte WASH v1 frame header, message schemas, limits, negotiation and request/event correlation.
3. Build modular Rust protocol, SSH validation, PTY and lifecycle modules with bounded output queues and cleanup on EOF.
4. Build a strict TypeScript stream client and single terminal view. Wire raw bytes in both directions, initial dimensions, resize and child exit; use leader commands for quit/reconnect.
5. Create a temporary loopback SSH fixture with isolated keys/config/known_hosts; never access production hosts or alter ~/.ssh.
6. Exercise Bash, Zsh, Vim, Neovim, htop, Nano and Tmux through the actual Rust -> IPC -> OpenTUI path. Record verified and unavailable cases precisely.
7. Test protocol corruption/fragmentation, host-key refusal, process cleanup, noisy-output pressure, window resizing and host terminal restoration. Provide build/run instructions and repeatable tests.
