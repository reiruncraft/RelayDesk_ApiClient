import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('managed runtime speaks newline-delimited JSON over stdio', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'agent-platform-protocol-'));
  const entry = fileURLToPath(new URL('../src/main.ts', import.meta.url));
  const child = spawn(process.execPath, ['--experimental-strip-types', entry, '--data-dir', directory], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();

  const send = async (id: number, method: string, params: Record<string, unknown> = {}) => {
    child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    const next = await lines.next();
    assert.equal(next.done, false, 'runtime should return one response line');
    return JSON.parse(next.value as string) as { id: number; ok: boolean; result?: Record<string, unknown> };
  };

  try {
    const health = await send(1, 'runtime.health');
    assert.equal(health.id, 1);
    assert.equal(health.ok, true);
    assert.equal(health.result?.status, 'ready');

    const update = await send(2, 'settings.update', { patch: { theme: 'light' } });
    assert.equal(update.ok, true);
    assert.equal(update.result?.theme, 'light');

    const read = await send(3, 'settings.get');
    assert.equal(read.ok, true);
    assert.equal(read.result?.theme, 'light');

    const credentialSet = await send(4, 'provider.credential.set', { apiKey: 'sk-protocol-test-123456' });
    assert.equal(credentialSet.ok, true);
    assert.equal(credentialSet.result?.configured, true);

    const credentialStatus = await send(5, 'provider.credential.status');
    assert.equal(credentialStatus.ok, true);
    assert.equal(credentialStatus.result?.configured, true);

    const credentialClear = await send(6, 'provider.credential.clear');
    assert.equal(credentialClear.ok, true);
    assert.equal(credentialClear.result?.configured, false);
  } finally {
    child.stdin.end();
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => { child.kill(); resolve(); }, 3000);
      child.once('exit', () => { clearTimeout(timeout); resolve(); });
    });
    rmSync(directory, { recursive: true, force: true });
  }
});
