import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { writeRuntimeLog } from "./core.js";
const MODERN_PROTOCOL = '2026-07-28';
const LEGACY_PROTOCOL = '2025-11-25';
const CLIENT_INFO = { name: 'RelayDesk', version: '0.6.0' };
const MAX_LINE_BYTES = 1_000_000;
const MAX_TOOL_RESULT_CHARS = 40_000;
const MAX_TOOLS_PER_SERVER = 250;
const MAX_SERVER_COUNT = 50;
const MAX_APPROVAL_MS = 120_000;
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function asString(value, max = 1000) {
    return typeof value === 'string' ? value.trim().slice(0, max) : '';
}
function nowIso() { return new Date().toISOString(); }
function parseJsonObject(value, label) {
    if (!isRecord(value))
        throw new Error(`${label} must be an object.`);
    return value;
}
function safeName(value) {
    return value.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36) || 'server';
}
function functionName(serverId, toolName) {
    const prefix = serverId.replace(/[^a-z0-9]/gi, '').slice(0, 10).toLowerCase();
    const tool = toolName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 45);
    return `mcp_${prefix}_${tool}`.slice(0, 64);
}
function redactSecrets(message, secrets) {
    let output = message;
    const values = Object.values(secrets).filter((value) => typeof value === 'string' && value.length >= 3).sort((a, b) => b.length - a.length);
    for (const value of values)
        output = output.split(value).join('[redacted]');
    return output;
}
function safeArgs(value) {
    const output = {};
    if (!isRecord(value))
        return output;
    for (const [key, item] of Object.entries(value).slice(0, 40)) {
        if (/key|token|secret|password|credential|auth/i.test(key))
            output[key] = '[redacted]';
        else if (typeof item === 'string')
            output[key] = item.slice(0, 500);
        else if (typeof item === 'number' || typeof item === 'boolean' || item === null)
            output[key] = item;
        else
            output[key] = Array.isArray(item) ? `[array:${item.length}]` : '[object]';
    }
    return output;
}
class StdioMcpProcess {
    child;
    lines;
    nextId = 1;
    pending = new Map();
    closed = false;
    stderrBytes = 0;
    notificationHandler;
    constructor(config, envValues, notificationHandler, exitHandler) {
        if (!config.command || config.command.length > 500)
            throw new Error('MCP command is required and must be under 500 characters.');
        if (config.args.length > 100 || config.args.some((arg) => arg.length > 4000))
            throw new Error('MCP arguments exceed the configured limits.');
        if (config.cwd && (!isAbsolute(config.cwd) || !existsSync(config.cwd) || !statSync(config.cwd).isDirectory())) {
            throw new Error('MCP working directory must be an existing absolute folder path.');
        }
        const allowedSecrets = new Set(config.envKeys);
        const injected = {};
        for (const [key, value] of Object.entries(envValues)) {
            if (!allowedSecrets.has(key))
                continue;
            if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key))
                throw new Error(`Invalid environment variable name: ${key}`);
            if (typeof value !== 'string' || value.length > 16_384)
                throw new Error(`Invalid secret value for ${key}.`);
            injected[key] = value;
        }
        this.notificationHandler = notificationHandler;
        this.child = spawn(config.command, config.args, {
            cwd: config.cwd ?? undefined,
            env: { ...process.env, ...injected },
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true,
            shell: false,
        });
        this.lines = createInterface({ input: this.child.stdout, crlfDelay: Infinity });
        this.lines.on('line', (line) => this.onLine(line));
        this.child.stderr.on('data', (chunk) => { this.stderrBytes += chunk.length; });
        this.child.once('error', (error) => this.failAll(new Error(`MCP process could not start: ${error.message}`)));
        this.child.once('exit', (code, signal) => {
            const error = new Error(`MCP process exited (code ${String(code)}, signal ${String(signal)}).`);
            const unexpected = !this.closed;
            this.failAll(error);
            if (unexpected)
                exitHandler?.(error);
        });
    }
    onLine(line) {
        if (Buffer.byteLength(line, 'utf8') > MAX_LINE_BYTES) {
            this.failAll(new Error('MCP server sent a message larger than 1 MB.'));
            void this.close();
            return;
        }
        let message;
        try {
            message = JSON.parse(line);
        }
        catch {
            return;
        }
        if (message.id !== undefined) {
            const waiting = this.pending.get(message.id);
            if (!waiting)
                return;
            clearTimeout(waiting.timer);
            this.pending.delete(message.id);
            if (message.error)
                waiting.reject(new Error(`MCP ${message.error.code ?? 'error'}: ${asString(message.error.message, 600) || 'Request failed.'}`));
            else
                waiting.resolve(message.result ?? {});
            return;
        }
        if (typeof message.method === 'string')
            this.notificationHandler(message.method, message.result ?? {});
    }
    failAll(error) {
        if (this.closed)
            return;
        this.closed = true;
        for (const waiting of this.pending.values()) {
            clearTimeout(waiting.timer);
            waiting.reject(error);
        }
        this.pending.clear();
    }
    request(method, params = {}, timeoutMs = 20_000, protocol = 'modern') {
        if (this.closed || !this.child.stdin.writable)
            return Promise.reject(new Error('MCP server process is not running.'));
        const id = this.nextId++;
        const requestParams = protocol === 'modern'
            ? { ...params, _meta: {
                    ...(isRecord(params._meta) ? params._meta : {}),
                    'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL,
                    'io.modelcontextprotocol/clientInfo': CLIENT_INFO,
                    'io.modelcontextprotocol/clientCapabilities': {},
                } }
            : params;
        const message = JSON.stringify({ jsonrpc: '2.0', id, method, params: requestParams });
        if (Buffer.byteLength(message, 'utf8') > MAX_LINE_BYTES)
            return Promise.reject(new Error('MCP request is larger than 1 MB.'));
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`MCP request timed out: ${method}`));
            }, timeoutMs);
            this.pending.set(id, { resolve, reject, timer });
            this.child.stdin.write(`${message}\n`, 'utf8', (error) => {
                if (error) {
                    clearTimeout(timer);
                    this.pending.delete(id);
                    reject(new Error(`Could not write to MCP server: ${error.message}`));
                }
            });
        });
    }
    notify(method, params = {}, protocol = 'modern') {
        if (this.closed || !this.child.stdin.writable)
            return;
        const message = protocol === 'modern'
            ? { jsonrpc: '2.0', method, params: { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN_PROTOCOL, 'io.modelcontextprotocol/clientInfo': CLIENT_INFO, 'io.modelcontextprotocol/clientCapabilities': {} } } }
            : { jsonrpc: '2.0', method, params };
        this.child.stdin.write(`${JSON.stringify(message)}\n`);
    }
    getDiagnostic() {
        return { stderrBytes: this.stderrBytes, pid: this.child.pid ?? null };
    }
    async close() {
        if (this.closed)
            return;
        this.closed = true;
        this.lines.close();
        try {
            this.child.stdin.end();
        }
        catch { /* Process may already be closed. */ }
        await Promise.race([
            new Promise((resolve) => this.child.once('exit', () => resolve())),
            new Promise((resolve) => setTimeout(resolve, 1500)),
        ]);
        if (this.child.exitCode === null && this.child.signalCode === null)
            this.child.kill();
        for (const waiting of this.pending.values()) {
            clearTimeout(waiting.timer);
            waiting.reject(new Error('MCP server disconnected.'));
        }
        this.pending.clear();
    }
}
export class McpManager {
    processes = new Map();
    approvals = new Map();
    event(db, context, serverId, type, summary) {
        db.prepare('INSERT INTO mcp_events(server_id, event_type, summary, created_at) VALUES (?, ?, ?, ?)')
            .run(serverId, type.slice(0, 80), summary.slice(0, 300), nowIso());
        db.prepare(`DELETE FROM mcp_events WHERE id < (SELECT id FROM mcp_events ORDER BY id DESC LIMIT 1 OFFSET 999)`).run();
        writeRuntimeLog(context.dataDir, 'info', `mcp.${type}`, { serverId, summary: summary.slice(0, 160) });
    }
    configFilePath(context) {
        return join(context.dataDir, 'mcp_config.json');
    }
    configDocument(db) {
        const rows = db.prepare(`SELECT name, command, args_json AS argsJson, cwd, env_keys_json AS envKeysJson
      FROM mcp_servers ORDER BY name COLLATE NOCASE`).all();
        const mcpServers = {};
        for (const row of rows) {
            const envKeys = JSON.parse(row.envKeysJson);
            const env = {};
            for (const key of envKeys)
                env[key] = `\u0024{secret:${key}}`;
            mcpServers[row.name] = {
                command: row.command,
                args: JSON.parse(row.argsJson),
                ...(row.cwd ? { cwd: row.cwd } : {}),
                ...(envKeys.length ? { env } : {}),
            };
        }
        return { mcpServers };
    }
    writeConfigFile(db, context) {
        mkdirSync(context.dataDir, { recursive: true });
        const path = this.configFilePath(context);
        const document = this.configDocument(db);
        const content = `${JSON.stringify(document, null, 2)}\n`;
        const temp = `${path}.tmp-${randomUUID()}`;
        writeFileSync(temp, content, { encoding: 'utf8', flag: 'wx' });
        // Rename is atomic on the same volume. Avoid partial JSON if the app exits while saving.
        renameSync(temp, path);
        return { path, serverCount: Object.keys(document.mcpServers).length };
    }
    ensureConfigFile(db, context) {
        const path = this.configFilePath(context);
        if (existsSync(path))
            return { path, created: false };
        this.writeConfigFile(db, context);
        return { path, created: true };
    }
    parseConfigDocument(contentValue) {
        if (typeof contentValue !== 'string' || Buffer.byteLength(contentValue, 'utf8') > 1_000_000)
            throw new Error('MCP config must be text under 1 MB.');
        let parsed;
        try {
            parsed = JSON.parse(contentValue);
        }
        catch {
            throw new Error('MCP configuration is not valid JSON.');
        }
        if (!isRecord(parsed) || !isRecord(parsed.mcpServers))
            throw new Error('MCP config must contain a top-level mcpServers object.');
        if (Object.keys(parsed.mcpServers).length > MAX_SERVER_COUNT)
            throw new Error(`MCP config supports at most ${MAX_SERVER_COUNT} servers.`);
        const result = [];
        const seen = new Set();
        for (const [rawName, rawConfig] of Object.entries(parsed.mcpServers)) {
            const name = rawName.trim();
            if (!name || name.length > 80 || /[\r\n\0]/.test(name))
                throw new Error('MCP server names must contain 1–80 printable characters.');
            const normalized = name.toLocaleLowerCase();
            if (seen.has(normalized))
                throw new Error(`Duplicate MCP server name: ${name}`);
            seen.add(normalized);
            if (!isRecord(rawConfig))
                throw new Error(`Configuration for ${name} must be an object.`);
            const command = asString(rawConfig.command, 500);
            if (!command)
                throw new Error(`Configuration for ${name} needs a command.`);
            const args = rawConfig.args === undefined ? [] : rawConfig.args;
            if (!Array.isArray(args) || args.length > 100 || args.some((item) => typeof item !== 'string' || item.length > 4000))
                throw new Error(`Arguments for ${name} must be an array of up to 100 strings.`);
            const cwd = rawConfig.cwd === undefined ? '' : asString(rawConfig.cwd, 2000);
            if (cwd && (!isAbsolute(cwd) || !existsSync(cwd) || !statSync(cwd).isDirectory()))
                throw new Error(`Working directory for ${name} must be an existing absolute folder.`);
            const env = rawConfig.env === undefined ? {} : rawConfig.env;
            if (!isRecord(env))
                throw new Error(`Environment for ${name} must be an object.`);
            const envKeys = [];
            for (const [key, value] of Object.entries(env)) {
                if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key))
                    throw new Error(`Invalid environment variable name in ${name}: ${key}`);
                if (typeof value !== 'string')
                    throw new Error(`Environment placeholder for ${name}.${key} must be a string.`);
                if (value !== '' && value !== `\u0024{secret:${key}}`) {
                    throw new Error(`Do not put secret values in mcp_config.json. Use "\u0024{secret:${key}}" and save the value in the server's Credential Manager section.`);
                }
                envKeys.push(key);
            }
            if (envKeys.length > 40)
                throw new Error(`Server ${name} defines more than 40 environment variables.`);
            result.push({ name, command, args: args, cwd, envKeys });
        }
        return result;
    }
    configStats(db, entries) {
        const existing = db.prepare('SELECT name FROM mcp_servers').all();
        const incoming = new Set(entries.map((item) => item.name.toLocaleLowerCase()));
        const existingNames = new Set(existing.map((item) => item.name.toLocaleLowerCase()));
        return {
            added: entries.filter((item) => !existingNames.has(item.name.toLocaleLowerCase())).length,
            updated: entries.filter((item) => existingNames.has(item.name.toLocaleLowerCase())).length,
            removed: existing.filter((item) => !incoming.has(item.name.toLocaleLowerCase())).map((item) => item.name),
        };
    }
    async saveConfigFile(db, context, input) {
        const content = typeof input.content === 'string' ? input.content : '';
        const entries = this.parseConfigDocument(content);
        const stats = this.configStats(db, entries);
        if (stats.removed.length && input.confirmRemoveMissing !== true) {
            return { needsConfirmation: true, ...stats, path: this.configFilePath(context) };
        }
        const oldByName = new Map(db.prepare('SELECT id, name, env_keys_json AS envKeysJson FROM mcp_servers').all().map((row) => [row.name.toLocaleLowerCase(), row]));
        const newNames = new Set(entries.map((entry) => entry.name.toLocaleLowerCase()));
        const removedSecrets = [];
        let added = 0;
        let updated = 0;
        for (const entry of entries) {
            const old = oldByName.get(entry.name.toLocaleLowerCase());
            if (old) {
                const oldKeys = JSON.parse(old.envKeysJson);
                for (const key of oldKeys)
                    if (!entry.envKeys.includes(key))
                        removedSecrets.push({ serverId: old.id, key });
                await this.updateServer(db, context, { serverId: old.id, name: entry.name, command: entry.command, args: entry.args, cwd: entry.cwd, envKeys: entry.envKeys });
                updated += 1;
            }
            else {
                this.createServer(db, context, { name: entry.name, command: entry.command, args: entry.args, cwd: entry.cwd, envKeys: entry.envKeys });
                added += 1;
            }
        }
        for (const [key, old] of oldByName) {
            if (newNames.has(key))
                continue;
            const envKeys = JSON.parse(old.envKeysJson);
            for (const envKey of envKeys)
                removedSecrets.push({ serverId: old.id, key: envKey });
            await this.deleteServer(db, context, old.id);
        }
        const written = this.writeConfigFile(db, context);
        this.event(db, context, null, 'config.saved', `Saved MCP config with ${added} added, ${updated} updated, and ${stats.removed.length} removed server(s).`);
        return { saved: true, added, updated, removed: stats.removed, removedSecrets, ...written };
    }
    getConfig(db, serverId) {
        const row = db.prepare(`SELECT id, name, command, args_json AS argsJson, cwd, env_keys_json AS envKeysJson, enabled FROM mcp_servers WHERE id = ?`).get(serverId);
        if (!row)
            throw new Error('MCP server was not found.');
        return { id: row.id, name: row.name, command: row.command, args: JSON.parse(row.argsJson), cwd: row.cwd, envKeys: JSON.parse(row.envKeysJson), enabled: row.enabled };
    }
    listServers(db) {
        return db.prepare(`SELECT id, name, command, args_json AS argsJson, cwd, env_keys_json AS envKeysJson,
      enabled, status, protocol_version AS protocolVersion, server_info_json AS serverInfoJson,
      last_error AS lastError, created_at AS createdAt, updated_at AS updatedAt FROM mcp_servers ORDER BY name COLLATE NOCASE`).all()
            .map((row) => {
            const item = row;
            return { ...item, enabled: Boolean(item.enabled), args: JSON.parse(String(item.argsJson)), envKeys: JSON.parse(String(item.envKeysJson)), serverInfo: item.serverInfoJson ? JSON.parse(String(item.serverInfoJson)) : null, argsJson: undefined, envKeysJson: undefined, serverInfoJson: undefined };
        });
    }
    listTools(db, serverId) {
        const rows = serverId
            ? db.prepare(`SELECT t.id, t.server_id AS serverId, s.name AS serverName, t.function_name AS functionName, t.name,
          t.title, t.description, t.input_schema_json AS inputSchemaJson, t.enabled, t.approval_required AS approvalRequired
          FROM mcp_tools t JOIN mcp_servers s ON s.id = t.server_id WHERE t.server_id = ? ORDER BY t.name COLLATE NOCASE`).all(serverId)
            : db.prepare(`SELECT t.id, t.server_id AS serverId, s.name AS serverName, t.function_name AS functionName, t.name,
          t.title, t.description, t.input_schema_json AS inputSchemaJson, t.enabled, t.approval_required AS approvalRequired
          FROM mcp_tools t JOIN mcp_servers s ON s.id = t.server_id ORDER BY s.name COLLATE NOCASE, t.name COLLATE NOCASE`).all();
        return rows.map((row) => ({ ...row, inputSchema: JSON.parse(String(row.inputSchemaJson)), inputSchemaJson: undefined, enabled: Boolean(row.enabled), approvalRequired: Boolean(row.approvalRequired) }));
    }
    createServer(db, context, input) {
        const name = asString(input.name, 80);
        const command = asString(input.command, 500);
        if (!name)
            throw new Error('Server name is required.');
        if (!command)
            throw new Error('Command is required.');
        const args = Array.isArray(input.args) ? input.args : [];
        if (args.length > 100 || args.some((item) => typeof item !== 'string' || item.length > 4000))
            throw new Error('Arguments must be an array of up to 100 strings, each under 4,000 characters.');
        const cwdValue = asString(input.cwd, 2000);
        let cwd = null;
        if (cwdValue) {
            if (!isAbsolute(cwdValue) || !existsSync(cwdValue) || !statSync(cwdValue).isDirectory())
                throw new Error('Working directory must be an existing absolute folder.');
            cwd = realpathSync(cwdValue);
        }
        const envKeys = Array.isArray(input.envKeys) ? [...new Set(input.envKeys.filter((key) => typeof key === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key)))] : [];
        if (envKeys.length > 40)
            throw new Error('A server can define at most 40 environment secrets.');
        const count = db.prepare('SELECT COUNT(*) AS count FROM mcp_servers').get();
        if (count.count >= MAX_SERVER_COUNT)
            throw new Error(`A maximum of ${MAX_SERVER_COUNT} MCP servers is supported.`);
        const id = randomUUID();
        const timestamp = nowIso();
        db.prepare(`INSERT INTO mcp_servers(id, name, command, args_json, cwd, env_keys_json, enabled, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, 'disconnected', ?, ?)`).run(id, name, command, JSON.stringify(args), cwd, JSON.stringify(envKeys), timestamp, timestamp);
        this.event(db, context, id, 'server.created', `Added MCP server ${name}.`);
        return { id, name, command, args, cwd, envKeys, enabled: true, status: 'disconnected' };
    }
    async updateServer(db, context, input) {
        const id = asString(input.serverId, 100);
        const current = this.getConfig(db, id);
        const name = input.name === undefined ? current.name : asString(input.name, 80);
        const command = input.command === undefined ? current.command : asString(input.command, 500);
        const args = input.args === undefined ? current.args : input.args;
        const cwdValue = input.cwd === undefined ? current.cwd ?? '' : asString(input.cwd, 2000);
        if (!name || !command || !Array.isArray(args) || args.length > 100 || args.some((item) => typeof item !== 'string' || item.length > 4000))
            throw new Error('Invalid MCP server configuration.');
        let cwd = null;
        if (cwdValue) {
            if (!isAbsolute(cwdValue) || !existsSync(cwdValue) || !statSync(cwdValue).isDirectory())
                throw new Error('Working directory must be an existing absolute folder.');
            cwd = realpathSync(cwdValue);
        }
        await this.disconnect(id, db, context);
        const envKeys = input.envKeys === undefined ? current.envKeys : Array.isArray(input.envKeys) ? [...new Set(input.envKeys.filter((key) => typeof key === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key)))] : current.envKeys;
        db.prepare('UPDATE mcp_servers SET name = ?, command = ?, args_json = ?, cwd = ?, env_keys_json = ?, status = ?, last_error = NULL, updated_at = ? WHERE id = ?')
            .run(name, command, JSON.stringify(args), cwd, JSON.stringify(envKeys), 'disconnected', nowIso(), id);
        this.event(db, context, id, 'server.updated', `Updated MCP server ${name}.`);
        return { ...this.getConfig(db, id), status: 'disconnected' };
    }
    async deleteServer(db, context, serverId) {
        const config = this.getConfig(db, serverId);
        await this.disconnect(serverId, db, context);
        db.prepare('DELETE FROM mcp_servers WHERE id = ?').run(serverId);
        this.event(db, context, serverId, 'server.deleted', `Removed MCP server ${config.name}.`);
        return { deleted: true, envKeys: config.envKeys };
    }
    async connect(db, context, serverId, envValues = {}) {
        const config = this.getConfig(db, serverId);
        if (!config.enabled)
            throw new Error('This MCP server is disabled. Enable it before connecting.');
        await this.disconnect(serverId, db, context, false);
        db.prepare("UPDATE mcp_servers SET status = 'connecting', last_error = NULL, updated_at = ? WHERE id = ?").run(nowIso(), serverId);
        let connection;
        const createConnection = () => new StdioMcpProcess(config, envValues, (method) => {
            if (method === 'notifications/tools/list_changed') {
                this.event(db, context, serverId, 'tools.changed', `MCP server ${config.name} reported that its tools changed.`);
                void this.refreshTools(db, context, serverId).catch(() => undefined);
            }
        }, (error) => {
            if (this.processes.get(serverId) !== connection)
                return;
            this.processes.delete(serverId);
            const message = redactSecrets(error.message, envValues).slice(0, 500);
            db.prepare("UPDATE mcp_servers SET status = 'error', last_error = ?, updated_at = ? WHERE id = ?").run(message, nowIso(), serverId);
            this.event(db, context, serverId, 'server.exited', `MCP server ${config.name} exited unexpectedly: ${message.slice(0, 180)}`);
        });
        connection = createConnection();
        try {
            let protocol = 'modern';
            let serverInfo = null;
            let instructions = '';
            try {
                const discovery = await connection.request('server/discover', {}, 3500, 'modern');
                if (!isRecord(discovery) || !Array.isArray(discovery.supportedVersions))
                    throw new Error('MCP server returned an invalid discovery response.');
                const supported = discovery.supportedVersions.filter((item) => typeof item === 'string');
                if (supported.includes(MODERN_PROTOCOL)) {
                    protocol = 'modern';
                }
                else if (supported.includes(LEGACY_PROTOCOL)) {
                    await connection.close();
                    connection = createConnection();
                    protocol = 'legacy';
                    const initialized = await connection.request('initialize', {
                        protocolVersion: LEGACY_PROTOCOL,
                        capabilities: {},
                        clientInfo: CLIENT_INFO,
                    }, 15_000, 'legacy');
                    if (!isRecord(initialized))
                        throw new Error('MCP initialize returned an invalid response.');
                    connection.notify('notifications/initialized', {}, 'legacy');
                    serverInfo = initialized.serverInfo ?? null;
                    instructions = typeof initialized.instructions === 'string' ? initialized.instructions.slice(0, 2000) : '';
                }
                else {
                    throw new Error(`MCP server does not support ${MODERN_PROTOCOL} or ${LEGACY_PROTOCOL}.`);
                }
                if (protocol === 'modern') {
                    const meta = isRecord(discovery) && isRecord(discovery._meta) ? discovery._meta : {};
                    serverInfo = meta['io.modelcontextprotocol/serverInfo'] ?? null;
                    instructions = typeof discovery.instructions === 'string' ? discovery.instructions.slice(0, 2000) : '';
                }
            }
            catch (error) {
                // Older MCP servers do not implement server/discover. Restart cleanly before legacy initialize.
                if (protocol !== 'modern')
                    throw error;
                await connection.close();
                connection = createConnection();
                protocol = 'legacy';
                const initialized = await connection.request('initialize', {
                    protocolVersion: LEGACY_PROTOCOL,
                    capabilities: {},
                    clientInfo: CLIENT_INFO,
                }, 15_000, 'legacy');
                if (!isRecord(initialized))
                    throw new Error('MCP initialize returned an invalid response.');
                connection.notify('notifications/initialized', {}, 'legacy');
                serverInfo = initialized.serverInfo ?? null;
                instructions = typeof initialized.instructions === 'string' ? initialized.instructions.slice(0, 2000) : '';
            }
            const tools = await this.fetchTools(connection, protocol);
            this.processes.set(serverId, connection);
            db.prepare(`UPDATE mcp_servers SET status = 'connected', protocol_version = ?, server_info_json = ?, last_error = NULL, updated_at = ? WHERE id = ?`)
                .run(protocol === 'modern' ? MODERN_PROTOCOL : LEGACY_PROTOCOL, JSON.stringify(serverInfo), nowIso(), serverId);
            this.storeTools(db, serverId, tools);
            this.event(db, context, serverId, 'server.connected', `Connected ${config.name}; discovered ${tools.length} tools (${protocol}).`);
            return { serverId, status: 'connected', protocolVersion: protocol === 'modern' ? MODERN_PROTOCOL : LEGACY_PROTOCOL, serverInfo, instructions, toolsCount: tools.length, tools };
        }
        catch (error) {
            await connection.close();
            const message = redactSecrets(error instanceof Error ? error.message : String(error), envValues);
            db.prepare("UPDATE mcp_servers SET status = 'error', last_error = ?, updated_at = ? WHERE id = ?").run(message.slice(0, 500), nowIso(), serverId);
            this.event(db, context, serverId, 'server.failed', `Could not connect ${config.name}: ${message.slice(0, 220)}`);
            throw error;
        }
    }
    async fetchTools(connection, protocol) {
        const tools = [];
        let cursor;
        for (let page = 0; page < 20; page += 1) {
            const params = cursor ? { cursor } : {};
            const result = await connection.request('tools/list', params, 20_000, protocol);
            if (!isRecord(result) || !Array.isArray(result.tools))
                throw new Error('MCP tools/list returned an invalid response.');
            for (const item of result.tools) {
                if (isRecord(item) && typeof item.name === 'string')
                    tools.push(item);
                if (tools.length >= MAX_TOOLS_PER_SERVER)
                    return tools.slice(0, MAX_TOOLS_PER_SERVER);
            }
            cursor = typeof result.nextCursor === 'string' ? result.nextCursor : undefined;
            if (!cursor)
                return tools;
        }
        throw new Error('MCP tools/list exceeded the pagination limit.');
    }
    storeTools(db, serverId, tools) {
        const incoming = new Set();
        const upsert = db.prepare(`INSERT INTO mcp_tools(id, server_id, function_name, name, title, description, input_schema_json, enabled, approval_required, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ?)
      ON CONFLICT(server_id, name) DO UPDATE SET function_name = excluded.function_name, title = excluded.title, description = excluded.description,
      input_schema_json = excluded.input_schema_json, updated_at = excluded.updated_at`);
        for (const item of tools) {
            const name = asString(item.name, 120);
            if (!name || !/^[A-Za-z0-9_.:-]+$/.test(name))
                continue;
            const schema = isRecord(item.inputSchema) ? item.inputSchema : { type: 'object', properties: {}, additionalProperties: true };
            const id = `${serverId}:${name}`;
            incoming.add(name);
            upsert.run(id, serverId, functionName(serverId, name), name, asString(item.title, 120) || null, asString(item.description, 1200), JSON.stringify(schema).slice(0, 50_000), nowIso());
        }
        const existing = db.prepare('SELECT name FROM mcp_tools WHERE server_id = ?').all(serverId);
        const remove = db.prepare('DELETE FROM mcp_tools WHERE server_id = ? AND name = ?');
        for (const row of existing)
            if (!incoming.has(row.name))
                remove.run(serverId, row.name);
    }
    async refreshTools(db, context, serverId) {
        const connection = this.processes.get(serverId);
        if (!connection)
            throw new Error('MCP server is not connected.');
        const server = db.prepare('SELECT protocol_version AS protocolVersion FROM mcp_servers WHERE id = ?').get(serverId);
        const protocol = server?.protocolVersion === MODERN_PROTOCOL ? 'modern' : 'legacy';
        const tools = await this.fetchTools(connection, protocol);
        this.storeTools(db, serverId, tools);
        this.event(db, context, serverId, 'tools.refreshed', `Refreshed ${tools.length} tools.`);
        return { serverId, toolsCount: tools.length, tools: this.listTools(db, serverId) };
    }
    async disconnect(serverId, db, context, record = true) {
        const connection = this.processes.get(serverId);
        if (connection) {
            this.processes.delete(serverId);
            await connection.close();
        }
        const exists = db.prepare('SELECT id, name FROM mcp_servers WHERE id = ?').get(serverId);
        if (exists) {
            db.prepare("UPDATE mcp_servers SET status = 'disconnected', updated_at = ? WHERE id = ?").run(nowIso(), serverId);
            if (record && connection)
                this.event(db, context, serverId, 'server.disconnected', `Disconnected ${exists.name}.`);
        }
        return { serverId, status: 'disconnected' };
    }
    async setEnabled(db, context, serverId, enabled) {
        this.getConfig(db, serverId);
        if (!enabled)
            await this.disconnect(serverId, db, context);
        db.prepare('UPDATE mcp_servers SET enabled = ?, updated_at = ? WHERE id = ?').run(enabled ? 1 : 0, nowIso(), serverId);
        this.event(db, context, serverId, 'server.toggled', `MCP server ${enabled ? 'enabled' : 'disabled'}.`);
        return { serverId, enabled };
    }
    setToolPermission(db, context, input) {
        const serverId = asString(input.serverId, 100);
        const toolName = asString(input.toolName, 120);
        const row = db.prepare('SELECT id FROM mcp_tools WHERE server_id = ? AND name = ?').get(serverId, toolName);
        if (!row)
            throw new Error('MCP tool was not found. Refresh the server tool list.');
        if (typeof input.enabled !== 'boolean' && typeof input.approvalRequired !== 'boolean')
            throw new Error('Provide enabled and/or approvalRequired.');
        const current = db.prepare('SELECT enabled, approval_required AS approvalRequired FROM mcp_tools WHERE server_id = ? AND name = ?').get(serverId, toolName);
        const enabled = typeof input.enabled === 'boolean' ? input.enabled : Boolean(current.enabled);
        const approvalRequired = typeof input.approvalRequired === 'boolean' ? input.approvalRequired : Boolean(current.approvalRequired);
        db.prepare('UPDATE mcp_tools SET enabled = ?, approval_required = ?, updated_at = ? WHERE server_id = ? AND name = ?')
            .run(enabled ? 1 : 0, approvalRequired ? 1 : 0, nowIso(), serverId, toolName);
        this.event(db, context, serverId, 'tool.permission.changed', `Updated permission for ${toolName}: ${enabled ? 'available to agent' : 'disabled'}, ${approvalRequired ? 'approval required' : 'auto-approved'}.`);
        return { serverId, toolName, enabled, approvalRequired };
    }
    async callTool(db, context, serverId, toolName, args) {
        const connection = this.processes.get(serverId);
        if (!connection)
            throw new Error('MCP server is not connected. Reconnect it and try again.');
        const protocolRow = db.prepare('SELECT protocol_version AS protocolVersion, name FROM mcp_servers WHERE id = ?').get(serverId);
        if (!protocolRow)
            throw new Error('MCP server was removed.');
        const protocol = protocolRow.protocolVersion === MODERN_PROTOCOL ? 'modern' : 'legacy';
        const result = await connection.request('tools/call', { name: toolName, arguments: args }, 60_000, protocol);
        this.event(db, context, serverId, 'tool.called', `Called ${protocolRow.name}.${toolName}.`);
        return result;
    }
    async manualToolCall(db, context, input) {
        const serverId = asString(input.serverId, 100);
        const toolName = asString(input.toolName, 120);
        if (input.confirmed !== true)
            throw new Error('Confirm the tool call in the UI before executing it.');
        const row = db.prepare('SELECT enabled FROM mcp_tools WHERE server_id = ? AND name = ?').get(serverId, toolName);
        if (!row)
            throw new Error('MCP tool was not found.');
        if (!row.enabled)
            throw new Error('This MCP tool is disabled. Enable it in the MCP manager before running it manually.');
        const args = parseJsonObject(input.arguments ?? {}, 'Tool arguments');
        return this.callTool(db, context, serverId, toolName, args);
    }
    getAgentTools(db) {
        const rows = db.prepare(`SELECT t.server_id AS serverId, s.name AS serverName, s.status,
        t.function_name AS functionName, t.name, t.description, t.input_schema_json AS inputSchemaJson
      FROM mcp_tools t JOIN mcp_servers s ON s.id = t.server_id
      WHERE t.enabled = 1 AND s.enabled = 1 AND s.status = 'connected'
      ORDER BY s.name COLLATE NOCASE, t.name COLLATE NOCASE LIMIT 40`).all();
        return rows.map((row) => {
            const parameters = JSON.parse(String(row.inputSchemaJson));
            return { type: 'function', function: {
                    name: String(row.functionName),
                    description: `[MCP server: ${String(row.serverName)}] ${String(row.description || row.name)}`.slice(0, 1500),
                    parameters: isRecord(parameters) ? parameters : { type: 'object', properties: {} },
                } };
        });
    }
    async callAgentTool(db, context, functionToolName, args, runId, signal, emit) {
        const row = db.prepare(`SELECT t.server_id AS serverId, t.name AS toolName, t.approval_required AS approvalRequired,
        s.name AS serverName, s.status, t.enabled
      FROM mcp_tools t JOIN mcp_servers s ON s.id = t.server_id WHERE t.function_name = ?`).get(functionToolName);
        if (!row || !row.enabled || row.status !== 'connected')
            throw new Error('This MCP tool is no longer enabled or its server is disconnected. Refresh MCP tools and retry.');
        if (Boolean(row.approvalRequired)) {
            const approvalId = randomUUID();
            emit({ type: 'mcp.approval.requested', approvalId, runId, serverId: row.serverId, serverName: row.serverName, toolName: row.toolName, arguments: safeArgs(args) });
            this.event(db, context, String(row.serverId), 'approval.requested', `Approval requested for ${String(row.serverName)}.${String(row.toolName)}.`);
            const approved = await this.waitForApproval(approvalId, signal);
            if (!approved) {
                this.event(db, context, String(row.serverId), 'approval.denied', `User denied ${String(row.serverName)}.${String(row.toolName)}.`);
                return { error: 'The user denied this MCP tool call. Do not retry unless the user explicitly asks.' };
            }
            this.event(db, context, String(row.serverId), 'approval.granted', `User approved ${String(row.serverName)}.${String(row.toolName)} once.`);
        }
        if (signal.aborted)
            throw signal.reason ?? new Error('Agent stopped.');
        const result = await this.callTool(db, context, String(row.serverId), String(row.toolName), args);
        const serialized = JSON.stringify(result);
        return serialized.length > MAX_TOOL_RESULT_CHARS ? { content: serialized.slice(0, MAX_TOOL_RESULT_CHARS), truncated: true } : result;
    }
    waitForApproval(approvalId, signal) {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.approvals.delete(approvalId);
                resolve(false);
            }, MAX_APPROVAL_MS);
            const abort = () => {
                clearTimeout(timer);
                this.approvals.delete(approvalId);
                reject(signal.reason ?? new Error('Agent stopped while waiting for approval.'));
            };
            signal.addEventListener('abort', abort, { once: true });
            this.approvals.set(approvalId, { resolve: (approved) => {
                    clearTimeout(timer);
                    signal.removeEventListener('abort', abort);
                    this.approvals.delete(approvalId);
                    resolve(approved);
                }, timer, abort });
        });
    }
    resolveApproval(approvalId, approved) {
        const approval = this.approvals.get(approvalId);
        if (!approval)
            return { resolved: false, reason: 'Approval has expired or is no longer pending.' };
        approval.resolve(approved);
        return { resolved: true, approved };
    }
    async previewClaudeConfig(pathValue) {
        const path = asString(pathValue, 2000) || (process.env.APPDATA ? `${process.env.APPDATA}\\Claude\\claude_desktop_config.json` : '');
        if (!path || !isAbsolute(path))
            throw new Error('Claude Desktop configuration path is not available. Enter the full path to claude_desktop_config.json.');
        if (!existsSync(path) || !statSync(path).isFile())
            throw new Error(`Claude Desktop configuration file was not found: ${path}`);
        const raw = readFileSync(path, 'utf8');
        if (raw.length > 1_000_000)
            throw new Error('Claude Desktop configuration file exceeds 1 MB.');
        let parsed;
        try {
            parsed = JSON.parse(raw);
        }
        catch {
            throw new Error('Claude Desktop configuration is not valid JSON.');
        }
        if (!isRecord(parsed) || !isRecord(parsed.mcpServers))
            throw new Error('Configuration must contain an mcpServers object.');
        const servers = Object.entries(parsed.mcpServers).flatMap(([name, value]) => {
            if (!isRecord(value) || typeof value.command !== 'string')
                return [];
            const args = Array.isArray(value.args) ? value.args.filter((item) => typeof item === 'string').slice(0, 100) : [];
            const env = isRecord(value.env) ? value.env : {};
            const envKeys = Object.keys(env).filter((key) => /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key)).slice(0, 40);
            const cwd = typeof value.cwd === 'string' && isAbsolute(value.cwd) && existsSync(value.cwd) && statSync(value.cwd).isDirectory() ? value.cwd : '';
            return [{ name: name.slice(0, 80), command: value.command.slice(0, 500), args, cwd, envKeys, needsSecretSetup: envKeys.length > 0 }];
        });
        return { path, fileName: basename(path), totalEntries: Object.keys(parsed.mcpServers).length, importableCount: servers.length, servers, secretsExcluded: true };
    }
    async applyClaudeConfig(db, context, input) {
        const servers = Array.isArray(input.servers) ? input.servers : [];
        if (servers.length === 0 || servers.length > MAX_SERVER_COUNT)
            throw new Error('Select between 1 and 50 servers to import.');
        const added = [];
        for (const item of servers) {
            if (!isRecord(item))
                continue;
            added.push(this.createServer(db, context, item));
        }
        return { imported: added.length, servers: added, secretsExcluded: true };
    }
    async shutdown(db, context) {
        const ids = [...this.processes.keys()];
        for (const serverId of ids) {
            try {
                await this.disconnect(serverId, db, context, false);
            }
            catch { /* Continue shutting down other MCP processes. */ }
        }
        for (const [approvalId, approval] of this.approvals) {
            clearTimeout(approval.timer);
            approval.resolve(false);
            this.approvals.delete(approvalId);
        }
    }
    async handleRequest(method, params, db, context) {
        const input = isRecord(params) ? params : {};
        switch (method) {
            case 'mcp.servers.list': return this.listServers(db);
            case 'mcp.tools.list': return this.listTools(db, typeof input.serverId === 'string' ? input.serverId : undefined);
            case 'mcp.events.list': {
                const requested = Number(input.limit ?? 50);
                const limit = Number.isFinite(requested) ? Math.min(200, Math.max(1, Math.trunc(requested))) : 50;
                return db.prepare(`SELECT id, server_id AS serverId, event_type AS type, summary, created_at AS createdAt FROM mcp_events ORDER BY id DESC LIMIT ?`).all(limit);
            }
            case 'mcp.server.create': {
                const result = this.createServer(db, context, input);
                this.writeConfigFile(db, context);
                return result;
            }
            case 'mcp.server.update': {
                const result = await this.updateServer(db, context, input);
                this.writeConfigFile(db, context);
                return result;
            }
            case 'mcp.server.delete': {
                const result = await this.deleteServer(db, context, asString(input.serverId, 100));
                this.writeConfigFile(db, context);
                return result;
            }
            case 'mcp.server.connect': return this.connect(db, context, asString(input.serverId, 100), isRecord(input.envValues) ? input.envValues : {});
            case 'mcp.server.disconnect': return this.disconnect(asString(input.serverId, 100), db, context);
            case 'mcp.server.enable': return this.setEnabled(db, context, asString(input.serverId, 100), input.enabled === true);
            case 'mcp.server.refresh': return this.refreshTools(db, context, asString(input.serverId, 100));
            case 'mcp.server.env_keys': return this.getConfig(db, asString(input.serverId, 100)).envKeys;
            case 'mcp.tool.permission': return this.setToolPermission(db, context, input);
            case 'mcp.tool.call': return this.manualToolCall(db, context, input);
            case 'mcp.approval.resolve': return this.resolveApproval(asString(input.approvalId, 100), input.approved === true);
            case 'mcp.claude.preview': return this.previewClaudeConfig(asString(input.path, 2000));
            case 'mcp.claude.apply': {
                const result = await this.applyClaudeConfig(db, context, input);
                this.writeConfigFile(db, context);
                return result;
            }
            case 'mcp.config.get': {
                const state = this.ensureConfigFile(db, context);
                const content = readFileSync(state.path, 'utf8');
                let serverCount = 0;
                try {
                    const parsed = JSON.parse(content);
                    if (isRecord(parsed.mcpServers))
                        serverCount = Object.keys(parsed.mcpServers).length;
                }
                catch { /* Return malformed source so the user can repair it in the editor. */ }
                return { ...state, content, serverCount };
            }
            case 'mcp.config.validate': {
                const entries = this.parseConfigDocument(asString(input.content, 1_000_000));
                return { valid: true, ...this.configStats(db, entries), serverCount: entries.length };
            }
            case 'mcp.config.save': return this.saveConfigFile(db, context, input);
            default: throw new Error(`Unknown MCP method: ${method}`);
        }
    }
}
