import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readRelease, serveRelease } from '../../server/releases';

const root = mkdtempSync(join(tmpdir(), 'holdem-release-test-'));
const dir = join(root, 'a');
mkdirSync(join(dir, 'server'), { recursive: true });
mkdirSync(join(dir, 'dist/assets'), { recursive: true });
for (const [name, value] of Object.entries({ 'server/index.ts': '// private', 'dist/index.html': '<html>hello</html>', 'dist/assets/test.js': 'export default 1', 'package-lock.json': '{}' })) writeFileSync(join(dir, name), value);
const files = Object.fromEntries(['server/index.ts', 'dist/index.html', 'dist/assets/test.js', 'package-lock.json'].map((name) => [name, createHash('sha256').update(readFileSync(join(dir, name))).digest('hex')]));
writeFileSync(join(dir, 'release.json'), JSON.stringify({ id: 'a', version: 1, protocol: 1, files }));
const server = createServer((req, res) => serveRelease(req, res, root, 'a'));
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const address = server.address();
if (!address || typeof address === 'string') throw new Error('Missing address');
const origin = `http://127.0.0.1:${address.port}`;
afterAll(() => { server.closeAllConnections(); server.close(); });

describe('immutable release serving', () => {
  it('validates build hashes and rejects incomplete/modified releases', () => {
    expect(readRelease(root, 'a').id).toBe('a');
    expect(() => readRelease(root, '../a')).toThrow();
    writeFileSync(join(dir, 'server/index.ts'), '// changed');
    expect(() => readRelease(root, 'a')).toThrow(/modified/);
    writeFileSync(join(dir, 'server/index.ts'), '// private');
  });
  it('keeps old versioned assets cacheable and index revalidatable', async () => {
    const asset = await fetch(origin + '/releases/a/assets/test.js');
    expect(asset.status).toBe(200);
    expect(asset.headers.get('cache-control')).toContain('immutable');
    expect(await asset.text()).toBe('export default 1');
    const index = await fetch(origin + '/some/room');
    expect(index.status).toBe(200);
    expect(index.headers.get('cache-control')).toBe('no-cache');
  });
  it('does not serve source, dotfiles, traversal paths or index.html for missing assets', async () => {
    for (const path of ['/releases/a/server/index.ts', '/.git/config', '/assets/missing.js', '/releases/a/%2e%2e%5cserver/index.ts', '/releases/a/release.json']) {
      expect((await fetch(origin + path)).status, path).toBe(404);
    }
  });
});
