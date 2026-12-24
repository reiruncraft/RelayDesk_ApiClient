import { mkdir, copyFile, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(root, 'packages/runtime/dist');
const destination = resolve(root, 'src-tauri/resources/runtime');
await mkdir(destination, { recursive: true });
for (const stale of ['main.ts', 'core.ts', 'provider.ts', 'agent.ts']) await rm(resolve(destination, stale), { force: true });
for (const file of ['main.js', 'core.js', 'provider.js', 'agent.js']) {
  await copyFile(resolve(source, file), resolve(destination, file));
}
console.log(`Prepared compiled Node runtime in ${destination}`);
