# Milestone 3 — saved connections — 0.4.0

The complete revised product specification was read before the usability work. Its core architecture is preserved: Rust owns PTYs, processes and persistence; OpenTUI Core owns VT/input/rendering; system OpenSSH owns SSH/authentication. No faux terminal, placeholder controls, alternate SSH crypto, web dashboard or runtime server was introduced.

## Implemented

- Collapsible server sidebar, searchable names/hosts/groups, favorite ordering and visible Open/Add/More actions.
- Profile creation, edit, duplication, deletion confirmation, groups and favorites. Save & connect opens an actual SSH session. Deleting saved metadata preserves live sessions.
- Automatic/key/agent/password selection. Password input stays in the OpenSSH terminal; profiles contain only metadata and paths. Advanced OpenSSH options remain in SSH config; the wizard does not accept arbitrary command text.
- Read-only SSH config alias/Include discovery, custom source path, preview/confirmation and atomic deduplicated import. Default config keeps normal system/user evaluation; custom files retain their -F origin. Dynamic/tokenized configurations are only partially discoverable and report skipped Includes.
- Versioned bounded TOML, 0600 file/0700 directory on Unix, atomic fsynced writes, concurrent writer lock, symlink refusal and preservation of malformed/future config.
- Save and restore layout metadata. Restoring starts fresh independent PTYs in a new tab and remaps pane/split IDs. Remote process/terminal contents do not resume. This completes part of milestone 5 early.
- Modal mouse/input isolation and toolbar overflow so Help/Quit remain reachable in an 80-column terminal.
- Current README, Persian quick guide, controls/security/architecture/protocol docs and live-schema JSON snapshots.

## Verification

`scripts/test.sh` passed with **14 Rust tests + 7 TypeScript/native/layout tests + 41 integration tests = 62 tests, zero failures and zero skips**. Formatting, clippy with warnings denied, fresh Rust build and strict TypeScript compilation passed. Evidence: `test-results/m3-checks.log` in the prepared workspace.

New actual tests cover UI profile persistence and engine restart, source-preserving SSH import/preview/deduplication, deletion without terminating SSH, search/scrolled row hit mapping, edit/group/favorite/duplication, future-version refusal, modal input isolation, restoration of four independent SSH panes, private-agent login and password prompting. Password checks assert the random secret is absent from terminal output, engine/SSH argv and saved config. The loopback password peer is test-only AsyncSSH, following its official API; production connections use OpenSSH.

All preceding terminal tests remain green: Bash, Zsh, Vim, Neovim, Nano, htop, Tmux, native RGB/cursor/alternate screen, resize, terminal-generated replies, application mouse, bracketed paste, real desktop clipboard, independent tabs/splits, startup cancellation, host-key prompts/refusal, output backpressure and host-PTY restoration. The final bounded-output run measured 212 KiB engine RSS growth while output consumption was paused; this is a bounded test, not long-duration certification.

A new GNOME Terminal titled `WASH 0.4 — ready` was launched against the freshly built application, with its Rust engine alive and the connection form ready. Existing local-test sessions were preserved. Actual production host credentials were neither requested nor used.

## Remaining requirements

Milestone 4 dual-pane SFTP/transfer queue has not been implemented. Milestone 5 command palette, configurable bindings/settings and broader mouse workflows remain. Recent-connection history and richer per-server status in the library are not implemented; active process state is visible in tabs/pane headers/status. MFA variants, long-duration load, expanded failure/security review, installers and platform CI remain in milestone 6. Linux is tested; macOS/Windows are not certified. This is not a completed or hardened WASH 1.0 release.
