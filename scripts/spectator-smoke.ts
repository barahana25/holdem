import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { DEFAULT_ROOM_SETTINGS, HIDDEN_CARD, type ClientMessage, type ServerMessage } from '../src/online/protocol';

// Local isolated server: node --import tsx scripts/spectator-smoke.ts 5317
const port = Number(process.argv[2] ?? 5317);
assert(Number.isInteger(port) && port > 0 && port < 65536);
async function connect() {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const messages: ServerMessage[] = [];
  let wake: (() => void) | null = null;
  ws.on('message', (raw) => { messages.push(JSON.parse(raw.toString()) as ServerMessage); wake?.(); });
  await new Promise<void>((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  return {
    send: (m: ClientMessage) => ws.send(JSON.stringify(m)),
    async take<T extends ServerMessage['type']>(type: T, predicate: (m: Extract<ServerMessage, { type: T }>) => boolean = () => true) {
      return new Promise<Extract<ServerMessage, { type: T }>>((resolve, reject) => {
        const timer = setTimeout(() => { wake = null; reject(new Error(`응답 시간 초과: ${type}`)); }, 10_000);
        wake = () => {
          const i = messages.findIndex((m) => m.type === type && predicate(m as Extract<ServerMessage, { type: T }>));
          if (i < 0) return;
          const m = messages.splice(i, 1)[0]!;
          wake = null; clearTimeout(timer); resolve(m as Extract<ServerMessage, { type: T }>);
        };
        wake();
      });
    },
    close() { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'leave' })); ws.close(); },
  };
}
const host = await connect(), player = await connect(), watcher = await connect();
try {
  host.send({ type: 'create', name: 'host', title: 'spectator smoke', password: '1234',
    settings: { ...DEFAULT_ROOM_SETTINGS, maxPlayers: 2, showCoach: false, showEquity: false } });
  const { roomId } = await host.take('joined');
  player.send({ type: 'join', roomId, name: 'player', password: '1234' });
  await player.take('joined');
  watcher.send({ type: 'join', roomId, name: 'watcher', password: '0000' });
  assert.match((await watcher.take('error')).message, /비밀번호/);
  watcher.send({ type: 'join', roomId, name: 'watcher', password: '1234' });
  await watcher.take('joined');
  const full = await watcher.take('room', (r) => r.players.length === 3);
  assert.equal(full.observers?.[full.you], true);
  watcher.send({ type: 'takeSeat' });
  assert.match((await watcher.take('error')).message, /빈자리/);
  host.send({ type: 'start' });
  assert.equal((await watcher.take('matchStart')).spectator, true);
  const event = await watcher.take('events', (e) => e.events.some((v) => v.t === 'hole'));
  assert.equal(event.view, null);
  const holes = event.events.filter((e) => e.t === 'hole');
  assert.equal(holes.length, 4);
  assert(holes.every((e) => e.t === 'hole' && e.card === HIDDEN_CARD));
  player.send({ type: 'leave' });
  const ended = await watcher.take('room', (r) => r.status === 'ended');
  assert.equal(ended.observers?.[ended.you], true);
  watcher.send({ type: 'takeSeat' });
  await host.take('room', (r) => r.status === 'ended' && r.observers?.every((v) => !v) === true);
  host.send({ type: 'start' });
  const next = await watcher.take('matchStart');
  assert.notEqual(next.spectator, true);
  assert.equal(next.names.length, 2);
  console.log('PASS: full locked room spectator entry, password check, hidden cards, no automatic seating, explicit participation in next game');
} finally { host.close(); player.close(); watcher.close(); }
