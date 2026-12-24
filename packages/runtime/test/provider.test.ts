import test from 'node:test';
import assert from 'node:assert/strict';
import { handleProviderRequest, normalizeBaseUrl } from '../src/provider.ts';

const BASE_URL = 'https://relayrouter.test/v1';

function mockFetch(handler: (url: string, init?: RequestInit) => Response): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => handler(String(input), init)) as typeof fetch;
}

test('provider Base URL requires HTTPS except for localhost', () => {
  assert.equal(normalizeBaseUrl('https://relayrouter.io/v1/'), 'https://relayrouter.io/v1');
  assert.equal(normalizeBaseUrl('http://127.0.0.1:1234/v1'), 'http://127.0.0.1:1234/v1');
  assert.throws(() => normalizeBaseUrl('http://example.com/v1'), /HTTPS/);
  assert.throws(() => normalizeBaseUrl('https://user:pass@example.com/v1'), /credentials/);
});

test('model discovery uses bearer auth and normalizes the model list', async () => {
  await handleProviderRequest('provider.credential.set', { apiKey: 'sk-test-key-123456' });
  let observedAuthorization = '';
  const fetcher = mockFetch((_url, init) => {
    observedAuthorization = new Headers(init?.headers).get('authorization') ?? '';
    return Response.json({ data: [{ id: 'model-z', owned_by: 'vendor-z' }, { id: 'model-a', owned_by: 'vendor-a' }] });
  });
  const models = await handleProviderRequest('provider.models', { baseUrl: BASE_URL }, () => undefined, fetcher) as Array<{ id: string; ownedBy: string | null }>;
  assert.equal(observedAuthorization, 'Bearer sk-test-key-123456');
  assert.deepEqual(models.map((model) => model.id), ['model-a', 'model-z']);
  assert.equal(models[1].ownedBy, 'vendor-z');
  await handleProviderRequest('provider.credential.clear', {});
});

test('streaming parser emits text deltas and returns usage metadata', async () => {
  await handleProviderRequest('provider.credential.set', { apiKey: 'sk-test-key-123456' });
  const sse = [
    'data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"RelayDesk"}}]}\n\n',
    'data: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":2}}\n\n',
    'data: [DONE]\n\n',
  ].join('');
  const fetcher = mockFetch(() => new Response(sse, { headers: { 'content-type': 'text/event-stream' } }));
  const received: string[] = [];
  const result = await handleProviderRequest('provider.chat.stream', {
    baseUrl: BASE_URL,
    model: 'test-model',
    messages: [{ role: 'user', content: 'Hi' }],
  }, (event) => { if (event.text) received.push(event.text); }, fetcher) as { model: string; usage: { prompt_tokens: number; completion_tokens: number } };
  assert.equal(received.join(''), 'Hello RelayDesk');
  assert.equal(result.model, 'test-model');
  assert.equal(result.usage.prompt_tokens, 3);
  assert.equal(result.usage.completion_tokens, 2);
  await handleProviderRequest('provider.credential.clear', {});
});

test('provider rejects requests without a saved in-memory credential', async () => {
  await handleProviderRequest('provider.credential.clear', {});
  await assert.rejects(() => handleProviderRequest('provider.models', { baseUrl: BASE_URL }), /No API key is saved/);
});
