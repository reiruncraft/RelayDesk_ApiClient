import { randomUUID, createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync, } from 'node:fs';
import { spawn } from 'node:child_process';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
const TEXT_EXTENSIONS = new Set([
    '.txt', '.md', '.mdx', '.json', '.jsonc', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.xml', '.csv',
    '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.rs', '.cs', '.shader', '.compute', '.hlsl',
    '.css', '.scss', '.html', '.htm', '.sql', '.sh', '.bat', '.ps1', '.env.example', '.gitignore', '.log',
]);
const IGNORED_DIRS = new Set(['.git', 'node_modules', '.relaydesk', 'dist', 'target', '.next', 'vendor', '.venv', '__pycache__']);
const MAX_TEXT_BYTES = 1_000_000;
const MAX_COMMAND_OUTPUT = 256_000;
const MAX_TERMINAL_TIMEOUT = 120_000;
const SHELL_LAUNCHERS = new Set(['cmd', 'cmd.exe', 'powershell', 'powershell.exe', 'pwsh', 'pwsh.exe', 'bash', 'bash.exe', 'sh', 'sh.exe', 'zsh', 'wscript', 'cscript']);
function record(value) { return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {}; }
function now() { return new Date().toISOString(); }
function sha256(value) { return createHash('sha256').update(value).digest('hex'); }
function isSensitive(relativePath) {
    const parts = relativePath.replace(/\\/g, '/').toLowerCase().split('/');
    const name = parts.at(-1) ?? '';
    return name === '.env' || (name.startsWith('.env.') && name !== '.env.example')
        || ['id_rsa', 'id_ed25519', 'credentials.json', 'secrets.json', 'token.json'].includes(name)
        || parts.some((part) => ['.ssh', '.aws', '.azure', '.gnupg'].includes(part));
}
function isTextFile(path) {
    const name = basename(path).toLowerCase();
    return name === '.gitignore' || name === 'dockerfile' || name === '.env.example' || TEXT_EXTENSIONS.has(extname(name));
}
function ensureProjectRoot(raw) {
    if (typeof raw !== 'string' || !raw.trim() || !isAbsolute(raw))
        throw new Error('Project root must be an absolute folder path.');
    const root = realpathSync(raw.trim());
    if (!statSync(root).isDirectory())
        throw new Error('Project root must point to a directory.');
    return root;
}
function safePath(root, value, allowMissing = false) {
    if (typeof value !== 'string' || !value.trim())
        throw new Error('A relative workspace path is required.');
    if (isAbsolute(value))
        throw new Error('Absolute paths are not allowed.');
    const normalized = value.replace(/\\/g, '/');
    const parts = normalized.split('/').filter(Boolean);
    if (parts.some((part) => part === '..'))
        throw new Error('Path traversal is not allowed.');
    if (parts.some((part) => IGNORED_DIRS.has(part.toLowerCase())))
        throw new Error('Internal and dependency folders are not accessible from Workspace.');
    if (parts.some((part) => part.startsWith('.env') && part.toLowerCase() !== '.env.example'))
        throw new Error('Sensitive environment files are blocked.');
    const target = resolve(root, normalized || '.');
    const rel = relative(root, target);
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel))
        throw new Error('Path is outside the active workspace.');
    let cursor = root;
    const segments = rel ? rel.split(sep) : [];
    for (let index = 0; index < segments.length; index += 1) {
        cursor = join(cursor, segments[index]);
        if (!existsSync(cursor)) {
            if (allowMissing)
                break;
            throw new Error(`Path does not exist: ${relative(root, cursor)}`);
        }
        if (lstatSync(cursor).isSymbolicLink())
            throw new Error('Symbolic links are not followed by Workspace.');
        if (index < segments.length - 1 && !statSync(cursor).isDirectory())
            throw new Error('A parent path component is not a directory.');
    }
    return target;
}
function projectById(db, id) {
    const row = db.prepare('SELECT id, name, root_path, instructions FROM workspace_projects WHERE id = ?').get(id);
    if (!row)
        throw new Error('Project was not found.');
    return row;
}
function activeProject(db) {
    const active = db.prepare("SELECT value_json FROM settings WHERE key = 'activeProjectId'").get();
    const id = active ? JSON.parse(active.value_json) : '';
    if (typeof id === 'string' && id)
        return projectById(db, id);
    const legacy = db.prepare("SELECT value_json FROM settings WHERE key = 'workspaceRoot'").get();
    const root = legacy ? JSON.parse(legacy.value_json) : '';
    if (typeof root === 'string' && root) {
        const existing = db.prepare('SELECT id, name, root_path, instructions FROM workspace_projects WHERE root_path = ?').get(root);
        if (existing)
            return existing;
    }
    throw new Error('Select or add a project before using Workspace.');
}
function listProjects(db) {
    const active = db.prepare("SELECT value_json FROM settings WHERE key = 'activeProjectId'").get();
    const activeId = active ? JSON.parse(active.value_json) : '';
    return db.prepare(`SELECT id, name, root_path AS rootPath, instructions, created_at AS createdAt, updated_at AS updatedAt, last_opened_at AS lastOpenedAt
    FROM workspace_projects ORDER BY COALESCE(last_opened_at, created_at) DESC`).all().map((item) => ({ ...item, active: item.id === activeId }));
}
function listDirectory(root, relativePath) {
    const directory = safePath(root, relativePath || '.');
    if (!statSync(directory).isDirectory())
        throw new Error('Selected path is not a folder.');
    const entries = readdirSync(directory, { withFileTypes: true }).filter((entry) => {
        if (entry.isSymbolicLink() || IGNORED_DIRS.has(entry.name.toLowerCase()) || isSensitive(entry.name))
            return false;
        return true;
    }).map((entry) => {
        const fullPath = join(directory, entry.name);
        const info = statSync(fullPath);
        return {
            name: entry.name,
            path: relative(root, fullPath).replace(/\\/g, '/'),
            type: entry.isDirectory() ? 'directory' : 'file',
            sizeBytes: entry.isFile() ? info.size : 0,
            modifiedAt: info.mtime.toISOString(),
            textFile: entry.isFile() && !isSensitive(relative(root, fullPath)) && isTextFile(fullPath),
        };
    }).sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'directory' ? -1 : 1);
    return { path: relativePath || '.', entries: entries.slice(0, 600), truncated: entries.length > 600 };
}
function readFile(root, pathValue) {
    const target = safePath(root, pathValue);
    const rel = relative(root, target).replace(/\\/g, '/');
    if (isSensitive(rel))
        throw new Error('Sensitive files cannot be opened in the Workspace editor.');
    if (!isTextFile(target))
        throw new Error('This file type is not supported by the text editor.');
    const info = statSync(target);
    if (!info.isFile())
        throw new Error('Selected path is not a regular file.');
    if (info.size > MAX_TEXT_BYTES)
        throw new Error('File exceeds the 1 MB editor limit.');
    const content = readFileSync(target, 'utf8');
    if (content.includes('\u0000'))
        throw new Error('Binary files cannot be opened in the text editor.');
    return { path: rel, content, sizeBytes: info.size, hash: sha256(content), modifiedAt: info.mtime.toISOString() };
}
function writeFile(root, pathValue, contentValue, expectedHashValue, createOnly) {
    if (typeof contentValue !== 'string' || Buffer.byteLength(contentValue, 'utf8') > MAX_TEXT_BYTES)
        throw new Error('File content must be text and no larger than 1 MB.');
    if (typeof pathValue !== 'string')
        throw new Error('A relative file path is required.');
    const relativePath = pathValue.replace(/\\/g, '/');
    if (!isTextFile(relativePath) || isSensitive(relativePath))
        throw new Error('Only supported, non-sensitive text/code files can be written.');
    const target = safePath(root, relativePath, true);
    const parent = dirname(target);
    mkdirSync(parent, { recursive: true });
    const actualParent = realpathSync(parent);
    const parentRel = relative(root, actualParent);
    if (parentRel === '..' || parentRel.startsWith(`..${sep}`) || isAbsolute(parentRel))
        throw new Error('Destination parent escaped the project root.');
    if (existsSync(target) && lstatSync(target).isSymbolicLink())
        throw new Error('Symbolic link destinations are blocked.');
    const existed = existsSync(target);
    if (existed && !statSync(target).isFile())
        throw new Error('Destination is not a regular file.');
    if (createOnly && existed)
        throw new Error('A file already exists at that path.');
    const oldContent = existed ? readFileSync(target, 'utf8') : null;
    const oldHash = oldContent === null ? null : sha256(oldContent);
    if (expectedHashValue !== undefined && expectedHashValue !== oldHash)
        throw new Error('File changed on disk since it was opened. Reload it before applying your edits.');
    let backupPath = null;
    if (existed) {
        const metadataDir = join(root, '.relaydesk');
        if (existsSync(metadataDir) && lstatSync(metadataDir).isSymbolicLink())
            throw new Error('Workspace metadata directory cannot be a symbolic link.');
        mkdirSync(metadataDir, { recursive: true });
        const backupDir = join(metadataDir, 'backups');
        if (existsSync(backupDir) && lstatSync(backupDir).isSymbolicLink())
            throw new Error('Workspace backup directory cannot be a symbolic link.');
        mkdirSync(backupDir, { recursive: true });
        const stamp = now().replace(/[:.]/g, '-');
        backupPath = relative(root, join(backupDir, `${stamp}-${randomUUID().slice(0, 8)}-${basename(target)}.bak`)).replace(/\\/g, '/');
        copyFileSync(target, join(root, backupPath));
    }
    const tempPath = `${target}.relaydesk-${randomUUID()}.tmp`;
    writeFileSync(tempPath, contentValue, { encoding: 'utf8', flag: 'wx' });
    renameSync(tempPath, target);
    return { path: relative(root, target).replace(/\\/g, '/'), created: !existed, backupPath, sizeBytes: Buffer.byteLength(contentValue, 'utf8'), hash: sha256(contentValue), lines: contentValue.length ? contentValue.split(/\r?\n/).length : 0 };
}
function searchProjectFiles(root, queryValue, pathValue) {
    const query = typeof queryValue === 'string' ? queryValue.trim() : '';
    if (!query || query.length > 200)
        throw new Error('Search query must contain 1 to 200 characters.');
    const start = typeof pathValue === 'string' && pathValue.trim() ? safePath(root, pathValue) : root;
    if (!statSync(start).isDirectory())
        throw new Error('Search start path must be a directory.');
    const found = [];
    let scanned = 0;
    const walk = (directory, depth) => {
        if (depth > 8 || scanned >= 400 || found.length >= 100)
            return;
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
            if (scanned >= 400 || found.length >= 100)
                break;
            if (entry.isSymbolicLink() || IGNORED_DIRS.has(entry.name.toLowerCase()) || isSensitive(entry.name))
                continue;
            const full = join(directory, entry.name);
            if (entry.isDirectory()) {
                walk(full, depth + 1);
                continue;
            }
            if (!entry.isFile() || !isTextFile(full) || isSensitive(relative(root, full)))
                continue;
            scanned += 1;
            try {
                const info = statSync(full);
                if (info.size > 300_000)
                    continue;
                readFileSync(full, 'utf8').split(/\r?\n/).forEach((line, index) => {
                    if (found.length < 100 && line.toLowerCase().includes(query.toLowerCase()))
                        found.push({ path: relative(root, full).replace(/\\/g, '/'), line: index + 1, preview: line.trim().slice(0, 220) });
                });
            }
            catch { /* Skip unreadable files. */ }
        }
    };
    walk(start, 0);
    return { query, filesScanned: scanned, results: found, truncated: found.length >= 100 || scanned >= 400 };
}
function createFolder(root, pathValue) {
    if (typeof pathValue !== 'string' || !pathValue.trim())
        throw new Error('A relative folder path is required.');
    const normalized = pathValue.replace(/\\/g, '/').replace(/\/+$/, '');
    if (normalized.split('/').some((part) => IGNORED_DIRS.has(part.toLowerCase())) || isSensitive(normalized))
        throw new Error('Internal, dependency, or sensitive folders cannot be created here.');
    const target = safePath(root, normalized, true);
    if (existsSync(target))
        throw new Error('A file or folder already exists at that path.');
    mkdirSync(target, { recursive: true });
    const real = realpathSync(target);
    const rel = relative(root, real);
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel))
        throw new Error('Created folder escaped the project root.');
    return { path: rel.replace(/\\/g, '/'), created: true };
}
function updateProjectContext(db, id, instructions) {
    if (typeof instructions !== 'string' || instructions.length > 30_000)
        throw new Error('Project instructions must be text up to 30,000 characters.');
    projectById(db, id);
    db.prepare('UPDATE workspace_projects SET instructions = ?, updated_at = ? WHERE id = ?').run(instructions, now(), id);
    return { projectId: id, instructions, size: instructions.length };
}
function tokenizeCommandLine(raw) {
    if (!raw.trim() || raw.length > 3000)
        throw new Error('Enter a command line between 1 and 3,000 characters.');
    const tokens = [];
    let current = '';
    let quote = null;
    for (let index = 0; index < raw.length; index += 1) {
        const char = raw[index];
        const next = raw[index + 1];
        // Preserve Windows path separators. Only consume a backslash when it escapes
        // a quote or another backslash inside a quoted argument.
        if (quote && char === '\\' && (next === quote || next === '\\')) {
            current += next;
            index += 1;
            continue;
        }
        if (quote) {
            if (char === quote)
                quote = null;
            else
                current += char;
            continue;
        }
        if (char === '"' || char === "'") {
            quote = char;
            continue;
        }
        if (/\s/.test(char)) {
            if (current) {
                tokens.push(current);
                current = '';
            }
            continue;
        }
        current += char;
    }
    if (quote)
        throw new Error('Unclosed quote in command.');
    if (current)
        tokens.push(current);
    if (!tokens.length)
        throw new Error('Enter a command to run.');
    return tokens;
}
function terminalEnvironment() {
    const allowed = ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PATHEXT', 'INCLUDE', 'LIB', 'LIBPATH', 'VSINSTALLDIR', 'VCINSTALLDIR', 'VCToolsInstallDir', 'VCToolsVersion', 'WindowsSdkDir', 'WindowsSDKVersion', 'UCRTVersion', 'DevEnvDir', 'VisualStudioVersion', 'VSCMD_VER', 'VSCMD_ARG_TGT_ARCH', 'VSCMD_ARG_HOST_ARCH', 'CARGO_HOME', 'RUSTUP_HOME', 'NVM_HOME', 'NVM_SYMLINK'];
    const result = {};
    for (const key of allowed)
        if (process.env[key])
            result[key] = process.env[key];
    result.CI = '1';
    return result;
}
function resolveCommand(command, args) {
    const commandName = basename(command).toLowerCase().replace(/\.exe$/, '').replace(/\.cmd$/, '');
    if (SHELL_LAUNCHERS.has(commandName) || commandName.endsWith('.ps1'))
        throw new Error('Interactive shell launchers are blocked. Run a direct executable with separate arguments instead.');
    if (/\.(bat|cmd|ps1|sh)$/i.test(command))
        throw new Error('Script and shell wrapper files are not executed directly by the managed terminal.');
    if (process.platform === 'win32' && (commandName === 'npm' || commandName === 'npx')) {
        const cliName = commandName === 'npm' ? 'npm-cli.js' : 'npx-cli.js';
        const candidates = [join(dirname(process.execPath), 'node_modules', 'npm', 'bin', cliName)];
        for (const pathEntry of (process.env.PATH ?? '').split(';')) {
            if (pathEntry)
                candidates.push(join(pathEntry, 'node_modules', 'npm', 'bin', cliName));
        }
        const cli = candidates.find((candidate) => existsSync(candidate));
        if (cli)
            return { command: process.execPath, args: [cli, ...args] };
    }
    return { command, args };
}
async function runCommand(db, project, input) {
    const raw = typeof input.commandLine === 'string' ? input.commandLine : '';
    const tokens = tokenizeCommandLine(raw);
    const command = tokens[0];
    const args = tokens.slice(1);
    if (args.length > 80 || args.some((arg) => arg.length > 3000))
        throw new Error('Command contains too many or overly long arguments.');
    const cwd = typeof input.cwd === 'string' && input.cwd.trim() ? safePath(project.root_path, input.cwd) : project.root_path;
    if (!statSync(cwd).isDirectory())
        throw new Error('Terminal working directory must be a folder inside this project.');
    const resolved = resolveCommand(command, args);
    const timeoutMs = typeof input.timeoutMs === 'number' ? Math.max(1000, Math.min(MAX_TERMINAL_TIMEOUT, Math.floor(input.timeoutMs))) : 60_000;
    const started = Date.now();
    const runId = randomUUID();
    const outputChunks = [];
    let outputBytes = 0;
    let truncated = false;
    const result = await new Promise((resolvePromise) => {
        let timedOut = false;
        let spawnError = null;
        const child = spawn(resolved.command, resolved.args, { cwd, env: terminalEnvironment(), shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        const append = (chunk, prefix = '') => {
            const text = `${prefix}${chunk.toString()}`;
            const size = Buffer.byteLength(text, 'utf8');
            if (outputBytes < MAX_COMMAND_OUTPUT) {
                const remaining = MAX_COMMAND_OUTPUT - outputBytes;
                const accepted = Buffer.from(text, 'utf8').subarray(0, remaining).toString('utf8');
                outputChunks.push(accepted);
                outputBytes += Buffer.byteLength(accepted, 'utf8');
            }
            if (outputBytes >= MAX_COMMAND_OUTPUT || size > MAX_COMMAND_OUTPUT) {
                truncated = true;
                child.kill();
            }
        };
        child.stdout.on('data', (chunk) => append(chunk));
        child.stderr.on('data', (chunk) => append(chunk, '[stderr] '));
        child.once('error', (error) => { spawnError = error.message; });
        const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
        child.once('close', (code) => { clearTimeout(timer); resolvePromise({ exitCode: code, timedOut, spawnError }); });
    });
    const durationMs = Date.now() - started;
    const output = outputChunks.join('');
    const status = result.timedOut ? 'timeout' : result.spawnError ? 'error' : result.exitCode === 0 ? 'success' : 'failed';
    db.prepare(`INSERT INTO workspace_terminal_runs(id, project_id, command, args_json, cwd, exit_code, status, output, duration_ms, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(runId, project.id, command, JSON.stringify(args), relative(project.root_path, cwd) || '.', result.exitCode, status, output, durationMs, now());
    return { id: runId, command, args, cwd: relative(project.root_path, cwd) || '.', exitCode: result.exitCode, status, timedOut: result.timedOut, spawnError: result.spawnError, output, truncated, durationMs };
}
export async function handleWorkspaceRequest(method, params, db, _context) {
    const input = record(params);
    switch (method) {
        case 'workspace.projects.list': return listProjects(db);
        case 'workspace.project.add': {
            const root = ensureProjectRoot(input.path);
            const existing = db.prepare('SELECT id FROM workspace_projects WHERE root_path = ?').get(root);
            if (existing)
                throw new Error('This project folder is already registered.');
            const id = randomUUID();
            const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 120) : basename(root) || root;
            db.prepare('INSERT INTO workspace_projects(id, name, root_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, name, root, now(), now());
            const active = db.prepare("SELECT value_json FROM settings WHERE key = 'activeProjectId'").get();
            if (!active || !JSON.parse(active.value_json)) {
                db.prepare("UPDATE settings SET value_json = ?, updated_at = ? WHERE key = 'activeProjectId'").run(JSON.stringify(id), now());
                db.prepare("UPDATE settings SET value_json = ?, updated_at = ? WHERE key = 'workspaceRoot'").run(JSON.stringify(root), now());
                db.prepare('UPDATE workspace_projects SET last_opened_at = ? WHERE id = ?').run(now(), id);
            }
            return { id, name, rootPath: root };
        }
        case 'workspace.project.activate': {
            const id = typeof input.projectId === 'string' ? input.projectId : '';
            const project = projectById(db, id);
            const root = ensureProjectRoot(project.root_path);
            db.prepare("UPDATE settings SET value_json = ?, updated_at = ? WHERE key = 'activeProjectId'").run(JSON.stringify(id), now());
            db.prepare("UPDATE settings SET value_json = ?, updated_at = ? WHERE key = 'workspaceRoot'").run(JSON.stringify(root), now());
            db.prepare('UPDATE workspace_projects SET last_opened_at = ?, updated_at = ? WHERE id = ?').run(now(), now(), id);
            return { id, name: project.name, rootPath: root };
        }
        case 'workspace.project.remove': {
            const id = typeof input.projectId === 'string' ? input.projectId : '';
            const project = projectById(db, id);
            const active = db.prepare("SELECT value_json FROM settings WHERE key = 'activeProjectId'").get();
            const wasActive = active ? JSON.parse(active.value_json) === id : false;
            db.prepare('DELETE FROM workspace_projects WHERE id = ?').run(id);
            if (wasActive) {
                db.prepare("UPDATE settings SET value_json = ?, updated_at = ? WHERE key = 'activeProjectId'").run(JSON.stringify(''), now());
                db.prepare("UPDATE settings SET value_json = ?, updated_at = ? WHERE key = 'workspaceRoot'").run(JSON.stringify(''), now());
            }
            return { removed: id, name: project.name, directoryDeleted: false };
        }
        case 'workspace.project.context.get': {
            const project = activeProject(db);
            return { projectId: project.id, name: project.name, instructions: project.instructions };
        }
        case 'workspace.project.context.update': {
            const id = typeof input.projectId === 'string' ? input.projectId : activeProject(db).id;
            return updateProjectContext(db, id, input.instructions);
        }
        case 'workspace.tree.list': {
            const project = activeProject(db);
            const path = typeof input.path === 'string' ? input.path : '.';
            return { project: { id: project.id, name: project.name, rootPath: project.root_path }, ...listDirectory(project.root_path, path) };
        }
        case 'workspace.file.read': return readFile(activeProject(db).root_path, input.path);
        case 'workspace.search': {
            const project = activeProject(db);
            return searchProjectFiles(project.root_path, input.query, input.path);
        }
        case 'workspace.folder.create': {
            const project = activeProject(db);
            return createFolder(project.root_path, input.path);
        }
        case 'workspace.file.create': {
            const project = activeProject(db);
            return writeFile(project.root_path, input.path, input.content ?? '', undefined, true);
        }
        case 'workspace.file.save': {
            const project = activeProject(db);
            return writeFile(project.root_path, input.path, input.content, input.expectedHash, false);
        }
        case 'workspace.terminal.history': {
            const project = activeProject(db);
            const rows = db.prepare(`SELECT id, command, args_json AS argsJson, cwd, exit_code AS exitCode, status, output, duration_ms AS durationMs, created_at AS createdAt
        FROM workspace_terminal_runs WHERE project_id = ? ORDER BY created_at DESC LIMIT 30`).all(project.id);
            return rows.map((row) => ({ ...row, args: JSON.parse(String(row.argsJson)) }));
        }
        case 'workspace.terminal.run': {
            const project = activeProject(db);
            return await runCommand(db, project, input);
        }
        default: throw new Error(`Workspace method is not registered: ${method}`);
    }
}
export const workspaceTestHelpers = { safePath, listDirectory, readFile, writeFile, tokenizeCommandLine, resolveCommand, searchProjectFiles, createFolder };
