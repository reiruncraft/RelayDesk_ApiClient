import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openRuntimeDatabase } from '../src/core.ts';
import { handlePluginsRequest, pluginTestHelpers } from '../src/plugins.ts';

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'relaydesk-plugin-test-'));
  const { db, context } = openRuntimeDatabase(root);
  const source = join(root, 'source-plugin');
  mkdirSync(join(source, 'skills', 'sample-plugin-skill'), { recursive: true });
  mkdirSync(join(source, 'mcp'), { recursive: true });
  mkdirSync(join(source, 'scripts'), { recursive: true });
  writeFileSync(join(source, 'manifest.json'), JSON.stringify({
    id: 'com.example.test-plugin', name: 'Test Plugin', version: '1.0.0', description: 'A test plugin package.', author: 'RelayDesk test',
    compatibility: { app: '>=0.1.0' }, permissions: ['filesystem:selected-project', 'process:blender'],
    contributions: { mcp: ['mcp/server-config.json'], skills: ['skills/**/SKILL.md'], scripts: ['scripts/**'], assets: [], ui: [] },
    dependencies: { commands: ['blender'], skills: [], mcpServers: [] },
  }, null, 2));
  writeFileSync(join(source, 'skills', 'sample-plugin-skill', 'SKILL.md'), '---\nname: sample-plugin-skill\ndescription: A skill shipped inside the plugin package.\n---\n\nFollow this workflow.\n');
  writeFileSync(join(source, 'mcp', 'server-config.json'), JSON.stringify({ mcpServers: { test: { command: 'node', args: ['server.js'] } } }));
  writeFileSync(join(source, 'scripts', 'setup.js'), 'throw new Error("must not run");');
  return { root, source, db, context, cleanup() { db.close(); rmSync(root, { recursive: true, force: true }); } };
}

test('plugin manifest enforces reverse DNS id, semantic version and safe contribution paths', () => {
  const valid = { id: 'com.example.tool', name: 'Tool', version: '1.0.0', description: 'A tool.', contributions: { mcp: ['mcp/server.json'] }, permissions: ['process:blender'] };
  const parsed = pluginTestHelpers.parsePluginManifest(JSON.stringify(valid));
  assert.equal(parsed.id, 'com.example.tool');
  assert.deepEqual(parsed.contributions.mcp, ['mcp/server.json']);
  assert.throws(() => pluginTestHelpers.parsePluginManifest(JSON.stringify({ ...valid, id: 'tool' })), /reverse-DNS/i);
  assert.throws(() => pluginTestHelpers.parsePluginManifest(JSON.stringify({ ...valid, contributions: { scripts: ['../evil.js'] } })), /path is invalid/i);
});

test('plugin scan previews manifest, bundled skills, MCP files and scripts before install', async () => {
  const env = setup();
  try {
    const preview = await handlePluginsRequest('plugins.scan.folder', { path: env.source }, env.db, env.context) as { scanId: string; candidates: Array<{ id: string; manifest: { name: string }; skillItems: Array<{ name: string }>; mcpFiles: string[]; scriptFiles: string[] }> };
    assert.equal(preview.candidates.length, 1);
    assert.equal(preview.candidates[0]?.manifest.name, 'Test Plugin');
    assert.equal(preview.candidates[0]?.skillItems[0]?.name, 'sample-plugin-skill');
    assert.deepEqual(preview.candidates[0]?.mcpFiles, ['mcp/server-config.json']);
    assert.deepEqual(preview.candidates[0]?.scriptFiles, ['scripts/setup.js']);
  } finally { env.cleanup(); }
});

test('plugin install keeps scripts inert, stores permission grants, and can install selected bundled skills', async () => {
  const env = setup();
  try {
    const preview = await handlePluginsRequest('plugins.scan.folder', { path: env.source }, env.db, env.context) as { scanId: string; candidates: Array<{ id: string; skillItems: Array<{ name: string }> }> };
    const installed = await handlePluginsRequest('plugins.install', { scanId: preview.scanId, pluginIds: [preview.candidates[0]!.id], grants: { [preview.candidates[0]!.id]: ['process:blender'] }, installSkills: ['sample-plugin-skill'] }, env.db, env.context) as { installed: Array<{ id: string; enabled: boolean; installedSkills: string[] }> };
    assert.equal(installed.installed.length, 1);
    assert.equal(installed.installed[0]?.enabled, false, 'plugins remain disabled until explicitly enabled');
    assert.deepEqual(installed.installed[0]?.installedSkills, ['sample-plugin-skill']);
    const plugin = await handlePluginsRequest('plugins.list', {}, env.db, env.context) as { plugins: Array<{ enabled: boolean; grantedPermissions: string[]; path: string }> };
    assert.equal(plugin.plugins.length, 1);
    assert.deepEqual(plugin.plugins[0]?.grantedPermissions, ['process:blender']);
    assert.equal(existsSync(join(plugin.plugins[0]!.path, 'scripts', 'setup.js')), true);
    assert.equal(existsSync(join(env.context.dataDir, 'skills', 'sample-plugin-skill')), false, 'skill install uses managed unique destination, not source package');
    await handlePluginsRequest('plugins.enable', { id: 'com.example.test-plugin', enabled: true }, env.db, env.context);
    await handlePluginsRequest('plugins.permissions', { id: 'com.example.test-plugin', granted: ['filesystem:selected-project'] }, env.db, env.context);
    const inspected = await handlePluginsRequest('plugins.inspect', { id: 'com.example.test-plugin' }, env.db, env.context) as { scriptsAreExecutable: boolean; uiExtensionsLoaded: boolean; grantedPermissions: string[] };
    assert.equal(inspected.scriptsAreExecutable, false);
    assert.equal(inspected.uiExtensionsLoaded, false);
    assert.deepEqual(inspected.grantedPermissions, ['filesystem:selected-project']);
  } finally { env.cleanup(); }
});

test('plugin updates retain an older version and rollback restores it disabled', async () => {
  const env = setup();
  try {
    let preview = await handlePluginsRequest('plugins.scan.folder', { path: env.source }, env.db, env.context) as { scanId: string; candidates: Array<{ id: string }> };
    await handlePluginsRequest('plugins.install', { scanId: preview.scanId, pluginIds: [preview.candidates[0]!.id] }, env.db, env.context);
    writeFileSync(join(env.source, 'manifest.json'), JSON.stringify({ id: 'com.example.test-plugin', name: 'Test Plugin', version: '1.1.0', description: 'Updated plugin.' }));
    preview = await handlePluginsRequest('plugins.scan.folder', { path: env.source }, env.db, env.context) as { scanId: string; candidates: Array<{ id: string }> };
    await handlePluginsRequest('plugins.install', { scanId: preview.scanId, pluginIds: [preview.candidates[0]!.id] }, env.db, env.context);
    const updated = await handlePluginsRequest('plugins.list', {}, env.db, env.context) as { plugins: Array<{ version: string; path: string }> };
    assert.equal(updated.plugins[0]?.version, '1.1.0');
    const rolled = await handlePluginsRequest('plugins.rollback', { id: 'com.example.test-plugin' }, env.db, env.context) as { version: string; enabled: boolean };
    assert.equal(rolled.version, '1.0.0');
    assert.equal(rolled.enabled, false);
  } finally { env.cleanup(); }
});

test('plugin dependency checker reports missing commands, skills, and MCP servers', async () => {
  const env = setup();
  try {
    const preview = await handlePluginsRequest('plugins.scan.folder', { path: env.source }, env.db, env.context) as { scanId: string; candidates: Array<{ id: string }> };
    await handlePluginsRequest('plugins.install', { scanId: preview.scanId, pluginIds: [preview.candidates[0]!.id] }, env.db, env.context);
    const status = await handlePluginsRequest('plugins.dependencies', { id: 'com.example.test-plugin' }, env.db, env.context) as { missingCommands: string[]; missingSkills: string[]; missingMcpServers: string[]; ready: boolean };
    assert.equal(status.ready, false);
    assert.deepEqual(status.missingCommands, ['blender']);
    assert.deepEqual(status.missingSkills, []);
    assert.deepEqual(status.missingMcpServers, []);
    const listed = await handlePluginsRequest('plugins.list', {}, env.db, env.context) as { plugins: Array<{ dependencyStatus: { ready: boolean } }> };
    assert.equal(listed.plugins[0]?.dependencyStatus.ready, false);
  } finally { env.cleanup(); }
});

test('plugin can update from its original source while preserving explicit grants and remaining disabled', async () => {
  const env = setup();
  try {
    const preview = await handlePluginsRequest('plugins.scan.folder', { path: env.source }, env.db, env.context) as { scanId: string; candidates: Array<{ id: string }> };
    await handlePluginsRequest('plugins.install', { scanId: preview.scanId, pluginIds: [preview.candidates[0]!.id], grants: { [preview.candidates[0]!.id]: ['process:blender'] } }, env.db, env.context);
    writeFileSync(join(env.source, 'manifest.json'), JSON.stringify({
      id: 'com.example.test-plugin', name: 'Test Plugin', version: '1.2.0', description: 'Updated plugin from original source.',
      permissions: ['filesystem:selected-project', 'process:blender'],
      contributions: { mcp: ['mcp/server-config.json'], skills: ['skills/**/SKILL.md'], scripts: ['scripts/**'], assets: [], ui: [] },
      dependencies: { commands: ['blender'], skills: [], mcpServers: [] },
    }, null, 2));
    const updated = await handlePluginsRequest('plugins.update', { id: 'com.example.test-plugin' }, env.db, env.context) as { installed: Array<{ version: string; enabled: boolean; grantedPermissions: string[] }> };
    assert.equal(updated.installed[0]?.version, '1.2.0');
    assert.equal(updated.installed[0]?.enabled, false);
    assert.deepEqual(updated.installed[0]?.grantedPermissions, ['process:blender']);
  } finally { env.cleanup(); }
});

test('plugin collection scan discovers multiple nested packages and installs only selected plugins', async () => {
  const env = setup();
  try {
    const collection = join(env.root, 'plugin-collection');
    const pluginA = join(collection, 'packages', 'plugin-a');
    const pluginB = join(collection, 'packages', 'plugin-b');
    for (const [folder, id, name] of [[pluginA, 'com.example.plugin-a', 'Plugin A'], [pluginB, 'com.example.plugin-b', 'Plugin B']] as const) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ id, name, version: '1.0.0', description: `${name} fixture.` }));
    }
    const preview = await handlePluginsRequest('plugins.scan.folder', { path: collection }, env.db, env.context) as { scanId: string; candidates: Array<{ id: string; manifest: { id: string } }> };
    assert.deepEqual(preview.candidates.map((item) => item.manifest.id).sort(), ['com.example.plugin-a', 'com.example.plugin-b']);
    const selected = preview.candidates.find((item) => item.manifest.id === 'com.example.plugin-b')!;
    const result = await handlePluginsRequest('plugins.install', { scanId: preview.scanId, pluginIds: [selected.id] }, env.db, env.context) as { installed: Array<{ id: string }> };
    assert.deepEqual(result.installed.map((item) => item.id), ['com.example.plugin-b']);
    const list = await handlePluginsRequest('plugins.list', {}, env.db, env.context) as { plugins: Array<{ id: string }> };
    assert.deepEqual(list.plugins.map((item) => item.id), ['com.example.plugin-b']);
  } finally { env.cleanup(); }
});
