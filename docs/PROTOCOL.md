# WASH IPC v1

Two ordinary child-process pipes, one in each direction. stdout is exclusively binary framed IPC; stderr is diagnostics. No socket, base64 or extra inherited file descriptor is required.

| Offset | Bytes | Meaning |
|---|---|---|
| 0 | 4 | ASCII `WASH` |
| 4 | 1 | Version: 1 |
| 5 | 1 | Kind: Control=1, TerminalOutput=2, TerminalInput=3, Event=4 |
| 6 | 2 | Reserved, must be zero |
| 8 | 4 | Unsigned big-endian request ID for Control; session ID for terminal/Event |
| 12 | 4 | Unsigned big-endian payload length, at most 65536 |
| 16 | length | UTF-8 JSON for Control/Event; arbitrary bytes for terminal frames |

Control IDs must be nonzero and correlate requests/responses. Terminal/session IDs are allocated by Rust. Unknown headers, kinds, versions, reserved bits and oversized lengths fail closed. EOF is clean only at a frame boundary. A partial header/payload is an error. JSON controls reject unknown fields on both sides.

First request: `{"type":"hello","protocol":1}`. Response includes protocol and engineVersion. Other controls require a handshake. Session requests: `create`, `resize`, `close`, `shutdown`. Create fields: target, cols, rows; optional port, user, identity, config and auth (`auto`, `key`, `agent`, `password`). Success: `created` (session, pid, state `ssh_running`) or `ok`. Error: `error` (code, message). Session events: `exit` (code or null, signal or null) and `io_error` (stable code, message). No password value field exists.

Metadata requests: `config_get`, `profile_save` (profile), `profile_import` (profiles), `profile_delete` (id), `layout_save` (layout), `layout_delete` (id). They return `config` with version 1, profiles and layouts. `ssh_import` accepts an optional path and returns `ssh_entries` (entries containing alias/optional config, warnings). All payloads are strict and bounded. Config is capped at 60 KB/128 profiles/32 layouts; each layout has at most four validated leaves. Settings errors never echo TOML content or credentials. Terminal bytes continue over the independent raw-data frame kinds.

Direction: Control is bidirectional; TerminalInput is TUI → engine; TerminalOutput and Event are engine → TUI. Terminal data never passes through a string decoder. The TypeScript frame decoder handles arbitrary fragmentation and multiple frames per read, storing one fixed header and one bounded payload.

The live TypeScript schemas are `packages/tui/src/ipc/messages.ts`; Rust uses strict Serde enums. JSON Schema snapshots are in `packages/protocol/`; both implementations enforce grid area <=250000 in addition to schema dimension limits. Frame version supplies versioning for every message.
