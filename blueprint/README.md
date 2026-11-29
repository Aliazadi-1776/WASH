# WASH — Version 1.0 Blueprint

**WASH** is a terminal-native SSH workspace: a browser-like environment for managing multiple remote servers, running real interactive terminal applications, and transferring files without leaving the terminal.

> Your servers. One terminal. Zero clutter.

This archive is the product and engineering handoff for an AI coding agent. Read the documents in this order:

1. `docs/01-PRODUCT-SPEC.md` — what WASH is and what v1 must deliver.
2. `docs/02-ARCHITECTURE.md` — system boundaries, data flow, IPC and security.
3. `docs/03-UX-AND-INTERACTIONS.md` — screens, layouts, keyboard and mouse behavior.
4. `docs/04-FILE-MANAGER.md` — dual-pane file manager and transfer behavior.
5. `docs/05-IMPLEMENTATION-PLAN.md` — implementation milestones and repository structure.
6. `docs/06-ACCEPTANCE-TESTS.md` — definition of done and test matrix.
7. `prompts/MASTER-PROMPT.md` — paste this into your AI coding agent.
8. `design/wash-workspace-wireframe.svg` — visual direction / structural mockup.

## Fixed product decisions

- Product name: **WASH**
- Product type: terminal-native SSH workspace / SSH client
- Core: **Rust**
- TUI: **Node.js + TypeScript**
- TUI framework: **OpenTUI**, using its core API
- SSH transport: launch the system **OpenSSH** executable; do not implement SSH protocol in v1
- Local process / PTY management: Rust
- Embedded terminal rendering: OpenTUI `EmbeddedTerminalRenderable`
- File manager: **dual-pane** (Local ↔ Remote)
- Interaction model: **both mouse and keyboard**, plus guided wizard flows
- Layouts: browser-like tabs, split panes, 2×2 grid, saved layouts
- No mandatory remote agent or central server
- v1 targets: Linux first, macOS and Windows supported where the selected runtime/native dependencies permit

## Important engineering clarification

WASH is not a terminal emulator from scratch. OpenTUI's embedded terminal parses VT output and renders the terminal screen. Rust creates a local PTY and runs `ssh` inside it. OpenSSH then creates/uses the remote PTY when requested. WASH forwards bytes between the local PTY and the embedded terminal.

The local PTY is necessary because OpenSSH is a terminal-oriented interactive process. The remote PTY is requested by OpenSSH (`-tt`) so shells and full-screen programs behave like they do in a normal terminal.

## Suggested first command for the coding agent

Paste `prompts/MASTER-PROMPT.md` into the coding agent with this archive available as project context. Require it to inspect the current repository before editing, produce a plan, then implement in milestones with tests. Do not let it generate a giant untested code dump.
