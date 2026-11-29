# WASH v1.0 — Acceptance Tests

## A. Startup and environment
- [ ] `wash --version` prints version and exits.
- [ ] `wash` starts TUI.
- [ ] Missing OpenSSH produces clear install guidance.
- [ ] Missing/unsupported Node runtime is detected.
- [ ] TUI exits and restores terminal state after normal quit.
- [ ] TUI restores terminal state after panic/exception where possible.

## B. SSH and terminal
- [ ] Connect to an SSH config alias.
- [ ] Connect using explicit host, port and username.
- [ ] Host key first-use confirmation is visible and handled by OpenSSH.
- [ ] Changed host key is not bypassed.
- [ ] SSH agent authentication works.
- [ ] Password prompt can be answered interactively.
- [ ] No password appears in process args, logs or config.
- [ ] Vim/Neovim interactive editing works.
- [ ] htop redraw and key navigation work.
- [ ] nano editing and save work.
- [ ] tmux attach/detach works.
- [ ] Alternate screen and cursor behavior work.
- [ ] Unicode and wide characters are displayed correctly.
- [ ] Terminal resize updates remote application dimensions.
- [ ] A command producing continuous output does not cause unbounded memory growth.
- [ ] One SSH session exiting does not crash another session.

## C. Workspace
- [ ] Open at least four independent SSH sessions.
- [ ] Switch tabs without disconnecting sessions.
- [ ] Close one tab without affecting others.
- [ ] Create horizontal split.
- [ ] Create vertical split.
- [ ] Apply 2×2 grid.
- [ ] Focus each pane with mouse and keyboard.
- [ ] Resize panes and verify terminal resize.
- [ ] Save and restore a named layout.
- [ ] Disconnected session has clear state and reconnect action.

## D. File manager
- [ ] Browse local directories.
- [ ] Browse remote directories via SFTP.
- [ ] Upload a small file.
- [ ] Download a small file.
- [ ] Upload/download a large file using streaming.
- [ ] Handle filename with spaces.
- [ ] Handle Unicode filename.
- [ ] Handle leading dash in filename.
- [ ] Collision prompts before overwrite.
- [ ] Rename works.
- [ ] Create directory works.
- [ ] Delete requires confirmation.
- [ ] Permission error is shown clearly.
- [ ] Cancel transfer stops safely.
- [ ] Connection loss marks transfer failed/paused accurately.
- [ ] One failed transfer does not stop unrelated queued transfers.

## E. Security
- [ ] No plaintext password is stored.
- [ ] No private key content is read into logs.
- [ ] No host-key checking bypass is enabled by default.
- [ ] No shell interpolation is used for user-controlled host/path/file input.
- [ ] File delete/overwrite requires confirmation.
- [ ] Imported SSH config is read-only.
- [ ] Config files use restrictive permissions where supported.

## F. Packaging
- [ ] Linux build and install tested.
- [ ] macOS build tested or explicitly marked unsupported until CI exists.
- [ ] Windows build tested or explicitly marked unsupported until CI exists.
- [ ] OpenSSH client and SFTP availability checked.
- [ ] One user-facing `wash` command is documented.
- [ ] Upgrade does not overwrite user profiles/layouts.
