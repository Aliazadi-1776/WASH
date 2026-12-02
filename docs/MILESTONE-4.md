# M4 — SFTP file manager and transfer queue

Implementation roadmap (0.9 preview). Blueprint references remain read-only.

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
