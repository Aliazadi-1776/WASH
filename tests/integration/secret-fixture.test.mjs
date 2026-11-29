import test from 'node:test';
import assert from 'node:assert/strict';
import { secretFixture } from './secret-fixture.mjs';

test('a cold private keyring is awaited without activating a competing D-Bus service', { timeout: 12000 }, async t => {
  const start = Date.now();
  const vault = await secretFixture(t, { startDelayMs: 500 });
  assert.ok(Date.now() - start >= 500, 'readiness must wait for the explicitly started daemon');
  assert.equal(await vault.lookup('nonexistent-fixture-item'), null);
});
