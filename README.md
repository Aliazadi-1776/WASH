<p align="center">
  <img src="assets/wash-128.png" width="96" height="96" alt="WASH pixel terminal _W icon">
</p>

<h1 align="center">WASH</h1>
<p align="center"><strong>Your servers. One terminal.</strong><br>SSH workspaces with tabs, splits, saved servers and a real terminal in every pane.</p>
<p align="center">
  <a href="https://github.com/Aliazadi-1776/WASH/actions/workflows/ci.yml"><img src="https://github.com/Aliazadi-1776/WASH/actions/workflows/ci.yml/badge.svg" alt="Linux and Windows build status"></a>
  <a href="docs/QUICKSTART-FA.md">راهنمای فارسی</a> ·
  <a href="#keyboard-first">Keyboard guide</a> ·
  <a href="https://github.com/Aliazadi-1776/WASH/releases">Downloads</a>
</p>

WASH runs inside your terminal. Rust owns PTYs and system OpenSSH; TypeScript and
OpenTUI render the workspace and native VT screens. You can build and run it
straight from source. Installing an app launcher is optional.

**v0.6.2 is a development preview.** SSH workspaces, profiles and layouts are
implemented. The dual-pane SFTP file manager and transfer queue are still planned.
The project is progressing toward the [WASH 1.0 blueprint](blueprint/README.md).

![Four SSH sessions in a WASH workspace](docs/images/workspace.png)
*Actual native framebuffer: four independent SSH sessions against an isolated
loopback test server. No production server or credential appears in the image.*

## What works

- **Real terminals:** cursor movement, true color, alternate screen, scrollback,
  resizing, bracketed paste and interactive programs.
- **Independent sessions:** tabs, right/down splits, a 2×2 grid, draggable dividers
  and pane zoom. Up to four panes per tab and 16 live sessions overall.
- **Saved servers:** searchable profiles, groups, favorites, edit/duplicate/delete,
  and a read-only SSH-config import preview.
- **Connect in the right place:** choose a saved server directly inside an empty
  split with **Saved servers / F4**.
- **Keyboard and mouse:** a command picker, safe prefix shortcuts, copy/paste,
  selection copying and Linux middle-button paste.
- **Persistence:** atomic versioned profile/layout files. Reopening a layout starts
  fresh SSH sessions; it does not restore remote processes or terminal contents.
- **System SSH security:** existing keys, agent and config, normal host-key checks
  and interactive password/MFA prompts. Optional saved passwords use Linux Secret Service.

## Linux and Windows

| Capability | Linux x64 / glibc | Windows x64 |
|---|---|---|
| Build from source; run in an existing terminal | Supported | Native build/ConPTY lane in CI |
| Optional app-menu / Start-menu launcher with `_W` icon | Supported | Supported installer; CI validates it |
| SSH, tabs, splits, zoom, profiles and layout metadata | Supported | Covered by native platform tests |
| Saved password auto-login | Secret Service / GNOME Keyring | Not implemented yet; use keys/agent or type the password |
| Full Bash/Zsh/Vim/Neovim/htop/Nano/tmux acceptance suite | Tested over loopback OpenSSH | Remote editor acceptance not yet certified |
| SFTP / transfer queue | Planned | Planned |

Use a modern terminal, at least 80×24, with UTF-8 and mouse support. On Windows,
Windows Terminal is recommended. x64 is the packaged/tested target; ARM64 and
macOS are not release targets yet. The CI badge links to the actual run results.

## Download and run

Native installers and portable packages are available on the [Releases page](https://github.com/Aliazadi-1776/WASH/releases). They include Node, the compiled Rust engine and TUI; you do not need npm or a compiler to use them. System OpenSSH is still required.

| Download | Install / run |
|---|---|
| `WASH-v0.6.2-windows-x64-setup.exe` | Run the per-user installer, then open **WASH** from Start. Optional desktop icon. No admin rights for WASH installation. |
| `wash-ssh_0.6.2_amd64.deb` | `sudo apt install ./wash-ssh_0.6.2_amd64.deb` |
| `wash-ssh-0.6.2-1.x86_64.rpm` | `sudo dnf install ./wash-ssh-0.6.2-1.x86_64.rpm` |
| `WASH-v0.6.2-linux-x86_64.AppImage` | `chmod +x WASH-v0.6.2-linux-x86_64.AppImage`, then `./WASH-v0.6.2-linux-x86_64.AppImage --install-app` and open WASH from your menu. |
| Windows `.zip` / Linux `.tar.gz` | Extract the whole folder; run `bin/wash-ssh.cmd` / `bin/wash-ssh`. |

Verify the accompanying `.sha256` file. DEB/RPM packages add `wash-ssh` to PATH and install the app-menu entry and pixel icon. Native Linux packages use `/usr/lib/wash`; they do not overwrite the unrelated system `wash` utility. Debian package dependencies include the OpenSSH client. The EXE installer installs under `%LOCALAPPDATA%/Programs/WASH` by default and provides a standard uninstaller. Removing any native package retains profiles/keyring entries and user-created files. When switching from the source-linked app launcher to a native package, first run `npm run uninstall:app` from that source checkout to remove its per-user menu/PATH override; your profiles remain.

Linux binaries require glibc ≥2.39; Ubuntu 24.04 and Fedora 44 are the installation-test targets. Older distributions need a source build. The AppImage is relocatable. From a file manager it opens a dedicated WASH window; from a terminal it uses that terminal. Use `--install-app` to register the persistent AppImage path and `_W` menu/dock icon; keep that file in place. `--uninstall-app` removes this integration while retaining profiles. `--app` explicitly opens a new app window from a shell. Desktop launch needs **Ptyxis or kitty**, or foot on Wayland / xterm on X11. DEB/RPM recommend a compatible host; the AppImage uses one installed on your system. If FUSE is unavailable, run `./WASH-v0.6.2-linux-x86_64.AppImage --appimage-extract-and-run`. It needs system OpenSSH and the usual C++/atomic system libraries. Windows x64 installers are unsigned preview builds. The Windows engine includes its C runtime, so it does not require a separate Visual C++ runtime installation. SHA-256 checksums detect corruption; they are not signatures.

## Build from source — no app installation required

Requirements: **Rust/Cargo ≥1.89**, **Node ≥26.4**, npm, Git and an OpenSSH client.
CI pins Rust 1.97.0 and Node 26.13.1. Windows also needs the MSVC C++ build tools
used by the standard Rust toolchain. See [Rust installation](https://www.rust-lang.org/tools/install),
[Node downloads](https://nodejs.org/en/download) and [Windows OpenSSH installation](https://learn.microsoft.com/en-us/windows-server/administration/openssh/openssh_install_firstuse).
Node 24 cannot run the pinned OpenTUI native FFI.

### Linux

```sh
git clone https://github.com/Aliazadi-1776/WASH.git
cd WASH
npm ci
npm run build
./bin/wash-ssh
```

If you need a project-local Node runtime, `python3 scripts/bootstrap-node.py`
downloads and checksums the pinned official runtime; then run
`export PATH="$PWD/tools/node/bin:$PATH"` before npm commands. System Node is left alone.

### Windows / PowerShell

```powershell
git clone https://github.com/Aliazadi-1776/WASH.git
cd WASH
npm ci
npm run build
.\bin\wash-ssh.cmd
```

Use native PowerShell/Windows Terminal for the Windows build. WSL follows the
Linux instructions and uses Linux SSH/config/credentials. `npm run build:release`
compiles an optimized engine. `npm run package` creates a portable archive under
`deliverables/` using that release engine and the current official Node runtime.
Then `npm run package:installers` builds EXE on Windows (Inno Setup 6 required), or DEB/RPM/AppImage on Linux (`dpkg-deb`, `rpmbuild`, `desktop-file-validate`, `mksquashfs` required). AppImage tools are downloaded from official upstream releases and checked against committed SHA-256 pins; changed upstream binaries fail closed. `npm run test:installers` exercises real install/run/uninstall in disposable Windows CI and Ubuntu/Fedora containers, plus AppImage execution.

## Optional: add WASH to your apps

From a source build:

```sh
npm run install:app
```

On Linux this installs `wash-ssh` and `wash-app` under `~/.local/bin`, the pixel
icon and a WASH application-menu entry under `~/.local/share`. Add `~/.local/bin`
to PATH if your shell does not already include it. Opening **WASH** from the app
menu (or running `wash-app`) creates a dedicated window with WASH's `_W` dock
icon and application identity. It uses Ptyxis, kitty, foot (Wayland), or xterm
(X11/XWayland), in that order. Set `WASH_TERMINAL=kitty` to choose a supported host.
For example, Ubuntu users without a compatible host can install `sudo apt install kitty`.
The regular `wash-ssh` command stays in your existing terminal, whose window and
dock icon belong to that terminal. After upgrading, open a new WASH window from
the menu; existing terminal windows keep their original identity and sessions.

On Windows this installs a per-user Start-menu shortcut and icon under
`%LOCALAPPDATA%/Programs/WASH`. The menu opens the native `wash-app.exe` launcher:
a dedicated system console with WASH's embedded pixel icon, window icons and
AppUserModelID. It uses Windows' built-in console host without changing your
default terminal. From source you can also use `.\bin\wash-app.cmd`; the portable
ZIP includes `bin\wash-app.exe`. `.\bin\wash-ssh.cmd` runs inside your current
terminal. To also add the CLI launcher to your user PATH:

```powershell
npm run install:app -- --path
```

For a portable bundle, use its included Node directly:

```sh
# Linux
./tools/node/bin/node scripts/install.mjs
```

```powershell
# Windows
.\tools\node\node.exe scripts\install.mjs --path
```

Keep the source/bundle directory in place: the app launcher points to it. Rerun the
installer after moving it. Uninstall with `npm run uninstall:app`, or the bundled
Node plus `scripts/install.mjs --uninstall`. Profiles, keyring entries and source
are retained; edited launcher files are retained too. `--no-desktop` installs only
the CLI wrapper; `--prefix PATH` selects another install prefix. No administrator
privileges are needed. The existing system `wash` Wi-Fi scanner is untouched;
the SSH command is **`wash-ssh`**.

## Connect your first server

```sh
wash-ssh                         # connection form
wash-ssh my-ssh-alias             # uses your normal SSH config
wash-ssh deploy@example.com
wash-ssh -p 2222 -l deploy -i /path/to/key example.com
wash-ssh --layout grid my-ssh-alias
```

Before installing the CLI wrapper, use `./bin/wash-ssh` on Linux or
`.\bin\wash-ssh.cmd` on Windows. Enter a host/SSH alias and press Enter.
`user@host` already includes the username. Leave Port blank to preserve the SSH
config port. SSH asks for host-key approval and passwords **inside that pane**.
A password prompt intentionally does not echo typed characters.

![Connection form with saved-server access](docs/images/connect.png)

**Two different servers side by side:** connect the first, press Ctrl+Space,
release both keys, press D, then choose **Saved servers / F4** or type a new host.
The second connection opens in that split. The first stays connected.

![Saved server picker inside a split](docs/images/saved-server-picker.png)

To save a profile, choose **Servers → Add** or **Save server…** in the form.
The sidebar opens a saved server with Enter/double-click. To replace an existing
pane's connection, use its context menu → **Change this pane server**.

## Keyboard first

**On Windows use F12 as the prefix.** It also works on Linux. Ctrl+Space is
available where the host/Node delivers it; native Windows Node can drop this key.
Press F12 twice to send F12 to the remote program.

**Press Ctrl+Space (or F12), release it, then press the next key within three
seconds.** For example: Ctrl+Space → release → 2 switches to tab 2. The footer
shows the available actions. These are sequential keys, not a three-key chord.

| After Ctrl+Space or F12 | Action |
|---|---|
| T or N | New independent SSH tab |
| 1…9 | Switch tab |
| D | New empty split for another server on the right |
| G | 2×2 grid |
| Z | Zoom / restore the focused pane |
| Arrows | Resize the focused pane |
| W / X | Close current tab / focused pane |
| P | Search commands, open tabs, saved servers and layouts |
| M | Context menu; ↑↓ selects, Enter runs |
| S | Show / hide the server sidebar |
| C / V | Copy selection / paste |
| R / H / Q | Reconnect / help / quit |
| Escape | Cancel the prefix |
| Ctrl+Space again | Send NUL to the remote process |

| Direct keys / mouse | Action |
|---|---|
| Alt+1…9 | Switch tab |
| Alt+Arrow | Move focus between split panes, including while zoomed |
| Double-click pane **header** | Zoom / restore; double-clicking terminal text selects text |
| Click tab; tab × / middle-click tab | Switch / close tab |
| Click pane; drag divider | Focus / resize |
| Ctrl+Insert / Shift+Insert | Copy / paste |
| Select text; middle-click terminal/input | Copy selection; paste Linux PRIMARY, falling back to clipboard |
| Shift+right-click | Host terminal context menu |
| F4 in connection form | Saved server picker for that exact pane |
| Tab / Shift+Tab in forms | Next / previous field |
| Enter / Escape in picker | Open result / return to previous draft |
| F2 / Delete / Space in server list | Edit / confirm removal / favorite |
| Enter / F5 in profile editor | Save / save and connect |
| Ctrl+Shift+Delete in profile editor | Forget saved password on Save |

Ctrl+C/D/Z/W keep their remote shell/program meanings. Ctrl+Shift+T/C/V/P and
other Ctrl+Shift aliases are optional: host terminals may intercept them.
Use F12 when Ctrl+Shift+T opens a host terminal tab or your desktop/input
method reserves Ctrl+Space. You can also use the visible toolbar,
Alt tab/pane keys and command picker alias. WASH cannot intercept keys consumed
before they reach the terminal.

**Commands** provides split down/right, profile actions, SSH import, layout
save/open and **Copy visible terminal screen**. Opening a layout starts fresh SSH
processes. See [all controls and modal behavior](docs/KEYBOARD.md).

## Copy, paste and permissions

Selection copies automatically; the toolbar offers Copy and Paste. Remote apps
keep their mouse modes; hold Shift for local selection where supported. Paste
respects the remote program's bracketed-paste mode.

A failed clipboard read opens an in-place dialog: **R** retries the desktop API;
**A** explicitly asks the host terminal via OSC52. A supporting terminal may show
its own permission prompt. WASH cannot grant desktop access itself. Escape cancels;
Shift+right-click opens the host terminal menu for manual paste. Reads/writes are
bounded to 1 MiB, and a delayed paste is cancelled when focus changes.

## Passwords, keys and config

On **Linux**, Servers → select profile → F2/Edit → **Password (save)** → Save
(or F5 to save/connect). This switches authentication to Password. Later opening
the saved profile uses the password automatically, including inside a split.

The password lives in Secret Service, tested with GNOME Keyring. Install your
distribution's `libsecret-tools`; unlock your keyring if asked. The optional
`python3 scripts/bootstrap-secret-tool.py` prepares the pinned utility locally
when system libsecret is available. There is **no plaintext fallback**. A reopened
password field stays empty with “Password saved”; blank keeps the previous value.
Forget saved password removes it on Save. Duplicating a profile does not copy its
password. Changing its endpoint/auth invalidates the old credential binding.

On **Windows**, saved password storage is not implemented in this preview. Use
normal OpenSSH keys/agent or select Password and type it in the pane each time.
Trying to save a password reports that limitation; it never writes one to config.

| Setting | Location / meaning |
|---|---|
| Linux profiles/layouts | `$XDG_CONFIG_HOME/wash/config.toml` or `~/.config/wash/config.toml` |
| Windows profiles/layouts | `%APPDATA%/wash/config.toml` |
| `WASH_CONFIG_DIR` | Absolute alternate config directory |
| `WASH_NODE` / `WASH_ENGINE` / `WASH_SSH` | Explicit executable overrides |
| `WASH_SECRET_TOOL` | Explicit Linux Secret Service utility |
| `-F`, `-i`, `-p`, `-l` | SSH config, key path, port, username |

Normal OpenSSH host verification remains enabled. Passwords are absent from TOML,
argv, environment and logs; only public credential references are persisted. SSH
config import reads aliases/Includes without running directives or modifying the
original. OpenSSH evaluates actual connection settings, including trusted config
commands, when connecting. Read the [security notes](docs/SECURITY.md).

## Test and contribute

```sh
npm ci
npm run build
cargo test --workspace --locked
npm test
# Python + test-only AsyncSSH peer required:
python -m pip install -r tests/requirements.txt
npm run test:portable
# Native host PTY / Windows ConPTY test:
cargo run --locked --example host-smoke -- "$PWD"
```

Set `WASH_TEST_PYTHON` to your test Python executable (`python` on Windows).
In PowerShell pass `$PWD.Path` instead of `"$PWD"` for the final command if needed.
Full Linux acceptance also runs real Bash, Zsh, Vim, Neovim, htop, Nano and tmux
through loopback OpenSSH, plus clipboard, profiles, credential vaults and failure
cleanup. Follow [TESTING.md](docs/TESTING.md) for its tools and environment.
CI runs native Linux and Windows jobs and publishes portable build artifacts.

Fixtures use generated keys, isolated known_hosts/config and loopback-only peers.
They do not need a production server or personal credentials. Password/keyring
tests use a separate temporary vault. Screenshots are native fixture captures.
Never attach real passwords, keys or unreviewed terminal output to an issue.

```text
crates/wash-engine/   Rust PTY, OpenSSH lifecycle, IPC and persistence
packages/tui/src/    OpenTUI workspace, VT rendering and interactions
scripts/            Builds, launchers, installers, packaging and QA
assets/             Exact _W pixel icon: SVG, PNG sizes and Windows ICO
tests/              Real SSH, terminal, clipboard and platform checks
blueprint/          Original product and design references, unchanged
```

See the [architecture](docs/ARCHITECTURE.md), [roadmap](docs/IMPLEMENTATION-ROADMAP.md)
and [changelog](CHANGELOG.md). SFTP/transfer queue, configurable shortcuts/settings,
Windows secure saved passwords and wider platform/failure/performance hardening
remain open. This repository currently declares no application/blueprint license;
see [third-party notices](THIRD-PARTY-NOTICES.md) before redistributing.
