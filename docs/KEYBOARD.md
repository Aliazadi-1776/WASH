# Keyboard and mouse

Use **Ctrl+Space** or **F12**, release the key(s), then press an action key within three seconds. **Use F12 on native Windows**, where Node console input can drop Ctrl+Space. F12 twice sends a native F12 to the remote program; Ctrl+Space twice sends NUL. The footer shows the available keys. This is WASH's primary keyboard workflow; host terminals often consume Ctrl+Shift+T/C/V/P before an application can receive them. Existing Ctrl+Shift bindings are optional aliases. Nothing changes the host terminal's shortcuts.

| After Ctrl+Space or F12 | Action |
|---|---|
| T (or N) | New independent SSH tab |
| 1…9 | Switch to that tab |
| P | Search actions, saved servers/layouts and open tabs |
| C / V | Copy selection / paste |
| S | Show / hide saved servers |
| D | Connect another server beside the focused pane |
| Z | Zoom / restore the focused pane |
| M | Open context menu; ↑↓ / Enter select, Escape closes |
| W / X | Close tab / focused pane |
| G | Create 2×2 grid |
| Arrows | Resize focused pane in that direction |
| U | Updates: automatic checks/downloads, install and restart |
| R / H / Q | Reconnect / help / quit |
| Escape | Cancel prefix |
| Ctrl+Space again | Send NUL to the remote process |

**Commands** exposes split right/down, import SSH config, add/edit/duplicate/favorite/delete profiles, save/open layouts and **Copy visible terminal screen**. Type part of a command name, use ↑↓ and Enter. Escape returns to the previous session. Copy visible terminal screen copies currently visible VT cells; it does not copy hidden scrollback. In input fields, Shift+arrows selects text for Ctrl+Space then C.

Double-click a pane header to zoom it; double-click again restores the previous split geometry. Ctrl+Space then Z does the same. Alt+Arrow can change the zoomed pane, and hidden sessions keep running. Terminal-text double clicks remain selection gestures.

Saved profile **Password (save)** accepts typing and paste, displays bullets and cannot copy its password. Enter saves; F5 saves/connects. The OS keyring keeps the password; leave a reopened field blank to retain it. Forget saved password (or Ctrl+Shift+Delete in the editor) takes effect on Save.

The server sidebar has a visible × close button. Escape closes it when its search/list has focus. Ctrl+Space then D opens a blank pane beside the first server; enter the second server address and Enter, or choose a saved server for that pane. Escape cancels the empty pane and preserves the original SSH session.

In any connection form (including an empty split), **Saved servers / F4** searches real saved profiles by name, host or group. Enter/click connects in that exact pane with its saved authentication; Escape preserves the form draft.

Connection fields use Tab / Shift+Tab and Enter to connect. The profile editor uses Tab / Shift+Tab; ↑↓ changes authentication/favorite, Enter saves, **F5 saves and connects**. Saved server search/list switches with Tab; arrows select, Enter opens, F2 edits, Delete asks before removal and plain Space toggles favorite. Confirmation dialogs accept Enter/Y or Escape/N. Shift+F10 opens the pane context menu. Modal dialogs block background terminal input.

| Mouse / optional shortcut | Action |
|---|---|
| New tab / +; Ctrl+Shift+T or N | New SSH tab, if host delivers the keys |
| Tab title; Alt+1…9 | Switch tab |
| Right-click tab title | Rename / reconnect / close |
| Tab × / middle click on tab | Close tab |
| Split menu; Ctrl+Shift+Right / Down / G | Split right / down / 2×2 grid |
| Click pane; Alt+Arrow | Focus pane |
| Drag divider | Resize panes |
| Copy; Ctrl+Shift+C / Ctrl+Insert | Copy selection |
| Paste; Ctrl+Shift+V / Shift+Insert; middle click in terminal/input | Paste |
| Servers; Ctrl+Shift+S | Saved servers |
| Help; Ctrl+Shift+H | Help |
| Commands; Ctrl+Shift+P | Search commands |

Middle click in terminal/input reads PRIMARY, falling back to CLIPBOARD. Middle click on a **tab** closes it. Selection copies to both selections. Copy retains the last terminal selection after a toolbar click. Native remote application mouse handling takes precedence unless Shift requests a local gesture. Plain Ctrl+C/D/Z/W, Enter, Tab, arrows, function keys and Escape retain the focused remote program's meanings. Paste follows its bracketed-paste mode.

## Clipboard access

A failed, unavailable or timed-out desktop read opens **Clipboard access**. **R** retries the actual desktop API. **A** explicitly asks the host terminal via OSC52; a supporting terminal may show its own permission prompt. WASH cannot create a desktop permission grant or override a denial. Escape cancels and removes the pending request. Unsupported terminals receive a timed-out/manual fallback, not a false success. **T** returns to the host terminal's Copy/Paste menu; Shift+right click opens it in common terminals. Host shortcuts, such as Ctrl+Shift+V, can also paste directly as terminal input.

Clipboard reads/writes are bounded to 1 MiB and are never logged or saved. A delayed desktop paste is cancelled if focus changes. Bindings remain fixed; configurable bindings are outstanding.
