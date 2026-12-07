import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { Gateway } from '../server/gateway';
import { DEFAULT_ROOM_SETTINGS, HIDDEN_CARD, type ClientMessage, type ServerMessage } from '../src/online/protocol';

const [releaseA, releaseB] = process.argv.slice(2);
if (!releaseA || !releaseB || releaseA === releaseB) throw new Error('Pass two built release IDs: npm run test:deploy -- <A> <B>');
const dataDir = mkdtempSync(join(tmpdir(), 'holdem-gateway-test-'));
const gateway = new Gateway({ dataDir, releasesDir: resolve('releases'), release: releaseA, port: 0 });
const clients: { close(leave?: boolean): void }[] = [];
let unexpectedCloses = 0;
const deadline = setTimeout(() => { console.error('Gateway smoke timeout'); process.exitCode = 1; void gateway.close(); }, 90_000);

async function until(predicate: () => boolean, label: string) {
  const limit = Date.now() + 10_000;
  while (!predicate()) { if (Date.now() > limit) throw new Error(`Timed out: ${label}`); await delay(30); }
}
async function connect() {
  const ws = new WebSocket(`ws://127.0.0.1:${gateway.port}`);
  const messages: ServerMessage[] = [];
  const history: ServerMessage[] = [];
  let expectedClose = false;
  ws.on('message', (data) => { const msg = JSON.parse(data.toString()) as ServerMessage; messages.push(msg); history.push(msg); });
  ws.on('close', () => { if (!expectedClose) unexpectedCloses++; });
  await new Promise<void>((done, fail) => { ws.once('open', done); ws.once('error', fail); });
  const client = {
    ws, history,
    send(message: ClientMessage) { ws.send(JSON.stringify(message)); },
    async take<T extends ServerMessage['type']>(type: T, check: (msg: Extract<ServerMessage, { type: T }>) => boolean = () => true) {
      const find = () => messages.findIndex((m) => m.type === type && check(m as Extract<ServerMessage, { type: T }>));
      await until(() => find() >= 0, type);
      return messages.splice(find(), 1)[0] as Extract<ServerMessage, { type: T }>;
    },
    close(leave = true) { expectedClose = true; if (ws.readyState === WebSocket.OPEN && leave) ws.send(JSON.stringify({ type: 'leave' })); ws.close(); },
  };
  clients.push(client);
  return client;
}

try {
  await gateway.start();
  const origin = `http://127.0.0.1:${gateway.port}`;
  assert.equal((await fetch(`${origin}/readyz`)).status, 200);
  const control = JSON.parse(readFileSync(join(dataDir, 'control.json'), 'utf8'));
  assert.equal((await fetch(`http://127.0.0.1:${control.adminPort}/status`)).status, 403);
  const originalIndex = await (await fetch(origin)).text();
  assert(originalIndex.includes(`/releases/${releaseA}/assets/`));
  const originalAsset = originalIndex.match(/src="([^"]+\.js)"/)?.[1];
  assert(originalAsset);
  assert.equal((await fetch(origin + '/assets/missing.js')).status, 404);
  assert.equal((await fetch(origin + `/releases/${releaseA}/server/index.ts`)).status, 404);
  const account = await (await fetch(origin + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'gateway_test', password: 'test-only-password' }) })).json() as { token: string };
  assert.equal(account.token.length, 64);
  const host = await connect(), player = await connect(), lobby = await connect();
  lobby.send({ type: 'rooms' }); await lobby.take('roomList');
  host.send({ type: 'auth', token: account.token }); assert.equal((await host.take('authed')).user?.name, 'gateway_test');
  host.send({ type: 'create', name: 'host', title: 'A room', password: '1234',
    settings: { ...DEFAULT_ROOM_SETTINGS, maxPlayers: 2, turnSeconds: null, showCoach: false, showEquity: false } });
  const oldRoom = await host.take('joined');
  player.send({ type: 'join', roomId: oldRoom.roomId, name: 'player', password: '1234' });
  const savedPlayer = await player.take('joined');
  host.send({ type: 'start' });
  const originalMatch = await host.take('matchStart');
  const hand = await host.take('events', (e) => e.events.some((event) => event.t === 'hole'));
  const playerHand = await player.take('events', (e) => e.events.some((event) => event.t === 'hole'));
  assert.equal(hand.events.filter((e) => e.t === 'hole' && e.card !== HIDDEN_CARD).length, 2);
  const oldWorker = gateway.status().active!;
  await assert.rejects(gateway.deploy('missing-release'));
  assert.equal(gateway.status().active, oldWorker);
  const deployment = gateway.deploy(releaseB);
  const actor = hand.view ? host : player;
  assert(hand.view || playerHand.view);
  actor.send({ type: 'act', action: { type: 'fold' } });
  await deployment;
  await host.take('handRecord');
  assert.equal(host.history.filter((m) => m.type === 'handRecord').length, 1);
  const newWorker = gateway.status().active!;
  assert.notEqual(newWorker, oldWorker);
  await until(() => gateway.status().workers.some((w) => w.id === oldWorker && w.rooms.some((r) => r.id === oldRoom.roomId)), 'old room owner');
  assert(gateway.status().workers.find((w) => w.id === oldWorker)?.draining);
  await assert.rejects(gateway.retire(oldWorker), /still owns/);
  assert.equal(host.history.filter((m) => m.type === 'matchStart').length, 1);
  assert.equal(host.ws.readyState, WebSocket.OPEN);

  const newcomer = await connect();
  newcomer.send({ type: 'auth', token: account.token }); await newcomer.take('authed');
  newcomer.send({ type: 'create', name: 'new', title: 'B room', password: null, settings: DEFAULT_ROOM_SETTINGS });
  const newRoom = await newcomer.take('joined');
  await until(() => gateway.status().workers.find((w) => w.id === newWorker)?.rooms.some((r) => r.id === newRoom.roomId) === true, 'new room owner');
  await lobby.take('roomList', (m) => m.rooms.some((r) => r.id === oldRoom.roomId) && m.rooms.some((r) => r.id === newRoom.roomId));

  // A rejected cross-worker join must leave the current room intact.
  newcomer.send({ type: 'auth', token: '0'.repeat(64) }); assert.equal((await newcomer.take('authed')).user, null);
  newcomer.send({ type: 'join', roomId: oldRoom.roomId, name: 'new', password: '0000' });
  assert.match((await newcomer.take('error')).message, /비밀번호/);
  newcomer.send({ type: 'chat', text: 'still in B' }); assert.equal((await newcomer.take('chat')).text, 'still in B');
  const spectator = await connect();
  spectator.send({ type: 'join', roomId: oldRoom.roomId, name: 'watch', password: '1234' });
  await spectator.take('joined');
  const spectatorMatch = await spectator.take('matchStart');
  assert.equal(spectatorMatch.matchId, originalMatch.matchId); assert.equal(spectatorMatch.spectator, true);
  const observed = await spectator.take('events', (m) => m.events.some((e) => e.t === 'hole'));
  assert(observed.events.filter((e) => e.t === 'hole').every((e) => e.t === 'hole' && e.card === HIDDEN_CARD));

  // An actual disconnect/reconnect still goes to A, even while new rooms go to B.
  player.close(false);
  await host.take('room', (m) => m.connected.some((connected) => !connected));
  const resumed = await connect();
  resumed.send({ type: 'resume', roomId: oldRoom.roomId, token: savedPlayer.token });
  await resumed.take('joined');
  assert.equal((await resumed.take('matchStart')).matchId, originalMatch.matchId);
  host.send({ type: 'chat', text: 'A survived deployment' });
  assert.equal((await resumed.take('chat')).text, 'A survived deployment');

  // Rollback only changes placement; the B room continues to exist and its socket stays open.
  gateway.activate(oldWorker);
  assert.equal(gateway.status().active, oldWorker);
  assert.equal(newcomer.ws.readyState, WebSocket.OPEN);
  gateway.activate(newWorker);
  assert((await (await fetch(origin)).text()).includes(`/releases/${releaseB}/assets/`));
  assert.equal((await fetch(origin + originalAsset)).status, 200);
  assert.equal((await fetch(origin + '/api/me', { headers: { authorization: `Bearer ${account.token}` } })).status, 200);

  // Leaving an old room and creating a new one does not replace the public socket.
  spectator.send({ type: 'leave' }); spectator.send({ type: 'create', name: 'watch', title: 'moved to B', password: null, settings: DEFAULT_ROOM_SETTINGS });
  const moved = await spectator.take('joined');
  await until(() => gateway.status().workers.find((w) => w.id === newWorker)?.rooms.some((r) => r.id === moved.roomId) === true, 'same socket moved to B');
  host.send({ type: 'leave' }); resumed.send({ type: 'leave' });
  await until(() => { const w = gateway.status().workers.find((w) => w.id === oldWorker); return !!w && w.rooms.length === 0 && w.connections === 0; }, 'A drained');
  await gateway.retire(oldWorker);
  assert(!gateway.status().workers.some((w) => w.id === oldWorker));
  assert.equal(host.ws.readyState, WebSocket.OPEN);
  assert.equal(resumed.ws.readyState, WebSocket.OPEN);
  assert.equal(newcomer.ws.readyState, WebSocket.OPEN);
  assert.equal(spectator.ws.readyState, WebSocket.OPEN);
  assert.equal(unexpectedCloses, 0);

  // Real 6/10-seat games with bots, including full-room spectators, run on the new worker.
  for (const n of [6, 10]) {
    const botHost = await connect(), botWatcher = await connect();
    botHost.send({ type: 'create', name: `host${n}`, title: `${n}max`, password: null,
      settings: { ...DEFAULT_ROOM_SETTINGS, maxPlayers: n, turnSeconds: null, showCoach: false, showEquity: false } });
    const botRoom = await botHost.take('joined');
    for (let i = 1; i < n; i++) botHost.send({ type: 'addBot', difficulty: i === 1 ? 'master' : 'easy' });
    await botHost.take('room', (r) => r.players.length === n);
    botWatcher.send({ type: 'join', roomId: botRoom.roomId, name: 'watch', password: null }); await botWatcher.take('joined');
    botHost.send({ type: 'start' });
    assert.equal((await botWatcher.take('matchStart')).names.length, n);
    const cards = await botWatcher.take('events', (m) => m.events.some((e) => e.t === 'hole'));
    assert.equal(cards.events.filter((e) => e.t === 'hole').length, n * 2);
    assert(cards.events.filter((e) => e.t === 'hole').every((e) => e.t === 'hole' && e.card === HIDDEN_CARD));
    botHost.close(); botWatcher.close();
  }
  console.log(JSON.stringify({ result: 'PASS', unexpectedClientCloses: unexpectedCloses, realPoker: true,
    checks: ['A game survives B deployment', 'action during deployment applied once', 'B receives new rooms', 'old-room full spectators and resume',
      'failed cross-worker join preserves current room', 'same socket changes worker', 'safe rollback and retirement',
      'retained static assets', 'shared account API', '6/10-seat games with bots and private cards'], dataDir }, null, 2));
} finally {
  clearTimeout(deadline);
  for (const client of clients) client.close();
  await delay(100);
  await gateway.close();
}
