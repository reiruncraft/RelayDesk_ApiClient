import { createInterface } from 'node:readline';
import { openRuntimeDatabase, handleRuntimeRequest, writeRuntimeLog } from './core.ts';
import { handleProviderRequest } from './provider.ts';
import { handleAgentRequest } from './agent.ts';
import { McpManager } from './mcp.ts';
import { handleSkillsRequest } from './skills.ts';
import { handlePluginsRequest } from './plugins.ts';
import { handleWorkspaceRequest } from './workspace.ts';
import type { RuntimeContext } from './core.ts';
import type { DatabaseSync } from 'node:sqlite';

function readArgument(name: string, fallback: string): string {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const dataDir = readArgument('--data-dir', process.env.AGENT_PLATFORM_DATA_DIR ?? './.local-data');
let db: DatabaseSync | undefined;
let context: RuntimeContext | undefined;
let mcpManager: McpManager | undefined;

try {
  const opened = openRuntimeDatabase(dataDir);
  db = opened.db;
  context = opened.context;
  mcpManager = new McpManager();
  mcpManager.ensureConfigFile(db, context);
} catch (error) {
  process.stderr.write(`Runtime database initialization failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
let shuttingDown = false;

function respond(payload: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

input.on('line', (line) => {
  void dispatchLine(line);
});

async function dispatchLine(line: string): Promise<void> {
  let requestId: unknown = null;
  let requestMethod: unknown = null;
  try {
    const request = JSON.parse(line) as { id?: unknown; method?: unknown; params?: unknown };
    requestId = request.id ?? null;
    if (typeof request.method !== 'string') throw new Error('Request method must be a string');
    requestMethod = request.method;
    let result: unknown;
    if (request.method.startsWith('provider.')) {
      result = await handleProviderRequest(
        request.method,
        request.params,
        (event) => respond({ id: requestId, event: event.event, data: event }),
      );
    } else if (request.method.startsWith('agent.')) {
      result = await handleAgentRequest(
        request.method, request.params, db!, context!,
        (event) => respond({ id: requestId, event: 'agent.event', data: event }),
        fetch, mcpManager,
      );
    } else if (request.method.startsWith('mcp.')) {
      result = await mcpManager!.handleRequest(request.method, request.params, db!, context!);
    } else if (request.method.startsWith('skills.')) {
      result = await handleSkillsRequest(request.method, request.params, db!, context!);
    } else if (request.method.startsWith('plugins.')) {
      result = await handlePluginsRequest(request.method, request.params, db!, context!);
    } else if (request.method.startsWith('workspace.')) {
      result = await handleWorkspaceRequest(request.method, request.params, db!, context!);
    } else {
      result = handleRuntimeRequest(request.method, request.params, db!, context!);
    }
    respond({ id: requestId, ok: true, result });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Do not log request parameters or credential values. Provider errors are normalized before reaching here.
    if (context) {
      const isProviderRequest = typeof requestMethod === 'string' && requestMethod.startsWith('provider.');
      writeRuntimeLog(context.dataDir, 'error', isProviderRequest ? 'provider.request.failed' : 'runtime.request.failed',
        isProviderRequest ? { method: requestMethod } : { message: message.slice(0, 500) });
    }
    respond({ id: requestId, ok: false, error: { message } });
  }
}

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  if (context) writeRuntimeLog(context.dataDir, 'info', 'runtime.shutdown', { signal });
  if (mcpManager && db && context) await mcpManager.shutdown(db, context);
  try { db?.close(); } catch { /* Already closed. */ }
  input.close();
  process.exit(0);
}

input.on('close', () => { void shutdown('STDIN_CLOSED'); });
process.on('SIGTERM', () => { void shutdown('SIGTERM'); });
process.on('SIGINT', () => { void shutdown('SIGINT'); });
