# Milestone 0 completion report

Completed 2026-11-28. Application version: **0.1.0**. WASH 1.0 is not complete.

## What works

One real, interactive OpenSSH terminal pane backed by a Rust-managed PTY and OpenTUI Core's native embedded terminal. Both terminal input and generated responses traverse raw binary IPC. Initial dimensions and resize reach the remote PTY. The interface has a working connection field, honest process status, reconnect/change-host and quit commands. No fake data or inactive feature buttons are presented.

Bash, Zsh, Vim, Neovim, htop, Nano and Tmux were run through the actual SSH path. Editor files were verified on disk, htop sort/navigation and resize were exercised, and Tmux detach/reattach retained content. RGB, cursor positioning, alternate screen, scrollback, Unicode, paste and mouse reporting have targeted coverage.

The Rust session registry supports multiple independent PTYs; a four-session engine test closes one and verifies the others continue. This is foundation for M1 and does **not** mean a tab interface exists yet.

## Files delivered

- Rust: Cargo workspace, lockfile and modular protocol, SSH, PTY/session and engine entry point.
- TypeScript: strict build config, framed IPC client and validators, terminal bridge, native UI and CLI entry point.
- Protocol: wire-format documentation, runtime schemas and JSON Schema control snapshot.
- Scripts: project-local Node bootstrap, build/test launcher, test-tool download/extraction and one user-facing `bin/wash` command.
- QA: protocol/native unit tests; real SSH, process, editor, pressure and host-PTY integration tests; manual checks.
- Docs: README, implementation roadmap, architecture, security, protocol, keyboard reference, testing guide and changelog. Original blueprint retained unchanged as a reference copy.

## Environment and dependencies

| Item | Verified value |
|---|---|
| OS | Ubuntu Linux x86_64/glibc, kernel 7.3.0-11-generic |
| Rust / Cargo | 1.97.0 / 1.97.0 |
| Original system Node / npm | 24.19.0 / 11.16.0 |
| Project-local Node | 26.13.1, verified against official SHA-256 |
| OpenSSH client/server fixture | 10.5p1 |
| OpenTUI Core/native artifact | 0.9.9 |
| portable-pty | 0.9.0 |
| TypeScript / Zod | 5.9.3 / 4.6.7 |
| Test htop / Neovim | 3.5.3 / 0.12.4 |

Bun is absent and was not substituted for Node. Original system tools/config are unchanged. Both `ssh` and `sftp` client executables are available; SFTP functionality is not implemented.

## Commands and results

`./scripts/build.sh` builds the executable and TypeScript. The final `./scripts/test.sh` run performed:

| Check | Result |
|---|---|
| cargo fmt --all --check | Passed |
| cargo clippy --workspace --all-targets --locked -- -D warnings | Passed |
| cargo test --workspace --locked | 6 passed |
| cargo build --workspace --locked | Passed; fresh executable used |
| npm run build:tui | Passed with strict TypeScript |
| npm test | 5 passed, native FFI exercised |
| npm run test:integration | 21 passed |
| Skipped tests | 0 |

**32 tests passed.** Detailed command output is in the prepared workspace's `test-results/m0-checks.log`.

The blocked-output RSS check measured roughly 128–156 KiB of engine growth across successful runs, comfortably below its 12 MiB assertion threshold. This is a short stress check, not a throughput benchmark or proof of all memory bounds.

Host-PTY checks restored exact termios settings and the alternate screen after normal quit (exit 0), SIGTERM (exit 0) and an injected exception (exit 1). A deliberate engine SIGKILL test verified that the UI marks failure and local PTY closure stops OpenSSH. All temporary manual fixture processes and keys were removed.

Initial failing tests exposed a strict-Serde unit-variant validation issue, then test-harness problems: unsafe key-file ancestry in /tmp, application-startup races, Ctrl+C accidentally enabled on the test renderer, current Nano prompt wording and Escape/Alt timing. The validation was fixed; the fixture and assertions were corrected; the final gate has no outstanding failures. Tests wait for actual application state and verify saved bytes rather than trusting command echoes.

## Remaining scope and limitations

M1: tab UI and complete multi-session workflow. M2: workspace splits/grid and focus. M3: TOML profiles, import and wizard. M4: structured SFTP and safe file operations. M5: complete configurable shortcuts, mouse menus, palette and saved layouts. M6: security/performance review, installers, release packaging and platform CI.

Password/MFA and dedicated ssh-agent authentication are not independently tested here. No credentials are persisted. macOS/Windows remain unverified. Rust process-level signal handling and slow-input shutdown deadlines require later hardening. Current protocol/session limits are deliberate. Neither uninterrupted SSH nor remote process persistence is promised.

The next milestone is **M1: independent sessions and tabs**, built on the tested session registry. Its gate must include UI switching/closing/renaming and session-failure isolation while retaining this M0 suite.
