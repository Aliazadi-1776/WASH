# Visual refinement — 0.4.1 — 2026-11-29

The requested refinement keeps WASH a working terminal application. Amber now identifies the active numbered tab, focused field and primary action. The connection form has a restrained frame, readable placeholders and clear spacing. Pane headers distinguish focus and show actual pane ordinals. The footer shows process state and actual tab/pane counts; it never infers authentication from terminal text.

Commands / Ctrl+Shift+P adds searchable access to implemented actions, saved servers, layouts and open tabs. It supports typing, arrows, Enter, mouse selection, Escape and outside dismissal. Closing it restores focus/drafts. Missing commands remain absent; no SFTP/settings placeholder was added. Search matches words across names, hosts and groups; fuzzy matching and configurable shortcuts remain outstanding.

## Verification

The final offline build/test gate passed: Rust formatting/clippy/build, strict TypeScript, **14 Rust + 7 TypeScript/native/layout + 44 integration tests = 65 tests**, with zero failures/skips. Evidence: test-results/polish-checks.log. New tests exercise real SSH splits from command search, live counts, empty search behavior, focus restoration, saved-server connection, tab switching, arrows and outside dismissal at 80 columns. Existing clipboard/PRIMARY, mouse, tabs, splits, profiles, authentication, seven terminal programs and host-PTY restoration remain green. The host-PTY welcome assertion was updated for the intentionally changed heading.

Native framebuffer captures were reviewed at 80×24 and 110×32, plus a four-pane workspace backed by actual temporary loopback SSH sessions. Captures under test-results/visual/ contain fixture content only. The optional render-capture.py renders those cells using already-installed Pillow/DejaVu Mono; it is not an image of simulated production output. No application/test dependency was added or updated.

## Regression surface

- ui/controls.ts: palette, toolbar hover/branding and correctly sized menus; actions retain their IDs/behavior.
- ui/tab-strip.ts: numbered wider tabs, amber focus and readable truncation; existing navigation/close behavior remains.
- ui/connection-form.ts: layout/focus/contrast; connection validation and submission remain intact.
- workspace/canvas.ts: pane header appearance/ordinals; PTY dimensions, layout geometry and lifecycle remain unchanged.
- ui/status-bar.ts and ui/command-picker.ts: new bounded UI components; app.ts supplies actual workspace state and existing actions.
- ui/library.ts and ui/profile-editor.ts: placeholder contrast and explicit sidebar opening from Commands.
- app.ts: component wiring, modal key routing, status updates and help text.

Rust process handling, SSH argv/security policy, IPC framing, terminal byte handling and dependency versions are unchanged. Only the WASH package version changed. SFTP, remaining command integrations, settings/shortcuts, richer connection history/status and release/platform hardening remain outstanding. This is not a WASH 1.0 release.
