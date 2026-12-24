import { appendFileSync, mkdirSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';

export type RuntimeContext = {
  dataDir: string;
  dbPath: string;
  startedAt: number;
  appVersion: string;
};

type JsonRecord = Record<string, unknown>;

const DEFAULT_SETTINGS = {
  theme: 'dark',
  accentColor: '#a78bfa',
  reduceMotion: false,
  providerBaseUrl: 'https://relayrouter.io/v1',
  defaultModel: '',
  workspaceRoot: '',
  activeProjectId: '',
} as const;

const ALLOWED_SETTINGS = new Set(Object.keys(DEFAULT_SETTINGS));

function nowIso(): string {
  return new Date().toISOString();
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateSetting(key: string, value: unknown): void {
  if (!ALLOWED_SETTINGS.has(key)) {
    throw new Error(`Setting is not supported in this release: ${key}`);
  }

  if (key === 'theme' && !['dark', 'light', 'system'].includes(String(value))) {
    throw new Error('theme must be dark, light, or system');
  }
  if (key === 'accentColor' && (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value))) {
    throw new Error('accentColor must be a six-digit hex color');
  }
  if (key === 'reduceMotion' && typeof value !== 'boolean') {
    throw new Error('reduceMotion must be a boolean');
  }
  if (key === 'providerBaseUrl') {
    if (typeof value !== 'string' || value.length > 500 || value.trim().length === 0) {
      throw new Error('providerBaseUrl must be a non-empty URL string.');
    }
    let parsed: URL;
    try { parsed = new URL(value.trim()); } catch { throw new Error('providerBaseUrl must be a valid URL.'); }
    const localHttp = parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname);
    if (parsed.protocol !== 'https:' && !localHttp) throw new Error('providerBaseUrl must use HTTPS, except localhost.');
    if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error('providerBaseUrl cannot contain credentials, query parameters, or fragments.');
  }
  if (key === 'defaultModel' && (typeof value !== 'string' || value.length > 300)) {
    throw new Error('defaultModel must be a string no longer than 300 characters.');
  }
  if (key === 'workspaceRoot' && (typeof value !== 'string' || value.length > 2000)) {
    throw new Error('workspaceRoot must be a path string no longer than 2,000 characters.');
  }
  if (key === 'activeProjectId' && (typeof value !== 'string' || value.length > 100)) {
    throw new Error('activeProjectId must be a string no longer than 100 characters.');
  }
}

export function openRuntimeDatabase(dataDir: string): { db: DatabaseSync; context: RuntimeContext } {
  mkdirSync(dataDir, { recursive: true });
  const logsDir = join(dataDir, 'logs');
  mkdirSync(logsDir, { recursive: true });

  const dbPath = join(dataDir, 'agent-platform.sqlite3');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS app_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      model_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('system', 'user', 'assistant')),
      content TEXT NOT NULL,
      model_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_conversation_created ON messages(conversation_id, created_at);
    CREATE TABLE IF NOT EXISTS agent_runs (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      mode TEXT NOT NULL,
      model_id TEXT NOT NULL,
      status TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_runs_created ON agent_runs(created_at DESC);
    CREATE TABLE IF NOT EXISTS agent_run_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
      sequence INTEGER NOT NULL,
      event_type TEXT NOT NULL,
      tool_name TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      UNIQUE(run_id, sequence)
    );
    CREATE INDEX IF NOT EXISTS idx_agent_run_events_sequence ON agent_run_events(run_id, sequence);
    CREATE TABLE IF NOT EXISTS mcp_servers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      command TEXT NOT NULL,
      args_json TEXT NOT NULL DEFAULT '[]',
      cwd TEXT,
      env_keys_json TEXT NOT NULL DEFAULT '[]',
      enabled INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'disconnected',
      protocol_version TEXT,
      server_info_json TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_mcp_servers_name ON mcp_servers(name);
    CREATE TABLE IF NOT EXISTS mcp_tools (
      id TEXT PRIMARY KEY,
      server_id TEXT NOT NULL REFERENCES mcp_servers(id) ON DELETE CASCADE,
      function_name TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      title TEXT,
      description TEXT NOT NULL DEFAULT '',
      input_schema_json TEXT NOT NULL DEFAULT '{"type":"object","properties":{}}',
      enabled INTEGER NOT NULL DEFAULT 0,
      approval_required INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL,
      UNIQUE(server_id, name)
    );
    CREATE INDEX IF NOT EXISTS idx_mcp_tools_server ON mcp_tools(server_id, name);
    CREATE TABLE IF NOT EXISTS mcp_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      server_id TEXT,
      event_type TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_mcp_events_created ON mcp_events(id DESC);
    CREATE TABLE IF NOT EXISTS skills (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      compatibility TEXT NOT NULL DEFAULT '',
      license TEXT NOT NULL DEFAULT '',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      allowed_tools TEXT NOT NULL DEFAULT '',
      path TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_ref TEXT NOT NULL,
      checksum TEXT NOT NULL,
      version TEXT NOT NULL DEFAULT 'unversioned',
      enabled INTEGER NOT NULL DEFAULT 1,
      installed_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_skills_enabled_name ON skills(enabled, name COLLATE NOCASE);
    CREATE TABLE IF NOT EXISTS plugins (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      version TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      source_type TEXT NOT NULL,
      source_ref TEXT NOT NULL,
      path TEXT NOT NULL,
      manifest_json TEXT NOT NULL,
      checksum TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0,
      granted_permissions_json TEXT NOT NULL DEFAULT '[]',
      installed_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_plugins_name ON plugins(name COLLATE NOCASE);
    CREATE TABLE IF NOT EXISTS plugin_versions (
      id TEXT PRIMARY KEY,
      plugin_id TEXT NOT NULL,
      version TEXT NOT NULL,
      path TEXT NOT NULL,
      manifest_json TEXT NOT NULL,
      source_ref TEXT NOT NULL,
      checksum TEXT NOT NULL DEFAULT '',
      installed_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_plugin_versions_history ON plugin_versions(plugin_id, installed_at DESC);
    CREATE TABLE IF NOT EXISTS workspace_projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      root_path TEXT NOT NULL UNIQUE,
      instructions TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_opened_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_projects_opened ON workspace_projects(last_opened_at DESC);
    CREATE TABLE IF NOT EXISTS workspace_terminal_runs (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      command TEXT NOT NULL,
      args_json TEXT NOT NULL DEFAULT '[]',
      cwd TEXT NOT NULL,
      exit_code INTEGER,
      status TEXT NOT NULL,
      output TEXT NOT NULL DEFAULT '',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_terminal_created ON workspace_terminal_runs(created_at DESC);
  `);

  const conversationColumns = db.prepare('PRAGMA table_info(conversations)').all() as Array<{ name: string }>;
  if (!conversationColumns.some((column) => column.name === 'mode')) db.exec("ALTER TABLE conversations ADD COLUMN mode TEXT NOT NULL DEFAULT 'ask'");
  if (!conversationColumns.some((column) => column.name === 'context_summary')) db.exec("ALTER TABLE conversations ADD COLUMN context_summary TEXT NOT NULL DEFAULT ''");

  const migration = db.prepare('INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (?, ?)');
  migration.run(1, nowIso());
  migration.run(2, nowIso());
  migration.run(3, nowIso());
  migration.run(4, nowIso());
  migration.run(5, nowIso());
  migration.run(6, nowIso());
  migration.run(7, nowIso());

  const insertDefault = db.prepare('INSERT OR IGNORE INTO settings(key, value_json, updated_at) VALUES (?, ?, ?)');
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    insertDefault.run(key, JSON.stringify(value), nowIso());
  }

  // Preserve the legacy single-workspace setting by registering it as the first project.
  const legacyRootRow = db.prepare("SELECT value_json FROM settings WHERE key = 'workspaceRoot'").get() as { value_json: string } | undefined;
  const legacyRoot = legacyRootRow ? JSON.parse(legacyRootRow.value_json) : '';
  if (typeof legacyRoot === 'string' && legacyRoot.trim()) {
    const existing = db.prepare('SELECT id FROM workspace_projects WHERE root_path = ?').get(legacyRoot) as { id: string } | undefined;
    if (!existing) {
      const projectId = randomUUID();
      db.prepare('INSERT INTO workspace_projects(id, name, root_path, created_at, updated_at, last_opened_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(projectId, legacyRoot.split(/[\\/]/).filter(Boolean).at(-1) ?? 'Workspace', legacyRoot, nowIso(), nowIso(), nowIso());
      const activeId = db.prepare("SELECT value_json FROM settings WHERE key = 'activeProjectId'").get() as { value_json: string } | undefined;
      if (!activeId || JSON.parse(activeId.value_json) === '') {
        db.prepare("UPDATE settings SET value_json = ?, updated_at = ? WHERE key = 'activeProjectId'").run(JSON.stringify(projectId), nowIso());
      }
    }
  }

  const context: RuntimeContext = {
    dataDir,
    dbPath,
    startedAt: Date.now(),
    appVersion: '0.7.0',
  };
  writeRuntimeLog(dataDir, 'info', 'runtime.database.opened', { database: dbPath });
  return { db, context };
}

export function writeRuntimeLog(dataDir: string, level: string, event: string, metadata: JsonRecord = {}): void {
  const logsDir = join(dataDir, 'logs');
  mkdirSync(logsDir, { recursive: true });
  const line = JSON.stringify({ timestamp: nowIso(), level, event, metadata });
  appendFileSync(join(logsDir, 'runtime.log'), `${line}\n`, 'utf8');
}

export function handleRuntimeRequest(
  method: string,
  params: unknown,
  db: DatabaseSync,
  context: RuntimeContext,
): unknown {
  const input = isRecord(params) ? params : {};

  switch (method) {
    case 'runtime.health': {
      const sizeBytes = (() => {
        try { return statSync(context.dbPath).size; } catch { return 0; }
      })();
      return {
        status: 'ready',
        appVersion: context.appVersion,
        nodeVersion: process.version,
        uptimeSeconds: Math.round((Date.now() - context.startedAt) / 1000),
        database: { status: 'connected', path: context.dbPath, sizeBytes },
      };
    }

    case 'system.info':
      return {
        appVersion: context.appVersion,
        nodeVersion: process.version,
        platform: process.platform,
        architecture: process.arch,
        operatingSystem: `${os.type()} ${os.release()}`,
        dataDirectory: context.dataDir,
        databasePath: context.dbPath,
      };

    case 'settings.get': {
      const rows = db.prepare('SELECT key, value_json FROM settings ORDER BY key').all() as Array<{ key: string; value_json: string }>;
      const settings: JsonRecord = {};
      for (const row of rows) settings[row.key] = JSON.parse(row.value_json);
      return settings;
    }

    case 'settings.update': {
      const patch = input.patch;
      if (!isRecord(patch) || Object.keys(patch).length === 0) {
        throw new Error('patch must be a non-empty object');
      }
      const update = db.prepare(`
        INSERT INTO settings(key, value_json, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
      `);
      const entries = Object.entries(patch);
      for (const [key, value] of entries) validateSetting(key, value);
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const [key, value] of entries) update.run(key, JSON.stringify(value), nowIso());
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return handleRuntimeRequest('settings.get', {}, db, context);
    }

    case 'conversations.list': {
      return db.prepare(`SELECT id, title, model_id AS modelId, mode, context_summary AS contextSummary, created_at AS createdAt, updated_at AS updatedAt
        FROM conversations ORDER BY updated_at DESC LIMIT 100`).all();
    }

    case 'conversation.create': {
      const id = typeof input.id === 'string' && input.id.length <= 100 ? input.id : randomUUID();
      const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 80) : 'New conversation';
      const modelId = typeof input.modelId === 'string' ? input.modelId.slice(0, 300) : '';
      const mode = typeof input.mode === 'string' && ['ask', 'plan', 'code', 'agent', 'debug'].includes(input.mode) ? input.mode : 'ask';
      const timestamp = nowIso();
      db.prepare('INSERT INTO conversations(id, title, model_id, mode, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, title, modelId, mode, timestamp, timestamp);
      return { id, title, modelId, mode, createdAt: timestamp, updatedAt: timestamp };
    }

    case 'conversation.mode.update': {
      const conversationId = typeof input.conversationId === 'string' ? input.conversationId : '';
      const mode = typeof input.mode === 'string' ? input.mode : '';
      if (!conversationId || !['ask', 'plan', 'code', 'agent', 'debug'].includes(mode)) throw new Error('A valid conversationId and agent mode are required.');
      const result = db.prepare('UPDATE conversations SET mode = ?, updated_at = ? WHERE id = ?').run(mode, nowIso(), conversationId);
      if (Number(result.changes) === 0) throw new Error('Conversation was not found.');
      return { conversationId, mode };
    }

    case 'context.inspect': {
      const conversationId = typeof input.conversationId === 'string' ? input.conversationId : '';
      if (!conversationId) throw new Error('conversationId is required.');
      const row = db.prepare('SELECT COUNT(*) AS messageCount, COALESCE(SUM(length(content)), 0) AS characterCount FROM messages WHERE conversation_id = ?').get(conversationId) as { messageCount: number; characterCount: number };
      const settings = db.prepare("SELECT value_json FROM settings WHERE key = 'workspaceRoot'").get() as { value_json: string } | undefined;
      const root = settings ? JSON.parse(settings.value_json) : '';
      return { ...row, estimatedTokens: Math.ceil(row.characterCount / 4), workspaceRoot: root || null, maxMessages: 80, maxCharacters: 100000 };
    }

    case 'conversation.messages': {
      const conversationId = typeof input.conversationId === 'string' ? input.conversationId : '';
      if (!conversationId) throw new Error('conversationId is required.');
      return db.prepare(`SELECT id, conversation_id AS conversationId, role, content, model_id AS modelId, created_at AS createdAt
        FROM messages WHERE conversation_id = ? ORDER BY created_at ASC LIMIT 1000`).all(conversationId);
    }

    case 'message.append': {
      const conversationId = typeof input.conversationId === 'string' ? input.conversationId : '';
      const role = typeof input.role === 'string' ? input.role : '';
      const content = typeof input.content === 'string' ? input.content : '';
      const modelId = typeof input.modelId === 'string' ? input.modelId.slice(0, 300) : '';
      if (!conversationId || !['system', 'user', 'assistant'].includes(role)) throw new Error('A valid conversationId and message role are required.');
      if (!content.trim() || content.length > 200_000) throw new Error('Message content must contain 1 to 200,000 characters.');
      const exists = db.prepare('SELECT id, title FROM conversations WHERE id = ?').get(conversationId) as { id: string; title: string } | undefined;
      if (!exists) throw new Error('Conversation was not found.');
      const id = randomUUID();
      const timestamp = nowIso();
      db.prepare('INSERT INTO messages(id, conversation_id, role, content, model_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, conversationId, role, content, modelId, timestamp);
      const nextTitle = exists.title === 'New conversation' && role === 'user'
        ? content.replace(/\s+/g, ' ').trim().slice(0, 58) || 'New conversation' : exists.title;
      db.prepare("UPDATE conversations SET title = ?, model_id = CASE WHEN ? = '' THEN model_id ELSE ? END, updated_at = ? WHERE id = ?")
        .run(nextTitle, modelId, modelId, timestamp, conversationId);
      return { id, conversationId, role, content, modelId, createdAt: timestamp, title: nextTitle };
    }

    case 'events.recent': {
      const requested = Number(input.limit ?? 20);
      const limit = Number.isFinite(requested) ? Math.min(100, Math.max(1, Math.trunc(requested))) : 20;
      return db.prepare('SELECT id, event_type AS type, summary, created_at AS createdAt FROM app_events ORDER BY id DESC LIMIT ?').all(limit);
    }

    case 'app.log': {
      const eventType = typeof input.eventType === 'string' ? input.eventType.slice(0, 80) : 'app.event';
      // Deliberately persist only a short summary, not arbitrary payloads or credentials.
      const summary = typeof input.summary === 'string' ? input.summary.slice(0, 240) : '';
      db.prepare('INSERT INTO app_events(event_type, summary, created_at) VALUES (?, ?, ?)').run(eventType, summary, nowIso());
      // Keep only the newest 1,000 events so the local database cannot grow without bound.
      db.prepare(`DELETE FROM app_events WHERE id < (
        SELECT id FROM app_events ORDER BY id DESC LIMIT 1 OFFSET 999
      )`).run();
      writeRuntimeLog(context.dataDir, 'info', eventType, { summary });
      return { recorded: true };
    }

    default:
      throw new Error(`Unknown runtime method: ${method}`);
  }
}
