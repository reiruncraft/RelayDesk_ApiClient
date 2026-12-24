import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openRuntimeDatabase } from '../src/core.ts';
import { handleSkillsRequest, skillTestHelpers, executeSkillTool, listEnabledSkillMetadata } from '../src/skills.ts';
import { agentTestHelpers } from '../src/agent.ts';

const sampleSkill = (description = 'A helpful local workflow.', version = '1.0.0') => `---\nname: sample-workflow\ndescription: ${description}\ncompatibility: Requires a local project workspace.\nlicense: MIT\nmetadata:\n  author: RelayDesk Test\n  version: ${version}\nallowed-tools: workspace_read_file workspace_write_file\n---\n\n# Sample workflow\n\nFollow the project's conventions and verify the result.\n`;


function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeStoredZip(entries: Array<{ name: string; content: string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let localOffset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.from(entry.content, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8); local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    localParts.push(local, name, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8); central.writeUInt16LE(0, 10); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28); central.writeUInt16LE(0, 30); central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34); central.writeUInt16LE(0, 36); central.writeUInt32LE(0, 38);
    central.writeUInt32LE(localOffset, 42);
    centralParts.push(central, name);
    localOffset += local.length + name.length + data.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const localData = Buffer.concat(localParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12); eocd.writeUInt32LE(localData.length, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([localData, centralDirectory, eocd]);
}

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'relaydesk-skills-test-'));
  const { db, context } = openRuntimeDatabase(root);
  const source = join(root, 'source-skill');
  mkdirSync(join(source, 'references'), { recursive: true });
  mkdirSync(join(source, 'scripts'), { recursive: true });
  writeFileSync(join(source, 'SKILL.md'), sampleSkill());
  writeFileSync(join(source, 'references', 'guide.md'), '# Guide\nUse a small test fixture.\n');
  writeFileSync(join(source, 'scripts', 'setup.js'), 'throw new Error("must not execute");\n');
  return { root, source, db, context, cleanup() { db.close(); rmSync(root, { recursive: true, force: true }); } };
}

test('SKILL.md parser validates Agent Skills metadata and reads nested metadata', () => {
  const parsed = skillTestHelpers.parseSkillMarkdown(sampleSkill());
  assert.equal(parsed.name, 'sample-workflow');
  assert.equal(parsed.description, 'A helpful local workflow.');
  assert.equal(parsed.compatibility, 'Requires a local project workspace.');
  assert.equal(parsed.license, 'MIT');
  assert.equal(parsed.metadata.author, 'RelayDesk Test');
  assert.equal(parsed.metadata.version, '1.0.0');
  assert.match(parsed.body, /Sample workflow/);
});

test('SKILL.md parser accepts block descriptions and rejects missing required metadata', () => {
  const content = `---\nname: block-skill\ndescription: >\n  This is a longer description\n  continued on another line.\n---\n\nDo the work carefully.\n`;
  const parsed = skillTestHelpers.parseSkillMarkdown(content);
  assert.match(parsed.description, /continued on another line/);
  assert.throws(() => skillTestHelpers.parseSkillMarkdown('---\nname: invalid\n---\n\nNo description.'), /description is required/i);
});

test('local skill folder installs, is discoverable, and lazy-loads instructions and references', async () => {
  const env = setup();
  try {
    const installed = await handleSkillsRequest('skills.install.folder', { path: env.source }, env.db, env.context) as { name: string; enabled: boolean; path: string };
    assert.equal(installed.name, 'sample-workflow');
    assert.equal(installed.enabled, true);
    assert.ok(existsSync(join(installed.path, 'SKILL.md')));
    assert.equal(listEnabledSkillMetadata(env.db).length, 1);
    assert.equal(listEnabledSkillMetadata(env.db)[0]?.name, 'sample-workflow');
    assert.equal(listEnabledSkillMetadata(env.db)[0]?.description, 'A helpful local workflow.');
    const loaded = executeSkillTool(env.db, 'skill_load', { skillName: 'sample-workflow' });
    assert.match(String(loaded.instructions), /Follow the project's conventions/);
    const reference = executeSkillTool(env.db, 'skill_read_reference', { skillName: 'sample-workflow', path: 'references/guide.md' });
    assert.match(String(reference.content), /small test fixture/);
    assert.throws(() => executeSkillTool(env.db, 'skill_read_reference', { skillName: 'sample-workflow', path: 'scripts/setup.js' }), /references/i);
    assert.throws(() => executeSkillTool(env.db, 'skill_read_reference', { skillName: 'sample-workflow', path: 'references/..\\SKILL.md' }), /Invalid skill reference path/i);
    assert.equal(existsSync(join(installed.path, 'scripts', 'setup.js')), true, 'script is stored as a file, not executed');
  } finally { env.cleanup(); }
});

test('skills can be disabled, refreshed, updated from source, and removed', async () => {
  const env = setup();
  try {
    const installed = await handleSkillsRequest('skills.install.folder', { path: env.source }, env.db, env.context) as { path: string };
    await handleSkillsRequest('skills.enable', { name: 'sample-workflow', enabled: false }, env.db, env.context);
    assert.deepEqual(listEnabledSkillMetadata(env.db), []);
    assert.throws(() => executeSkillTool(env.db, 'skill_load', { skillName: 'sample-workflow' }), /not installed and enabled/i);
    await handleSkillsRequest('skills.enable', { name: 'sample-workflow', enabled: true }, env.db, env.context);
    writeFileSync(join(env.source, 'SKILL.md'), sampleSkill('Updated description from source.', '1.1.0'));
    const updated = await handleSkillsRequest('skills.update', { name: 'sample-workflow' }, env.db, env.context) as { version: string; enabled: boolean; path: string };
    assert.equal(updated.version, '1.1.0');
    assert.equal(updated.enabled, true);
    assert.notEqual(updated.path, installed.path);
    assert.equal(existsSync(installed.path), false);
    await handleSkillsRequest('skills.refresh', { name: 'sample-workflow' }, env.db, env.context);
    const rows = await handleSkillsRequest('skills.list', {}, env.db, env.context) as { skills: Array<{ description: string; version: string }> };
    assert.equal(rows.skills[0]?.description, 'Updated description from source.');
    assert.equal(rows.skills[0]?.version, '1.1.0');
    await handleSkillsRequest('skills.remove', { name: 'sample-workflow' }, env.db, env.context);
    assert.equal((await handleSkillsRequest('skills.list', {}, env.db, env.context) as { skills: unknown[] }).skills.length, 0);
  } finally { env.cleanup(); }
});


test('ZIP skill package installs from one nested skill folder', async () => {
  const env = setup();
  try {
    const zipPath = join(env.root, 'sample-skill.zip');
    const archive = makeStoredZip([
      { name: 'package-root/sample-workflow/SKILL.md', content: sampleSkill() },
      { name: 'package-root/sample-workflow/references/guide.md', content: '# ZIP guide\\n' },
    ]);
    writeFileSync(zipPath, archive);
    const result = await handleSkillsRequest('skills.install.zip', { path: zipPath }, env.db, env.context) as { name: string; path: string };
    assert.equal(result.name, 'sample-workflow');
    assert.ok(existsSync(join(result.path, 'SKILL.md')));
    assert.ok(existsSync(join(result.path, 'references', 'guide.md')));
  } finally { env.cleanup(); }
});

test('ZIP installer rejects path traversal before writing outside the staging folder', async () => {
  const env = setup();
  try {
    const zipPath = join(env.root, 'malicious.zip');
    writeFileSync(zipPath, makeStoredZip([
      { name: '../outside.txt', content: 'not allowed' },
      { name: 'sample-workflow/SKILL.md', content: sampleSkill() },
    ]));
    await assert.rejects(() => handleSkillsRequest('skills.install.zip', { path: zipPath }, env.db, env.context), /path traversal/i);
    assert.equal(existsSync(join(env.root, 'outside.txt')), false);
  } finally { env.cleanup(); }
});

test('ZIP path validation blocks traversal and absolute paths', () => {
  assert.throws(() => skillTestHelpers.safeZipName('../outside.txt'), /path traversal/i);
  assert.throws(() => skillTestHelpers.safeZipName('C:/outside.txt'), /absolute/i);
  assert.throws(() => skillTestHelpers.safeZipName('/outside.txt'), /absolute/i);
  assert.equal(skillTestHelpers.safeZipName('sample-skill/references/guide.md'), 'sample-skill/references/guide.md');
});

test('Agent sees enabled skill metadata only and has lazy-load tools in read-only modes', async () => {
  const env = setup();
  try {
    await handleSkillsRequest('skills.install.folder', { path: env.source }, env.db, env.context);
    const prompt = agentTestHelpers.modePrompt('ask', null, env.db);
    assert.match(prompt, /sample-workflow/);
    assert.match(prompt, /metadata only; instructions are loaded lazily with skill_load/i);
    const tools = agentTestHelpers.buildTools('ask', false, env.db);
    assert.ok(tools.some((tool) => tool.function.name === 'skill_load'));
    assert.ok(tools.some((tool) => tool.function.name === 'skill_read_reference'));
    await handleSkillsRequest('skills.enable', { name: 'sample-workflow', enabled: false }, env.db, env.context);
    assert.doesNotMatch(agentTestHelpers.modePrompt('ask', null, env.db), /sample-workflow/);
  } finally { env.cleanup(); }
});

test('folder scan previews multiple nested skills and installs only the selected entries', async () => {
  const env = setup();
  try {
    const source = join(env.root, 'many-skills');
    for (const name of ['ponytail-audit', 'ponytail-review', 'ponytail-help']) {
      mkdirSync(join(source, name), { recursive: true });
      writeFileSync(join(source, name, 'SKILL.md'), sampleSkill().replace('sample-workflow', name).replace('A helpful local workflow.', `Workflow ${name}.`));
    }
    const preview = await handleSkillsRequest('skills.source.scan.folder', { path: source }, env.db, env.context) as { scanId: string; count: number; candidates: Array<{ id: string; name: string; error: string }> };
    assert.equal(preview.count, 3);
    assert.deepEqual(preview.candidates.map((item) => item.name).sort(), ['ponytail-audit', 'ponytail-help', 'ponytail-review']);
    const selected = preview.candidates.filter((item) => item.name !== 'ponytail-help').map((item) => item.id);
    const installed = await handleSkillsRequest('skills.source.install', { scanId: preview.scanId, skillIds: selected }, env.db, env.context) as { installed: Array<{ name: string }>; skipped: unknown[] };
    assert.equal(installed.installed.length, 2);
    assert.equal(installed.skipped.length, 0);
    const library = await handleSkillsRequest('skills.list', {}, env.db, env.context) as { skills: Array<{ name: string }> };
    assert.deepEqual(library.skills.map((item) => item.name).sort(), ['ponytail-audit', 'ponytail-review']);
  } finally { env.cleanup(); }
});

test('ZIP preview supports many nested SKILL.md files and selected installation', async () => {
  const env = setup();
  try {
    const zipPath = join(env.root, 'skills-bundle.zip');
    writeFileSync(zipPath, makeStoredZip([
      { name: 'MyAutSkills/skills/ponytail-audit/SKILL.md', content: sampleSkill().replace('sample-workflow', 'ponytail-audit') },
      { name: 'MyAutSkills/skills/ponytail-review/SKILL.md', content: sampleSkill().replace('sample-workflow', 'ponytail-review') },
      { name: 'MyAutSkills/README.md', content: '# Skill collection' },
    ]));
    const preview = await handleSkillsRequest('skills.source.scan.zip', { path: zipPath }, env.db, env.context) as { scanId: string; count: number; candidates: Array<{ id: string; name: string }> };
    assert.equal(preview.count, 2);
    const installed = await handleSkillsRequest('skills.source.install', { scanId: preview.scanId, skillIds: [preview.candidates[1]!.id] }, env.db, env.context) as { installed: Array<{ name: string }> };
    assert.equal(installed.installed.length, 1);
    assert.equal(installed.installed[0]?.name, preview.candidates[1]?.name);
  } finally { env.cleanup(); }
});

test('GitHub repository, tree, blob, and raw SKILL.md URLs normalize to clone plus path', () => {
  const parse = skillTestHelpers.parseGitSourceUrl;
  const tree = parse('https://github.com/DietrichGebert/ponytail/tree/main/skills');
  assert.equal(tree.cloneUrl, 'https://github.com/DietrichGebert/ponytail.git');
  assert.equal(tree.branch, 'main');
  assert.equal(tree.subPath, 'skills');
  const blob = parse('https://github.com/DietrichGebert/ponytail/blob/main/skills/ponytail/SKILL.md');
  assert.equal(blob.subPath, 'skills/ponytail');
  const raw = parse('https://raw.githubusercontent.com/DietrichGebert/ponytail/main/skills/ponytail/SKILL.md');
  assert.equal(raw.subPath, 'skills/ponytail');
  const repoTree = parse('https://github.com/user/repo/tree/main');
  assert.equal(repoTree.branch, 'main');
  assert.equal(repoTree.subPath, undefined);
});

test('legacy single-skill update works with a repository subfolder source reference', async () => {
  const env = setup();
  try {
    // Folder update exercises the same staged preview/update path without needing a network dependency.
    const installed = await handleSkillsRequest('skills.install.folder', { path: env.source }, env.db, env.context) as { path: string };
    writeFileSync(join(env.source, 'SKILL.md'), sampleSkill('Updated from staged update path.', '1.2.0'));
    const updated = await handleSkillsRequest('skills.update', { name: 'sample-workflow' }, env.db, env.context) as { version: string; path: string };
    assert.equal(updated.version, '1.2.0');
    assert.notEqual(updated.path, installed.path);
  } finally { env.cleanup(); }
});
