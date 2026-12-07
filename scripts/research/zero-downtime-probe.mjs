// Research only. Real loopback WebSockets + two isolated worker threads.
// Synthetic counters, NOT poker Room migration or a production gateway.
// No production files, ports, databases, tunnels, or processes are accessed.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { Worker } from 'node:worker_threads';
import { WebSocket, WebSocketServer } from 'ws';

const workerCode = `
const { parentPort, workerData } = require('node:worker_threads');
const rooms = new Map();
parentPort.on('message', ({ id, op, room, value, commandId, rejectImport }) => {
  try {
    let state = rooms.get(room);
    let result;
    if (op === 'create') {
      if (state) throw new Error('duplicate room');
      state = { counter: 0, seen: new Map() }; rooms.set(room, state);
    } else if (op === 'import') {
      if (rejectImport) throw new Error('simulated import failure');
      if (state) throw new Error('duplicate room');
      rooms.set(room, value); state = value;
    } else if (!state) throw new Error('missing room');
    if (op === 'export') result = state;
    else if (op === 'delete') { rooms.delete(room); result = true; }
    else {
      if (op === 'add' && !state.seen.has(commandId)) {
        state.counter++; state.seen.set(commandId, state.counter);
      }
      result = { worker: workerData, counter: state.counter, commands: state.seen.size };
    }
    parentPort.postMessage({ id, result });
  } catch (error) { parentPort.postMessage({ id, error: String(error) }); }
});`;

function backend(name) {
  const worker = new Worker(workerCode, { eval: true, workerData: name });
  let next = 0;
  const pending = new Map();
  worker.on('message', ({ id, result, error }) => {
    const p = pending.get(id); if (!p) return;
    pending.delete(id); clearTimeout(p.timer);
    if (error) p.reject(new Error(error)); else p.resolve(result);
  });
  const fail = (error) => { for (const p of pending.values()) { clearTimeout(p.timer); p.reject(error); } pending.clear(); };
  worker.on('error', fail);
  worker.on('exit', (code) => fail(new Error(`${name} exited ${code}`)));
  return { name, worker, rpc(message) {
    return new Promise((resolve, reject) => {
      const id = ++next;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('worker RPC timeout')); }, 5000);
      pending.set(id, { resolve, reject, timer }); worker.postMessage({ ...message, id });
    });
  } };
}

const a = backend('A'), b = backend('B');
const owners = new Map(), queues = new Map();
const migrating = new Set();
let commandsReceivedDuringMigration = 0;
let defaultOwner = a;
function serial(room, operation) {
  const result = (queues.get(room) ?? Promise.resolve()).then(operation);
  queues.set(room, result.catch(() => {}));
  return result;
}
async function migrate(room, target, rejectImport = false) {
  return serial(room, async () => {
    const source = owners.get(room);
    assert(source && source !== target);
    migrating.add(room);
    try {
      const value = await source.rpc({ op: 'export', room });
      // No owner switch until target explicitly accepts the snapshot.
      await target.rpc({ op: 'import', room, value, rejectImport });
      owners.set(room, target);
      await source.rpc({ op: 'delete', room });
    } finally { migrating.delete(room); }
  });
}

const gateway = new WebSocketServer({ host: '127.0.0.1', port: 0, maxPayload: 4096 });
const clients = [];
const deadline = setTimeout(() => { console.error('Probe timed out'); process.exit(1); }, 20000);
gateway.on('connection', (ws) => ws.on('message', (raw) => {
  const { id, op, room, commandId } = JSON.parse(String(raw));
  if (op === 'add' && migrating.has(room)) commandsReceivedDuringMigration++;
  void serial(room, async () => {
    if (op === 'create') {
      if (owners.has(room)) throw new Error('room exists');
      const owner = defaultOwner;
      const result = await owner.rpc({ op, room }); owners.set(room, owner); return result;
    }
    const owner = owners.get(room);
    if (!owner) throw new Error('unknown room');
    return owner.rpc({ op, room, commandId });
  }).then((result) => ws.send(JSON.stringify({ id, result })), (error) => ws.send(JSON.stringify({ id, error: String(error) })));
}));

async function client(url) {
  const ws = new WebSocket(url), pending = new Map();
  let sequence = 0, closes = 0;
  const latencies = [];
  ws.on('close', () => { closes++; });
  ws.on('message', (raw) => {
    const { id, result, error } = JSON.parse(String(raw));
    const p = pending.get(id); if (!p) return;
    pending.delete(id); latencies.push(performance.now() - p.at);
    if (error) p.reject(new Error(error)); else p.resolve(result);
  });
  await once(ws, 'open');
  const c = { ws, get closes() { return closes; }, latencies, send(message) {
    return new Promise((resolve, reject) => {
      const id = ++sequence; pending.set(id, { resolve, reject, at: performance.now() });
      ws.send(JSON.stringify({ ...message, id }));
    });
  } };
  clients.push(c); return c;
}

try {
  await once(gateway, 'listening');
  const address = gateway.address(); assert(address && typeof address === 'object');
  const url = `ws://127.0.0.1:${address.port}`;
  const old = await client(url);
  assert.equal((await old.send({ op: 'create', room: 'existing' })).worker, 'A');
  await old.send({ op: 'add', room: 'existing', commandId: 'first' });
  defaultOwner = b;
  const newcomer = await client(url);
  assert.equal((await newcomer.send({ op: 'create', room: 'new' })).worker, 'B');
  // A new connection to the existing room must still use its old owner.
  assert.equal((await newcomer.send({ op: 'read', room: 'existing' })).worker, 'A');
  assert.equal((await old.send({ op: 'read', room: 'existing' })).worker, 'A');
  await assert.rejects(migrate('existing', b, true), /simulated import failure/);
  assert.equal((await old.send({ op: 'read', room: 'existing' })).worker, 'A');

  const moving = migrate('existing', b);
  const actions = Array.from({ length: 100 }, (_, i) => old.send({ op: 'add', room: 'existing', commandId: `add-${i}` }));
  await Promise.all([moving, ...actions]);
  await old.send({ op: 'add', room: 'existing', commandId: 'first' });
  await old.send({ op: 'add', room: 'existing', commandId: 'add-50' });
  const final = await old.send({ op: 'read', room: 'existing' });
  assert.deepEqual(final, { worker: 'B', counter: 101, commands: 101 });
  await a.worker.terminate();
  assert.equal((await old.send({ op: 'read', room: 'existing' })).worker, 'B');
  assert.equal((await newcomer.send({ op: 'read', room: 'new' })).worker, 'B');
  assert(clients.every((c) => c.closes === 0 && c.ws.readyState === WebSocket.OPEN));
  console.log(JSON.stringify({ result: 'PASS', model: 'synthetic counter, not poker',
    loopbackOnly: true, oldWorkerTerminated: true, unexpectedClientCloses: clients.reduce((sum, c) => sum + c.closes, 0),
    uniqueCommandsApplied: final.commands, duplicateCommandsRetried: 2,
    commandsReceivedDuringMigration,
    existingRoomAffinity: 'A until explicit migration', newRoomPlacement: 'B', failedImportKeptSource: true,
    maxObservedRequestMs: Math.max(...clients.flatMap((c) => c.latencies)),
    limitation: 'No Cloudflare, browser, durable log, worker crash recovery, authentication, or real poker state tested' }, null, 2));
} finally {
  for (const c of clients) c.ws.terminate();
  for (const ws of gateway.clients) ws.terminate();
  await new Promise((resolve) => gateway.close(resolve));
  await Promise.all([a.worker.terminate(), b.worker.terminate()]);
  clearTimeout(deadline);
}
