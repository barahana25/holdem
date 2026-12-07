import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { DEFAULT_ROOM_SETTINGS, type ClientMessage, type ServerMessage } from '../src/online/protocol';

// Isolated local server only: npx tsx scripts/kick-smoke.ts 5316
const port = Number(process.argv[2] ?? 5316);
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
          wake = null; clearTimeout(timer);
          resolve(m as Extract<ServerMessage, { type: T }>);
        };
        wake();
      });
    },
    close() { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'leave' })); ws.close(); },
  };
}

const host = await connect(), guest = await connect();
try {
  host.send({ type: 'create', name: 'kick-host', title: 'kick smoke', password: null,
    settings: { ...DEFAULT_ROOM_SETTINGS, maxPlayers: 3, showCoach: false, showEquity: false } });
  const joined = await host.take('joined');
  await host.take('room', (m) => m.players.length === 1);
  guest.send({ type: 'join', roomId: joined.roomId, name: 'kick-guest', password: null });
  const original = await guest.take('joined');
  const room = await guest.take('room', (m) => m.players.length === 2);
  await host.take('room', (m) => m.players.length === 2);
  guest.send({ type: 'kick', memberId: room.memberIds[0]! });
  assert.match((await guest.take('error')).message, /방장만/);
  host.send({ type: 'kick', memberId: room.memberIds[1]! });
  await guest.take('kicked');
  await guest.take('roomList');
  await host.take('room', (m) => m.players.length === 1);
  guest.send({ type: 'resume', roomId: joined.roomId, token: original.token });
  assert.match((await guest.take('error')).message, /이어갈 방/);
  // Manual rejoin must work: proves the server cleared its per-socket room reference.
  guest.send({ type: 'join', roomId: joined.roomId, name: 'kick-guest', password: null });
  const rejoined = await guest.take('joined');
  assert.notEqual(rejoined.token, original.token);
  const current = await guest.take('room', (m) => m.players.length === 2);
  assert.notEqual(current.memberIds[1], room.memberIds[1]);
  await host.take('room', (m) => m.players.length === 2);
  host.send({ type: 'start' });
  await host.take('matchStart');
  await guest.take('matchStart');
  host.send({ type: 'kick', memberId: current.memberIds[1]! });
  await guest.take('kicked');
  await host.take('room', (m) => m.status === 'ended' && m.players.length === 1);
  console.log('PASS: host-only kick, lobby return, token revocation, manual rejoin, in-game kick and normal match end');
} finally { host.close(); guest.close(); }
