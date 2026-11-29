# Technical References and Verified Constraints

These links are starting points for the coding agent. Re-check current docs at implementation time.

- OpenTUI documentation: https://opentui.com/docs/
- OpenTUI embedded terminal: https://opentui.com/docs/components/embedded-terminal/
- OpenTUI runtime/platform support: https://opentui.com/docs/getting-started/runtime-support/
- OpenTUI Core API: https://opentui.com/docs/api/core/
- portable-pty docs: https://docs.rs/portable-pty/latest/portable_pty/
- OpenSSH manual pages: `ssh(1)`, `sftp(1)`, `ssh_config(5)`, `scp(1)`

## Verified OpenTUI behavior at blueprint creation

- `EmbeddedTerminalRenderable` is in `@opentui/core`.
- It parses VT output and draws a terminal screen.
- It owns parser/screen/scrollback/input encoders, but it is not a process or PTY.
- Child output is passed to `write()`.
- Encoded input is delivered through `onData`.
- Resize is reported through `onTerminalResize`.
- Current documented Node path requires Node.js 26.4+ and ESM with `--experimental-ffi`.
- Use the Core API directly; the embedded terminal renderable is not exposed through the React or Solid bindings.

## Verified portable-pty behavior

`portable-pty` provides a cross-platform PTY abstraction with a master reader/writer, a slave process spawn API and resize support. Validate actual platform behavior in CI before declaring support.
