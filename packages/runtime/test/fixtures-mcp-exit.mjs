import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  let result = {};
  if (message.method === 'server/discover') result = { supportedVersions: ['2026-07-28'], _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'exit-fixture', version: '1.0.0' } } };
  if (message.method === 'tools/list') result = { tools: [{ name: 'exit_ping', description: 'Ping before exit', inputSchema: { type: 'object', properties: {} } }] };
  if (message.id !== undefined) process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id, result })}\n`);
});
setTimeout(() => process.exit(17), 100);
