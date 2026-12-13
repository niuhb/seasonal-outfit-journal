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
  event.waitUntil(caches.open(version).then(cache => cache.addAll(files.map(url))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== version).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  if (request.mode === 'navigate') {
    event.respondWith(caches.open(version).then(async cache => (await cache.match(shell)) || fetch(request)));
  } else {
    // The cache contains fixed build files. A differing Origin header does not change them.
    event.respondWith(caches.open(version).then(async cache => (await cache.match(request, { ignoreVary: true })) || fetch(request)));
  }
});
`);
