import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openRuntimeDatabase, handleRuntimeRequest } from '../src/core.ts';
import { agentTestHelpers } from '../src/agent.ts';

function makeWorkspace() {
  const directory = mkdtempSync(join(tmpdir(), 'relaydesk-agent-'));
  mkdirSync(join(directory, 'src'), { recursive: true });
  writeFileSync(join(directory, 'src', 'hello.ts'), 'export const greeting = "hello";\n', 'utf8');
  writeFileSync(join(directory, 'README.md'), '# Project\nRelayDesk agent test.\n', 'utf8');
  writeFileSync(join(directory, '.env'), 'SECRET=do-not-read\n', 'utf8');
  return directory;
}

test('workspace path guard rejects traversal and absolute paths', () => {
  const root = makeWorkspace();
  try {
    assert.throws(() => agentTestHelpers.safeWorkspacePath(root, '../outside.txt'), /traversal|outside/i);
    assert.throws(() => agentTestHelpers.safeWorkspacePath(root, join(root, 'README.md')), /Absolute paths/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('workspace listing and reading stay inside the selected folder and block secrets', () => {
  const root = makeWorkspace();
  try {
    const listing = agentTestHelpers.listFiles(root, '.') as { entries: Array<{ name: string }> };
    assert.ok(listing.entries.some((entry) => entry.name === 'README.md'));
    assert.ok(!listing.entries.some((entry) => entry.name === '.env'));
    const read = agentTestHelpers.readWorkspaceFile(root, 'src/hello.ts') as { content: string };
    assert.match(read.content, /greeting/);
    assert.throws(() => agentTestHelpers.readWorkspaceFile(root, '.env'), /sensitive/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('workspace search finds source lines without traversing ignored directories', () => {
  const root = makeWorkspace();
  try {
    const result = agentTestHelpers.searchWorkspaceFiles(root, 'RelayDesk', '.') as { results: Array<{ path: string; line: number }> };
    assert.equal(result.results.length, 1);
    assert.equal(result.results[0]?.path, 'README.md');
    assert.equal(result.results[0]?.line, 2);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('workspace writes are mode-gated and back up existing files', () => {
  const root = makeWorkspace();
  try {
    const dataDir = mkdtempSync(join(tmpdir(), 'relaydesk-agent-write-db-'));
    const opened = openRuntimeDatabase(dataDir);
    handleRuntimeRequest('settings.update', { patch: { workspaceRoot: root } }, opened.db, opened.context);
    assert.throws(() => agentTestHelpers.executeTool('workspace_write_file', { path: 'README.md', content: 'new' }, 'ask', opened.db), /disabled/);
    const result = agentTestHelpers.executeTool('workspace_write_file', { path: 'README.md', content: '# Updated\n' }, 'code', opened.db) as { backupPath: string; created: boolean };
    opened.db.close();
    rmSync(dataDir, { recursive: true, force: true });
    assert.equal(result.created, false);
    assert.ok(result.backupPath);
    assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), '# Updated\n');
    assert.match(readFileSync(join(root, result.backupPath), 'utf8'), /Project/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('database migration 7 preserves agent history and adds Workspace tables and adds MCP, Skills, and Plugin tables', () => {
  const directory = mkdtempSync(join(tmpdir(), 'relaydesk-agent-db-'));
  try {
    const { db, context } = openRuntimeDatabase(directory);
    const settings = handleRuntimeRequest('settings.get', {}, db, context) as Record<string, unknown>;
    assert.equal(settings.workspaceRoot, '');
    const created = handleRuntimeRequest('conversation.create', { mode: 'plan' }, db, context) as { id: string; mode: string };
    assert.equal(created.mode, 'plan');
    handleRuntimeRequest('conversation.mode.update', { conversationId: created.id, mode: 'debug' }, db, context);
    const listed = handleRuntimeRequest('conversations.list', {}, db, context) as Array<{ mode: string }>;
    assert.equal(listed[0]?.mode, 'debug');
    const migration = db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get() as { version: number };
    assert.equal(migration.version, 7);
    const mcpTables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('mcp_servers', 'mcp_tools', 'mcp_events', 'skills', 'plugins', 'plugin_versions', 'workspace_projects', 'workspace_terminal_runs') ORDER BY name").all() as Array<{ name: string }>
    assert.deepEqual(mcpTables.map((item) => item.name), ['mcp_events', 'mcp_servers', 'mcp_tools', 'plugin_versions', 'plugins', 'skills', 'workspace_projects', 'workspace_terminal_runs']);
    db.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('context manager bounds history by message and character limits', () => {
  const rows = Array.from({ length: 90 }, (_, index) => ({ role: 'user' as const, content: `message-${index}-${'x'.repeat(2000)}` }));
  const result = agentTestHelpers.compactMessages(rows);
  assert.ok(result.messages.length <= 80);
  assert.ok(result.estimatedTokens <= 25_000);
  assert.equal(result.included, result.messages.length);
});

test('single-agent loop executes a bounded workspace tool call and persists the run', async () => {
  const { handleAgentRequest } = await import('../src/agent.ts');
  const { handleProviderRequest } = await import('../src/provider.ts');
  const directory = mkdtempSync(join(tmpdir(), 'relaydesk-agent-loop-'));
  const workspace = makeWorkspace();
  try {
    const { db, context } = openRuntimeDatabase(directory);
    handleRuntimeRequest('settings.update', { patch: { workspaceRoot: workspace } }, db, context);
    const conversation = handleRuntimeRequest('conversation.create', { modelId: 'mock-model', mode: 'code' }, db, context) as { id: string };
    handleRuntimeRequest('message.append', { conversationId: conversation.id, role: 'user', content: 'Add a note to README.md', modelId: 'mock-model' }, db, context);
    await handleProviderRequest('provider.credential.set', { apiKey: 'sk-agent-loop-test' });
    let requests = 0;
    const fetcher = (async (_input: string | URL | Request, init?: RequestInit) => {
      requests += 1;
      const body = JSON.parse(String(init?.body)) as { messages?: Array<Record<string, unknown>>; tools?: unknown[] };
      if (requests === 1) {
        assert.ok((body.tools?.length ?? 0) >= 4);
        const call = {
          id: 'call_write_1', type: 'function', function: {
            name: 'workspace_write_file',
            arguments: JSON.stringify({ path: 'README.md', content: '# Project\n\nAdded by the agent.\n' }),
          },
        };
        const sse = `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, ...call }] } }] })}\n\ndata: [DONE]\n\n`;
        return new Response(sse, { headers: { 'content-type': 'text/event-stream' } });
      }
      assert.ok(body.messages?.some((message) => message.role === 'tool' && message.tool_call_id === 'call_write_1'));
      const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: 'README updated with a backup.' } }] })}\n\ndata: [DONE]\n\n`;
      return new Response(sse, { headers: { 'content-type': 'text/event-stream' } });
    }) as typeof fetch;
    const emitted: Array<Record<string, unknown>> = [];
    const result = await handleAgentRequest('agent.run', {
      runId: 'test-run-1', conversationId: conversation.id, model: 'mock-model', baseUrl: 'https://relayrouter.test/v1', mode: 'code',
    }, db, context, (event) => emitted.push(event), fetcher) as { answer: string; toolCalls: number; steps: number };
    assert.equal(requests, 2);
    assert.equal(result.toolCalls, 1);
    assert.equal(result.steps, 2);
    assert.match(result.answer, /README updated/);
    assert.match(readFileSync(join(workspace, 'README.md'), 'utf8'), /Added by the agent/);
    const runs = await handleAgentRequest('agent.runs.list', {}, db, context) as Array<{ id: string; status: string }>;
    assert.equal(runs[0]?.id, 'test-run-1');
    assert.equal(runs[0]?.status, 'completed');
    assert.ok(emitted.some((event) => event.type === 'tool.started'));
    assert.ok(emitted.some((event) => event.type === 'run.completed'));
    await handleProviderRequest('provider.credential.clear', {});
    db.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('agent cancellation aborts the active provider request and marks the run cancelled', async () => {
  const { handleAgentRequest } = await import('../src/agent.ts');
  const { handleProviderRequest } = await import('../src/provider.ts');
  const directory = mkdtempSync(join(tmpdir(), 'relaydesk-agent-cancel-'));
  try {
    const { db, context } = openRuntimeDatabase(directory);
    const conversation = handleRuntimeRequest('conversation.create', { modelId: 'mock-model', mode: 'ask' }, db, context) as { id: string };
    handleRuntimeRequest('message.append', { conversationId: conversation.id, role: 'user', content: 'Explain the project', modelId: 'mock-model' }, db, context);
    await handleProviderRequest('provider.credential.set', { apiKey: 'sk-agent-cancel-test' });
    let started = false;
    const fetcher = (async (_input: string | URL | Request, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      started = true;
      const signal = init?.signal;
      if (signal?.aborted) reject(signal.reason);
      else signal?.addEventListener('abort', () => reject(signal.reason ?? new Error('aborted')), { once: true });
    })) as typeof fetch;
    const runPromise = handleAgentRequest('agent.run', {
      runId: 'cancel-run-1', conversationId: conversation.id, model: 'mock-model', baseUrl: 'https://relayrouter.test/v1', mode: 'ask',
    }, db, context, () => undefined, fetcher);
    for (let attempt = 0; attempt < 20 && !started; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(started, true);
    const cancel = await handleAgentRequest('agent.cancel', { runId: 'cancel-run-1' }, db, context) as { cancelled: boolean };
    assert.equal(cancel.cancelled, true);
    await assert.rejects(runPromise, /abort|stop/i);
    const runs = await handleAgentRequest('agent.runs.list', {}, db, context) as Array<{ id: string; status: string }>;
    assert.equal(runs[0]?.status, 'cancelled');
    await handleProviderRequest('provider.credential.clear', {});
    db.close();
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('workspace safety guards treat ignored internal folders case-insensitively', () => {
  const root = makeWorkspace();
  try {
    mkdirSync(join(root, '.GIT'), { recursive: true });
    writeFileSync(join(root, '.GIT', 'config.md'), 'internal metadata', 'utf8');
    const listing = agentTestHelpers.listFiles(root, '.') as { entries: Array<{ name: string }> };
    assert.ok(!listing.entries.some((entry) => entry.name.toLowerCase() === '.git'));
    assert.throws(() => agentTestHelpers.safeWorkspacePath(root, '.GIT/config.md'), /internal|dependency/i);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
