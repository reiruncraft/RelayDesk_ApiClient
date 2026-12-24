import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openRuntimeDatabase } from '../src/core.ts';
import { McpManager } from '../src/mcp.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const fixtureModern = resolve(here, 'fixtures-mcp-modern.mjs');
const fixtureLegacy = resolve(here, 'fixtures-mcp-legacy.mjs');

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'relaydesk-mcp-test-'));
  const { db, context } = openRuntimeDatabase(root);
  const manager = new McpManager();
  return { root, db, context, manager, cleanup: async () => { await manager.shutdown(db, context); db.close(); rmSync(root, { recursive: true, force: true }); } };
}

test('MCP modern stdio server connects, discovers tools, and calls a tool', async () => {
  const env = setup();
  try {
    const server = env.manager.createServer(env.db, env.context, { name: 'Modern fixture', command: process.execPath, args: [fixtureModern], envKeys: [] }) as { id: string };
    const connected = await env.manager.connect(env.db, env.context, server.id) as { status: string; protocolVersion: string; toolsCount: number };
    assert.equal(connected.status, 'connected');
    assert.equal(connected.protocolVersion, '2026-07-28');
    assert.equal(connected.toolsCount, 1);
    const listedServer = (env.manager.listServers(env.db) as Array<{ id: string; enabled: boolean }>).find((item) => item.id === server.id);
    assert.equal(listedServer?.enabled, true);
    const tools = env.manager.listTools(env.db, server.id) as Array<{ name: string; enabled: boolean; approvalRequired: boolean }>;
    assert.equal(tools[0]?.name, 'echo_text');
    assert.equal(tools[0]?.enabled, false);
    assert.equal(tools[0]?.approvalRequired, true);
    await env.manager.setToolPermission(env.db, env.context, { serverId: server.id, toolName: 'echo_text', enabled: true });
    const toolCall = await env.manager.manualToolCall(env.db, env.context, { serverId: server.id, toolName: 'echo_text', arguments: { text: 'hello' }, confirmed: true }) as { content: Array<{ text: string }> };
    assert.equal(toolCall.content[0]?.text, 'echo:hello');
    await env.manager.disconnect(server.id, env.db, env.context);
    const servers = env.manager.listServers(env.db) as Array<{ status: string }>;
    assert.equal(servers[0]?.status, 'disconnected');
  } finally { await env.cleanup(); }
});

test('MCP client falls back to legacy initialize handshake', async () => {
  const env = setup();
  try {
    const server = env.manager.createServer(env.db, env.context, { name: 'Legacy fixture', command: process.execPath, args: [fixtureLegacy] }) as { id: string };
    const connected = await env.manager.connect(env.db, env.context, server.id) as { protocolVersion: string; toolsCount: number };
    assert.equal(connected.protocolVersion, '2025-11-25');
    assert.equal(connected.toolsCount, 1);
    await env.manager.setToolPermission(env.db, env.context, { serverId: server.id, toolName: 'legacy_ping', enabled: true });
    const result = await env.manager.manualToolCall(env.db, env.context, { serverId: server.id, toolName: 'legacy_ping', arguments: {}, confirmed: true }) as { content: Array<{ text: string }> };
    assert.equal(result.content[0]?.text, 'legacy:pong');
  } finally { await env.cleanup(); }
});

test('MCP agent tools are opt-in and require explicit approval by default', async () => {
  const env = setup();
  try {
    const server = env.manager.createServer(env.db, env.context, { name: 'Approval fixture', command: process.execPath, args: [fixtureModern] }) as { id: string };
    await env.manager.connect(env.db, env.context, server.id);
    assert.equal((env.manager.getAgentTools(env.db)).length, 0);
    await env.manager.setToolPermission(env.db, env.context, { serverId: server.id, toolName: 'echo_text', enabled: true });
    const definitions = env.manager.getAgentTools(env.db);
    assert.equal(definitions.length, 1);
    const fnName = definitions[0]!.function.name;
    const controller = new AbortController();
    let approvalId = '';
    const pending = env.manager.callAgentTool(env.db, env.context, fnName, { text: 'approved' }, 'run-1', controller.signal, (event) => {
      if (event.type === 'mcp.approval.requested') approvalId = String(event.approvalId);
    });
    for (let i = 0; i < 30 && !approvalId; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(approvalId);
    assert.deepEqual(env.manager.resolveApproval(approvalId, true), { resolved: true, approved: true });
    const result = await pending as { content: Array<{ text: string }> };
    assert.equal(result.content[0]?.text, 'echo:approved');
  } finally { await env.cleanup(); }
});

test('MCP tool execution is blocked when disabled or not confirmed manually', async () => {
  const env = setup();
  try {
    const server = env.manager.createServer(env.db, env.context, { name: 'Permission fixture', command: process.execPath, args: [fixtureModern] }) as { id: string };
    await env.manager.connect(env.db, env.context, server.id);
    await assert.rejects(() => env.manager.manualToolCall(env.db, env.context, { serverId: server.id, toolName: 'echo_text', arguments: {} }), /Confirm the tool call/);
    await assert.rejects(() => env.manager.manualToolCall(env.db, env.context, { serverId: server.id, toolName: 'echo_text', arguments: {}, confirmed: true }), /tool is disabled/i);
    await env.manager.setToolPermission(env.db, env.context, { serverId: server.id, toolName: 'echo_text', enabled: true });
    const fn = env.manager.getAgentTools(env.db)[0]!.function.name;
    await env.manager.setToolPermission(env.db, env.context, { serverId: server.id, toolName: 'echo_text', enabled: false });
    await assert.rejects(() => env.manager.callAgentTool(env.db, env.context, fn, { text: 'blocked' }, 'run-2', new AbortController().signal, () => undefined), /no longer enabled/i);
  } finally { await env.cleanup(); }
});

test('Claude Desktop preview strips environment secret values and imports command metadata', async () => {
  const env = setup();
  try {
    const configPath = join(env.root, 'claude_desktop_config.json');
    writeFileSync(configPath, JSON.stringify({ mcpServers: { 'sample-server': { command: process.execPath, args: [fixtureModern], env: { API_TOKEN: 'do-not-return-this-secret' } } } }));
    const preview = await env.manager.previewClaudeConfig(configPath) as { servers: Array<{ name: string; envKeys: string[] }>; secretsExcluded: boolean };
    assert.equal(preview.servers.length, 1);
    assert.deepEqual(preview.servers[0]?.envKeys, ['API_TOKEN']);
    assert.equal(preview.secretsExcluded, true);
    assert.equal(JSON.stringify(preview).includes('do-not-return-this-secret'), false);
    const imported = await env.manager.applyClaudeConfig(env.db, env.context, { servers: preview.servers }) as { imported: number };
    assert.equal(imported.imported, 1);
  } finally { await env.cleanup(); }
});

test('MCP command validation rejects invalid environment names and non-absolute cwd', () => {
  const env = setup();
  try {
    const created = env.manager.createServer(env.db, env.context, { name: 'Bad env', command: process.execPath, envKeys: ['BAD-KEY', 'GOOD_KEY'] }) as { envKeys: string[] };
    assert.deepEqual(created.envKeys, ['GOOD_KEY']);
    assert.throws(() => env.manager.createServer(env.db, env.context, { name: 'Bad cwd', command: process.execPath, cwd: 'relative/path' }), /absolute folder/i);
  } finally { void env.cleanup(); }
});


test('unexpected MCP child exit updates server status and removes stale connection', async () => {
  const env = setup();
  try {
    const fixture = resolve(here, 'fixtures-mcp-exit.mjs');
    const server = env.manager.createServer(env.db, env.context, { name: 'Exit fixture', command: process.execPath, args: [fixture] }) as { id: string };
    await env.manager.connect(env.db, env.context, server.id);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const servers = env.manager.listServers(env.db) as Array<{ status: string; lastError: string | null }>;
    assert.equal(servers[0]?.status, 'error');
    assert.match(servers[0]?.lastError ?? '', /exited/i);
    await env.manager.setToolPermission(env.db, env.context, { serverId: server.id, toolName: 'exit_ping', enabled: true });
    await assert.rejects(() => env.manager.manualToolCall(env.db, env.context, { serverId: server.id, toolName: 'exit_ping', arguments: {}, confirmed: true }), /not connected/i);
  } finally { await env.cleanup(); }
});

test('single MCP config file is generated with secure secret placeholders', async () => {
  const env = setup();
  try {
    const server = await env.manager.handleRequest('mcp.server.create', {
      name: 'Config fixture', command: process.execPath, args: [fixtureModern], envKeys: ['API_TOKEN'],
    }, env.db, env.context) as { id: string };
    const config = await env.manager.handleRequest('mcp.config.get', {}, env.db, env.context) as { path: string; content: string; serverCount: number };
    assert.equal(config.serverCount, 1);
    assert.ok(config.path.endsWith('mcp_config.json'));
    const parsed = JSON.parse(config.content) as { mcpServers: Record<string, { env: Record<string, string> }> };
    assert.equal(parsed.mcpServers['Config fixture']?.env.API_TOKEN, '${secret:API_TOKEN}');
    assert.equal(JSON.stringify(parsed).includes('real-secret'), false);
    const stored = (env.manager.listServers(env.db) as Array<{ id: string; envKeys: string[] }>).find((item) => item.id === server.id);
    assert.deepEqual(stored?.envKeys, ['API_TOKEN']);
  } finally { await env.cleanup(); }
});

test('MCP config editor validates and synchronizes servers while rejecting plaintext secrets', async () => {
  const env = setup();
  try {
    const configContent = JSON.stringify({ mcpServers: {
      'Editor fixture': { command: process.execPath, args: [fixtureModern], env: { API_TOKEN: '${secret:API_TOKEN}' } },
    } }, null, 2);
    const validation = await env.manager.handleRequest('mcp.config.validate', { content: configContent }, env.db, env.context) as { valid: boolean; added: number };
    assert.equal(validation.valid, true);
    assert.equal(validation.added, 1);
    await assert.rejects(() => env.manager.handleRequest('mcp.config.validate', {
      content: JSON.stringify({ mcpServers: { unsafe: { command: 'node', env: { API_TOKEN: 'plaintext-secret' } } } }),
    }, env.db, env.context), /Do not put secret values/i);
    const saved = await env.manager.handleRequest('mcp.config.save', { content: configContent }, env.db, env.context) as { saved: boolean; added: number; removed: string[] };
    assert.equal(saved.saved, true);
    assert.equal(saved.added, 1);
    assert.deepEqual(saved.removed, []);
    const servers = env.manager.listServers(env.db) as Array<{ name: string; envKeys: string[] }>;
    assert.equal(servers[0]?.name, 'Editor fixture');
    assert.deepEqual(servers[0]?.envKeys, ['API_TOKEN']);
    const config = await env.manager.handleRequest('mcp.config.get', {}, env.db, env.context) as { content: string };
    assert.match(config.content, /\$\{secret:API_TOKEN\}/);
  } finally { await env.cleanup(); }
});

test('MCP config save asks before deleting omitted servers and then removes them', async () => {
  const env = setup();
  try {
    await env.manager.handleRequest('mcp.server.create', { name: 'Will be removed', command: process.execPath, envKeys: ['TOKEN'] }, env.db, env.context);
    const content = JSON.stringify({ mcpServers: {} });
    const preview = await env.manager.handleRequest('mcp.config.save', { content }, env.db, env.context) as { needsConfirmation: boolean; removed: string[] };
    assert.equal(preview.needsConfirmation, true);
    assert.deepEqual(preview.removed, ['Will be removed']);
    assert.equal((env.manager.listServers(env.db) as unknown[]).length, 1);
    const result = await env.manager.handleRequest('mcp.config.save', { content, confirmRemoveMissing: true }, env.db, env.context) as { saved: boolean; removedSecrets: Array<{ key: string }> };
    assert.equal(result.saved, true);
    assert.equal((env.manager.listServers(env.db) as unknown[]).length, 0);
    assert.deepEqual(result.removedSecrets.map((item) => item.key), ['TOKEN']);
  } finally { await env.cleanup(); }
});
