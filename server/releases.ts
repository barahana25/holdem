import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export interface Release { id: string; dir: string; protocol: 1 }
const idPattern = /^[A-Za-z0-9_-]{1,64}$/;
export function readRelease(root: string, id: string): Release {
  if (!idPattern.test(id)) throw new Error('Invalid release ID');
  const dir = resolve(root, id);
  const manifest = JSON.parse(readFileSync(join(dir, 'release.json'), 'utf8'));
  if (manifest.version !== 1 || manifest.protocol !== 1 || manifest.id !== id || !manifest.files) throw new Error('Incompatible release');
  for (const required of ['server/index.ts', 'dist/index.html', 'package-lock.json']) {
    if (typeof manifest.files[required] !== 'string') throw new Error(`Incomplete release: ${required}`);
  }
  for (const [name, hash] of Object.entries(manifest.files)) {
    const path = resolve(dir, name);
    if (!path.startsWith(dir + sep)) throw new Error('Invalid release path');
    if (createHash('sha256').update(readFileSync(path)).digest('hex') !== hash) throw new Error(`Release was modified: ${name}`);
  }
  return { id, dir, protocol: 1 };
}

const mime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.ogg': 'audio/ogg', '.gz': 'application/gzip' };

// Only dist/ is public, including for retained releases. Source, manifests and data are never served.
export function serveRelease(req: IncomingMessage, res: ServerResponse, root: string, active: string): void {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  let pathname: string;
  try { pathname = decodeURIComponent((req.url ?? '/').split('?')[0]!); }
  catch { res.writeHead(400).end(); return; }
  const parts = pathname.split('/');
  if (parts.some((p) => p.startsWith('.') || p.startsWith('@') || p.includes('\\') || p.includes(':') || p.includes('\0'))) {
    res.writeHead(404).end(); return;
  }
  let id = active;
  let versioned = false;
  if (parts[1] === 'releases') {
    id = parts[2] ?? '';
    if (!idPattern.test(id)) { res.writeHead(404).end(); return; }
    pathname = '/' + parts.slice(3).join('/');
    versioned = true;
  }
  const dir = resolve(root, id, 'dist');
  let path = resolve(dir, '.' + (pathname === '/' ? '/index.html' : pathname));
  const rel = relative(dir, path);
  if (rel.startsWith('..') || isAbsolute(rel)) { res.writeHead(404).end(); return; }
  if (!existsSync(path) || !statSync(path).isFile()) {
    // Missing scripts must be 404, not an HTML page interpreted as JavaScript.
    if (extname(pathname) || pathname.startsWith('/assets/') || versioned) { res.writeHead(404).end(); return; }
    path = join(dir, 'index.html');
  }
  if (!existsSync(path) || !realpathSync(path).startsWith(realpathSync(dir) + sep)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': mime[extname(path)] ?? 'application/octet-stream',
    'cache-control': versioned && extname(path) !== '.html' ? 'public, max-age=31536000, immutable' : 'no-cache',
    'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-holdem-build': id });
  if (req.method === 'HEAD') res.end();
  else createReadStream(path).on('error', () => res.destroy()).pipe(res);
}
