import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = new URL('../dist/', import.meta.url);
const root = fileURLToPath(dir);
const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile() && entry.name !== 'sw.js')
  .map(entry => relative(root, join(entry.parentPath, entry.name)))
  .sort();
const hash = createHash('sha256');
hash.update(await readFile(new URL(import.meta.url)));
for (const file of files) hash.update(await readFile(join(root, file)));
const version = hash.digest('hex').slice(0, 12);

await writeFile(new URL('sw.js', dir), `
const scope = self.registration.scope;
const prefix = 'seasonal-outfit-journal:' + scope + ':';
const version = prefix + ${JSON.stringify(version)};
const files = ${JSON.stringify(files)};
const url = file => new URL(file, scope).href;
const shell = url('index.html');

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(version);
    await cache.addAll(files.map(file => new Request(url(file), { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // An open page can still request assets from the previous build during activation.
    const previous = (await caches.keys()).filter(key => key.startsWith(prefix) && key !== version);
    await Promise.all(previous.slice(0, -1).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function navigation(request) {
  try {
    const response = await fetch(request, { cache: 'no-cache', signal: AbortSignal.timeout(2_500) });
    if (response.ok) return response;
  } catch { /* Reopen from the offline build on a failed or slow connection. */ }
  const cache = await caches.open(version);
  return (await cache.match(shell)) || Response.error();
}

async function buildAsset(request) {
  const options = { ignoreVary: true };
  const cache = await caches.open(version);
  const match = await cache.match(request, options);
  if (match) return match;
  const previous = (await caches.keys()).filter(key => key.startsWith(prefix) && key !== version).at(-1);
  const oldMatch = previous ? await caches.match(request, { ...options, cacheName: previous }) : null;
  return oldMatch || fetch(request);
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  event.respondWith(request.mode === 'navigate' ? navigation(request) : buildAsset(request));
});
`);
