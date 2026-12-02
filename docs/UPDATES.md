# WASH automatic updates

The frontend checks public releases from `Aliazadi-1776/WASH` on startup, then
once per day while open. Settings live beside profiles in `updates.json`:
`enabled` and `lastCheck`. Profiles and OS credentials are never included in
network requests or rewritten by this feature. Off persists across restarts.
The app remains usable offline; Check now retries a failed request.

F12, release, U opens Updates; C checks/cancels, A toggles automatic checks and
downloads, I installs/restarts only when available, R opens release notes, Escape
returns focus. Automatic discovery never steals focus. Pending downloads can be
cancelled. A completed download is reused only after re-verification on the next
check. The cache retains the newest owned package and discards stale partials;
old installed bundle versions remain available for deliberate rollback.

## Selection and transport

Only numeric semver tags greater than the installed version are eligible. Drafts
and incomplete/mismatched assets are ignored. 0.x installations accept published
previews; stable 1.x+ ignores prereleases. Platform filenames, download repository,
GitHub-provided SHA-256 digest, uploaded state and size must match. API responses
are limited to 1 MiB, packages to 300 MiB, redirects to five and HTTPS GitHub asset
hosts only. Checks time out in 20 seconds; downloads in ten minutes. File writes
are streamed into a unique partial; only a verified exact-length SHA-256 match is
renamed into place. Installation re-verifies the file to detect changed cache data.

This protects against corrupt/wrong downloads and accidental URL redirection. It
trusts GitHub's HTTPS release metadata and this repository's release permissions;
it is not an independent publisher signature or protection against a compromised
same-user account, CA trust store, GitHub account or release pipeline. No TLS or
host-key validation is weakened. No token, SSH endpoint or personal credential is
sent to GitHub. GitHub receives the normal network address/user-agent request.

## Installation and recovery

Installation refuses while this window has starting/running/closing SSH sessions.
Close those sessions first. Another WASH window is never killed by the updater.

Windows hands off to the existing per-user Inno Setup installer after the Node
and engine processes exit. Setup is interactive, honors install paths and uses
`CloseApplications=no`; close other WASH windows before updating. There is no
forced application close, arbitrary PowerShell script download or bypassed UAC.
The downloaded package path and process IDs are passed as process environment
metadata, not interpolated into a command. Reopen WASH after Setup completes.

AppImage replaces the original resolved file through a temporary sibling rename.
The running mount stays alive until normal close. Restart launches that same
path. A non-writable destination reports an error without overwriting it.

Registered default-prefix Linux bundles extract into a private, versioned sibling
under `~/.local/share/wash/bundles`. Archive paths are checked before extraction;
links and special entries are refused. Existing versions are not overwritten.
The new payload's own Node/installer registers launchers. Restart opens the new
window. The previous version stays available for rollback with its own
`scripts/install.mjs`. Unregistered/custom portable/source folders are never
replaced. Source users update with Git and rebuild.

DEB/RPM files open in the registered desktop package handler. Its dependency and
authorization UI is the authority for installation; WASH never runs unattended
sudo or claims a package is installed just because the handler opened. If no
handler is configured, use the downloaded file with `apt install` or `dnf install`.
The path is under your WASH config directory's updates folder.

No update causes a forced reboot or stores an SSH password. A failed transfer can
be retried from Updates. Installed bundle versions are kept for rollback; remove
old payloads only after closing windows that still use them. Native package and
AppImage rollback use a previous verified release from GitHub.
