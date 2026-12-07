// Build a versioned copy. Never rebuild the dist/ currently served by legacy instances.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';

const root = process.cwd();
const id = process.argv[2] ?? new Date().toISOString().replace(/[-:.]/g, '');
if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error('Invalid release ID');
const dir = resolve(root, 'releases', id);
if (existsSync(dir)) throw new Error(`Release already exists: ${dir}`);
const check = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'typecheck'], { stdio: 'inherit', shell: process.platform === 'win32' });
if (check.status !== 0) process.exit(check.status ?? 1);
mkdirSync(dir, { recursive: true });
for (const name of ['server', 'src', 'public', 'index.html', 'package.json', 'package-lock.json', 'tsconfig.base.json']) {
  cpSync(join(root, name), join(dir, name), { recursive: true, filter: (p) => !p.split(/[\\/]/).includes('@eaDir') });
}
const build = spawnSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', dir,
  '--config', join(root, 'vite.config.ts'), '--outDir', join(dir, 'dist'), '--base', `/releases/${id}/`], { stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1); // No manifest means this build cannot be deployed.
const files = {};
function digest(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) digest(path);
    else files[relative(dir, path).replaceAll('\\', '/')] = createHash('sha256').update(readFileSync(path)).digest('hex');
  }
}
digest(dir);
writeFileSync(join(dir, 'release.json'), JSON.stringify({ version: 1, protocol: 1, id, createdAt: new Date().toISOString(), files }, null, 2));
console.log(`Release ready: ${dir}`);
