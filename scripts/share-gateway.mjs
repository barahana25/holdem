// Operator launch only; normal worker deployments never execute this script or restart its tunnel.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const port = Number(process.env.PORT ?? 5300);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
const data = resolve(process.env.GATEWAY_DATA_DIR ?? 'data/gateway-live');
const cf = ['C:/Program Files (x86)/cloudflared/cloudflared.exe', 'C:/Program Files/cloudflared/cloudflared.exe'].find(existsSync) ?? 'cloudflared';
const origin = `http://127.0.0.1:${port}`;
const run = (file, args) => new Promise((done, fail) => {
  const child = spawn(process.execPath, [file, ...args], { stdio: 'inherit', windowsHide: true });
  child.once('error', fail);
  child.once('exit', (code) => code === 0 ? done() : fail(new Error(`${file} exited ${code}`)));
});
let response;
try { response = await fetch(origin + '/readyz', { signal: AbortSignal.timeout(1500) }); }
catch (error) {
  if (error.cause?.code !== 'ECONNREFUSED') throw new Error('Cannot verify listener state; leaving the existing service untouched');
}
let gateway;
if (response) {
  let state;
  try { state = await response.json(); } catch { throw new Error('Legacy server is still running; finish its sessions before first migration'); }
  if (!response.ok || !state.ok || state.protocol !== 1) throw new Error('Existing gateway is not ready; inspect it first');
  console.log(`Using existing gateway: ${origin}`);
} else {
  const args = ['--port=' + port, '--data=' + data];
  if (!existsSync(join(data, 'gateway-state.json'))) {
    const release = 'release-' + new Date().toISOString().replace(/[-:.]/g, '');
    await run('scripts/release.mjs', [release]);
    if (!existsSync(join(data, 'holdem.db')) && existsSync('data/holdem.db')) {
      await run('scripts/import-legacy.mjs', ['--source=data', '--target=' + data, '--legacy-port=' + port]);
    }
    args.push('--release=' + release);
  }
  gateway = spawn(process.execPath, ['--import', 'tsx', 'scripts/gateway.ts', ...args], { stdio: 'inherit', windowsHide: true });
  gateway.on('error', (error) => console.error('Gateway error:', error.message));
  gateway.on('exit', (code) => console.error(`Gateway exited (${code}); tunnel kept alive. Restore the gateway on port ${port}.`));
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (gateway.exitCode !== null) break;
    try { const r = await fetch(origin + '/readyz', { signal: AbortSignal.timeout(1000) }); ready = r.ok && (await r.json()).ok; } catch {}
    if (ready) break;
    await delay(500);
  }
  if (!ready) throw new Error('Gateway did not become ready; no tunnel created');
}

console.log('Opening Cloudflare. Keep this process running during worker deployments.');
const tunnel = spawn(cf, ['tunnel', '--no-autoupdate', '--url', origin], { windowsHide: true });
let shown = false;
const watch = (chunk) => {
  const output = chunk.toString();
  const url = output.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];
  if (url && !shown) {
    shown = true;
    mkdirSync('data', { recursive: true });
    writeFileSync('data/share-url.txt', `${url}\n${new Date().toLocaleString('ko-KR')}\n`);
    console.log(`\nPublic URL: ${url}\nDeploy: npm run deploy -- deploy <release-id> --data=${data}\n`);
  }
  if (/ERR|failed/i.test(output)) process.stderr.write(output);
};
tunnel.stdout.on('data', watch); tunnel.stderr.on('data', watch);
tunnel.on('error', (error) => console.error('Cloudflare failed:', error.message));
tunnel.on('exit', (code) => console.error(`Cloudflare exited (${code}); gateway kept running.`));
// Only explicit operator shutdown stops both owned processes, never an attached gateway.
const stop = () => { tunnel.kill(); gateway?.kill('SIGTERM'); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
