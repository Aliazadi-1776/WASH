# WASH v1.0 — Dual-Pane File Manager

## 1. Purpose

The file manager is a first-class WASH workspace, not a shell command wrapper. It lets users move files between their local computer and a remote server without leaving WASH.

## 2. Dual-pane model

Default:
- Left: Local filesystem.
- Right: Remote filesystem.
- Each side has its own current path, selection, scroll position and navigation history.
- The active pane is visually highlighted.
- User can swap sides or change which side is Local/Remote.

## 3. Required operations

- List directory.
- Enter directory.
- Go to parent.
- Go home.
- Refresh.
- Select one or multiple entries.
- Upload Local → Remote.
- Download Remote → Local.
- Create remote/local directory.
- Rename.
- Delete (confirmation required).
- View metadata.
- Transfer queue with progress and cancellation.

## 4. Transfer rules

- Use SFTP-compatible operations for remote file access.
- Never use shell `ls`, `cp`, `mv`, `rm` with interpolated file names.
- Do not assume output from interactive `sftp` is a stable machine API.
- If using OpenSSH `sftp` as a subprocess adapter, isolate it behind a backend interface and build parser fixtures for multiple locales and edge cases. Prefer a robust SFTP protocol library/adapter if the subprocess interface proves unreliable.
- File names containing spaces, quotes, Unicode, newlines or leading dashes must be handled safely.
- Detect existing destination paths.
- Ask before overwrite.
- Do not overwrite directories unexpectedly.
- Use temporary destination + atomic rename where supported and appropriate.
- Show failed item and reason; do not silently skip.
- Cancel should stop the current transfer safely and leave a clearly reported partial-file state.
- Large files should stream; never load entire file into memory.
- Limit concurrent transfers (default 2 or 3) to avoid saturating the connection.

## 5. Symlink and permission policy

- Display symlink type where available.
- Do not recursively follow symlinks by default.
- Preserve permissions/timestamps only when supported and requested.
- Permission failures must be visible and non-fatal to other transfers.
- Do not attempt privileged operations automatically.
- Do not offer remote owner changes in v1 unless supported and safely authorized.

## 6. Transfer queue model

Each item:
- transfer ID
- source side/path
- destination side/path
- total bytes (if known)
- transferred bytes
- state: queued, preparing, transferring, verifying, completed, failed, cancelled
- error code/message
- start/end timestamps

## 7. Security

- Local path operations must be scoped to explicit user-selected paths.
- Do not execute downloaded files.
- Do not preview secrets automatically.
- Warn before deleting non-empty directories.
- Remote operations must use SFTP operations, not shell command interpolation.
- File previews should be read-only and size-limited.
