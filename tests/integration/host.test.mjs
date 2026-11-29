import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sshFixture, root } from './ssh-fixture.mjs';
import { join } from 'node:path';

for (const mode of ['normal', 'welcome', 'signal', 'exception', 'clipboard', 'keyboard']) {
  test(`real host PTY restores termios and alternate screen after ${mode}`, async (t) => {
    const fixture = await sshFixture(); t.after(() => fixture.close());
    const result = await promisify(execFile)('python3', [join(root, 'tests/integration/host-pty.py'), root, fixture.connection.config, mode], { timeout: 15_000 });
    t.diagnostic(result.stdout.trim());
  });
}
