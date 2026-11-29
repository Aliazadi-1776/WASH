import test from "node:test";
import assert from "node:assert/strict";
import { createTestRenderer } from "@opentui/core/testing";
import { EmbeddedTerminalRenderable, KeyEvent, type RenderContext } from "@opentui/core";

test("native VT cells preserve RGB, cursor position, alternate screen, scrollback and input modes", async () => {
  const setup = await createTestRenderer({ width: 40, height: 8, exitOnCtrlC: false });
  try {
    const terminal = new EmbeddedTerminalRenderable(setup.renderer as unknown as RenderContext, { width: 40, height: 8, maxScrollback: 4096 });
    setup.renderer.root.add(terminal); terminal.focus();
    terminal.write("\x1b[2J\x1b[H\x1b[38;2;17;34;51mRGB\x1b[0m\x1b[2;5HZ");
    await setup.renderOnce();
    assert.equal(terminal.screen().lines[0], "RGB");
    assert.equal(terminal.screen().lines[1], "    Z");
    assert.deepEqual(terminal.screen().cursor, { x: 5, y: 1, visible: true });
    const span = setup.captureSpans().lines[0]?.spans.find((s) => s.text === "RGB");
    assert.ok(span); assert.deepEqual(Array.from(span.fg.buffer), [17, 34, 51, 255]);
    terminal.write("\x1b[?1049h\x1b[2J\x1b[Halternate"); await setup.renderOnce();
    assert.equal(terminal.screen().lines[0], "alternate");
    terminal.write("\x1b[?1049l"); await setup.renderOnce();
    assert.equal(terminal.screen().lines[0], "RGB");
    terminal.write("\x1b[?2004h");
    assert.equal(Buffer.from(terminal.encodePaste(Buffer.from("one\ntwo"))).toString(), "\x1b[200~one\ntwo\x1b[201~");
    for (const [name, code] of [["c", 3], ["d", 4], ["z", 26], ["w", 23]] as const) {
      const key = new KeyEvent({ name, ctrl: true, meta: false, shift: false, option: false, sequence: String.fromCharCode(code), number: false, raw: String.fromCharCode(code), eventType: "press", source: "raw" });
      assert.deepEqual(Array.from(terminal.encodeKey(key)), [code]);
    }
    terminal.write("\x1bc" + Array.from({ length: 30 }, (_, i) => `row ${i}\r\n`).join(""));
    await setup.renderOnce();
    const live = terminal.getScroll(); assert.ok(live.total > live.visible);
    await setup.mockMouse.scroll(2, 2, "up"); await setup.renderOnce();
    assert.ok(terminal.getScroll().offset > 0);
  } finally { await setup.dispose(); }
});
