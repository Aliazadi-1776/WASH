# WASH v1.0 — Product Specification

## 1. Product summary

WASH is a terminal-native workspace for SSH server administration. It combines:

- OpenSSH-powered connections
- Browser-like server tabs
- Multiple simultaneous terminal panes
- A real interactive terminal experience
- A dual-pane local/remote file manager
- Guided connection setup and keyboard-first power workflows
- Secure connection profiles and SSH config import

WASH should feel like a focused terminal application, not a graphical desktop app copied into a terminal.

## 2. Problem statement

A developer or server administrator often switches between:
- terminal windows or tabs for different servers,
- tmux for splitting sessions,
- a separate SFTP/file-transfer tool,
- shell commands for connecting and managing profiles,
- notes or config files for remembering hosts.

WASH brings the common workflow into one terminal-native workspace without replacing OpenSSH or requiring software on remote servers.

## 3. Target users

Primary:
- developers deploying and debugging applications,
- Linux users and self-hosters,
- system administrators managing a handful to dozens of servers,
- people who prefer terminal workflows but want easier session organization.

Secondary:
- learners who need a guided SSH setup flow,
- users who want visual file transfer without memorizing SFTP commands.

## 4. Product principles

1. **Terminal-first:** all core functionality works inside a terminal.
2. **OpenSSH-first:** reuse the user's system SSH configuration, keys, agent and host verification.
3. **Keyboard-first, mouse-capable:** keyboard shortcuts are complete; mouse support is not an afterthought.
4. **No remote agent required:** normal SSH and SFTP access is enough.
5. **Native interactive programs:** Vim, Neovim, htop, nano, tmux, shells and TUI apps should behave normally.
6. **Fast and quiet:** no telemetry, cloud account, background daemon or central service required.
7. **Safe by default:** never silently trust a host key, overwrite a file, or delete data.
8. **Progressive complexity:** wizard for setup, command palette and shortcuts for experts.

## 5. v1.0 scope

### P0 — required for v1.0

#### Application and connection management
- `wash` launches the interactive application.
- Detect whether OpenSSH client is installed and usable.
- Create, edit, delete and test named connection profiles.
- Connect using a profile or direct host.
- Read and import `~/.ssh/config` (including aliases, HostName, User, Port, IdentityFile, ProxyJump where practical).
- Use OpenSSH's normal host-key verification. Never bypass it by default.
- Support SSH keys and ssh-agent.
- Support password entry through the interactive SSH prompt. Do not persist passwords in plaintext.
- Show clear connection states: connecting, connected, reconnecting, disconnected, failed.
- Multiple independent SSH sessions.
- Close one session without affecting other sessions.

#### Terminal
- Each terminal pane is backed by its own OpenSSH process attached to a local PTY.
- Request remote PTY with `ssh -tt` for interactive shell sessions.
- Render output using OpenTUI `EmbeddedTerminalRenderable`.
- Forward keyboard input and terminal-generated responses to the local PTY.
- Correct resize propagation from OpenTUI → Rust PTY → OpenSSH → remote PTY.
- Support ANSI/VT sequences, colors, cursor movement, alternate screen, scrollback and terminal modes through the embedded terminal component.
- Test full-screen programs: Vim/Neovim, htop, nano and tmux.
- Handle process exit, broken pipe, network loss and application shutdown cleanly.
- Never interpret remote terminal output as trusted UI markup.

#### Workspace
- Tabs: create, select, rename, reorder if feasible, close.
- Split one workspace into multiple panes.
- Horizontal and vertical splits.
- 2×2 grid preset.
- Focus a pane; show active pane clearly.
- Each pane has its own session and terminal state.
- Pane resize and terminal resize propagation.
- Saved named layouts (local config only).
- A pane may show a connection picker / empty state before connecting.

#### File manager
- Dual-pane interface: Local on one side, Remote on the other.
- Navigate directories, parent directory, home, refresh.
- Select one or multiple files.
- Upload Local → Remote and download Remote → Local.
- Create directory, rename, delete with confirmation.
- Show file name, type, size, modified time where available.
- Transfer progress, speed where practical, cancel transfer.
- Queue multiple transfers.
- Handle permission errors, missing files, connection loss and collisions.
- Never overwrite silently.
- Local pane must use safe filesystem APIs and respect local permissions.
- Remote file operations must use SFTP-compatible operations; do not construct unsafe shell commands from file names.

#### UX and input
- Mouse click to focus/select tabs and panes.
- Mouse wheel scrolling in the focused terminal or file list.
- Middle-click on a tab closes it (configurable); middle-click inside terminal should follow terminal/paste conventions and must not unexpectedly close a tab.
- Right-click context menu where supported.
- Keyboard shortcuts for all major actions.
- Command palette.
- Guided connection wizard.
- Clear status bar and contextual shortcut hints.
- Terminal copy/paste support with safe bracketed-paste handling where supported.

#### Configuration and security
- TOML configuration.
- Store non-secret profiles in user config directory with restrictive permissions.
- Use SSH agent and normal key paths.
- Do not store passwords in config files.
- No secrets in logs, crash reports or process arguments.
- Validate imported SSH config and preserve unsupported directives rather than silently rewriting the user's source file.
- Never change user's `~/.ssh/config` during import.

### P1 — desirable if stable, otherwise post-v1.0
- Optional OS keychain-backed password helper using a dedicated askpass integration, only after security review.
- Reconnect with exponential backoff and bounded retries.
- Optional remote persistence integration with tmux (detect, attach, detach; do not install automatically).
- SSH tunneling / port forwarding UI.
- SFTP transfer resume where supported.
- Search/filter profiles.
- Theme selection.
- Export/import WASH profile bundles with secrets excluded by default.

### Explicitly out of scope for v1.0
- Implementing SSH cryptography or SSH protocol.
- Replacing OpenSSH.
- A custom terminal emulator.
- A remote daemon or mandatory server-side agent.
- Cloud sync or user accounts.
- Plugin marketplace.
- Built-in server monitoring dashboard.
- Arbitrary remote command automation across fleets.
- Remote desktop / graphical forwarding.
- Storing passwords in plaintext or using `sshpass`.
- Guaranteeing that an SSH connection never drops.
- Guaranteeing remote process persistence without tmux/systemd/nohup or another server-side mechanism.

## 6. Core user journeys

### Journey A — first launch
1. User runs `wash`.
2. WASH checks OpenSSH availability and displays actionable setup guidance if missing.
3. Welcome screen offers: Add server, Import SSH config, Open existing profile.
4. User completes the connection wizard.
5. WASH tests the connection without bypassing host-key verification.
6. User saves profile and opens a tab.

### Journey B — connect to saved server
1. User runs `wash`.
2. Dashboard lists profiles and recent sessions.
3. User selects a profile and presses Enter.
4. WASH launches OpenSSH in a local PTY.
5. Terminal becomes interactive.

### Journey C — manage multiple servers
1. User opens production, staging and database sessions.
2. User splits workspace into 2 or 4 panes.
3. User focuses panes with mouse or shortcuts.
4. Each session continues independently while another pane is focused.

### Journey D — transfer a file
1. User opens File Manager for a connected profile.
2. Local and remote directories are shown side by side.
3. User selects local files and triggers Upload.
4. Transfer queue shows progress and result.
5. Collisions require explicit overwrite confirmation.

### Journey E — recover after network loss
1. SSH process exits or transport fails.
2. WASH marks the session disconnected and preserves profile/workspace metadata.
3. User may reconnect manually or enable bounded automatic reconnect.
4. WASH must not claim that the remote shell/process survived unless a remote persistence mechanism (e.g. tmux) is actually in use.

## 7. Success criteria

- A new user can add and connect to a server using the wizard.
- An existing OpenSSH alias can be imported and connected.
- At least four independent SSH sessions can be displayed in a 2×2 grid on a reasonable terminal size.
- Vim/Neovim, htop, nano and tmux pass the interactive-terminal test suite on supported platforms.
- File upload/download works for small and large files, including filenames with spaces and non-ASCII characters.
- A disconnect in one pane does not crash or interrupt other panes.
- No plaintext passwords are written to disk or logs.
- All destructive file operations require confirmation.
- The application exits cleanly and restores the user's terminal mode.
