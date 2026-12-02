# Saved password implementation review — Windows vault extension

This is an implementation self-review backed by automated tests, not an independent external audit. The optional feature follows the blueprint's OS credential store + dedicated askpass design. Interactive password login remains available without a vault.

## Trust and data flow

The user explicitly enters a password in Password (save), then presses Save/F5. The native OpenTUI editor holds bullets, not plaintext; private JS state holds the draft. A single transient profile_save field travels over the local pipe into a Zeroizing Rust string. libsecret's official secret-tool receives it on stdin and stores it in the desktop Secret Service. TOML/config responses contain only a profile ID reference. Passwords never enter application argv, environment variables, terminal output or logs. Native selection/copy/undo cannot retrieve the draft. Save/cancel clears it. Rust control/input buffers and sent frontend buffers are erased; immutable JS/runtime/OS buffers may retain transient copies, so this does not claim protection against same-account process memory inspection.

On connection, Rust validates the saved profile reference and exact public target/user/port/config binding. OpenSSH is invoked in a real PTY with its usual host-key checks. Its askpass executable is the engine binary, with public profile/endpoint/one-use-marker metadata in the environment. The helper uses libsecret lookup; the result goes only through OpenSSH's private reply pipe. Only the standard OpenSSH password prompt can use the vault; other prompts remain manual in the SSH child's controlling PTY. The one-use marker prevents password reuse for subsequent prompts. NumberOfPasswordPrompts=1 bounds a wrong saved password to one try. No sshpass, shell interpolation, insecure host-key flags, SSH cryptography replacement or password environment variable is used.

A random 0700 request directory and 0600 create-new/O_NOFOLLOW marker contain no secret. They are removed when the session is dropped. Manual prompting changes only the SSH child's PTY echo/canonical state and restores it using an RAII guard. Host-key confirmation never receives the password; yes/no must come from the user. Unknown/changed host keys retain normal OpenSSH checks.

## Lifecycle and failure handling

Vault commands have bounded stdin/stdout/stderr and a 30-second deadline. At most four credential profile operations run concurrently, without blocking terminal input, resize, config reads or shutdown. Shutdown cancels and reaps a stalled vault subprocess. Profile metadata uses the existing private atomic TOML writer. Secret Service and filesystem writes are separate transactions: a filesystem failure after a vault update requires retry; no false success response is returned. Endpoint binding still prevents cross-host autofill. Editing connection/auth settings removes the old endpoint item and clears its reference unless a new password is explicitly provided. Duplicating a profile does not copy its password. Forget/delete unlock matching items before clearing and report real storage failures. A missing/unavailable vault read falls back to a hidden manual prompt, never plaintext storage.

The configured SSH executable, SSH config (including user-owned ProxyCommand/Includes), process environment and OS account are trusted, as in ordinary OpenSSH. Other processes under the same desktop account may be able to use the unlocked Secret Service. OS keyring policy owns its encryption and unlock behavior. GNOME Keyring on Linux is verified. Windows has a dedicated native test lane; other Secret Service providers and macOS are not certified. Generic keyboard-interactive/MFA challenges remain manual; automatic entry of arbitrary remote challenge text is deliberately unsupported.

## Evidence

- Private D-Bus + GNOME Keyring with a random nonempty master password: save/read/forget/delete and encrypted keyring file without the synthetic password bytes.
- Actual OpenSSH automatic password login after UI Save/F5 and after an engine restart; password absent from native framebuffer, terminal, config/API replies and engine/SSH argv/environment.
- Cancelling an edited password retains the old vault value and clears the draft. Endpoint changes/forged references and duplicates cannot reuse the password for another server.
- Wrong stored password tried once; first-use host-key rejection/acceptance requires explicit terminal input; unavailable vault fails Save and falls back to hidden input on read.
- Stalled provider leaves config reads responsive and is cancelled/reaped on shutdown. Native secret-field typing/paste/edit/selection/undo limits are tested.
- Desktop verification uses only a newly generated temporary entry; existing user secrets are never read. The default provider path also completed automatic loopback OpenSSH authentication using that temporary desktop item, then removed it. Real server credentials are entered by the user in the app.

Official implementation references: [OpenSSH readpass.c](https://github.com/openssh/openssh-portable/blob/master/readpass.c), [libsecret secret-tool source](https://gitlab.gnome.org/GNOME/libsecret/-/blob/main/tool/secret-tool.c), [zeroize](https://docs.rs/zeroize/1.9.2/zeroize/).


## Windows provider

Windows uses CredWriteW/CredReadW/CredDeleteW with user-scoped CRED_TYPE_GENERIC,
CRED_PERSIST_LOCAL_MACHINE (persists across this user’s logons on this machine).
The UTF-8 blob is a password, not a config file or environment variable. Public
UserName metadata contains a SHA-256 endpoint binding produced by Windows CNG.
Each returned blob is erased before CredFree; temporary Rust buffers use Zeroizing.
A missing logon vault reports a real error; there is no plaintext fallback.

The askpass helper consumes a cryptographically random session-local semaphore
with a protected owner/SYSTEM-only DACL. The engine retains the sole original
handle until session teardown. A zero-time wait atomically consumes its single
permit. No password or marker is written to disk. Host-key confirmation and
unavailable-vault fallback use CONIN$/CONOUT$, never the askpass stdout reply pipe;
console input mode is restored by RAII. Only one standard password prompt can
read the vault. As on Linux, this does not defend against an administrator or
another process running as the same user.

Native Windows tests cover vault read/update/delete/Unicode and endpoint mismatch,
UI save and masking, real OpenSSH automatic login after restart, saved-server
splits, wrong-password attempt bounds and manual first-use host-key rejection/
acceptance. Test entries have random IDs and are removed in teardown.
