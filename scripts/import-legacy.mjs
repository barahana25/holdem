// One-time, offline account/statistics import. Never moves live rooms or deletes the source.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createConnection } from 'node:net';
import { backup, DatabaseSync } from 'node:sqlite';

const args = Object.fromEntries(process.argv.slice(2).map((arg) => { const i = arg.indexOf('='); return [arg.slice(2, i), arg.slice(i + 1)]; }));
const sourceDir = resolve(args.source ?? 'data');
const targetDir = resolve(args.target ?? 'data/gateway-live');
const port = Number(args['legacy-port'] ?? 5300);
if (!Number.isInteger(port) || port < 1 || port > 65535 || sourceDir === targetDir) throw new Error('Invalid import options');
const live = await new Promise((done, fail) => {
  const socket = createConnection({ host: '127.0.0.1', port });
  socket.once('connect', () => { socket.destroy(); done(true); });
  socket.once('error', (e) => { if (e.code === 'ECONNREFUSED') done(false); else fail(e); });
  socket.setTimeout(1500, () => { socket.destroy(); fail(new Error('Cannot determine legacy listener state')); });
});
if (live) throw new Error('Legacy port is still listening; offline import refused');
const roomsPath = join(sourceDir, 'rooms.json');
if (existsSync(roomsPath)) {
  const snapshot = JSON.parse(readFileSync(roomsPath, 'utf8'));
  if (!Array.isArray(snapshot.rooms) || snapshot.rooms.length) throw new Error('Legacy rooms are not empty; do not discard them');
}
const target = join(targetDir, 'holdem.db');
if (existsSync(target) || existsSync(target + '.importing') || existsSync(join(targetDir, 'gateway-state.json')) || existsSync(join(targetDir, 'gateway.lock'))) throw new Error('Target already contains data');
mkdirSync(targetDir, { recursive: true });
const source = new DatabaseSync(join(sourceDir, 'holdem.db'), { readOnly: true });
try {
  await backup(source, target + '.importing');
  const copied = new DatabaseSync(target + '.importing', { readOnly: true });
  try {
    const counts = {};
    for (const table of ['users', 'sessions', 'stats', 'achievements', 'shares']) {
      const before = source.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
      const after = copied.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
      if (before !== after) throw new Error(`Import mismatch: ${table}`);
      counts[table] = after;
    }
    const integrity = copied.prepare('PRAGMA integrity_check').get();
    if (Object.values(integrity)[0] !== 'ok') throw new Error('Imported database integrity check failed');
    writeFileSync(join(targetDir, 'import.json'), JSON.stringify({ source: sourceDir, importedAt: new Date().toISOString(), counts }, null, 2));
    console.log(JSON.stringify({ result: 'PASS', counts }));
  } finally { copied.close(); }
  renameSync(target + '.importing', target);
} finally { source.close(); }
