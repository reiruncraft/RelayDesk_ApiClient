import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync, } from 'node:fs';
import { spawn } from 'node:child_process';
import { inflateRawSync } from 'node:zlib';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { writeRuntimeLog } from "./core.js";
const MAX_SKILL_MD_BYTES = 120_000;
const MAX_SKILL_FILE_BYTES = 20 * 1024 * 1024;
const MAX_SKILL_TOTAL_BYTES = 100 * 1024 * 1024;
const MAX_SKILL_FILES = 3000;
const MAX_ZIP_ENTRIES = 3000;
const SAFE_REFERENCE_EXTENSIONS = new Set(['.md', '.mdx', '.txt', '.json', '.yaml', '.yml', '.toml', '.csv']);
const IGNORED_FILES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini', '.git', 'node_modules', '.venv', '__pycache__', 'dist', 'target', '.next']);
const skillScanSessions = new Map();
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function nowIso() { return new Date().toISOString(); }
function asString(value, max = 2000) { return typeof value === 'string' ? value.trim().slice(0, max) : ''; }
function quoteSafe(value) { return value.replace(/[\r\n]/g, ' ').trim(); }
function parseScalar(raw) {
    const value = raw.trim();
    if (!value)
        return '';
    if (value.startsWith('"') && value.endsWith('"')) {
        try {
            return String(JSON.parse(value));
        }
        catch {
            throw new Error('Invalid double-quoted YAML scalar in SKILL.md frontmatter.');
        }
    }
    if (value.startsWith("'") && value.endsWith("'"))
        return value.slice(1, -1).replace(/''/g, "'");
    if (value.startsWith('[') || value.startsWith('{')) {
        try {
            return JSON.stringify(JSON.parse(value));
        }
        catch { /* Preserve plain YAML scalar when not JSON-compatible. */ }
    }
    return value.replace(/\s+#.*$/, '').trim();
}
export function parseSkillMarkdown(content) {
    if (Buffer.byteLength(content, 'utf8') > MAX_SKILL_MD_BYTES)
        throw new Error('SKILL.md exceeds the 120 KB limit.');
    const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    const lines = normalized.split('\n');
    if (lines[0]?.trim() !== '---')
        throw new Error('SKILL.md must start with YAML frontmatter (---).');
    const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
    if (end < 0)
        throw new Error('SKILL.md frontmatter is missing its closing --- delimiter.');
    const values = {};
    const metadata = {};
    let currentTop = '';
    let blockKey = '';
    let blockLines = [];
    const flushBlock = () => {
        if (blockKey)
            values[blockKey] = blockLines.join('\n').trim();
        blockKey = '';
        blockLines = [];
    };
    for (const line of lines.slice(1, end)) {
        if (!line.trim() || line.trimStart().startsWith('#'))
            continue;
        const indent = line.match(/^\s*/)?.[0].length ?? 0;
        if (blockKey && indent > 0) {
            blockLines.push(line.trim());
            continue;
        }
        flushBlock();
        const match = line.match(/^\s*([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/);
        if (!match)
            throw new Error(`Unsupported SKILL.md frontmatter line: ${line.slice(0, 120)}`);
        const key = match[1];
        const raw = match[2] ?? '';
        if (indent === 0) {
            currentTop = key;
            if (raw === '|' || raw === '>' || raw === '|-' || raw === '>-')
                blockKey = key;
            else if (raw === '')
                values[key] = '';
            else
                values[key] = parseScalar(raw);
        }
        else if (currentTop === 'metadata') {
            metadata[key] = parseScalar(raw);
        }
    }
    flushBlock();
    const name = values.name ?? '';
    const description = values.description ?? '';
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 64) {
        throw new Error('Skill name must use lowercase letters, numbers, and single hyphens (maximum 64 characters).');
    }
    if (!description.trim() || description.length > 1024)
        throw new Error('Skill description is required and must be no longer than 1,024 characters.');
    const compatibility = values.compatibility ?? '';
    if (compatibility.length > 500)
        throw new Error('Skill compatibility must be no longer than 500 characters.');
    const body = lines.slice(end + 1).join('\n').trim();
    if (!body)
        throw new Error('SKILL.md needs instruction content after its frontmatter.');
    return {
        name,
        description: description.trim(),
        license: values.license ?? '',
        compatibility,
        metadata,
        allowedTools: values['allowed-tools'] ?? '',
        body,
    };
}
function sha256(file) { return createHash('sha256').update(readFileSync(file)).digest('hex'); }
function isInside(parent, target) {
    const rel = relative(parent, target);
    return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}
function findSkillRoot(root) {
    const resolved = realpathSync(root);
    if (!statSync(resolved).isDirectory())
        throw new Error('Skill source must be a folder.');
    if (existsSync(join(resolved, 'SKILL.md')))
        return resolved;
    const candidates = [];
    const walk = (directory, depth) => {
        if (depth > 4 || candidates.length > 1)
            return;
        for (const item of readdirSync(directory, { withFileTypes: true })) {
            if (!item.isDirectory() || item.isSymbolicLink() || IGNORED_FILES.has(item.name.toLowerCase()))
                continue;
            const child = join(directory, item.name);
            if (existsSync(join(child, 'SKILL.md')))
                candidates.push(realpathSync(child));
            else
                walk(child, depth + 1);
        }
    };
    walk(resolved, 1);
    if (candidates.length === 1)
        return candidates[0];
    if (candidates.length > 1)
        throw new Error('The package contains multiple skills. Import one skill folder at a time.');
    throw new Error('Could not find SKILL.md at the source root or within four nested folders.');
}
export function copyTreeSafe(source, destination) {
    let files = 0;
    let bytes = 0;
    const walk = (from, to) => {
        const entries = readdirSync(from, { withFileTypes: true });
        for (const entry of entries) {
            if (IGNORED_FILES.has(entry.name.toLowerCase()))
                continue;
            const src = join(from, entry.name);
            const dest = join(to, entry.name);
            const info = lstatSync(src);
            if (info.isSymbolicLink())
                throw new Error(`Skill packages cannot contain symbolic links: ${entry.name}`);
            if (info.isDirectory()) {
                mkdirSync(dest, { recursive: true });
                walk(src, dest);
                continue;
            }
            if (!info.isFile())
                throw new Error(`Unsupported special file in skill package: ${entry.name}`);
            if (info.size > MAX_SKILL_FILE_BYTES)
                throw new Error(`Skill file exceeds 20 MB: ${entry.name}`);
            files += 1;
            bytes += info.size;
            if (files > MAX_SKILL_FILES || bytes > MAX_SKILL_TOTAL_BYTES)
                throw new Error('Skill package exceeds its file count or 100 MB size limit.');
            mkdirSync(dirname(dest), { recursive: true });
            copyFileSync(src, dest);
        }
    };
    mkdirSync(destination, { recursive: true });
    walk(source, destination);
    return { files, bytes };
}
function safeZipName(name) {
    const normalized = name.replace(/\\/g, '/');
    if (!normalized || normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized) || normalized.includes('\0'))
        throw new Error('ZIP contains an absolute or invalid path.');
    const parts = normalized.split('/').filter((part) => part && part !== '.');
    if (parts.some((part) => part === '..'))
        throw new Error('ZIP contains path traversal entries.');
    return parts.join('/');
}
export function extractZipSafely(zipPath, destination) {
    const buffer = readFileSync(zipPath);
    if (buffer.length > 50 * 1024 * 1024)
        throw new Error('Skill ZIP exceeds the 50 MB compressed size limit.');
    let eocd = -1;
    for (let offset = buffer.length - 22; offset >= Math.max(0, buffer.length - 65_557); offset -= 1) {
        if (buffer.readUInt32LE(offset) === 0x06054b50) {
            eocd = offset;
            break;
        }
    }
    if (eocd < 0)
        throw new Error('Invalid ZIP archive: end-of-central-directory record was not found.');
    const disk = buffer.readUInt16LE(eocd + 4);
    const centralDisk = buffer.readUInt16LE(eocd + 6);
    const entryCount = buffer.readUInt16LE(eocd + 10);
    const centralSize = buffer.readUInt32LE(eocd + 12);
    const centralOffset = buffer.readUInt32LE(eocd + 16);
    if (disk !== 0 || centralDisk !== 0 || entryCount > MAX_ZIP_ENTRIES || centralOffset + centralSize > buffer.length)
        throw new Error('Unsupported or invalid ZIP directory layout.');
    mkdirSync(destination, { recursive: true });
    let cursor = centralOffset;
    let files = 0;
    let totalBytes = 0;
    for (let index = 0; index < entryCount; index += 1) {
        if (buffer.readUInt32LE(cursor) !== 0x02014b50)
            throw new Error('Invalid ZIP central directory entry.');
        const madeBy = buffer.readUInt16LE(cursor + 4);
        const flags = buffer.readUInt16LE(cursor + 8);
        const method = buffer.readUInt16LE(cursor + 10);
        const compressedSize = buffer.readUInt32LE(cursor + 20);
        const uncompressedSize = buffer.readUInt32LE(cursor + 24);
        const nameLength = buffer.readUInt16LE(cursor + 28);
        const extraLength = buffer.readUInt16LE(cursor + 30);
        const commentLength = buffer.readUInt16LE(cursor + 32);
        const externalAttributes = buffer.readUInt32LE(cursor + 38);
        const localOffset = buffer.readUInt32LE(cursor + 42);
        const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
        const relativeName = safeZipName(name);
        if (flags & 0x1)
            throw new Error('Encrypted ZIP entries are not supported.');
        if (![0, 8].includes(method))
            throw new Error('ZIP compression method is unsupported; use Stored or Deflate.');
        if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff)
            throw new Error('ZIP64 archives are not supported in this release.');
        const unixHost = (madeBy >> 8) === 3;
        const unixMode = (externalAttributes >>> 16) & 0xffff;
        if (unixHost && (unixMode & 0xf000) === 0xa000)
            throw new Error('ZIP symbolic links are not allowed.');
        if (uncompressedSize > MAX_SKILL_FILE_BYTES)
            throw new Error(`ZIP entry exceeds 20 MB: ${relativeName}`);
        totalBytes += uncompressedSize;
        if (totalBytes > MAX_SKILL_TOTAL_BYTES)
            throw new Error('Uncompressed skill package exceeds 100 MB.');
        if (relativeName && !name.replace(/\\/g, '/').endsWith('/')) {
            if (buffer.readUInt32LE(localOffset) !== 0x04034b50)
                throw new Error('Invalid ZIP local file header.');
            const localNameLength = buffer.readUInt16LE(localOffset + 26);
            const localExtraLength = buffer.readUInt16LE(localOffset + 28);
            const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
            const compressed = buffer.subarray(dataOffset, dataOffset + compressedSize);
            const content = method === 0 ? Buffer.from(compressed) : inflateRawSync(compressed, { maxOutputLength: MAX_SKILL_FILE_BYTES });
            if (content.length !== uncompressedSize)
                throw new Error(`ZIP entry size mismatch: ${relativeName}`);
            const output = resolve(destination, relativeName);
            if (!isInside(destination, output))
                throw new Error('ZIP entry escapes the extraction directory.');
            mkdirSync(dirname(output), { recursive: true });
            writeFileSync(output, content, { flag: 'wx' });
            files += 1;
        }
        cursor += 46 + nameLength + extraLength + commentLength;
    }
    if (files === 0)
        throw new Error('ZIP archive is empty.');
    return { files, bytes: totalBytes };
}
/** Accept a repository URL, GitHub tree/blob URL, or raw GitHub SKILL.md URL. */
export function parseGitSourceUrl(input) {
    const value = input.trim();
    const parsed = (() => { try {
        return new URL(value);
    }
    catch {
        return null;
    } })();
    const scp = /^git@([A-Za-z0-9.-]+):([A-Za-z0-9_./-]+?)(?:\.git)?$/.exec(value);
    if (scp)
        return { cloneUrl: value.endsWith('.git') ? value : `${value}.git`, canonicalRef: value };
    if (!parsed || !['https:', 'ssh:'].includes(parsed.protocol) || parsed.username && parsed.protocol === 'https:' || parsed.password || parsed.search || parsed.hash) {
        throw new Error('Git source must be a public HTTPS or SSH repository URL without embedded credentials.');
    }
    const parts = parsed.pathname.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
    if (parsed.hostname.toLowerCase() === 'github.com' || parsed.hostname.toLowerCase() === 'www.github.com') {
        if (parts.length < 2)
            throw new Error('GitHub URL must include owner and repository.');
        const owner = parts[0];
        const repo = parts[1].replace(/\.git$/i, '');
        const cloneUrl = `https://github.com/${owner}/${repo}.git`;
        if (parts[2] === 'tree' || parts[2] === 'blob') {
            if (parts.length < 4)
                throw new Error('GitHub tree/blob URL must include a branch.');
            const branch = parts[3];
            const rest = parts.slice(4);
            let subPath = rest.join('/');
            if (parts[2] === 'blob' && /(?:^|\/)SKILL\.md$/i.test(subPath))
                subPath = subPath.slice(0, subPath.lastIndexOf('/'));
            if (parts[2] === 'blob' && !/(?:^|\/)SKILL\.md$/i.test(rest.at(-1) ?? ''))
                throw new Error('GitHub blob URL must point to a SKILL.md file.');
            return { cloneUrl, branch, subPath: subPath || undefined, canonicalRef: subPath ? `https://github.com/${owner}/${repo}/tree/${encodeURIComponent(branch)}/${subPath}` : `https://github.com/${owner}/${repo}` };
        }
        if (parts.length > 2)
            throw new Error('Unsupported GitHub URL path. Use the repository, /tree/branch/folder, or /blob/branch/path/SKILL.md URL.');
        return { cloneUrl, canonicalRef: cloneUrl };
    }
    if (parsed.hostname.toLowerCase() === 'raw.githubusercontent.com') {
        if (parts.length < 5)
            throw new Error('Raw GitHub URL must point to owner/repository/branch/path/SKILL.md.');
        const [owner, repo, branch, ...rest] = parts;
        if (!/(?:^|\/)SKILL\.md$/i.test(rest.at(-1) ?? ''))
            throw new Error('Raw GitHub URL must point to a SKILL.md file.');
        const path = rest.join('/');
        const subPath = path.slice(0, path.lastIndexOf('/'));
        const cloneUrl = `https://github.com/${owner}/${repo.replace(/\.git$/i, '')}.git`;
        return { cloneUrl, branch, subPath: subPath || undefined, canonicalRef: subPath ? `https://github.com/${owner}/${repo}/tree/${encodeURIComponent(branch)}/${subPath}` : `https://github.com/${owner}/${repo}` };
    }
    if (parts.some((part) => part === '.' || part === '..'))
        throw new Error('Git source path is invalid.');
    return { cloneUrl: value, canonicalRef: value };
}
export async function runGitClone(url, destination, branch) {
    const spec = parseGitSourceUrl(url);
    const args = ['clone', '--depth', '1', '--single-branch'];
    if (branch || spec.branch)
        args.push('--branch', branch || spec.branch);
    args.push('--', spec.cloneUrl, destination);
    await new Promise((resolvePromise, rejectPromise) => {
        const child = spawn('git', args, { stdio: ['ignore', 'ignore', 'pipe'], shell: false, windowsHide: true });
        let stderr = '';
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-3000); });
        const timer = setTimeout(() => { child.kill(); rejectPromise(new Error('Git clone timed out after 180 seconds.')); }, 180_000);
        child.once('error', (error) => { clearTimeout(timer); rejectPromise(new Error(`Could not start Git: ${error.message}. Install Git for Windows and restart RelayDesk.`)); });
        child.once('exit', (code) => { clearTimeout(timer); if (code === 0)
            resolvePromise();
        else
            rejectPromise(new Error(`Git clone failed (${code}): ${stderr.slice(0, 1200)}`)); });
    });
}
export function discoverSkillDirectories(root, maxDepth = 12, maxCandidates = 300) {
    const base = realpathSync(root);
    const found = [];
    const walk = (directory, depth) => {
        if (depth > maxDepth || found.length >= maxCandidates)
            return;
        if (existsSync(join(directory, 'SKILL.md')) && lstatSync(join(directory, 'SKILL.md')).isFile()) {
            found.push({ path: realpathSync(directory), relativePath: relative(base, directory).split(sep).join('/') || '.' });
            return; // A skill is a package boundary; don't mistake nested reference examples for separate skills.
        }
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
            if (!entry.isDirectory() || entry.isSymbolicLink() || IGNORED_FILES.has(entry.name.toLowerCase()))
                continue;
            walk(join(directory, entry.name), depth + 1);
            if (found.length >= maxCandidates)
                return;
        }
    };
    walk(base, 0);
    return found;
}
function validateReferencePath(skillRoot, requested) {
    const relativeName = requested.replace(/\\/g, '/').trim();
    if (!relativeName.startsWith('references/'))
        throw new Error('Only files under the skill references/ folder can be loaded as supporting context.');
    if (relativeName.split('/').some((part) => !part || part === '.' || part === '..'))
        throw new Error('Invalid skill reference path.');
    const extension = extname(relativeName).toLowerCase();
    if (!SAFE_REFERENCE_EXTENSIONS.has(extension))
        throw new Error('Only Markdown, text, JSON, YAML, TOML, and CSV references can be loaded.');
    const root = realpathSync(skillRoot);
    const target = resolve(root, relativeName);
    if (!isInside(root, target) || !existsSync(target) || !lstatSync(target).isFile() || lstatSync(target).isSymbolicLink())
        throw new Error('Skill reference file was not found or is not safe to read.');
    if (!isInside(root, realpathSync(target)))
        throw new Error('Skill reference escaped its skill folder.');
    if (statSync(target).size > 250_000)
        throw new Error('Skill reference exceeds the 250 KB context limit.');
    return target;
}
export function listEnabledSkillMetadata(db) {
    return db.prepare('SELECT name, description FROM skills WHERE enabled = 1 ORDER BY name COLLATE NOCASE LIMIT 50').all();
}
export function executeSkillTool(db, name, args) {
    const skillName = asString(args.skillName, 64);
    const row = db.prepare('SELECT name, description, path, checksum FROM skills WHERE name = ? AND enabled = 1').get(skillName);
    if (!row)
        throw new Error(`Skill "${skillName}" is not installed and enabled.`);
    const skillRoot = realpathSync(row.path);
    if (name === 'skill_load') {
        const file = join(skillRoot, 'SKILL.md');
        if (lstatSync(file).isSymbolicLink() || statSync(file).size > MAX_SKILL_MD_BYTES)
            throw new Error('Installed SKILL.md is not safe to load.');
        const parsed = parseSkillMarkdown(readFileSync(file, 'utf8'));
        return { skillName: row.name, description: row.description, instructions: parsed.body, supportingFiles: 'Use skill_read_reference to load files under references/ only. Skill scripts are never executed automatically.' };
    }
    if (name === 'skill_read_reference') {
        const target = validateReferencePath(skillRoot, asString(args.path, 500));
        return { skillName: row.name, path: relative(skillRoot, target).replace(/\\/g, '/'), content: readFileSync(target, 'utf8') };
    }
    throw new Error(`Unknown skill tool: ${name}`);
}
function cleanExpiredSkillScans() {
    const expiry = Date.now() - 30 * 60 * 1000;
    for (const [id, scan] of skillScanSessions) {
        if (scan.createdAt < expiry) {
            rmSync(scan.stagingRoot, { recursive: true, force: true });
            skillScanSessions.delete(id);
        }
    }
}
function scanSkillCandidates(root) {
    const directories = discoverSkillDirectories(root);
    if (directories.length >= 300)
        throw new Error('This source contains too many skill packages (limit 300). Narrow the folder or repository path.');
    const names = new Set();
    return directories.map(({ path, relativePath }) => {
        try {
            const parsed = parseSkillMarkdown(readFileSync(join(path, 'SKILL.md'), 'utf8'));
            const duplicate = names.has(parsed.name);
            names.add(parsed.name);
            return { id: createHash('sha256').update(relativePath).digest('hex').slice(0, 16), relativePath, name: parsed.name, description: parsed.description, license: parsed.license, version: parsed.metadata.version ?? 'unversioned', compatibility: parsed.compatibility, error: duplicate ? `Duplicate skill name "${parsed.name}" in this source.` : '' };
        }
        catch (error) {
            return { id: createHash('sha256').update(relativePath).digest('hex').slice(0, 16), relativePath, name: basename(path), description: '', license: '', version: '', compatibility: '', error: error instanceof Error ? error.message : String(error) };
        }
    });
}
async function createSkillSourceScan(sourceType, sourceRef, context) {
    cleanExpiredSkillScans();
    const scanRoot = join(context.dataDir, 'skills', `.scan-${randomUUID()}`);
    const contentRoot = join(scanRoot, 'content');
    mkdirSync(contentRoot, { recursive: true });
    let scanRef = sourceRef;
    try {
        let searchRoot = contentRoot;
        if (sourceType === 'folder') {
            if (!isAbsolute(sourceRef) || !existsSync(sourceRef) || !statSync(sourceRef).isDirectory())
                throw new Error('Select an existing absolute folder path.');
            copyTreeSafe(realpathSync(sourceRef), contentRoot);
        }
        else if (sourceType === 'zip') {
            if (!isAbsolute(sourceRef) || !existsSync(sourceRef) || !statSync(sourceRef).isFile() || extname(sourceRef).toLowerCase() !== '.zip')
                throw new Error('Select an existing .zip archive using its absolute path.');
            extractZipSafely(sourceRef, contentRoot);
        }
        else {
            const spec = parseGitSourceUrl(sourceRef);
            scanRef = spec.canonicalRef;
            await runGitClone(spec.cloneUrl, contentRoot, spec.branch);
            if (spec.subPath) {
                const scoped = resolve(contentRoot, spec.subPath);
                if (!isInside(contentRoot, scoped) || !existsSync(scoped) || !statSync(scoped).isDirectory())
                    throw new Error(`The GitHub folder path was not found in the repository: ${spec.subPath}`);
                searchRoot = realpathSync(scoped);
            }
            // Remove Git internals from the scanned package tree and later copies.
            rmSync(join(contentRoot, '.git'), { recursive: true, force: true });
        }
        const candidates = scanSkillCandidates(searchRoot);
        if (!candidates.length)
            throw new Error('No valid skill folders were found. A skill folder must contain a SKILL.md file with valid name and description metadata.');
        const scanId = randomUUID();
        skillScanSessions.set(scanId, { root: searchRoot, stagingRoot: scanRoot, sourceType, sourceRef: scanRef, candidates, createdAt: Date.now() });
        return { scanId, sourceType, sourceRef: scanRef, count: candidates.length, validCount: candidates.filter((item) => !item.error).length, candidates };
    }
    catch (error) {
        rmSync(scanRoot, { recursive: true, force: true });
        throw error;
    }
}
function installScannedSkill(candidate, scan, db, context, replaceName) {
    const sourceDirectory = resolve(scan.root, candidate.relativePath === '.' ? '' : candidate.relativePath);
    if (!isInside(scan.root, sourceDirectory) || !existsSync(sourceDirectory) || !statSync(sourceDirectory).isDirectory())
        throw new Error('Selected skill folder is no longer available in the scan staging area.');
    const parsed = parseSkillMarkdown(readFileSync(join(sourceDirectory, 'SKILL.md'), 'utf8'));
    if (parsed.name !== candidate.name)
        throw new Error('Skill metadata changed after preview. Scan the source again.');
    const existing = db.prepare('SELECT id, path, enabled FROM skills WHERE name = ?').get(parsed.name);
    if (existing && replaceName !== parsed.name)
        throw new Error(`Skill "${parsed.name}" is already installed. Remove it or use Update before importing a replacement.`);
    if (!existing && replaceName)
        throw new Error(`Skill "${replaceName}" was not found for update.`);
    const skillsRoot = join(context.dataDir, 'skills');
    const destination = join(skillsRoot, `${parsed.name}-${randomUUID().slice(0, 8)}`);
    copyTreeSafe(sourceDirectory, destination);
    const checksum = sha256(join(destination, 'SKILL.md'));
    const timestamp = nowIso();
    const version = parsed.metadata.version ?? 'unversioned';
    const id = existing?.id ?? randomUUID();
    try {
        if (existing) {
            db.prepare(`UPDATE skills SET description = ?, compatibility = ?, license = ?, metadata_json = ?, allowed_tools = ?, path = ?, source_type = ?, source_ref = ?, checksum = ?, version = ?, updated_at = ? WHERE id = ?`)
                .run(parsed.description, parsed.compatibility, parsed.license, JSON.stringify(parsed.metadata), parsed.allowedTools, destination, scan.sourceType, scan.sourceRef, checksum, version, timestamp, id);
            rmSync(existing.path, { recursive: true, force: true });
        }
        else {
            db.prepare(`INSERT INTO skills(id, name, description, compatibility, license, metadata_json, allowed_tools, path, source_type, source_ref, checksum, version, enabled, installed_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`)
                .run(id, parsed.name, parsed.description, parsed.compatibility, parsed.license, JSON.stringify(parsed.metadata), parsed.allowedTools, destination, scan.sourceType, scan.sourceRef, checksum, version, timestamp, timestamp);
        }
    }
    catch (error) {
        rmSync(destination, { recursive: true, force: true });
        throw error;
    }
    writeRuntimeLog(context.dataDir, 'info', existing ? 'skills.updated' : 'skills.installed', { skill: parsed.name, sourceType: scan.sourceType, checksum, files: readdirSync(destination).length });
    return { id, name: parsed.name, description: parsed.description, sourceType: scan.sourceType, sourceRef: scan.sourceRef, checksum, version, enabled: existing ? Boolean(existing.enabled) : true, path: destination };
}
export async function handleSkillsRequest(method, params, db, context) {
    const input = isRecord(params) ? params : {};
    const skillsRoot = join(context.dataDir, 'skills');
    mkdirSync(skillsRoot, { recursive: true });
    const list = () => db.prepare(`SELECT id, name, description, compatibility, license, metadata_json AS metadataJson,
      allowed_tools AS allowedTools, path, source_type AS sourceType, source_ref AS sourceRef, checksum,
      version, enabled, installed_at AS installedAt, updated_at AS updatedAt
    FROM skills ORDER BY name COLLATE NOCASE`).all().map((row) => {
        const item = row;
        return { ...item, metadata: JSON.parse(String(item.metadataJson)), enabled: Boolean(item.enabled), metadataJson: undefined };
    });
    const install = async (sourceType, sourceRef, replaceName) => {
        const staging = join(skillsRoot, `.staging-${randomUUID()}`);
        mkdirSync(staging, { recursive: true });
        try {
            if (sourceType === 'folder') {
                if (!isAbsolute(sourceRef) || !existsSync(sourceRef) || !statSync(sourceRef).isDirectory())
                    throw new Error('Select an existing absolute skill folder path.');
                const skillRoot = findSkillRoot(sourceRef);
                copyTreeSafe(skillRoot, staging);
            }
            else if (sourceType === 'zip') {
                if (!isAbsolute(sourceRef) || !existsSync(sourceRef) || !statSync(sourceRef).isFile() || extname(sourceRef).toLowerCase() !== '.zip')
                    throw new Error('Select an existing .zip archive using its absolute path.');
                extractZipSafely(sourceRef, staging);
                const root = findSkillRoot(staging);
                if (root !== realpathSync(staging)) {
                    const nested = join(staging, '.skill-root');
                    copyTreeSafe(root, nested);
                    for (const name of readdirSync(staging))
                        if (name !== '.skill-root')
                            rmSync(join(staging, name), { recursive: true, force: true });
                    for (const name of readdirSync(nested)) {
                        const from = join(nested, name);
                        const to = join(staging, name);
                        const info = lstatSync(from);
                        if (info.isDirectory()) {
                            mkdirSync(to, { recursive: true });
                            copyTreeSafe(from, to);
                        }
                        else
                            copyFileSync(from, to);
                    }
                    rmSync(nested, { recursive: true, force: true });
                }
            }
            else {
                await runGitClone(sourceRef, join(staging, 'repository'));
                const root = findSkillRoot(join(staging, 'repository'));
                if (root !== realpathSync(join(staging, 'repository'))) {
                    const temp = join(staging, '.skill-root');
                    copyTreeSafe(root, temp);
                    rmSync(join(staging, 'repository'), { recursive: true, force: true });
                    const entries = readdirSync(temp);
                    for (const entry of entries) {
                        const from = join(temp, entry);
                        const to = join(staging, entry);
                        const info = lstatSync(from);
                        if (info.isDirectory())
                            copyTreeSafe(from, to);
                        else
                            copyFileSync(from, to);
                    }
                    rmSync(temp, { recursive: true, force: true });
                }
                else {
                    for (const entry of readdirSync(join(staging, 'repository'))) {
                        if (IGNORED_FILES.has(entry.toLowerCase()))
                            continue;
                        const from = join(staging, 'repository', entry);
                        const to = join(staging, entry);
                        const info = lstatSync(from);
                        if (info.isDirectory())
                            copyTreeSafe(from, to);
                        else if (info.isFile() && entry !== '.git')
                            copyFileSync(from, to);
                    }
                    rmSync(join(staging, 'repository'), { recursive: true, force: true });
                }
            }
            const skillRoot = findSkillRoot(staging);
            const parsed = parseSkillMarkdown(readFileSync(join(skillRoot, 'SKILL.md'), 'utf8'));
            const existing = db.prepare('SELECT id, path, enabled FROM skills WHERE name = ?').get(parsed.name);
            if (existing && replaceName !== parsed.name)
                throw new Error(`Skill "${parsed.name}" is already installed. Use Update or remove it before importing a replacement.`);
            if (!existing && replaceName)
                throw new Error(`Skill "${replaceName}" was not found for update.`);
            const id = existing?.id ?? randomUUID();
            const destination = join(skillsRoot, `${parsed.name}-${randomUUID().slice(0, 8)}`);
            if (skillRoot !== realpathSync(staging))
                copyTreeSafe(skillRoot, destination);
            else {
                mkdirSync(destination, { recursive: true });
                for (const entry of readdirSync(staging)) {
                    if (entry.startsWith('.staging-'))
                        continue;
                    const from = join(staging, entry);
                    const to = join(destination, entry);
                    const info = lstatSync(from);
                    if (info.isDirectory())
                        copyTreeSafe(from, to);
                    else if (info.isFile())
                        copyFileSync(from, to);
                }
            }
            const installedSkillFile = join(destination, 'SKILL.md');
            const checksum = sha256(installedSkillFile);
            const timestamp = nowIso();
            const version = parsed.metadata.version ?? 'unversioned';
            try {
                if (existing) {
                    db.prepare(`UPDATE skills SET description = ?, compatibility = ?, license = ?, metadata_json = ?, allowed_tools = ?, path = ?, source_type = ?, source_ref = ?, checksum = ?, version = ?, updated_at = ? WHERE id = ?`)
                        .run(parsed.description, parsed.compatibility, parsed.license, JSON.stringify(parsed.metadata), parsed.allowedTools, destination, sourceType, sourceRef, checksum, version, timestamp, id);
                    rmSync(existing.path, { recursive: true, force: true });
                }
                else {
                    db.prepare(`INSERT INTO skills(id, name, description, compatibility, license, metadata_json, allowed_tools, path, source_type, source_ref, checksum, version, enabled, installed_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`)
                        .run(id, parsed.name, parsed.description, parsed.compatibility, parsed.license, JSON.stringify(parsed.metadata), parsed.allowedTools, destination, sourceType, sourceRef, checksum, version, timestamp, timestamp);
                }
            }
            catch (error) {
                rmSync(destination, { recursive: true, force: true });
                throw error;
            }
            writeRuntimeLog(context.dataDir, 'info', existing ? 'skills.updated' : 'skills.installed', { skill: parsed.name, sourceType, checksum, files: readdirSync(destination).length });
            return { id, name: parsed.name, description: parsed.description, sourceType, sourceRef, checksum, version, enabled: existing ? Boolean(existing.enabled) : true, path: destination };
        }
        finally {
            rmSync(staging, { recursive: true, force: true });
        }
    };
    switch (method) {
        case 'skills.list': return { skills: list(), skillsDirectory: skillsRoot };
        case 'skills.source.scan.folder': return createSkillSourceScan('folder', asString(input.path, 4000), context);
        case 'skills.source.scan.zip': return createSkillSourceScan('zip', asString(input.path, 4000), context);
        case 'skills.source.scan.git': return createSkillSourceScan('git', asString(input.url, 2000), context);
        case 'skills.source.cancel': {
            const scanId = asString(input.scanId, 100);
            const session = skillScanSessions.get(scanId);
            if (session) {
                rmSync(session.stagingRoot, { recursive: true, force: true });
                skillScanSessions.delete(scanId);
            }
            return { cancelled: true };
        }
        case 'skills.source.install': {
            const scanId = asString(input.scanId, 100);
            const scan = skillScanSessions.get(scanId);
            if (!scan)
                throw new Error('Import preview expired. Scan the source again.');
            const selectedNames = Array.isArray(input.skillIds) ? input.skillIds.filter((value) => typeof value === 'string').slice(0, 300) : [];
            if (!selectedNames.length)
                throw new Error('Select at least one valid skill to install.');
            const selected = scan.candidates.filter((candidate) => selectedNames.includes(candidate.id) && !candidate.error);
            if (!selected.length)
                throw new Error('No selected skill is valid.');
            const installed = [];
            const skipped = [];
            for (const candidate of selected) {
                try {
                    installed.push(installScannedSkill(candidate, scan, db, context));
                }
                catch (error) {
                    skipped.push({ name: candidate.name, error: error instanceof Error ? error.message : String(error) });
                }
            }
            rmSync(scan.stagingRoot, { recursive: true, force: true });
            skillScanSessions.delete(scanId);
            writeRuntimeLog(context.dataDir, 'info', 'skills.bulk-installed', { installed: installed.length, skipped: skipped.length, sourceType: scan.sourceType });
            return { installed, skipped, totalSelected: selected.length };
        }
        case 'skills.install.folder':
        case 'skills.install.zip':
        case 'skills.install.git': {
            const sourceType = method.endsWith('.folder') ? 'folder' : method.endsWith('.zip') ? 'zip' : 'git';
            const sourceRef = sourceType === 'git' ? asString(input.url, 2000) : asString(input.path, 4000);
            const preview = await createSkillSourceScan(sourceType, sourceRef, context);
            const valid = preview.candidates.filter((candidate) => !candidate.error);
            if (valid.length !== 1) {
                const session = skillScanSessions.get(preview.scanId);
                if (session) {
                    rmSync(session.stagingRoot, { recursive: true, force: true });
                    skillScanSessions.delete(preview.scanId);
                }
                throw new Error(`Found ${valid.length} valid skills. Use Scan & Preview to choose one or more skills before installing.`);
            }
            const scan = skillScanSessions.get(preview.scanId);
            const result = installScannedSkill(scan.candidates.find((candidate) => candidate.id === valid[0].id), scan, db, context);
            rmSync(scan.stagingRoot, { recursive: true, force: true });
            skillScanSessions.delete(preview.scanId);
            return result;
        }
        case 'skills.update': {
            const name = asString(input.name, 64);
            const row = db.prepare('SELECT source_type AS sourceType, source_ref AS sourceRef FROM skills WHERE name = ?').get(name);
            if (!row)
                throw new Error('Skill was not found.');
            const preview = await createSkillSourceScan(row.sourceType, row.sourceRef, context);
            const scan = skillScanSessions.get(preview.scanId);
            const candidate = scan.candidates.find((item) => item.name === name && !item.error);
            if (!candidate) {
                rmSync(scan.stagingRoot, { recursive: true, force: true });
                skillScanSessions.delete(preview.scanId);
                throw new Error(`The original source no longer contains the skill "${name}".`);
            }
            try {
                return installScannedSkill(candidate, scan, db, context, name);
            }
            finally {
                rmSync(scan.stagingRoot, { recursive: true, force: true });
                skillScanSessions.delete(preview.scanId);
            }
        }
        case 'skills.enable': {
            const name = asString(input.name, 64);
            const enabled = input.enabled === true;
            const result = db.prepare('UPDATE skills SET enabled = ?, updated_at = ? WHERE name = ?').run(enabled ? 1 : 0, nowIso(), name);
            if (Number(result.changes) !== 1)
                throw new Error('Skill was not found.');
            writeRuntimeLog(context.dataDir, 'info', 'skills.toggled', { skill: name, enabled });
            return { name, enabled };
        }
        case 'skills.remove': {
            const name = asString(input.name, 64);
            const row = db.prepare('SELECT id, path FROM skills WHERE name = ?').get(name);
            if (!row)
                throw new Error('Skill was not found.');
            const realRoot = realpathSync(skillsRoot);
            const realPath = realpathSync(row.path);
            if (!isInside(realRoot, realPath) || realPath === realRoot)
                throw new Error('Skill install path is outside the managed skills directory.');
            db.prepare('DELETE FROM skills WHERE id = ?').run(row.id);
            rmSync(realPath, { recursive: true, force: true });
            writeRuntimeLog(context.dataDir, 'info', 'skills.removed', { skill: name });
            return { removed: true, name };
        }
        case 'skills.refresh': {
            const name = asString(input.name, 64);
            const row = db.prepare('SELECT id, path FROM skills WHERE name = ?').get(name);
            if (!row)
                throw new Error('Skill was not found.');
            const root = realpathSync(row.path);
            const parsed = parseSkillMarkdown(readFileSync(join(root, 'SKILL.md'), 'utf8'));
            if (parsed.name !== name)
                throw new Error('Skill name changed in SKILL.md; remove and reinstall to rename it.');
            const checksum = sha256(join(root, 'SKILL.md'));
            db.prepare(`UPDATE skills SET description = ?, compatibility = ?, license = ?, metadata_json = ?, allowed_tools = ?, checksum = ?, version = ?, updated_at = ? WHERE id = ?`)
                .run(parsed.description, parsed.compatibility, parsed.license, JSON.stringify(parsed.metadata), parsed.allowedTools, checksum, parsed.metadata.version ?? 'unversioned', nowIso(), row.id);
            return { name, checksum, refreshed: true };
        }
        case 'skills.readme': {
            const name = asString(input.name, 64);
            const row = db.prepare('SELECT path, enabled FROM skills WHERE name = ?').get(name);
            if (!row)
                throw new Error('Skill was not found.');
            const content = readFileSync(join(realpathSync(row.path), 'SKILL.md'), 'utf8');
            return { name, content, enabled: Boolean(row.enabled) };
        }
        default: throw new Error(`Unknown skills method: ${method}`);
    }
}
export const skillTestHelpers = { parseSkillMarkdown, safeZipName, extractZipSafely, validateReferencePath, discoverSkillDirectories, parseGitSourceUrl };
