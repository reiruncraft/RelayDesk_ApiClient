import { appendFileSync, mkdirSync, statSync } from 'node:fs';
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
  `);

  const migration = db.prepare('INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (?, ?)');
  migration.run(1, nowIso());

  const insertDefault = db.prepare('INSERT OR IGNORE INTO settings(key, value_json, updated_at) VALUES (?, ?, ?)');
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    insertDefault.run(key, JSON.stringify(value), nowIso());
  }

  const context: RuntimeContext = {
    dataDir,
    dbPath,
    startedAt: Date.now(),
    appVersion: '0.1.0',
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
