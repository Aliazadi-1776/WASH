# M4 — SFTP file manager and transfer queue

Implemented scope and original roadmap (0.9 preview). Blueprint references remain read-only.

1. Implement a bounded binary SFTP v3 adapter over system OpenSSH `ssh -T -s`.
   SSH keys, configuration, agent and host-key policy remain owned by OpenSSH.
   Use a private local askpass broker (Unix socket / protected Windows named pipe)
   for normal authentication prompts and the existing endpoint-bound OS vault.
2. Add native local/remote providers and opaque path handles. Preserve actual path
   bytes; escape control characters only for display. Paginate listings through
   the existing 64 KiB framed IPC. Never parse shell/sftp text or interpolate paths.
3. Add a bounded two-worker queue, streaming temporary destinations, exact byte
   progress, collision decisions, cancellation, retry and visible failure/partial
   states. Handle directories without following symlinks. Publish destinations
   with no-replace semantics by default; explicit file overwrite uses atomic rename
   where supported. Never merge or overwrite directories implicitly.
4. Add a full workspace view: independent local/remote paths, history, selection,
   metadata, queue and keyboard/mouse actions. Leave live terminals running while
   hidden. Confirm overwrite/delete with concrete paths. Preview no file contents
   and execute no transferred file.
5. Test actual OpenSSH against isolated OpenSSH and AsyncSSH SFTP servers: odd
   names, CRUD, small/large streamed checksummed transfers, collisions, cancellation,
   permission errors, missing subsystem, connection loss, queue isolation and
   authentication. Test the same native path on Windows CI. Re-run terminal tests,
   native packaging, update docs and publish only the tested commit.

Risks addressed by design: binary stream corruption by PTYs (SFTP uses pipes),
human/locale output parsing (none), interactive authentication without a console
(private askpass bridge), path traversal and control characters (opaque path IDs,
validated child components, escaped labels), accidental clobbering (temporary files
plus no-replace commit), memory growth (bounded packets/listings/queue and streaming),
UI stalls (background workers, bounded events, explicit cancellation/deadlines),
platform differences (native path and IPC adapters with Windows CI).

The only new runtime library is Interprocess, used for cross-platform private
local sockets. SFTP framing implements the documented v3 file-operation protocol,
not SSH transport, authentication or cryptography. Reference:
https://www.openssh.org/txt/draft-ietf-secsh-filexfer-02.txt and OpenSSH PROTOCOL.


Delivered UI: Files toolbar / F12 F, independent local/remote history and filtering,
selection, F4 saved server, Tab sides, F5 transfer, F6 rename, F7 folder, F8 confirmed
delete, F9 queue, F10 return. Context menu, Ctrl/Shift click, double-click folders,
metadata, optional mode/mtime preservation, collision dialogs and scrolling full
paths/prompts are native OpenTUI controls. Update installation includes file work.

Acceptance evidence is in tests/portable/sftp*.test.mjs and
 tests/integration/sftp.test.mjs. Fixtures bind loopback, use generated keys and
private trust stores/vaults. Existing terminal/editor, clipboard and packaging
gates remain required. Native Windows tests caught and fixed PIPE_NOWAIT zero-byte
reads being mistaken for EOF in the private password bridge.

Limits: two transfer workers, four contexts, three SSH processes per context,
200 queue records/selected roots, 10k directory/plan entries, 64 levels, 1 MiB
packet maximum and 16 × 32 KiB streaming batches. Job progress is throttled to
5 Hz. No restart persistence, byte-range resume, remote-to-remote mode or file
preview is claimed. Symlinks/special files are skipped with warnings. Atomic
remote overwrite needs posix-rename; otherwise it fails safely. Retained partial
directories are reported and not silently removed from queue history.

Display names retain their complete escaped spelling. Names and paths are limited to 16 KiB for display; oversized metadata or escaped authentication prompts return bounded errors without closing terminal IPC. Listing rows still fit the 64 KiB framed protocol.
