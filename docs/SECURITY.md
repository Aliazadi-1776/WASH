# Security notes — 0.5.0

OpenSSH owns authentication, key selection, ssh-agent and host-key verification. WASH invokes it with an argument vector, `-tt`, disabled local OpenSSH escape commands (`-e none`), optional explicit user/port/key/config and `--` before the destination. No shell concatenates user data. Targets beginning with `-`, whitespace and control characters are rejected. OpenSSH config remains the user's trusted source for ProxyJump/ProxyCommand and other existing directives.

WASH does not disable host-key checking or auto-accept first-use/changed keys. Interactive prompts remain visible. Key paths are passed to OpenSSH; WASH does not load private key contents. Interactive authentication uses `SSH_ASKPASS_REQUIRE=never`. Optional saved-password login uses the same engine binary as a reviewed askpass helper with `SSH_ASKPASS_REQUIRE=force`. The helper reads only a profile/endpoint-bound OS keyring entry, once per session; its reply goes into OpenSSH’s private stdout pipe. It never writes a password into the PTY. Unknown-host confirmation and other prompts read the SSH child’s controlling PTY with termios restoration and appropriate echo. A non-secret 0700 request directory / 0600 one-use marker prevents reusing a stored password for later challenges. Ordinary host-key checks remain enabled; a saved password is never a host-key confirmation. No sshpass is used.

An optional top-level password in profile_save travels transiently over the local pipe to the Rust vault adapter. Config/profile/layout objects never contain password values. Rust control frame buffers and secret holders are zeroized; frontend transmitted control buffers are cleared after writing. No secret-bearing Debug output exists. JS immutable strings can have transient heap copies, so this is not a guarantee against same-account memory inspection. The native password editor contains bullets only, with no plaintext native selection/undo or copy operation. Password drafts clear on save/cancel. Clipboard paste accepts a single trailing line ending without trimming password spaces.

Remote output is sent only to the native VT parser, never interpreted as UI content, commands, markup or connection-state evidence. Application chrome does not inspect remote output. No terminal output is saved by the application. Tests deliberately capture synthetic fixture content; live htop snapshots can include local process names and must be reviewed before sharing.

Frames, input queues, output queues, pending requests, session count and terminal dimensions are bounded. stdout is an IPC channel only. Error messages are generic and never include terminal data, credentials or private key contents.

The local SSH fixture uses generated test-only keys, strict key permissions, StrictModes, strict known-host checking and loopback binding. First-use and changed-key tests operate on its isolated files. It never edits ~/.ssh or accesses a production host. Test HOME/XDG locations isolate editor settings and shell history.

Profiles/layouts use versioned TOML with strict schemas and a 60 KB serialized bound. Unix directories are 0700; files 0600. A kernel file lock serializes concurrent updates; writes use a unique create-new temporary file, fsync, atomic rename and directory fsync. Symlink config roots/files/locks are refused. Invalid/future config is preserved, and parser diagnostics do not echo file contents. Password fields are rejected. Editor/confirmation overlays block background terminal input. Deleting saved metadata leaves live SSH sessions open.

SSH import is read-only alias discovery: literal Host names, bounded Includes, at most 128 aliases/64 files/8 levels/1 MiB input. It never runs ProxyCommand, Match exec or shell expansion and never reads private keys. Tokenized Includes are skipped with a warning. Actual OpenSSH evaluation still owns connection semantics; user-trusted directives can execute on connection as they do with normal ssh. The importer does not promise to enumerate every dynamic SSH configuration.

Actual authentication tests cover key, a private isolated ssh-agent, and password. The password peer is loopback-only AsyncSSH with an in-memory random password/host key; the application still uses system OpenSSH. Tests confirm the password is absent from the rendered terminal, engine/SSH argv and saved TOML. Key contents never enter the protocol. Optional saved passwords use Linux libsecret/Secret Service or Windows Credential Manager, with no plaintext fallback. Settings responses contain only an opaque credential reference. Changing target/user/port/config/auth invalidates the old binding and removes its old keyring item; duplicate profiles do not inherit passwords. Forget/delete clears owned items through the OS service, unlocking if needed. The keyring and TOML are separate stores: an interrupted filesystem commit may need a retry; endpoint binding still prevents a password reaching another host. Vault subprocesses are bounded, cancellable and isolated from terminal-control processing (maximum four concurrent profile operations). Wrong saved passwords are tried once; unavailable reads fall back to hidden manual input. Linux GNOME Keyring and native Windows Credential Manager have dedicated tests; other providers are not certified.

Clipboard recovery uses real desktop retries or an explicit user-triggered OSC52 query. Only matching selection replies are accepted, with base64/size validation, a 30-second timeout and cancellation. Queries use the renderer-owned NativeSession output ordering. The terminal owns any permission prompt; the app never grants access or treats a sent write request as confirmed clipboard delivery. Async desktop paste verifies the original focus before delivery. Clipboard values remain transient and are never logged.

Clipboard actions intentionally expose selected text to the desktop clipboard and Linux PRIMARY. Reads/writes are bounded and timed out. Remote mouse ownership takes precedence unless Shift requests a local gesture. Test captures and the process list in htop may include local metadata; review before sharing.

Outstanding review: additional Secret Service providers/platforms, signed release supply-chain validation, Rust process-level signal handlers and wider platform emergency cleanup. Linux is tested; cross-platform persistence/atomic replacement and lifecycle are not certified. This is a development build, not a hardened 1.0 release.


Windows saved-password transport uses the same OpenSSH askpass helper and private
reply pipe. A protected-DACL kernel semaphore limits the native-vault lookup to one
password prompt. UTF-16 console input handles manual confirmations/fallback with
RAII mode restoration. The Windows vault uses Generic Credentials scoped to the
current logon user; blobs are erased before CredFree. See PASSWORD-SECURITY-REVIEW.md.

Automatic update downloads validate the repository, exact platform filename,
HTTPS redirect hosts, size and GitHub SHA-256 digest before installation and again
before executing/handing off the file. No password, SSH config or analytics enters
update requests. No automatic elevation, TLS bypass, shell URL interpolation or
forced SSH-session shutdown is used. GitHub account/release compromise remains a
trust boundary; independently signed update manifests are not implemented. See
UPDATES.md for limits and recovery.


SFTP (0.9): binary v3 packets travel over a separate OpenSSH subsystem process with
pipes, never a PTY or shell file command. Packet/request/response IDs and sizes
are bounded; untrusted names cannot escape their directory. Opaque native/raw
path handles survive UTF-8/control-character display escaping. Local Windows
reparse points are classified as links. Recursive transfers skip links/special
files with warnings; deletion unlinks links without following their targets.

Authentication replies use a 0700 Unix socket directory or a Windows named pipe
with owner/SYSTEM DACL and remote-client rejection. Nonblocking I/O has deadlines;
Windows idle pipes are checked with PeekNamedPipe before reading. Only the
recognized password prompt may read an endpoint-bound saved password, once per
SSH process. Host confirmation shows the OpenSSH prompt/fingerprint, defaults to
cancel and never consumes a stored password. Changed host keys keep their normal
OpenSSH refusal. Passwords never enter argv, environment values or saved files.

Transfers use random create-new temporary names, bounded pipelines, fsync where
supported, size and source size/mtime stability checks, then no-replace publish.
Explicit overwrite requires a regular destination and an atomic replacement
mechanism (the server must support posix-rename for remote replacement). Directory
merge is refused. This does not claim cryptographic end-to-end file hash checking;
SSH authenticates transport, and acceptance tests compare file hashes separately.
A same-account filesystem adversary and server lies remain trust boundaries.
Cancellation attempts cleanup over existing connections; retained partial paths
stay visible. Queue state is memory-only. Update installation is blocked while
file operations or SSH sessions remain active.

File responses and escaped authentication prompts are checked against display and IPC bounds before sending. Very long/control-character filenames keep their full escaped label within the limit; metadata overflow fails explicitly and leaves the engine usable.
