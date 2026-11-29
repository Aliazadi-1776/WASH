# WASH
## Complete Product, Architecture & Development Specification

You are acting as a principal software architect, senior Rust engineer, terminal UI engineer, and product designer.

Your task is to design and build **WASH**, a modern, terminal-native SSH workspace for developers, system administrators, and people who manage multiple Linux servers.

This is not a basic SSH wrapper, a collection of terminal tabs, or a graphical dashboard.

WASH should provide a cohesive workspace where users can connect to multiple servers, operate interactive terminals, manage files, and organize their server workflows without leaving the terminal environment.

Your responsibility is to build a real, usable, production-minded application — not a mockup or a prototype that only looks functional.

---

# 1. Product Vision

WASH is a terminal-native workspace for server management.

The user runs:

```bash
wash
```

And enters a dedicated interactive environment.

Inside this environment, the user should be able to:

- Connect to multiple servers.
- Keep multiple SSH sessions open simultaneously.
- Switch between server sessions using tabs.
- Split the workspace horizontally and vertically.
- Arrange terminals in grid layouts.
- Run different commands on different servers simultaneously.
- Use interactive terminal applications normally.
- Manage local and remote files.
- Save server connection profiles.
- Reconnect to disconnected servers.
- Manage SSH configurations and credentials.
- Navigate the application using both keyboard and mouse.

The experience should feel like a thoughtfully designed terminal application, not a website pretending to be a terminal.

### Product philosophy

1. Terminal first.
2. Minimal but powerful.
3. Fast and responsive.
4. Native-feeling interactions.
5. Keyboard-friendly, mouse-capable.
6. No unnecessary visual complexity.
7. Real functionality over decorative UI.
8. Reliable SSH and terminal behavior above everything else.

---

# 2. Technology Stack

Use the following architecture as the foundation.

## Core Engine

**Rust**

Rust is responsible for:

- Process lifecycle management.
- Local PTY creation and management.
- OpenSSH process execution.
- SSH session lifecycle.
- Terminal input/output transport.
- Terminal resizing.
- Connection state management.
- Configuration management.
- Secure credential integration.
- File transfer coordination.
- Communication with the UI layer.

Use established Rust libraries wherever appropriate.

Evaluate libraries such as:

- `portable-pty`
- `tokio`
- `serde`
- `serde_json`
- `tracing`

Do not introduce dependencies without understanding their purpose.

## Terminal UI

**Node.js + TypeScript + OpenTUI Core**

The UI layer is responsible for:

- Rendering the workspace.
- Terminal panes.
- Tabs.
- Split layouts.
- Server navigation.
- Connection wizard.
- Command palette.
- File manager interface.
- Keyboard and mouse interactions.
- Application-level state.

Use OpenTUI Core directly.

Do not assume React or another rendering framework is required. Verify the actual OpenTUI APIs and current supported functionality before implementation.

## SSH Transport

**OpenSSH**

Do not implement the SSH protocol yourself.

Use the installed OpenSSH client as the actual SSH transport.

WASH should orchestrate OpenSSH and provide a better working environment around it.

Support existing SSH configuration and standard OpenSSH behavior wherever possible.

---

# 3. Critical Architecture: Terminal Correctness

This is one of the most important parts of the project.

Do not sacrifice terminal compatibility for UI convenience.

Applications such as the following must work correctly inside WASH:

- Vim / Neovim
- Nano
- Htop
- Tmux
- Less
- Top
- Interactive shells
- Applications using ANSI escape sequences
- Applications using alternate screen buffers
- Applications requiring terminal resizing

## Required architecture

Use a proper PTY-based architecture.

The intended flow is:

```text
                 WASH APPLICATION
                        |
              Node.js / OpenTUI
                        |
                 UI Bridge Layer
                        |
                   Rust Engine
                        |
                Local PTY Manager
                        |
                  OpenSSH Process
                        |
                   SSH Connection
                        |
                  Remote PTY
                        |
                 Remote Shell
```

Rust owns the process and PTY lifecycle.

Node.js receives terminal output and forwards user input.

The terminal renderer must correctly interpret terminal escape sequences and interactive terminal behavior.

Important:

- Do not simulate a terminal using ordinary text widgets.
- Do not treat terminal output as plain strings.
- Preserve raw terminal bytes.
- Handle terminal resize events.
- Support terminal control sequences.
- Handle process termination and reconnection correctly.
- Avoid blocking the UI while SSH operations are running.

For the initial implementation, validate the architecture with real interactive applications before building the rest of the product.

---

# 4. Workspace UI

The workspace is the main interface of WASH.

It should be minimal, clean, information-dense, and carefully structured.

Avoid excessive borders, unnecessary icons, decorative panels, and generic AI-generated dashboard aesthetics.

## Main layout

The workspace should contain:

### A. Header

Display:

- WASH identity.
- Current workspace.
- Active connection information.
- Connection status.
- Current layout controls.
- Command palette shortcut.

The header must remain compact.

### B. Server Sidebar

The sidebar provides access to:

- Saved servers.
- Active connections.
- Recent connections.
- Server groups.
- Connection status.

Users should be able to connect, disconnect, and switch between servers without navigating through complicated menus.

### C. Workspace Area

This is where terminal panes are rendered.

Support:

- Single terminal.
- Multiple tabs.
- Horizontal split.
- Vertical split.
- Multiple terminal panes.
- 2-column layouts.
- 2x2 grid layouts.
- Adjustable pane sizes.
- Focus switching.
- Closing individual panes.

Each pane must maintain its own independent terminal session.

### D. Status Area

Show useful information without overwhelming the interface:

- Active server.
- Connection state.
- Current shell or session information when available.
- Relevant keyboard shortcuts.

Do not fill the interface with unnecessary system statistics.

---

# 5. Tabs, Splits and Multiple Sessions

This is a core feature, not an optional enhancement.

Users must be able to maintain multiple independent SSH connections.

Examples:

```text
[ Production ] [ Staging ] [ Database ] [ + ]
```

A user should be able to:

- Open a new tab.
- Connect a different server in a new tab.
- Rename a tab.
- Close a tab.
- Switch between tabs.
- Split the active terminal.
- Create multiple splits.
- Change focus between panes.
- Resize splits.
- Close a single pane without closing unrelated sessions.

Every terminal session must have independent state.

Closing one pane must not accidentally terminate other sessions.

Support saving and restoring workspace layouts where practical.

Define clearly what happens when:

- The remote server disconnects.
- The network disappears.
- The SSH process exits.
- The application is closed.
- A user attempts to reconnect.
- A session cannot be restored.

Never claim that an actual remote shell process survives a broken SSH connection unless that behavior is explicitly implemented using a mechanism such as tmux.

---

# 6. Server Connection System

Build a proper connection management experience.

## Connection Wizard

Users should be able to create a connection using a guided interface.

Fields:

- Server name.
- Hostname or IP address.
- Port.
- Username.
- Authentication method.
- Password or key selection.
- Private key path.
- Optional SSH arguments.
- Connection group.

Authentication methods should include:

- SSH private key.
- SSH agent.
- Password, where securely supported.

The wizard should validate required fields and provide useful errors.

## Saved Connections

Users should be able to:

- Save a connection.
- Edit a connection.
- Delete a connection.
- Duplicate a connection.
- Organize connections into groups.
- Mark favorite servers.
- Reconnect to a saved server.

## SSH Configuration Import

Support importing existing entries from:

```text
~/.ssh/config
```

Respect standard OpenSSH configuration behavior where possible.

Do not silently overwrite existing configuration.

Do not expose private key contents in the UI or logs.

## Security Requirements

Security is mandatory.

- Never store passwords as plaintext.
- Never disable host key verification by default.
- Never use `sshpass`.
- Never place passwords in process arguments.
- Never log credentials.
- Protect private key access.
- Respect SSH host key checking.
- Provide clear warnings for unknown or changed host keys.
- Prefer the operating system's secure credential storage when available.

---

# 7. File Manager

WASH must include a dual-pane file manager.

The purpose is to manage files between the local machine and remote servers.

Concept:

```text
+---------------------------+---------------------------+
| LOCAL                     | REMOTE                    |
+---------------------------+---------------------------+
| home/                     | /var/www/                 |
| Documents/                | html/                     |
| Downloads/                | logs/                     |
| projects/                 | backups/                  |
+---------------------------+---------------------------+
| Local machine             | Connected server         |
+---------------------------+---------------------------+
```

## Required functionality

- Browse local directories.
- Browse remote directories.
- Upload files.
- Download files.
- Create directories.
- Rename files.
- Delete files.
- Copy files.
- Display file sizes.
- Display file permissions where available.
- Show transfer progress.
- Handle transfer errors.
- Confirm destructive operations.
- Handle filename collisions.

## Implementation Requirements

Use a proper SFTP-compatible implementation.

Do not parse the output of `ls` to implement remote file management.

Do not construct shell commands by interpolating user-controlled file paths.

File operations must be handled safely and independently of the visual interface.

Keep the file manager integrated into the WASH workspace rather than turning it into an unrelated external application.

---

# 8. Interaction Design

WASH must support both keyboard and mouse.

Keyboard shortcuts should be consistent and discoverable.

Implement a command palette for important actions.

Example commands:

```text
Connect to Server
New SSH Tab
Close Current Tab
Split Horizontally
Split Vertically
Switch Pane
Open File Manager
Reconnect
Open Settings
```

The exact shortcut mapping should be designed and documented.

Mouse interactions should include:

- Clicking tabs.
- Selecting servers.
- Focusing terminal panes.
- Resizing split panes.
- Navigating file lists.
- Opening context menus.

Do not make mouse interaction mandatory for normal workflows.

---

# 9. Visual Design Direction

The interface should feel like a serious developer tool.

Design principles:

- Minimal.
- Clean.
- Modern.
- Dense but readable.
- Consistent spacing.
- Strong typography.
- Restrained colors.
- Clear hierarchy.
- Subtle borders.
- Useful status indicators.

Avoid:

- Excessive gradients.
- Large rounded cards everywhere.
- Unnecessary animations.
- Huge empty areas.
- Dashboard-style charts.
- Decorative elements that consume terminal space.
- Generic AI-generated SaaS aesthetics.

The terminal must remain the primary visual focus.

Design the UI as a coherent system, not a collection of unrelated components.

---

# 10. Configuration and Data

Create a well-defined configuration system.

Separate:

- Application settings.
- Server profiles.
- Workspace layouts.
- Session metadata.
- UI preferences.

Define a clear storage format and version it.

Support migration of configuration formats in future releases.

Do not store sensitive credentials in ordinary configuration files.

---

# 11. Error Handling and Reliability

Every important operation must have a defined error state.

Examples:

- SSH authentication failed.
- Host unreachable.
- Host key changed.
- Connection timeout.
- SSH process exited.
- SFTP operation failed.
- Transfer interrupted.
- Invalid configuration.
- Missing OpenSSH executable.
- Unsupported terminal capability.

Errors must be understandable and actionable.

Do not silently swallow errors.

Do not leave dead sessions or orphaned processes.

Make cleanup behavior explicit.

---

# 12. MVP / Version 1 Scope

Build WASH in carefully controlled milestones.

Do not attempt to implement every feature at once.

## Milestone 0 — Technical Foundation

Goal: Prove that the architecture works.

Implement:

- Rust engine.
- Node.js + TypeScript UI shell.
- OpenTUI integration.
- Rust ↔ Node communication.
- Local PTY.
- OpenSSH process management.
- One real SSH connection.
- Terminal input/output forwarding.
- Terminal resizing.
- Proper process cleanup.

Acceptance criteria:

1. Connect to a real SSH server.
2. Open a remote shell.
3. Run ordinary commands.
4. Open Vim or Neovim.
5. Edit text successfully.
6. Open Htop.
7. Resize the terminal.
8. Exit cleanly.
9. Verify that terminal input/output is not corrupted.

Do not move forward until these tests pass.

## Milestone 1 — Multiple Sessions

Implement:

- Multiple SSH connections.
- Independent session state.
- Tab management.
- Connection status.
- Disconnect handling.
- Reconnection.

## Milestone 2 — Workspace Layouts

Implement:

- Horizontal split.
- Vertical split.
- Multiple panes.
- Pane focus.
- Pane resizing.
- Grid layout.
- Session-aware workspace state.

## Milestone 3 — Connection Management

Implement:

- Connection wizard.
- Saved server profiles.
- SSH config import.
- Authentication selection.
- Server groups.
- Favorites.
- Connection validation.

## Milestone 4 — File Manager

Implement:

- Local file browsing.
- Remote file browsing.
- Upload.
- Download.
- Rename.
- Delete.
- Directory creation.
- Transfer progress.
- Collision handling.

## Milestone 5 — Polish and Release

Implement:

- Command palette.
- Keyboard shortcuts.
- Mouse interactions.
- Settings.
- Configuration migration.
- Error handling.
- Logging.
- Documentation.
- Packaging.
- Installation instructions.

---

# 13. Testing Requirements

Do not consider a feature complete merely because it renders correctly.

Test real behavior.

At minimum, validate:

### Terminal

- Bash.
- Vim / Neovim.
- Nano.
- Htop.
- Tmux.
- ANSI colors.
- Unicode.
- Terminal resize.
- Alternate screen behavior.

### SSH

- Password authentication.
- Private key authentication.
- SSH agent.
- Invalid credentials.
- Unknown host.
- Changed host key.
- Network interruption.
- Reconnection.

### Workspace

- Multiple sessions.
- Multiple tabs.
- Multiple splits.
- Closing one pane.
- Switching focus.
- Restoring layouts.

### File Manager

- Upload.
- Download.
- Rename.
- Delete.
- Large file transfer.
- Filename collisions.
- Interrupted transfers.
- Permission errors.

### Security

- No plaintext passwords.
- No credentials in logs.
- No credentials in process arguments.
- Host key verification enabled.
- Safe handling of file paths.

---

# 14. Development Rules

Follow these rules throughout development.

1. Inspect the existing repository before changing anything.
2. Read all supplied project documentation.
3. Verify current library APIs before using them.
4. Do not invent APIs or use outdated examples.
5. Do not create fake functionality.
6. Do not replace real SSH behavior with simulated output.
7. Do not implement the SSH protocol from scratch.
8. Do not use shell output parsing as a substitute for proper file APIs.
9. Keep Rust and TypeScript responsibilities clearly separated.
10. Use modular, maintainable architecture.
11. Write tests for important behavior.
12. Document architectural decisions.
13. Keep the application runnable after each milestone.
14. Avoid unnecessary dependencies.
15. Do not silently remove or rewrite existing functionality.

When a technical decision is uncertain, investigate it and explain the trade-offs before committing to an architecture.

If a library cannot support a required behavior, identify the limitation and propose a technically valid alternative.

---

# 15. Required Project Structure

Design a maintainable repository structure.

A possible starting point:

```text
wash/
├── apps/
│   └── tui/
│       ├── src/
│       ├── package.json
│       └── tsconfig.json
│
├── crates/
│   └── wash-engine/
│       ├── src/
│       │   ├── pty/
│       │   ├── ssh/
│       │   ├── sessions/
│       │   ├── files/
│       │   ├── config/
│       │   └── bridge/
│       └── Cargo.toml
│
├── docs/
├── tests/
├── scripts/
├── Cargo.toml
└── README.md
```

This structure is a starting point, not an excuse to force unnecessary abstractions.

Choose the final structure based on actual implementation requirements.

---

# 16. What You Must Do First

Do not immediately generate hundreds of lines of code.

Start by doing the following:

### Step 1 — Understand

Read the entire specification and inspect the existing repository.

Identify:

- Existing code.
- Existing dependencies.
- Runtime requirements.
- Build requirements.
- Technical limitations.

### Step 2 — Architecture

Present:

- Final architecture.
- Rust ↔ Node communication design.
- PTY lifecycle.
- OpenSSH process lifecycle.
- Terminal data flow.
- Session management model.
- Configuration model.
- File transfer architecture.

Explain important technical decisions.

### Step 3 — Risk Analysis

Identify the hardest engineering challenges.

In particular:

- OpenTUI terminal rendering compatibility.
- Raw PTY data transport.
- Terminal resize propagation.
- Interactive terminal compatibility.
- Multiple independent sessions.
- SFTP integration.
- Cross-platform process management.

### Step 4 — Implementation Plan

Create a concrete task list for Milestone 0.

Each task must have:

- A clear objective.
- Expected files.
- Implementation details.
- Acceptance criteria.

### Step 5 — Build

Start implementing Milestone 0.

Do not jump to the file manager or visual polish before proving the terminal architecture.

---

# 17. Definition of Success

WASH v1.0 is successful when a user can:

1. Run `wash`.
2. Enter a clean terminal workspace.
3. Add or select a server.
4. Connect using SSH.
5. Use a real interactive remote terminal.
6. Open multiple SSH sessions.
7. Organize them using tabs and splits.
8. Move between sessions without losing unrelated sessions.
9. Manage local and remote files.
10. Reconnect when a connection is interrupted.
11. Use the application reliably without terminal corruption.

The result must be a real, working application with a consistent user experience.

Do not optimize for the appearance of progress.

Optimize for a product that actually works.

**Build WASH as a serious terminal-native server workspace, not another basic SSH client.**