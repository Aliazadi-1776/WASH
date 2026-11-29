# WASH v1.0 — Implementation Plan

## 1. Repository structure

```text
wash/
├── Cargo.toml
├── pnpm-workspace.yaml
├── package.json
├── README.md
├── LICENSE
├── docs/
│   ├── PRODUCT-SPEC.md
│   ├── ARCHITECTURE.md
│   ├── UX.md
│   └── SECURITY.md
├── crates/
│   └── wash-engine/
│       ├── Cargo.toml
│       └── src/
│           ├── main.rs
│           ├── ipc/
│           ├── process/
│           ├── pty/
│           ├── session/
│           ├── ssh/
│           ├── sftp/
│           ├── config/
│           └── platform/
├── packages/
│   ├── tui/
│   │   ├── package.json
│   │   └── src/
│   │       ├── main.ts
│   │       ├── app/
│   │       ├── components/
│   │       ├── workspace/
│   │       ├── terminal/
│   │       ├── connections/
│   │       ├── file-manager/
│   │       ├── wizard/
│   │       ├── command-palette/
│   │       ├── state/
│   │       └── ipc/
│   └── protocol/
│       ├── schemas/
│       └── generated/
├── scripts/
│   ├── dev.sh
│   ├── build.sh
│   └── package.sh
└── tests/
    ├── integration/
    ├── fixtures/
    └── manual/
```

The AI agent may refine this layout, but must preserve the separation between Rust engine, Node TUI and protocol schemas.

## 2. Milestones

### M0 — Repository and technical spike
- Inspect environment and current repository.
- Confirm OpenTUI + Node version + native package compatibility.
- Create minimal OpenTUI app.
- Create Rust engine process.
- Establish IPC.
- Verify one PTY-backed OpenSSH session can feed `EmbeddedTerminalRenderable`.
- Verify input, resize and exit.
- Do not proceed until Vim and htop are tested.

Deliverable: one working SSH terminal pane.

### M1 — Reliable terminal sessions
- Session registry and IDs.
- Process lifecycle and exit events.
- Backpressure and bounded buffers.
- Multiple independent SSH processes.
- Reconnect state (manual first).
- Graceful cleanup.
- Terminal tests.

Deliverable: several tabs, independent sessions.

### M2 — Workspace UX
- Tabs.
- Vertical/horizontal split.
- 2×2 grid.
- Focus handling.
- Resize propagation.
- Mouse and keyboard.
- Command palette.
- Saved layouts.

Deliverable: multi-server workspace.

### M3 — Profiles and onboarding
- Config model and migration/versioning.
- Connection wizard.
- SSH config import.
- OpenSSH detection.
- Host key behavior.
- SSH agent and identity selection.
- Error states.

Deliverable: onboarding and reusable profiles.

### M4 — File manager
- Local file provider.
- Remote SFTP provider.
- Dual pane.
- Transfers and progress.
- Rename/create/delete.
- Collision confirmation.
- Error recovery.

Deliverable: useful file manager.

### M5 — Hardening and release
- Security review.
- Cross-platform CI.
- Stress tests.
- Packaging.
- Installer/documentation.
- Version and changelog.
- Release candidate.

Deliverable: WASH 1.0.0.

## 3. Engineering rules for the coding agent

- Work in small vertical slices.
- Compile and test after every milestone.
- Do not leave fake/mock functionality presented as complete.
- Do not create placeholder buttons that do nothing.
- Do not use `TODO` as a substitute for required v1 functionality.
- Keep modules small and interfaces explicit.
- Add unit tests for state transitions, config parsing, IPC framing and file operation safety.
- Add integration tests using a local SSH test server/container where feasible.
- Do not require access to a production server for CI.
- Document platform limitations honestly.
- If an upstream library API differs from assumptions, inspect installed package source and official docs rather than inventing methods.
- Pin dependency versions only after verifying current releases.
- Keep user-facing errors concise and actionable.
- Never log credentials, private key data or terminal contents by default.

## 4. Definition of done for each milestone

A milestone is done only when:
- code compiles,
- tests pass,
- the feature is manually exercised,
- errors and cleanup are covered,
- docs are updated,
- no core interaction is represented by a nonfunctional mock.
