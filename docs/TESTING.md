# Testing WASH 0.6.2

Linux desktop identity is covered by `tests/portable/app-launcher.test.mjs`: all
four supported hosts receive the correct app id / X11 class, literal arguments
survive paths with spaces/quotes, unsupported overrides fail clearly, and AppImage
desktop dispatch uses the same launcher. Installer checks validate `Terminal=false`,
`Exec=wash-app`, matching `StartupWMClass`, both CLI launchers and uninstall cleanup.
On a real Wayland desktop, `python3 tests/packaging/desktop-identity.py` tests the
installed Ptyxis host, its protocol app id, a real host PTY and foreground lifetime.
It uses a temporary diagnostic bundle and never opens personal SSH profiles.
Linux CI repeats the real-window test with foot in a private headless Weston
compositor under Xvfb (`xvfb-run -a sh tests/packaging/desktop-ci.sh`), without using a desktop session.

Windows source and installed-app tests run `tests/packaging/windows-desktop.ps1`.
It compares the EXE's shell-extracted icon with the ICO, opens a dedicated native
console, reads back its AppUserModelID and large/small window icon handles, checks
real console input/output handles and executes the actual Node CLI. Source and
Inno shortcuts target the GUI launcher and share its application identity. The
regular CLI/ConPTY suite continues to verify SSH and interactive terminal behavior.

Local Linux verification for 0.6.2 (2026-12-02): 18 Rust, 10 TypeScript/native,
11 portable/launcher and 64 integration tests passed, with no failures or skips.
Real Wayland Ptyxis and foot identity/PTY/lifetime probes also passed. The installed
source launcher was upgraded and a fresh WASH window opened successfully; existing
user sessions were retained. Native Linux/Windows package results are checked in CI. The real AppImage is also executed with `--install-app`/`--uninstall-app` against an isolated prefix; its desktop entry must point to the persistent image and use `--app`, with a copied pixel icon.

## Repeatable gate

From the repository root, with Node >=26.4 on PATH:

```sh
./scripts/build.sh
./scripts/test.sh
```

`test.sh` checks Rust formatting and clippy with warnings denied, runs Rust unit tests, builds the actual engine executable, compiles strict TypeScript, runs protocol/native tests and then the real SSH integration suite. Integration tests never rely on an old binary left over from a previous source revision.

Milestone results are recorded in MILESTONE-0/1/2/3.md and test-results/. The current gate includes clipboard, tabs, split workspaces, profile persistence/import, isolated-agent/password authentication and saved layout restoration. The M0 evidence is historical; its smaller counts do not describe the current application.

The 0.4.1 visual/command refinement passed 65 tests (14 Rust, 7 TypeScript/native/layout, 44 integration), zero failures/skips. Evidence: test-results/polish-checks.log and VISUAL-REFINEMENT.md. Commands tests exercise actual SSH actions and focus restoration; native framebuffer captures were reviewed separately from behavioral checks.

## Clipboard and keyboard correction — 0.4.2

The full offline gate passed **74 tests: 14 Rust, 9 TypeScript/native/layout and 51 integration**, zero failures/skips. Evidence: `test-results/clipboard-keyboard-full-checks.log`.

The production clipboard regression first reproduced the reported failure on the old code (`clipboard-regression-before.log`). It now uses the actual WASH controller and native desktop service, checks Paste, PRIMARY middle click, and keyboard field selection/copy, and restores previous desktop text. The defect was an invalid preferred MIME type with a parameter; this API accepts MIME essence only (`text/plain`). Previous direct-service tests used the valid type and therefore missed the UI defect.

Recovery checks cover denied desktop access, a retry that succeeds only after actual availability changes, blocked background input, cancellation on focus changes, bounded/cancelled/timed-out terminal queries, and actual host-PTY OSC52 query/reply delivery. A supporting host owns its own permission prompt; no desktop permission grant is fabricated. A real Kitty permission popup was not manually verified. The native 80×24 recovery framebuffer was captured and visually reviewed at `test-results/visual/clipboard-access-80.png`.

Keyboard tests exercise actual legacy host-PTY Ctrl+Space then T (new tab) and 1 (return to original SSH session), cleanup/restoration, pane resizing with remote `stty size`, context menu navigation, profile entry and F5 save/connect, import preview/confirmation, visible screen copy and opening a saved layout into a fresh session. The command picker works from the sidebar as well as the terminal. Bash, Zsh, Vim, Neovim, Nano, htop, Tmux and all previous integration checks remain green.

## Sidebar and launcher correction — 0.4.3

The full gate passed **75 tests: 14 Rust, 9 TypeScript/native/layout and 52 integration**, zero failures/skips. Evidence: `test-results/sidebar-launcher-full-checks.log`. An initial offline attempt stopped because the cache cleanup removed downloaded Cargo archives; the successful run fetched only the same locked dependencies and completed all checks.

The additional integration connects to two distinct loopback SSH servers in adjacent panes, verifies isolated shell state, cancels an empty pane without closing the first connection, and exercises the sidebar ×, Ctrl+Space S toggle and Escape. `wash-ssh --version` and `--help` were tested through both the repository launcher and installed user command; `/usr/bin/wash` remains the unrelated system utility. The user launcher is `~/.local/bin/wash-ssh`, pointing to this checkout without overwriting an existing unrelated command.

## Saved password and zoom checks — 0.5.0

Saved-password tests start a **private** D-Bus session and an encrypted GNOME login keyring with a random master password, and remove both afterward. They require dbus-daemon, gdbus, gnome-keyring-daemon, system libsecret and secret-tool (system or the checked local tool). Prepare the local optional CLI with `python3 scripts/bootstrap-secret-tool.py`. The existing loopback AsyncSSH password peer remains test-only; production still uses system OpenSSH.

Tests cover UI password paste/save/F5, automatic login across engine restart, encrypted vault bytes, cancellation, password privacy in frames/config/process metadata, wrong-password single attempt, first-use host confirmation, bound endpoint changes/forged references, duplicate protection, forget/delete, missing provider fallback and cancellation of a stalled keyring. SecretInput tests native masking, UTF-8, trailing clipboard newline handling and absence of plaintext selection/undo. Pane zoom tests double-click and leader Z, real PTY dimensions, original split restoration, and a background SSH job that writes a file while hidden and shows its output after restoring.

Native framebuffer evidence is at `test-results/visual/password-editor-80.png` and `workspace-zoomed-110.png`. Security review and scope: PASSWORD-SECURITY-REVIEW.md. The legacy host-PTY fixture previously inherited the user config. During the startup-list change, one welcome test unintentionally attempted the existing real profile and failed authentication without sending a password or running a remote command. Every host-PTY mode and the optional loopback demo now explicitly use a private WASH_CONFIG_DIR below the fixture directory; saved-profile tests already use private D-Bus/keyring/config. The restart test also caught mouse-up retaining sidebar focus after login; library open now restores terminal focus after SSH creation, and the regression verifies real keyboard input after double-click login. The complete gate then passed **87 tests (18 Rust, 10 TS/native/layout, 59 integration), zero failures/skips**, in `test-results/password-zoom-release-final.log`. A subsequent focused UI recheck covers the final ordinary Save → list → double-click login flow and the explicit Ctrl+Shift+Delete forget shortcut; ordinary Ctrl+Delete continues text editing. The final focused UI recheck passed all **28 tests**, zero failures/skips: `test-results/password-save-ui-final.log`. A separate default-path verification against the actual desktop GNOME keyring also saved a newly generated test password, authenticated system OpenSSH to a loopback peer automatically, checked config/terminal privacy and removed the temporary item. It read no existing user secret: `test-results/desktop-password-autologin.json`.

## Dependencies and fixture

The tested host is Ubuntu Linux x86_64/glibc with OpenSSH 10.5p1. The fixture currently uses this server's split `sshd-session` and `sshd-auth` helpers. To prepare matching tools on this Ubuntu host:

```sh
./scripts/bootstrap-test-tools.sh
```

The script downloads/extracts distro packages into `tools/test-tools/root` and prepares a local Python venv with tests/requirements.txt for the password peer. It does not install system packages, create a service, enable system password authentication or edit system SSH configuration. Package names are Ubuntu-version specific. Other distributions need an equivalent fixture and matching OpenSSH helpers; this is not a general installer.

Each fixture generates an Ed25519 host key and a client key in a private temporary directory directly below the user's home. It writes isolated client/server config, authorized_keys and known_hosts there. The server listens on 127.0.0.1 at a temporary port, allows only the current user, and keeps strict key checks enabled. The private directory and its ancestors must satisfy OpenSSH StrictModes; `/tmp` does not satisfy that check for authorized_keys ancestry on this host. `WASH_TEST_ROOT` may point to another secure parent.

The authorized key forces a fixture-only Bash shell, with isolated HOME/XDG paths, history disabled, test tool PATH and a private Tmux socket directory. Cleanup kills fixture Tmux servers, stops the SSH listener and removes the generated keys. No user's production SSH config, keys, agent contents or editor preferences are modified. No production host is contacted.

`WASH_TEST_SSHD` can override the server executable. Its matching helper binaries must still exist in `tools/test-tools/root/usr/lib/openssh`; on this development host both are downloaded from the same package. A system binary alone is insufficient if its helper layout differs.

## What the tests assert

- Protocol: byte fragmentation, multiple frames, invalid headers/versions/reserved bits, limits, truncation, arbitrary bytes, unknown JSON fields, target validation and grid bounds.
- Native rendering: RGB cell colors, cursor position, alternate screen, scrollback, bracketed paste and control-key encoding.
- SSH: alias and explicit host/port/user/identity, first-use trust only after an explicit answer, changed-key refusal, accurate exit status, missing-client guidance, multiple PTY isolation and stdin-EOF cleanup.
- Bash/Zsh: actual output markers that differ from the typed commands, Ctrl+C/W/D/Z, paste without auto-execution, Unicode and remote `stty size` before/after resize.
- Vim/Neovim/Nano: real editors, actual inserts/navigation, save prompts, files read back and compared byte for byte, return to the shell.
- htop: real process view, F6 sort menu, navigation, resize and return to shell.
- Tmux: create, type, detach, reattach to retained content, detach and kill.
- Terminal protocol: a remote program queries cursor position and receives the native reply, then receives real SGR mouse input.
- Backpressure: pause IPC output consumption during continuous output, check engine RSS stays within a bounded threshold, resume and interrupt the child successfully.
- Lifecycle: reset modes on reconnect; kill the engine and verify UI failure state plus SSH exit on PTY closure.
- Real host PTY: launch the CLI, verify raw input, then compare termios and alternate-screen restoration after normal quit, SIGTERM and an injected unhandled exception.
- Clipboard/usability: native desktop CLIPBOARD/PRIMARY round trip with restoration, native selection copy, middle-click paste in fields/terminals, bracketed paste, context menus, help/quit, and accessible toolbar overflow at 80 columns.
- Workspaces: four independent live SSH tabs/panes; switching, rename, close/cancel while starting, Vim beside another session, retained trees, mouse focus/divider resize and remote dimensions.
- Profiles/layouts: visible CRUD/duplicate/group/favorite, search and scrolled mouse mapping, source-preserving import preview/deduplication, private versioned TOML, concurrent atomic writes, invalid/future/symlink refusal, modal input isolation, fresh processes when restoring a grid.
- Authentication: actual key login, private agent without changing the desktop agent, and password via a loopback AsyncSSH peer. The random password is supplied through pipes/PTY only, never written to disk or argv, and is checked absent from screen/config/process argv. The echo test peer validates authentication/interactive transport; the OpenSSH fixture supplies actual shells/editors.

The test renderer uses the real native OpenTUI VT parser and framebuffer; keyboard/mouse events are driven by OpenTUI's testing input API. Separately, host-PTY tests use actual encoded bytes through a kernel PTY. Direct manual live-TUI checks also exercised Vim and htop.

## Manual checks

Connect to a non-production SSH host you control. Compare behavior against plain OpenSSH in the same host terminal. Try Bash, Zsh, Vim, Neovim, htop, Nano and Tmux; use arrows/function keys, save scratch files, resize the host terminal, exercise mouse modes and return to the shell. Quit with Ctrl+Space then q, and confirm the local shell echoes normally afterward.

MFA variants, macOS/Windows, long-duration stress and full host-terminal compatibility remain unchecked. SFTP, configurable shortcuts/palette and release installation remain outstanding. No universal xterm or completed WASH 1.0 acceptance claim is made.

Password peer setup can also be run separately: `python3 -m venv --system-site-packages tools/password-tests`, then `tools/password-tests/bin/python -m pip install -r tests/requirements.txt`. Set WASH_TEST_PYTHON to another prepared Python if needed. AsyncSSH API use follows its [official server API](https://asyncssh.readthedocs.io/en/latest/api.html); it remains test-only.

Generated cell snapshots are test evidence, not application logging. Review htop captures for local process information before sharing. Source archives exclude generated captures, runtimes, dependency directories and temporary fixtures.


## Saved server picker — 0.5.1

Complete gate passed **90 tests: 18 Rust, 10 TS/native/layout and 62 integration**, zero failures/skips. Evidence: `test-results/saved-picker-full-checks.log`. The connection-form button and F4 select a real profile for the captured pane; name/host/group filtering, mouse/keyboard use, draft/focus restoration on Escape, empty lists and readable validation errors are covered at 80 columns. Tests connect two distinct loopback servers in one tab, retain the original shell state and session, and reuse the private encrypted keyring password for a second split without a new tab. The password test peer now handles AsyncSSH TerminalSizeChanged events so resizing cannot end its synthetic echo process. Native captures: `connect-saved-80.png` and `workspace-saved-picker-80.png`. Capture jobs also use private WASH_CONFIG_DIR.


## Native platform and packaging checks — 0.6.0

`npm run build`, `npm test` and `npm run test:portable` expand paths in Node and work from POSIX shells or Windows cmd/PowerShell. The portable suite uses a loopback-only in-memory AsyncSSH peer and **system OpenSSH** inside native PTY/ConPTY; it covers hidden password input, two independent SSH splits, a saved-profile picker, resize survival, real installer output and preservation of edited launchers. Set `WASH_TEST_PYTHON` to the test Python executable. All configs and known_hosts are temporary; first-use trust is provisioned only for the generated local peer.

`cargo run --locked --example host-smoke -- "$PWD"` launches the actual Node CLI in a PTY/ConPTY, opens Help through Ctrl+Space, resizes, quits through the prefix and checks successful exit and alternate-screen restoration. Set `WASH_NODE` if Node is not on PATH.

The GitHub workflow uses native Ubuntu 24.04 and Windows Server 2025 x64 runners. On Linux it installs fixture tools on the disposable runner and runs the complete editor, clipboard and vault suite under Xvfb/private D-Bus. `WASH_TEST_TOOL_ROOT=/` selects system test tools, `WASH_TEST_SSHD=/usr/sbin/sshd` selects the daemon, `WASH_SECRET_TOOL=/usr/bin/secret-tool` selects libsecret, and `WASH_NODE=node` selects the runtime. Windows runs the Rust, TypeScript/native VT, platform SSH/installer and host ConPTY suites; the Linux remote-editor suite is not claimed as Windows-certified. Consult the actual Actions run, not the existence of a workflow file, for results.

Local Linux verification before the initial public push: 18 Rust + 10 TypeScript/native + 62 integration tests passed, plus two portable tests and the host PTY smoke. Cross-target Windows Rust clippy passed with warnings denied. Native Windows results are recorded separately after the CI run.

Portable packages use the release engine, compiled TUI, production dependency closure and current official Node executable/license; source, user config, keyrings, SSH files and local test captures are not copied. Rust dependency notices accompany the binary. Verify the archive hash, extracted CLI version and an actual host PTY startup before publishing a release.


## Native installers — 0.6.2

After `npm run build:release` and `npm run package`, `npm run package:installers` builds an Inno Setup EXE on Windows or native DEB/RPM/AppImage packages on Linux. `npm run test:installers` installs the actual EXE in a disposable Windows CI profile, resolves its Start-menu shortcut/icon, exercises the installed bundle through real ConPTY, uninstalls it and verifies that profiles and a user-created file remain. The Linux lane installs/removes the actual DEB in Ubuntu 24.04 and RPM in Fedora 44 containers, runs the installed app in a native PTY, checks the CLI/menu/icon and verifies data preservation. The AppImage ELF runtime is executed with extraction fallback, then receives real keyboard/resize/quit input in a host PTY. Native package tests must pass before artifacts are eligible for preview publication.

AppImage builder/runtime downloads are SHA-256 pinned to official upstream assets. Changed continuous-release bytes cause a build failure, not an automatic trust update. Linux package glibc dependencies are derived from versioned imports in the engine, Node and OpenTUI ELF files. Windows keeps the existing static-CRT release build and PE import audit. Package deletion never targets the user's config/keyring directories.
