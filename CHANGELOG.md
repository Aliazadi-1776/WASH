# Changelog

## 0.9.0 — SFTP files and transfer queue — 2026-12-02

- Integrated local/remote panes with path history, filter, multi-selection, metadata, saved-server selection and keyboard/mouse actions. F12 F opens files; F10 returns to live terminals.
- Binary SFTP v3 over system OpenSSH pipes; key/agent/config, first-use host confirmation and endpoint-bound Linux/Windows saved passwords. No shell command file operations.
- Bounded two-worker streaming queue with byte progress, cancel, retry and explicit skip/rename/regular-file overwrite decisions. No implicit folder merge or recursive symlink traversal. Partial paths and skipped links are visible.
- Safe local/remote create, rename and confirmed deletion; opaque paths retain difficult filenames. Protect active file work from update installation.
- Real OpenSSH/AsyncSSH peers, streamed hash comparisons, short reads, interrupted connections, permission errors, queue isolation, hostile names, trust checks and native Linux/Windows tests. Queue persistence and byte-range resume remain outside this release.


## 0.8.0 — Windows saved passwords and automatic updates — 2026-12-02

- Store Windows SSH passwords in user-scoped Credential Manager; use the existing masked profile field and normal saved-server/split workflow.
- Bind the credential to exact connection settings. Keep passwords out of TOML, argv, environment and terminal output; preserve manual host-key confirmation and hidden fallback input.
- Consume Windows saved passwords once per SSH session with an owner-restricted kernel semaphore. Drain and close ConPTY when SSH exits so authentication failure/exit does not leave a running status behind.
- Check releases on launch and daily, download compatible updates in the background, validate GitHub SHA-256/size, and expose keyboard/mouse update controls (F12 U).
- Install AppImage and managed per-user bundles from the app; hand verified Windows/DEB/RPM packages to native installers. Wait for this window's SSH sessions to close. Source checkouts receive update/build instructions.
- Add native Windows vault/SSH/restart/split/first-use/fallback tests, updater transport/state/UI tests, and an actual bundle upgrade/launch check.

## 0.7.0 — native Linux application window — 2026-12-02

- Replace external terminal launchers with WASH’s own GTK4 window and embedded VTE terminal. Native title bar, pixel icon and window controls; no Terminal tab bar or settings menu.
- Keep the existing OpenTUI/Rust/OpenSSH application inside a real host PTY, including resize and graceful shutdown.
- Route desktop clipboard/PRIMARY operations through the focused GTK window using private, bounded IPC. Add native Ctrl+Shift+C/V shortcuts.
- Include the native Linux window in source builds, portable bundles, DEB/RPM and AppImage. Declare GTK/VTE dependencies and retain headless `--cli-only` builds.
- Test real native windows, keyboard help, clipboard, resize and close from source, bundles and installed packages on disposable X11/Wayland displays. Windows native app packages and source builds remain available.

## 0.6.2 — Windows and Linux desktop identity — 2026-12-02

- The Linux menu launches a dedicated WASH window with the `_W` icon and matching Wayland application id / X11 class, instead of grouping it under the default terminal.
- A shared `wash-app` launcher serves source installs, DEB/RPM and AppImage desktop launch. Ptyxis runs standalone so its custom app id takes effect and an AppImage remains mounted until the window closes. kitty, foot and xterm provide compatible alternatives.
- Windows adds a native GUI launcher with the embedded `_W` EXE icon, a dedicated system console, large/small window icons and AppUserModelID for separate taskbar grouping. Both installer and source shortcuts target the app launcher and register the matching identity; CLI usage keeps the current terminal.
- AppImage `--install-app` registers the real AppImage file and pixel icon, without shortcuts into a temporary mount; `--uninstall-app` removes integration and retains user profiles.
- CLI usage remains available inside any terminal. Desktop host requirements and upgrade instructions are documented; package removal preserves user data.
- Regression tests cover host selection, app identity arguments, literal argument forwarding, headless help/version, desktop registration and AppImage dispatch.
- Windows desktop tests extract the actual EXE icon, compare it with WASH's ICO and inspect a real visible console window's identity/icons while running the native CLI.

## 0.6.1 — native installation packages — 2026-11-30

- Windows per-user EXE installer with pixel icon, Start-menu/optional desktop shortcuts and standard uninstaller.
- DEB and RPM packages with declared system dependencies, menu integration and CLI launcher; relocatable type-2 AppImage with terminal-aware AppRun.
- Actual install, native PTY/ConPTY execution and uninstall checks, including preservation of profile and user-created files. AppImage tool/runtime pins are checksum verified.
- Portable archives and independent source builds remain available.

## 0.6.0 — native app launchers and public source builds — 2026-11-29

- Exact pixel `_W` icon in SVG/PNG/ICO, optional per-user Linux application and Windows Start-menu installers. CLI/source execution remains independent.
- Cross-platform build/test entry points, Windows `.cmd` launcher and Node execve fallback, native engine discovery and Windows SSH-config home lookup.
- Native Linux/Windows CI with loopback OpenSSH/PTY/ConPTY, profile/split/installer checks and portable runtime packages with checksums/third-party notices.
- F12 prefix fallback for native Windows Node console input; doubled F12 retains native remote-key encoding. Child OpenSSH/Node PTYs preserve the launching shell PATH.
- Complete README, Persian installation guide and keyboard reference. Saved passwords remain Linux Secret Service only; Windows uses interactive passwords or keys/agent.


## 0.5.1 — choose a saved server inside a split — 2026-11-29

- Saved servers / F4 in the connection form opens a focused profile picker with name/host/group search. Selection connects in the same pane and reuses saved authentication.
- Escape preserves the draft and focus; empty saved lists do not connect. Blank-host/invalid-port errors give readable instructions.
- Tests cover distinct loopback SSH servers, preserved first session, mouse/keyboard/cancel and stored-password reuse across resized split PTYs.

## 0.5.0 — saved passwords and pane zoom — 2026-11-29

- Masked Password (save) in server editor; libsecret/GNOME Keyring persistence, automatic OpenSSH login, replace/forget/delete and no plaintext config/argv/env/log storage.
- Saved servers open directly at startup; double-click login returns keyboard focus to the SSH pane. CLI test/demo configuration is isolated from personal profiles.
- Profile/endpoint binding, one-use askpass helper, real host-key confirmation and hidden manual fallback; bounded cancellable keyring workers preserve terminal responsiveness.
- Double-click pane header or Ctrl+Space then Z to zoom/restore without reconnecting. Hidden sessions continue running; original split geometry is retained.
- One small Rust dependency (zeroize) and the optional official libsecret-tools utility; no alternate SSH implementation. SFTP remains outstanding.

## 0.4.3 — discoverable sidebar, second server and launcher — 2026-11-29

- New `wash-ssh` launcher avoids collision with the system Wi-Fi scanner named `wash`; the system command is preserved.
- Visible sidebar close button, Ctrl+Space then S toggle, and Escape closes a focused sidebar.
- Ctrl+Space then D / Connect another server on right opens an empty pane for a different server; cancel preserves the first session. Existing split behavior remains available.
- Added a real two-server integration covering independent SSH sessions and every sidebar close route. No new dependency.

## 0.4.2 — clipboard and keyboard corrections — 2026-11-29

- Fixed a production paste failure caused by passing a MIME parameter rejected by OpenTUI. Regression exercises the actual WASH UI with native desktop CLIPBOARD/PRIMARY.
- In-place clipboard recovery: real desktop retry and explicit OSC52 request using ordered NativeSession output. Supporting terminals own permission prompts; unsupported terminals get an honest manual fallback.
- Primary keyboard workflow: Ctrl+Space, release, then T/P/C/V/S/H, digits, W/X, arrows or Q. Host Ctrl+Shift shortcuts remain optional aliases. Fixed server-list Space swallowing Ctrl+Space.
- Keyboard menus, F5 profile save/connect, command access to import/profile/layout actions, keyboard pane resizing and Copy visible terminal screen. Async paste cancels on focus changes.
- No new dependency.

## 0.4.1 — visual refinement — 2026-11-29

- Amber active tabs with real tab numbers, clearer pane headers and consistent dark surfaces.
- Framed connection form, readable placeholders, visible field focus and compact toolbar hover states.
- Process-state badge and actual tab/pane counts in the footer.
- Searchable Commands / Ctrl+Shift+P for implemented actions, tabs, saved servers and layouts; mouse/keyboard operation and focus restoration.
- No new application or test dependency.

## 0.4.0 — Milestone 3 — 2026-11-28

- Saved server sidebar, search, groups/favorites, profile edit/duplicate/delete and save/connect form.
- Rust-owned atomic versioned TOML with private permissions, bounded input and concurrent writer lock.
- Read-only SSH alias/Include import with preview and duplicate suppression.
- Automatic/key/agent/password choices; secrets stay in the OpenSSH PTY. Actual isolated-agent and password tests.
- Save/restore layout metadata into fresh independent SSH sessions; rename/delete saved layouts.
- Modal input isolation and toolbar overflow at narrow widths; updated Persian quick guide.

## 0.3.0 — Milestone 2 — 2026-11-28

- Nested horizontal/vertical splits, 2×2 grid, mouse/Alt+Arrow focus and draggable dividers.
- Independent pane close, preserved tab layouts and bounded pane counts.

## 0.2.0 — Milestone 1 and usability correction — 2026-11-28

- Real native CLIPBOARD/PRIMARY copy/paste, selection copy and middle-click paste.
- Visible toolbar, labeled connection form, help, right-click menus and mouse actions.
- Independent tabs with switching, rename, close, reconnect and startup-cancel cleanup.

## 0.1.0 — Milestone 0 — 2026-11-28

- Real OpenSSH session in a Rust-managed portable PTY.
- OpenTUI Core embedded terminal under Node 26 with native VT rendering.
- Versioned, bounded binary IPC and strict control validation.
- Interactive alias/host connection field; optional CLI port/user/identity/config.
- Terminal input and generated replies, resize, mouse, scrollback and bracketed paste.
- Honest lifecycle status, reconnect, leader commands and graceful shutdown.
- Actual SSH tests for seven shells/editors/TUIs, host-key behavior, pressure and host terminal restoration.

WASH 1.0.0 has not been released. SFTP, configurable shortcuts/settings, remaining command integrations, broader platform/failure testing and release hardening remain outstanding.
