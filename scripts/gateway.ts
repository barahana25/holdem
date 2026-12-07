import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Gateway } from '../server/gateway';

const args = Object.fromEntries(process.argv.slice(2).map((arg) => {
  const i = arg.indexOf('=');
  if (!arg.startsWith('--') || i < 0) throw new Error('Use --key=value');
  return [arg.slice(2, i), arg.slice(i + 1)];
}));
const dataDir = resolve(args.data ?? 'data/gateway-live');
mkdirSync(dataDir, { recursive: true });
const lockPath = join(dataDir, 'gateway.lock');
if (existsSync(lockPath)) {
  const pid = Number(readFileSync(lockPath, 'utf8'));
  if (!Number.isInteger(pid) || pid <= 0) throw new Error('Invalid gateway lock; inspect it manually');
  let live = true;
  try { process.kill(pid, 0); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') live = false; else throw error; }
  if (live) throw new Error(`Data directory is already owned by process ${pid}`);
  unlinkSync(lockPath);
}
const lock = openSync(lockPath, 'wx', 0o600);
writeFileSync(lock, String(process.pid)); closeSync(lock);
const port = Number(args.port ?? 5300);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port');
const gateway = new Gateway({ dataDir, releasesDir: resolve(args.releases ?? 'releases'), release: args.release, port });
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await gateway.close();
  if (existsSync(lockPath) && readFileSync(lockPath, 'utf8') === String(process.pid)) unlinkSync(lockPath);
}
process.on('SIGINT', () => { void stop().then(() => process.exit(0)); });
process.on('SIGTERM', () => { void stop().then(() => process.exit(0)); });
try {
  await gateway.start();
  console.log(`Gateway ready: http://127.0.0.1:${gateway.port} (pid=${process.pid})`);
  console.log(`Control: npm run deploy -- status --data=${args.data ?? 'data/gateway-live'}`);
} catch (error) { await stop(); console.error((error as Error).message); process.exitCode = 1; }
