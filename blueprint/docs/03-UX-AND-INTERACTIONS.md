# WASH v1.0 — UX and Interaction Specification

## 1. Visual direction

- Dark, restrained, developer-tool aesthetic.
- Minimal chrome; terminal content gets the most space.
- Avoid gradients, excessive cards, giant icons, emoji-heavy UI and generic AI-generated dashboard styling.
- Use clear separators, compact labels and consistent spacing.
- Accent color: warm amber/orange or restrained green; use color semantically, not decoratively.
- Connection state must be readable without relying on color alone.
- Keep terminal text high contrast and preserve terminal colors.

## 2. Main workspace layout

```text
┌ WASH ───────────────────────────────────────────────────────────────────┐
│ [prod-api ●] [staging ●] [database ●] [+]                 ⌘K  Help  ⚙ │
├───────────────────────────────────────────┬────────────────────────────┤
│                                           │                            │
│  root@prod-api:~                          │  deploy@staging:~           │
│  $ systemctl status api                   │  $ journalctl -fu app      │
│                                           │                            │
│                                           │                            │
├───────────────────────────────────────────┴────────────────────────────┤
│ 1 prod-api  2 staging  3 database     3 sessions · 2 connected · WASH  │
└────────────────────────────────────────────────────────────────────────┘
```

## 3. Main areas

### Header
- Product mark/name WASH.
- Tabs for open sessions/workspaces.
- New tab action.
- Command palette hint.
- Settings/help entry.

### Tab strip
- Each tab has a short server/profile name.
- Connection indicator: connecting, connected, disconnected, error.
- Active tab clearly highlighted.
- Middle-click closes tab (configurable).
- Right-click opens tab menu.
- Tab close must not terminate another tab's session.

### Workspace canvas
- One or more panes.
- Each pane contains one terminal renderable or a purposeful empty state.
- Active pane border/header is visually distinct.
- Pane header shows profile, remote user/host and connection status.
- Split actions available from command palette and shortcuts.

### Status bar
- Active profile and session status.
- Current layout name.
- Transfer count/progress if transfers active.
- Contextual shortcuts.

## 4. Layout modes

- Single pane.
- Two panes vertical.
- Two panes horizontal.
- 2×2 grid.
- Nested split tree is supported in architecture, but UI may limit presets in v1.
- User can focus panes with keyboard and mouse.
- Resizing a pane must update the associated terminal dimensions.
- When a pane is too small to use, show a minimum-size warning or collapse behavior rather than corrupting terminal state.

## 5. Connection wizard

Steps:
1. Profile name.
2. Hostname/IP or SSH config alias.
3. Port (default 22).
4. Username.
5. Authentication:
   - Use SSH config/default identity.
   - Select identity file.
   - Use ssh-agent.
   - Password prompt (interactive; do not save by default).
6. Optional advanced settings:
   - ProxyJump / jump host (prefer referencing SSH config).
   - Custom SSH executable.
7. Test connection.
8. Save profile and connect.

Wizard rules:
- Validate required fields.
- Show a review screen before saving.
- Never change `~/.ssh/config`.
- Do not expose private key contents.
- If a host is unknown, let OpenSSH show its normal host-key confirmation.

## 6. Command palette

Examples:
- New SSH connection
- Open profile
- Close active tab
- Split right
- Split down
- Switch layout: grid
- Open file manager
- Reconnect active session
- Save current layout
- Import SSH config
- Open settings
- Quit WASH

Search is fuzzy if feasible. Every command should also have a keyboard shortcut where appropriate.

## 7. Suggested default shortcuts

Shortcuts must be configurable and displayed in help. Avoid hijacking keys needed by the remote shell while a terminal pane is focused. Use a documented leader-key model for app-level commands.

Suggested:
- `Ctrl+Shift+P`: command palette
- `Ctrl+Shift+T`: new connection tab
- `Ctrl+Shift+W`: close current tab
- `Alt+1..9`: switch tab
- `Ctrl+Shift+Right`: split right
- `Ctrl+Shift+Down`: split down
- `Alt+Arrow`: focus adjacent pane
- `Ctrl+Shift+F`: open file manager
- `F5`: copy selected file (file manager only)
- `F6`: move/rename action (file manager context)
- `F7`: create directory
- `F8`: delete (always confirm)

Do not reserve plain Ctrl+C, Ctrl+D, Ctrl+Z or Ctrl+W globally while terminal has focus; those keys have standard shell/process meanings. App shortcuts should use combinations unlikely to conflict or a configurable leader key.

## 8. Mouse behavior

- Left click tab: activate.
- Middle click tab: close tab.
- Right click tab: context menu.
- Left click pane: focus pane.
- Drag pane divider: resize pane if OpenTUI layout/input APIs support it reliably.
- Wheel over terminal: scroll terminal scrollback when terminal is not in application mouse-reporting mode; if the remote app has enabled mouse tracking, forward mouse events to the terminal instead.
- Wheel over file list: scroll file list.
- Click file row: select.
- Ctrl/Shift click: multi-select where supported.
- Double-click directory: enter.
- Double-click file: preview or open safe local preview; do not execute remote files.
- Middle-click inside terminal must not be interpreted as tab close.

## 9. File manager presentation

Use a full-screen view or workspace mode with two panes:
- Local pane (left by default)
- Remote pane (right by default)
- Active side highlighted
- Path bar per side
- File list with name/type/size/date
- Footer with actions and shortcut hints
- Transfer queue accessible without leaving file manager

Do not overload the file manager with terminal-only status information.

## 10. Empty, error and loading states

Every asynchronous action has:
- loading state,
- success state,
- actionable error state,
- retry/cancel where appropriate.

Examples:
- OpenSSH not installed.
- Connection refused.
- Host key changed.
- Authentication failed.
- SFTP subsystem unavailable.
- Permission denied.
- File already exists.
- Local path inaccessible.
- Transfer cancelled.
- Terminal process exited.
