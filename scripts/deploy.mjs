import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [command = 'status', ...args] = process.argv.slice(2);
if (!['status', 'deploy', 'activate', 'retire'].includes(command)) throw new Error('Use status | deploy <release> | activate <worker> | retire <worker>');
const dataArg = args.find((arg) => arg.startsWith('--data='));
const data = resolve(dataArg ? dataArg.slice(7) : 'data/gateway-live');
const id = args.find((arg) => !arg.startsWith('--'));
if (command !== 'status' && !id) throw new Error('Missing release/worker ID');
const control = JSON.parse(readFileSync(join(data, 'control.json'), 'utf8'));
if (!Number.isInteger(control.adminPort) || control.adminPort < 1 || control.adminPort > 65535 || !/^[0-9a-f]{64}$/.test(control.token)) throw new Error('Invalid control file');
const response = await fetch(`http://127.0.0.1:${control.adminPort}/${command}`, {
  method: command === 'status' ? 'GET' : 'POST',
  headers: { authorization: `Bearer ${control.token}`, 'content-type': 'application/json' },
  ...(command !== 'status' ? { body: JSON.stringify({ id }) } : {}), signal: AbortSignal.timeout(60_000),
});
const result = await response.json();
console.log(JSON.stringify(result, null, 2));
if (!response.ok) process.exitCode = 1;
