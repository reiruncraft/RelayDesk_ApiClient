export type ProviderMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};

type ProviderInput = Record<string, unknown>;
type StreamEvent = { event: 'delta' | 'done'; text?: string; usage?: unknown; model?: string };
type Emit = (event: StreamEvent) => void;
type FetchLike = typeof fetch;

let relayRouterApiKey: string | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function hasProviderCredential(): boolean {
  return Boolean(relayRouterApiKey);
}

export function normalizeBaseUrl(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error('Provider Base URL is required.');
  }
  const normalized = value.trim().replace(/\/+$/, '');
  let parsed: URL;
  try { parsed = new URL(normalized); } catch { throw new Error('Provider Base URL must be a valid URL.'); }
  const localHttp = parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !localHttp) {
    throw new Error('Provider Base URL must use HTTPS. HTTP is only allowed for localhost.');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Provider Base URL must not contain credentials, query parameters, or fragments.');
  }
  return normalized;
}

function requireCredential(): string {
  if (!relayRouterApiKey) throw new Error('No API key is saved. Open Settings → Providers and save your RelayRouter API key.');
  return relayRouterApiKey;
}

function parseApiError(status: number, body: unknown): string {
  const record = isRecord(body) ? body : {};
  const nested = isRecord(record.error) ? record.error : {};
  const message = typeof nested.message === 'string'
    ? nested.message
    : typeof record.message === 'string' ? record.message : '';
  if (status === 401) return 'RelayRouter rejected the API key (401). Check the key in Settings.';
  if (status === 403) return 'RelayRouter denied this request (403). Check account access, model permissions, or quota.';
  if (status === 404) return 'RelayRouter endpoint or model was not found (404). Check the Base URL and model ID.';
  if (status === 429) return 'RelayRouter rate limit reached (429). Wait briefly and try again.';
  return message ? `RelayRouter returned ${status}: ${message.slice(0, 400)}` : `RelayRouter request failed with HTTP ${status}.`;
}

async function readError(response: Response): Promise<string> {
  let body: unknown = null;
  try { body = await response.json(); } catch { /* Non-JSON error response. */ }
  return parseApiError(response.status, body);
}

async function requestModels(baseUrlValue: unknown, fetcher: FetchLike = fetch) {
  const baseUrl = normalizeBaseUrl(baseUrlValue);
  const response = await fetcher(`${baseUrl}/models`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${requireCredential()}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(await readError(response));
  const body: unknown = await response.json();
  const data = isRecord(body) && Array.isArray(body.data) ? body.data : [];
  return data.filter(isRecord).map((item) => ({
    id: typeof item.id === 'string' ? item.id : '',
    ownedBy: typeof item.owned_by === 'string' ? item.owned_by : null,
    created: typeof item.created === 'number' ? item.created : null,
  })).filter((item) => item.id.length > 0).sort((a, b) => a.id.localeCompare(b.id));
}

function validateMessages(value: unknown): ProviderMessage[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 80) {
    throw new Error('A chat request must contain between 1 and 80 messages.');
  }
  return value.map((message, index) => {
    if (!isRecord(message) || !['system', 'user', 'assistant'].includes(String(message.role)) || typeof message.content !== 'string') {
      throw new Error(`Chat message ${index + 1} has an invalid role or content.`);
    }
    if (message.content.length > 200_000) throw new Error(`Chat message ${index + 1} is too large.`);
    return { role: message.role as ProviderMessage['role'], content: message.content };
  });
}

async function streamChat(input: ProviderInput, emit: Emit, fetcher: FetchLike = fetch) {
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  const model = typeof input.model === 'string' ? input.model.trim() : '';
  if (!model || model.length > 300) throw new Error('Choose a valid model before sending a message.');
  const messages = validateMessages(input.messages);
  const response = await fetcher(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${requireCredential()}`,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({ model, messages, stream: true }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!response.ok) throw new Error(await readError(response));
  if (!response.body) throw new Error('RelayRouter did not return a streaming response body.');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let usage: unknown = null;
  let finished = false;

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') { finished = true; return; }
    let chunk: unknown;
    try { chunk = JSON.parse(payload); } catch { return; }
    if (!isRecord(chunk)) return;
    if (isRecord(chunk.usage)) usage = chunk.usage;
    const choices = Array.isArray(chunk.choices) ? chunk.choices : [];
    const first = choices[0];
    if (!isRecord(first) || !isRecord(first.delta)) return;
    const content = first.delta.content;
    if (typeof content === 'string' && content.length > 0) emit({ event: 'delta', text: content });
    else if (Array.isArray(content)) {
      for (const part of content) {
        if (isRecord(part) && typeof part.text === 'string' && part.text.length > 0) {
          emit({ event: 'delta', text: part.text });
        }
      }
    }
  };

  try {
    while (!finished) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) processLine(line);
    }
    buffer += decoder.decode();
    if (buffer.trim()) processLine(buffer);
  } finally {
    reader.releaseLock();
  }
  return { model, usage };
}

export async function handleProviderRequest(
  method: string,
  params: unknown,
  emit: Emit = () => undefined,
  fetcher: FetchLike = fetch,
): Promise<unknown> {
  const input = isRecord(params) ? params : {};
  switch (method) {
    case 'provider.credential.set': {
      const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : '';
      if (apiKey.length < 8 || apiKey.length > 4096) throw new Error('API key must contain between 8 and 4,096 characters.');
      relayRouterApiKey = apiKey;
      return { configured: true };
    }
    case 'provider.credential.clear':
      relayRouterApiKey = null;
      return { configured: false };
    case 'provider.credential.status':
      return { configured: hasProviderCredential() };
    case 'provider.test': {
      const models = await requestModels(input.baseUrl, fetcher);
      return { ok: true, modelCount: models.length, sampleModels: models.slice(0, 5).map((model) => model.id) };
    }
    case 'provider.models':
      return requestModels(input.baseUrl, fetcher);
    case 'provider.chat.stream':
      return streamChat(input, emit, fetcher);
    default:
      throw new Error(`Unknown provider method: ${method}`);
  }
}

export type AgentTool = {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
};

export type ProviderChatMessage = {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>;
};

export type AgentCompletionMessage = ProviderChatMessage & {
  role: 'assistant';
  tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>;
};

export async function streamAgentCompletion(
  input: { baseUrl: string; model: string; messages: ProviderChatMessage[]; tools: AgentTool[] },
  emitText: (text: string) => void,
  signal: AbortSignal,
  fetcher: FetchLike = fetch,
): Promise<{ message: AgentCompletionMessage; model: string; usage: unknown }> {
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  const model = input.model.trim();
  if (!model || model.length > 300) throw new Error('Choose a valid model before starting the agent.');
  if (!input.messages.length || input.messages.length > 100) throw new Error('Agent context must contain between 1 and 100 messages.');

  const response = await fetcher(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${requireCredential()}`,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({
      model,
      messages: input.messages,
      stream: true,
      ...(input.tools.length ? { tools: input.tools, tool_choice: 'auto', parallel_tool_calls: false } : {}),
    }),
    signal,
  });
  if (!response.ok) throw new Error(await readError(response));
  if (!response.body) throw new Error('RelayRouter did not return a streaming response body.');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let usage: unknown = null;
  let finished = false;
  let returnedModel = model;
  const toolCalls = new Map<number, { id: string; name: string; arguments: string }>();

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') { finished = true; return; }
    let chunk: unknown;
    try { chunk = JSON.parse(payload); } catch { return; }
    if (!isRecord(chunk)) return;
    if (isRecord(chunk.usage)) usage = chunk.usage;
    if (typeof chunk.model === 'string') returnedModel = chunk.model;
    const choices = Array.isArray(chunk.choices) ? chunk.choices : [];
    const first = choices[0];
    if (!isRecord(first) || !isRecord(first.delta)) return;
    const delta = first.delta;
    if (typeof delta.content === 'string' && delta.content) {
      content += delta.content;
      emitText(delta.content);
    } else if (Array.isArray(delta.content)) {
      for (const part of delta.content) {
        if (isRecord(part) && typeof part.text === 'string' && part.text) {
          content += part.text;
          emitText(part.text);
        }
      }
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const rawCall of delta.tool_calls) {
        if (!isRecord(rawCall)) continue;
        const index = Number.isInteger(rawCall.index) ? Number(rawCall.index) : 0;
        const existing = toolCalls.get(index) ?? { id: '', name: '', arguments: '' };
        if (typeof rawCall.id === 'string') existing.id += rawCall.id;
        if (isRecord(rawCall.function)) {
          if (typeof rawCall.function.name === 'string') existing.name += rawCall.function.name;
          if (typeof rawCall.function.arguments === 'string') existing.arguments += rawCall.function.arguments;
        }
        toolCalls.set(index, existing);
      }
    }
  };

  try {
    while (!finished) {
      if (signal.aborted) throw signal.reason ?? new Error('Agent stopped.');
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) processLine(line);
    }
    buffer += decoder.decode();
    if (buffer.trim()) processLine(buffer);
  } finally {
    reader.releaseLock();
  }

  const calls = [...toolCalls.entries()].sort(([a], [b]) => a - b).map(([index, call]) => ({
    id: call.id || `call_${index}_${Date.now()}`,
    type: 'function' as const,
    function: { name: call.name, arguments: call.arguments || '{}' },
  })).filter((call) => call.function.name.length > 0);
  const message: AgentCompletionMessage = { role: 'assistant', content: content || null, ...(calls.length ? { tool_calls: calls } : {}) };
  return { message, model: returnedModel, usage };
}
