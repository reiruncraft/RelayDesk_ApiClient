import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openRuntimeDatabase, handleRuntimeRequest } from '../src/core.ts';
import { handleWorkspaceRequest, workspaceTestHelpers } from '../src/workspace.ts';

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), 'relaydesk-workspace-'));
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'README.md'), '# Project\n', 'utf8');
  writeFileSync(join(root, 'src', 'app.ts'), 'export const answer = 42;\n', 'utf8');
  writeFileSync(join(root, '.env'), 'SECRET=do-not-read', 'utf8');
  mkdirSync(join(root, 'node_modules'));
  writeFileSync(join(root, 'node_modules', 'hidden.md'), 'hidden', 'utf8');
  return root;
}

test('Phase 6 migration adds project and terminal tables while preserving existing settings', async () => {
  const data = mkdtempSync(join(tmpdir(), 'relaydesk-workspace-db-'));
  const project = makeProject();
  try {
    const opened = openRuntimeDatabase(data);
    const migration = opened.db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get() as { version: number };
    assert.equal(migration.version, 7);
    const tables = opened.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('workspace_projects','workspace_terminal_runs') ORDER BY name").all() as Array<{ name: string }>;
    assert.deepEqual(tables.map((item) => item.name), ['workspace_projects', 'workspace_terminal_runs']);
    handleRuntimeRequest('settings.update', { patch: { workspaceRoot: project } }, opened.db, opened.context);
    opened.db.close();
    const reopened = openRuntimeDatabase(data);
    const projects = await handleWorkspaceRequest('workspace.projects.list', {}, reopened.db, reopened.context) as Array<{ rootPath: string; active: boolean }>;
    assert.ok(projects.some((item) => item.rootPath === project && item.active));
    reopened.db.close();
  } finally { rmSync(data, { recursive: true, force: true }); rmSync(project, { recursive: true, force: true }); }
});

test('project add, activate, context update, and remove do not delete user directories', async () => {
  const data = mkdtempSync(join(tmpdir(), 'relaydesk-projects-'));
  const first = makeProject();
  const second = makeProject();
  try {
    const { db, context } = openRuntimeDatabase(data);
    const added = await handleWorkspaceRequest('workspace.project.add', { path: first, name: 'First' }, db, context) as { id: string };
    const addedSecond = await handleWorkspaceRequest('workspace.project.add', { path: second, name: 'Second' }, db, context) as { id: string };
    await handleWorkspaceRequest('workspace.project.activate', { projectId: addedSecond.id }, db, context);
    const saved = await handleWorkspaceRequest('workspace.project.context.update', { instructions: 'Use TypeScript; keep functions small.' }, db, context) as { instructions: string };
    assert.match(saved.instructions, /TypeScript/);
    const contextResult = await handleWorkspaceRequest('workspace.project.context.get', {}, db, context) as { name: string; instructions: string };
    assert.equal(contextResult.name, 'Second');
    assert.match(contextResult.instructions, /functions small/);
    const removed = await handleWorkspaceRequest('workspace.project.remove', { projectId: added.id }, db, context) as { directoryDeleted: boolean };
    assert.equal(removed.directoryDeleted, false);
    assert.equal(readFileSync(join(first, 'README.md'), 'utf8'), '# Project\n');
    db.close();
  } finally { rmSync(data, { recursive: true, force: true }); rmSync(first, { recursive: true, force: true }); rmSync(second, { recursive: true, force: true }); }
});

test('workspace tree omits secrets, internal folders, and symbolic links', async () => {
  const data = mkdtempSync(join(tmpdir(), 'relaydesk-tree-'));
  const root = makeProject();
  const outside = mkdtempSync(join(tmpdir(), 'relaydesk-outside-'));
  writeFileSync(join(outside, 'private.md'), 'outside', 'utf8');
  try {
    try { symlinkSync(outside, join(root, 'linked'), 'junction'); } catch { /* Symlinks may be unavailable in restricted Windows runners. */ }
    const { db, context } = openRuntimeDatabase(data);
    await handleWorkspaceRequest('workspace.project.add', { path: root }, db, context);
    const tree = await handleWorkspaceRequest('workspace.tree.list', { path: '.' }, db, context) as { entries: Array<{ name: string }> };
    const names = tree.entries.map((entry) => entry.name.toLowerCase());
    assert.ok(!names.includes('.env'));
    assert.ok(!names.includes('node_modules'));
    assert.ok(!names.includes('linked'));
    db.close();
  } finally { rmSync(data, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); }
});

test('file read and save use optimistic hash checks and create backups', async () => {
  const data = mkdtempSync(join(tmpdir(), 'relaydesk-file-'));
  const root = makeProject();
  try {
    const { db, context } = openRuntimeDatabase(data);
    await handleWorkspaceRequest('workspace.project.add', { path: root }, db, context);
    const opened = await handleWorkspaceRequest('workspace.file.read', { path: 'README.md' }, db, context) as { hash: string; content: string };
    const result = await handleWorkspaceRequest('workspace.file.save', { path: 'README.md', content: '# Updated\n', expectedHash: opened.hash }, db, context) as { backupPath: string; hash: string };
    assert.ok(result.backupPath);
    assert.equal(readFileSync(join(root, 'README.md'), 'utf8'), '# Updated\n');
    assert.equal(readFileSync(join(root, result.backupPath), 'utf8'), '# Project\n');
    await assert.rejects(handleWorkspaceRequest('workspace.file.save', { path: 'README.md', content: '# Stale\n', expectedHash: opened.hash }, db, context), /changed on disk/i);
    db.close();
  } finally { rmSync(data, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true }); }
});

test('workspace file APIs reject traversal, sensitive files, binary and unsupported paths', async () => {
  const data = mkdtempSync(join(tmpdir(), 'relaydesk-safe-'));
  const root = makeProject();
  try {
    const { db, context } = openRuntimeDatabase(data);
    await handleWorkspaceRequest('workspace.project.add', { path: root }, db, context);
    await assert.rejects(handleWorkspaceRequest('workspace.file.read', { path: '../outside.md' }, db, context), /traversal|outside/i);
    await assert.rejects(handleWorkspaceRequest('workspace.file.read', { path: '.env' }, db, context), /sensitive/i);
    await assert.rejects(handleWorkspaceRequest('workspace.file.save', { path: 'image.png', content: 'x' }, db, context), /supported/i);
    db.close();
  } finally { rmSync(data, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true }); }
});

test('terminal tokenizer preserves quoted arguments and rejects shell launchers', () => {
  assert.deepEqual(workspaceTestHelpers.tokenizeCommandLine('git commit -m "hello world"'), ['git', 'commit', '-m', 'hello world']);
  assert.deepEqual(workspaceTestHelpers.tokenizeCommandLine('node "D:\\Development\\My Project\\tool.js"'), ['node', 'D:\\Development\\My Project\\tool.js']);
  assert.throws(() => workspaceTestHelpers.tokenizeCommandLine('npm run "build'), /Unclosed quote/);
  assert.throws(() => workspaceTestHelpers.resolveCommand('powershell.exe', ['-Command', 'whoami']), /shell launchers are blocked/i);
  assert.throws(() => workspaceTestHelpers.resolveCommand('cmd.exe', ['/c', 'dir']), /shell launchers are blocked/i);
});

test('managed terminal executes direct executable in project cwd and stores history', async () => {
  const data = mkdtempSync(join(tmpdir(), 'relaydesk-terminal-'));
  const root = makeProject();
  try {
    const { db, context } = openRuntimeDatabase(data);
    await handleWorkspaceRequest('workspace.project.add', { path: root }, db, context);
    const result = await handleWorkspaceRequest('workspace.terminal.run', { commandLine: `"${process.execPath}" -e "console.log('relaydesk-terminal-ok')"`, cwd: '.' }, db, context) as { status: string; output: string; exitCode: number };
    assert.equal(result.status, 'success');
    assert.equal(result.exitCode, 0);
    assert.match(result.output, /relaydesk-terminal-ok/);
    const history = await handleWorkspaceRequest('workspace.terminal.history', {}, db, context) as Array<{ status: string }>;
    assert.equal(history.length, 1);
    assert.equal(history[0]?.status, 'success');
    db.close();
  } finally { rmSync(data, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true }); }
});


test('workspace search and folder creation stay within the active project', async () => {
  const data = mkdtempSync(join(tmpdir(), 'relaydesk-search-'));
  const root = makeProject();
  try {
    const { db, context } = openRuntimeDatabase(data);
    await handleWorkspaceRequest('workspace.project.add', { path: root }, db, context);
    const search = await handleWorkspaceRequest('workspace.search', { query: 'answer' }, db, context) as { results: Array<{ path: string; line: number }> };
    assert.ok(search.results.some((item) => item.path === 'src/app.ts' && item.line === 1));
    const folder = await handleWorkspaceRequest('workspace.folder.create', { path: 'docs/architecture' }, db, context) as { path: string; created: boolean };
    assert.equal(folder.path, 'docs/architecture');
    assert.equal(folder.created, true);
    await assert.rejects(handleWorkspaceRequest('workspace.folder.create', { path: '../outside' }, db, context), /traversal|outside/i);
    db.close();
  } finally { rmSync(data, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true }); }
});

test('managed terminal marks timeout and missing executable without hanging the runtime', async () => {
  const data = mkdtempSync(join(tmpdir(), 'relaydesk-terminal-timeout-'));
  const root = makeProject();
  try {
    const { db, context } = openRuntimeDatabase(data);
    await handleWorkspaceRequest('workspace.project.add', { path: root }, db, context);
    const timed = await handleWorkspaceRequest('workspace.terminal.run', {
      commandLine: `"${process.execPath}" -e "setTimeout(() => {}, 5000)"`, cwd: '.', timeoutMs: 1000,
    }, db, context) as { status: string; timedOut: boolean };
    assert.equal(timed.status, 'timeout');
    assert.equal(timed.timedOut, true);
    const missing = await handleWorkspaceRequest('workspace.terminal.run', { commandLine: 'relaydesk-command-that-does-not-exist', cwd: '.' }, db, context) as { status: string; spawnError: string | null };
    assert.equal(missing.status, 'error');
    assert.ok(missing.spawnError);
    db.close();
  } finally { rmSync(data, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true }); }
});
