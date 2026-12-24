import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, } from 'node:fs';
import { basename, delimiter, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { writeRuntimeLog } from "./core.js";
import { copyTreeSafe, discoverSkillDirectories, extractZipSafely, parseGitSourceUrl, parseSkillMarkdown, runGitClone, } from "./skills.js";
import { handleSkillsRequest } from "./skills.js";
const pluginScans = new Map();
const IGNORED = new Set(['.git', 'node_modules', '.venv', '__pycache__', 'dist', 'target', '.next', '.relaydesk']);
const MAX_PLUGIN_CANDIDATES = 100;
const MAX_PLUGIN_JSON_BYTES = 256_000;
function isRecord(value) { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function asString(value, max = 4000) { return typeof value === 'string' ? value.trim().slice(0, max) : ''; }
function iso() { return new Date().toISOString(); }
function isInside(parent, target) {
    const rel = relative(parent, target);
    return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}
function stringArray(value, label, max = 100) {
    if (value === undefined)
        return [];
    if (!Array.isArray(value) || value.length > max || value.some((item) => typeof item !== 'string' || !item.trim() || item.length > 500)) {
        throw new Error(`Plugin manifest ${label} must be an array of at most ${max} non-empty strings.`);
    }
    return [...new Set(value.map((item) => String(item).trim()))];
}
function safeContributionPath(value) {
    const normalized = value.replace(/\\/g, '/').trim();
    if (!normalized || normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized) || normalized.split('/').some((part) => part === '..' || part === '.')) {
        throw new Error(`Plugin contribution path is invalid: ${value}`);
    }
    return normalized;
}
export function parsePluginManifest(raw) {
    if (Buffer.byteLength(raw, 'utf8') > MAX_PLUGIN_JSON_BYTES)
        throw new Error('Plugin manifest exceeds 256 KB.');
    let input;
    try {
        input = JSON.parse(raw);
    }
    catch {
        throw new Error('Plugin manifest must be valid JSON.');
    }
    if (!isRecord(input))
        throw new Error('Plugin manifest root must be a JSON object.');
    const id = asString(input.id, 128);
    const name = asString(input.name, 100);
    const version = asString(input.version, 64);
    const description = asString(input.description, 1000);
    if (!/^[a-z0-9]+(?:[.-][a-z0-9]+)+$/.test(id))
        throw new Error('Plugin id must be a reverse-DNS identifier, for example com.example.blender-tools.');
    if (!name)
        throw new Error('Plugin name is required.');
    if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version))
        throw new Error('Plugin version must use semantic versioning (for example 1.0.0).');
    if (!description)
        throw new Error('Plugin description is required.');
    const compatibilityValue = input.compatibility;
    const compatibility = typeof compatibilityValue === 'string' ? compatibilityValue : isRecord(compatibilityValue) ? asString(compatibilityValue.app, 200) : '';
    const contributionsInput = isRecord(input.contributions) ? input.contributions : {};
    const dependenciesInput = isRecord(input.dependencies) ? input.dependencies : {};
    const contributions = {
        mcp: stringArray(contributionsInput.mcp, 'contributions.mcp').map(safeContributionPath),
        skills: stringArray(contributionsInput.skills, 'contributions.skills').map(safeContributionPath),
        scripts: stringArray(contributionsInput.scripts, 'contributions.scripts').map(safeContributionPath),
        assets: stringArray(contributionsInput.assets, 'contributions.assets').map(safeContributionPath),
        ui: stringArray(contributionsInput.ui, 'contributions.ui').map(safeContributionPath),
    };
    const dependencies = {
        commands: stringArray(dependenciesInput.commands, 'dependencies.commands'),
        skills: stringArray(dependenciesInput.skills, 'dependencies.skills'),
        mcpServers: stringArray(dependenciesInput.mcpServers, 'dependencies.mcpServers'),
    };
    return {
        id, name, version, description, author: asString(input.author, 200), compatibility,
        permissions: stringArray(input.permissions, 'permissions'), contributions, dependencies,
    };
}
function findPluginRoots(root, maxDepth = 8) {
    const base = realpathSync(root);
    const found = [];
    const walk = (directory, depth) => {
        if (depth > maxDepth || found.length >= MAX_PLUGIN_CANDIDATES)
            return;
        const manifest = ['manifest.json', 'plugin.json'].find((name) => existsSync(join(directory, name)) && lstatSync(join(directory, name)).isFile());
        if (manifest) {
            found.push({ path: realpathSync(directory), relativePath: relative(base, directory).split(sep).join('/') || '.' });
            return;
        }
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
            if (entry.isDirectory() && !entry.isSymbolicLink() && !IGNORED.has(entry.name.toLowerCase()))
                walk(join(directory, entry.name), depth + 1);
            if (found.length >= MAX_PLUGIN_CANDIDATES)
                return;
        }
    };
    walk(base, 0);
    return found;
}
function listFiles(root, maxDepth = 10) {
    const found = [];
    const walk = (folder, depth) => {
        if (depth > maxDepth || found.length >= 5000)
            return;
        for (const entry of readdirSync(folder, { withFileTypes: true })) {
            if (IGNORED.has(entry.name.toLowerCase()))
                continue;
            const full = join(folder, entry.name);
            const info = lstatSync(full);
            if (info.isSymbolicLink())
                continue;
            if (info.isDirectory())
                walk(full, depth + 1);
            else if (info.isFile())
                found.push(relative(root, full).split(sep).join('/'));
        }
    };
    walk(root, 0);
    return found;
}
function matchesContribution(files, patterns) {
    const matches = new Set();
    for (const pattern of patterns) {
        const prefix = pattern.split('*')[0] ?? '';
        for (const file of files) {
            if (pattern === file || pattern === '**/*' || (prefix && file.startsWith(prefix)) || (!pattern.includes('*') && file === pattern))
                matches.add(file);
        }
    }
    return [...matches].sort();
}
function createCandidate(root, relativePath) {
    const candidateRoot = resolve(root, relativePath === '.' ? '' : relativePath);
    if (!isInside(root, candidateRoot))
        throw new Error('Plugin candidate escaped source root.');
    const manifestPath = ['manifest.json', 'plugin.json'].map((name) => join(candidateRoot, name)).find((file) => existsSync(file));
    if (!manifestPath)
        throw new Error('Plugin manifest was not found.');
    const manifest = parsePluginManifest(readFileSync(manifestPath, 'utf8'));
    const files = listFiles(candidateRoot);
    const skillRoot = join(candidateRoot, 'skills');
    const skillItems = existsSync(skillRoot) ? discoverSkillDirectories(skillRoot).map((item) => {
        try {
            const meta = parseSkillMarkdown(readFileSync(join(item.path, 'SKILL.md'), 'utf8'));
            return { name: meta.name, description: meta.description, relativePath: relative(candidateRoot, item.path).split(sep).join('/') };
        }
        catch {
            return null;
        }
    }).filter((item) => item !== null) : [];
    const mcpFiles = matchesContribution(files, manifest.contributions.mcp);
    const scriptFiles = matchesContribution(files, manifest.contributions.scripts);
    const assetFiles = matchesContribution(files, manifest.contributions.assets);
    const uiFiles = matchesContribution(files, manifest.contributions.ui);
    const id = createHash('sha256').update(relativePath).digest('hex').slice(0, 16);
    return { id, relativePath, manifest, error: '', skillItems, mcpFiles, scriptFiles, assetFiles, uiFiles };
}
function cleanExpiredScans() {
    const expiry = Date.now() - 30 * 60 * 1000;
    for (const [id, scan] of pluginScans)
        if (scan.createdAt < expiry) {
            rmSync(scan.stagingRoot, { recursive: true, force: true });
            pluginScans.delete(id);
        }
}
async function scanPluginSource(sourceType, sourceRef, context) {
    cleanExpiredScans();
    const stagingRoot = join(context.dataDir, 'plugin-staging', randomUUID());
    const contentRoot = join(stagingRoot, 'content');
    mkdirSync(contentRoot, { recursive: true });
    let normalizedRef = sourceRef;
    try {
        let root = contentRoot;
        if (sourceType === 'folder') {
            if (!isAbsolute(sourceRef) || !existsSync(sourceRef) || !statSync(sourceRef).isDirectory())
                throw new Error('Select an existing absolute plugin folder path.');
            copyTreeSafe(realpathSync(sourceRef), contentRoot);
        }
        else if (sourceType === 'zip') {
            if (!isAbsolute(sourceRef) || !existsSync(sourceRef) || !statSync(sourceRef).isFile() || extname(sourceRef).toLowerCase() !== '.zip')
                throw new Error('Select an existing .zip file.');
            extractZipSafely(sourceRef, contentRoot);
        }
        else {
            const spec = parseGitSourceUrl(sourceRef);
            normalizedRef = spec.canonicalRef;
            await runGitClone(spec.cloneUrl, contentRoot, spec.branch);
            if (spec.subPath) {
                const scoped = resolve(contentRoot, spec.subPath);
                if (!isInside(contentRoot, scoped) || !existsSync(scoped) || !statSync(scoped).isDirectory())
                    throw new Error(`Plugin folder path was not found: ${spec.subPath}`);
                root = realpathSync(scoped);
            }
            rmSync(join(contentRoot, '.git'), { recursive: true, force: true });
        }
        const directories = findPluginRoots(root);
        const candidates = [];
        for (const item of directories) {
            try {
                candidates.push(createCandidate(item.path, '.'));
                candidates[candidates.length - 1].relativePath = item.relativePath;
                candidates[candidates.length - 1].id = createHash('sha256').update(item.relativePath).digest('hex').slice(0, 16);
            }
            catch (error) {
                candidates.push({ id: createHash('sha256').update(item.relativePath).digest('hex').slice(0, 16), relativePath: item.relativePath, manifest: { id: '', name: basename(item.path), version: '', description: '', author: '', compatibility: '', permissions: [], contributions: { mcp: [], skills: [], scripts: [], assets: [], ui: [] }, dependencies: { commands: [], skills: [], mcpServers: [] } }, error: error instanceof Error ? error.message : String(error), skillItems: [], mcpFiles: [], scriptFiles: [], assetFiles: [], uiFiles: [] });
            }
        }
        if (!candidates.length)
            throw new Error('No plugin manifest.json or plugin.json was found.');
        const scanId = randomUUID();
        pluginScans.set(scanId, { root, stagingRoot, sourceType, sourceRef: normalizedRef, candidates, createdAt: Date.now() });
        return { scanId, sourceType, sourceRef: normalizedRef, count: candidates.length, validCount: candidates.filter((item) => !item.error).length, candidates };
    }
    catch (error) {
        rmSync(stagingRoot, { recursive: true, force: true });
        throw error;
    }
}
function checkPluginDependencies(manifest, db) {
    const pathEntries = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
    const extensions = process.platform === 'win32'
        ? (process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';')
        : [''];
    const commandExists = (command) => {
        if (isAbsolute(command))
            return existsSync(command);
        const candidates = process.platform === 'win32' && !extname(command)
            ? extensions.map((extension) => `${command}${extension}`)
            : [command];
        return pathEntries.some((entry) => candidates.some((candidate) => existsSync(join(entry, candidate))));
    };
    const installedSkills = new Set(db.prepare('SELECT name FROM skills').all().map((row) => row.name));
    const installedServers = new Set(db.prepare('SELECT name FROM mcp_servers').all().map((row) => row.name));
    const missingCommands = manifest.dependencies.commands.filter((command) => !commandExists(command));
    const missingSkills = manifest.dependencies.skills.filter((name) => !installedSkills.has(name));
    const missingMcpServers = manifest.dependencies.mcpServers.filter((name) => !installedServers.has(name));
    return { missingCommands, missingSkills, missingMcpServers, ready: missingCommands.length + missingSkills.length + missingMcpServers.length === 0 };
}
function checksumDirectory(root) {
    const hash = createHash('sha256');
    for (const file of listFiles(root).sort()) {
        hash.update(file);
        hash.update(readFileSync(join(root, file)));
    }
    return hash.digest('hex');
}
export async function handlePluginsRequest(method, params, db, context) {
    const input = isRecord(params) ? params : {};
    const pluginsRoot = join(context.dataDir, 'plugins');
    mkdirSync(pluginsRoot, { recursive: true });
    const list = () => db.prepare(`SELECT id, name, version, description, source_type AS sourceType, source_ref AS sourceRef, path, manifest_json AS manifestJson, checksum, enabled, granted_permissions_json AS grantedPermissionsJson, installed_at AS installedAt, updated_at AS updatedAt FROM plugins ORDER BY name COLLATE NOCASE`).all().map((row) => {
        const item = row;
        return { ...item, manifest: JSON.parse(String(item.manifestJson)), grantedPermissions: JSON.parse(String(item.grantedPermissionsJson)), enabled: Boolean(item.enabled), manifestJson: undefined, grantedPermissionsJson: undefined };
    });
    switch (method) {
        case 'plugins.list': return { plugins: list().map((plugin) => ({ ...plugin, dependencyStatus: checkPluginDependencies(plugin.manifest, db) })), pluginsDirectory: pluginsRoot };
        case 'plugins.dependencies': {
            const id = asString(input.id, 128);
            const row = db.prepare('SELECT manifest_json FROM plugins WHERE id = ?').get(id);
            if (!row)
                throw new Error('Plugin was not found.');
            return checkPluginDependencies(JSON.parse(row.manifest_json), db);
        }
        case 'plugins.update': {
            const id = asString(input.id, 128);
            const current = db.prepare('SELECT source_type AS sourceType, source_ref AS sourceRef, granted_permissions_json AS grants FROM plugins WHERE id = ?').get(id);
            if (!current)
                throw new Error('Plugin was not found.');
            const preview = await scanPluginSource(current.sourceType, current.sourceRef, context);
            const scan = pluginScans.get(preview.scanId);
            const match = preview.candidates.find((candidate) => !candidate.error && candidate.manifest.id === id);
            if (!scan || !match) {
                if (scan) {
                    rmSync(scan.stagingRoot, { recursive: true, force: true });
                    pluginScans.delete(preview.scanId);
                }
                throw new Error('The original source no longer contains this plugin. Scan a new source manually.');
            }
            const grants = JSON.parse(current.grants);
            return handlePluginsRequest('plugins.install', { scanId: preview.scanId, pluginIds: [match.id], grants: { [match.id]: grants }, installSkills: [] }, db, context);
        }
        case 'plugins.scan.folder': return scanPluginSource('folder', asString(input.path), context);
        case 'plugins.scan.zip': return scanPluginSource('zip', asString(input.path), context);
        case 'plugins.scan.git': return scanPluginSource('git', asString(input.url, 2000), context);
        case 'plugins.scan.cancel': {
            const scan = pluginScans.get(asString(input.scanId, 100));
            if (scan) {
                rmSync(scan.stagingRoot, { recursive: true, force: true });
                for (const [id, value] of pluginScans)
                    if (value === scan)
                        pluginScans.delete(id);
            }
            return { cancelled: true };
        }
        case 'plugins.install': {
            const scanId = asString(input.scanId, 100);
            const scan = pluginScans.get(scanId);
            if (!scan)
                throw new Error('Plugin preview expired. Scan the source again.');
            const selectedIds = Array.isArray(input.pluginIds) ? input.pluginIds.filter((value) => typeof value === 'string').slice(0, 100) : [];
            if (!selectedIds.length)
                throw new Error('Select at least one plugin.');
            const selected = scan.candidates.filter((candidate) => selectedIds.includes(candidate.id) && !candidate.error);
            if (!selected.length)
                throw new Error('No selected plugin has a valid manifest.');
            const results = [];
            const failures = [];
            for (const candidate of selected) {
                try {
                    const sourceDirectory = resolve(scan.root, candidate.relativePath === '.' ? '' : candidate.relativePath);
                    if (!isInside(scan.root, sourceDirectory))
                        throw new Error('Plugin path escaped staging root.');
                    const parsedManifest = parsePluginManifest(readFileSync(join(sourceDirectory, existsSync(join(sourceDirectory, 'manifest.json')) ? 'manifest.json' : 'plugin.json'), 'utf8'));
                    if (parsedManifest.id !== candidate.manifest.id || parsedManifest.version !== candidate.manifest.version)
                        throw new Error('Plugin manifest changed after preview. Scan again.');
                    const existing = db.prepare('SELECT id, version, path FROM plugins WHERE id = ?').get(parsedManifest.id);
                    const grantInput = isRecord(input.grants) && Array.isArray(input.grants[candidate.id]) ? input.grants[candidate.id] : [];
                    const grants = [...new Set(grantInput.filter((value) => typeof value === 'string' && parsedManifest.permissions.includes(value)))];
                    const pluginDirectory = join(pluginsRoot, parsedManifest.id, `${parsedManifest.version}-${randomUUID().slice(0, 8)}`);
                    copyTreeSafe(sourceDirectory, pluginDirectory);
                    const checksum = checksumDirectory(pluginDirectory);
                    const timestamp = iso();
                    const manifestJson = JSON.stringify(parsedManifest);
                    if (existing) {
                        db.prepare(`INSERT INTO plugin_versions(id, plugin_id, version, path, manifest_json, source_ref, checksum, installed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
                            .run(randomUUID(), parsedManifest.id, existing.version, existing.path, String(db.prepare('SELECT manifest_json FROM plugins WHERE id = ?').get(parsedManifest.id).manifest_json), scan.sourceRef, '', timestamp);
                        db.prepare(`UPDATE plugins SET name = ?, version = ?, description = ?, source_type = ?, source_ref = ?, path = ?, manifest_json = ?, checksum = ?, enabled = 0, granted_permissions_json = ?, updated_at = ? WHERE id = ?`)
                            .run(parsedManifest.name, parsedManifest.version, parsedManifest.description, scan.sourceType, scan.sourceRef, pluginDirectory, manifestJson, checksum, JSON.stringify(grants), timestamp, parsedManifest.id);
                    }
                    else {
                        db.prepare(`INSERT INTO plugins(id, name, version, description, source_type, source_ref, path, manifest_json, checksum, enabled, granted_permissions_json, installed_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`)
                            .run(parsedManifest.id, parsedManifest.name, parsedManifest.version, parsedManifest.description, scan.sourceType, scan.sourceRef, pluginDirectory, manifestJson, checksum, JSON.stringify(grants), timestamp, timestamp);
                    }
                    db.prepare(`INSERT INTO plugin_versions(id, plugin_id, version, path, manifest_json, source_ref, checksum, installed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
                        .run(randomUUID(), parsedManifest.id, parsedManifest.version, pluginDirectory, manifestJson, scan.sourceRef, checksum, timestamp);
                    const installedSkills = [];
                    const requestedSkillNames = Array.isArray(input.installSkills) ? input.installSkills.filter((value) => typeof value === 'string') : [];
                    for (const skillItem of candidate.skillItems.filter((skill) => requestedSkillNames.includes(skill.name))) {
                        try {
                            await handleSkillsRequest('skills.install.folder', { path: join(sourceDirectory, skillItem.relativePath) }, db, context);
                            installedSkills.push(skillItem.name);
                        }
                        catch (error) {
                            failures.push({ id: `${candidate.id}:${skillItem.name}`, error: error instanceof Error ? error.message : String(error) });
                        }
                    }
                    results.push({ id: parsedManifest.id, name: parsedManifest.name, version: parsedManifest.version, checksum, enabled: false, grantedPermissions: grants, installedSkills, path: pluginDirectory });
                    writeRuntimeLog(context.dataDir, 'info', 'plugins.installed', { pluginId: parsedManifest.id, version: parsedManifest.version, checksum, permissionsGranted: grants.length, skillsInstalled: installedSkills.length });
                }
                catch (error) {
                    failures.push({ id: candidate.id, error: error instanceof Error ? error.message : String(error) });
                }
            }
            rmSync(scan.stagingRoot, { recursive: true, force: true });
            pluginScans.delete(scanId);
            return { installed: results, failures };
        }
        case 'plugins.enable': {
            const id = asString(input.id, 128);
            const enabled = input.enabled === true;
            const row = db.prepare('SELECT id FROM plugins WHERE id = ?').get(id);
            if (!row)
                throw new Error('Plugin was not found.');
            db.prepare('UPDATE plugins SET enabled = ?, updated_at = ? WHERE id = ?').run(enabled ? 1 : 0, iso(), id);
            writeRuntimeLog(context.dataDir, 'info', 'plugins.toggled', { pluginId: id, enabled });
            return { id, enabled };
        }
        case 'plugins.permissions': {
            const id = asString(input.id, 128);
            const row = db.prepare('SELECT manifest_json FROM plugins WHERE id = ?').get(id);
            if (!row)
                throw new Error('Plugin was not found.');
            const manifest = JSON.parse(row.manifest_json);
            const requested = Array.isArray(input.granted) ? input.granted.filter((value) => typeof value === 'string') : [];
            const granted = [...new Set(requested.filter((value) => manifest.permissions.includes(value)))];
            db.prepare('UPDATE plugins SET granted_permissions_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(granted), iso(), id);
            writeRuntimeLog(context.dataDir, 'info', 'plugins.permissions.updated', { pluginId: id, grantedCount: granted.length });
            return { id, granted };
        }
        case 'plugins.inspect': {
            const id = asString(input.id, 128);
            const row = db.prepare('SELECT id, name, version, path, manifest_json AS manifestJson, checksum, enabled, granted_permissions_json AS grantedPermissionsJson FROM plugins WHERE id = ?').get(id);
            if (!row)
                throw new Error('Plugin was not found.');
            const root = realpathSync(String(row.path));
            const manifest = JSON.parse(String(row.manifestJson));
            return { ...row, manifest, grantedPermissions: JSON.parse(String(row.grantedPermissionsJson)), dependencyStatus: checkPluginDependencies(manifest, db), files: listFiles(root).slice(0, 500), scriptsAreExecutable: false, uiExtensionsLoaded: false };
        }
        case 'plugins.rollback': {
            const id = asString(input.id, 128);
            const current = db.prepare('SELECT version, path FROM plugins WHERE id = ?').get(id);
            if (!current)
                throw new Error('Plugin was not found.');
            const previous = db.prepare('SELECT version, path, manifest_json AS manifestJson, source_ref AS sourceRef, checksum FROM plugin_versions WHERE plugin_id = ? AND path <> ? ORDER BY installed_at DESC LIMIT 1').get(id, current.path);
            if (!previous || !existsSync(previous.path))
                throw new Error('No previous plugin version is available to roll back to.');
            db.prepare('UPDATE plugins SET version = ?, path = ?, manifest_json = ?, source_ref = ?, checksum = ?, enabled = 0, updated_at = ? WHERE id = ?').run(previous.version, previous.path, previous.manifestJson, previous.sourceRef, previous.checksum, iso(), id);
            writeRuntimeLog(context.dataDir, 'warn', 'plugins.rolled-back', { pluginId: id, version: previous.version });
            return { id, version: previous.version, path: previous.path, enabled: false };
        }
        case 'plugins.remove': {
            const id = asString(input.id, 128);
            const row = db.prepare('SELECT path FROM plugins WHERE id = ?').get(id);
            if (!row)
                throw new Error('Plugin was not found.');
            const versions = db.prepare('SELECT path FROM plugin_versions WHERE plugin_id = ?').all(id);
            const root = realpathSync(pluginsRoot);
            for (const path of new Set([row.path, ...versions.map((item) => item.path)])) {
                if (existsSync(path)) {
                    const resolved = realpathSync(path);
                    if (!isInside(root, resolved) || resolved === root)
                        throw new Error('Plugin path is outside managed plugin storage.');
                    rmSync(resolved, { recursive: true, force: true });
                }
            }
            db.prepare('DELETE FROM plugin_versions WHERE plugin_id = ?').run(id);
            db.prepare('DELETE FROM plugins WHERE id = ?').run(id);
            writeRuntimeLog(context.dataDir, 'info', 'plugins.removed', { pluginId: id });
            return { removed: true, id };
        }
        default: throw new Error(`Unknown plugins method: ${method}`);
    }
}
export const pluginTestHelpers = { parsePluginManifest, findPluginRoots, matchesContribution, safeContributionPath, checksumDirectory, checkPluginDependencies };
