# WASH visual refinement

The subject is a working SSH console for people moving between real servers. The screen's job is to make the active destination and next action clear while preserving terminal space. Keep the supplied dark/amber reference and terminal monospace; do not introduce web dashboard cards, fake server statistics or decorative animation.

Tokens: ink #0b0d10, surface #111820, selected #1a2733, rule #2a3845, text #e7ebef, muted #8b9aaa, amber #e7a64b. Error rose is reserved for errors. User terminal fonts remain in control: bold for titles/actions, regular for shell content, muted utility labels. No font download or dependency is needed.

Use two compact chrome rows: grouped actions, then numbered tabs with readable names. A solid amber active tab is the deliberate visual signature; an amber pane marker carries that focus into splits. The connection form gains a clear heading, contained field rows and an obvious primary action. A restrained status strip shows real workspace counts and process state. A searchable command picker executes existing actions and saved connections.

Critique before implementation: a black background plus accent alone is generic. Here the accent encodes focus and action consistently, tab numbers correspond to real Alt+number navigation, and counts come from live workspaces. Remove decoration that competes with actual terminal cells. Retain visible Copy/Paste and ordinary connection fields. Review actual native framebuffer captures at 80 and 110 columns, then run existing SSH/mouse/clipboard regressions and command-picker interaction tests.
