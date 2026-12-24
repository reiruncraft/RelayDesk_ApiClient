import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openRuntimeDatabase, handleRuntimeRequest } from '../src/core.ts';

test('database initializes defaults and reports healthy runtime', () => {
  const directory = mkdtempSync(join(tmpdir(), 'agent-platform-'));
  try {
    const { db, context } = openRuntimeDatabase(directory);
    const settings = handleRuntimeRequest('settings.get', {}, db, context) as Record<string, unknown>;
    assert.equal(settings.theme, 'dark');
    const health = handleRuntimeRequest('runtime.health', {}, db, context) as { status: string; database: { status: string } };
    assert.equal(health.status, 'ready');
    assert.equal(health.database.status, 'connected');
    db.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('settings updates are validated and persist after reopening database', () => {
  const directory = mkdtempSync(join(tmpdir(), 'agent-platform-'));
  try {
    let opened = openRuntimeDatabase(directory);
    handleRuntimeRequest('settings.update', { patch: { theme: 'light', reduceMotion: true } }, opened.db, opened.context);
    opened.db.close();

    opened = openRuntimeDatabase(directory);
    const settings = handleRuntimeRequest('settings.get', {}, opened.db, opened.context) as Record<string, unknown>;
    assert.equal(settings.theme, 'light');
    assert.equal(settings.reduceMotion, true);
    assert.throws(() => handleRuntimeRequest('settings.update', { patch: { unknownSetting: true } }, opened.db, opened.context), /not supported/);
    assert.throws(() => handleRuntimeRequest('settings.update', { patch: { accentColor: 'purple' } }, opened.db, opened.context), /hex color/);
    opened.db.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('event log stores a bounded summary and can be queried', () => {
  const directory = mkdtempSync(join(tmpdir(), 'agent-platform-'));
  try {
    const { db, context } = openRuntimeDatabase(directory);
    const result = handleRuntimeRequest('app.log', { eventType: 'app.started', summary: 'Foundation test' }, db, context) as { recorded: boolean };
    assert.equal(result.recorded, true);
    const events = handleRuntimeRequest('events.recent', { limit: 5 }, db, context) as Array<{ type: string; summary: string }>;
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'app.started');
    assert.equal(events[0].summary, 'Foundation test');
    db.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});


test('event history is capped at the newest 1,000 records', () => {
  const directory = mkdtempSync(join(tmpdir(), 'agent-platform-retention-'));
  try {
    const { db, context } = openRuntimeDatabase(directory);
    for (let index = 0; index < 1005; index += 1) {
      handleRuntimeRequest('app.log', { eventType: 'test.event', summary: `event-${index}` }, db, context);
    }
    const events = handleRuntimeRequest('events.recent', { limit: 100 }, db, context) as Array<{ summary: string }>;
    const count = db.prepare('SELECT COUNT(*) AS count FROM app_events').get() as { count: number };
    assert.equal(count.count, 1000);
    assert.equal(events[0].summary, 'event-1004');
    assert.equal(events.at(-1)?.summary, 'event-905');
    db.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
