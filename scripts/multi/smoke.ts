import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { DEFAULT_ROOM_SETTINGS, type ClientMessage, type ServerMessage } from '../../src/online/protocol';

// Run against an isolated local server: npx tsx scripts/multi/smoke.ts 5316
const port = Number(process.argv[2] ?? 5316);
const players = Number(process.argv[3] ?? 10);
assert(Number.isInteger(port) && port > 0 && port < 65536);
assert(Number.isInteger(players) && players >= 2 && players <= 10);
const response = await fetch(`http://127.0.0.1:${port}/`);
assert.equal(response.status, 200);
assert((await response.text()).includes('<div id="root">'));
await new Promise<void>((resolve, reject) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const send = (m: ClientMessage) => ws.send(JSON.stringify(m));
  let added = false, started = false, done = false, lastAction = '';
  const finish = (error?: Error) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    if (ws.readyState === WebSocket.OPEN) { send({ type: 'leave' }); ws.close(); }
    else ws.terminate();
    if (error) reject(error); else resolve();
  };
  const timer = setTimeout(() => finish(new Error(`${players}인 온라인 검증 시간 초과`)), 120_000);
  ws.on('error', finish);
  ws.on('close', () => { if (!done) finish(new Error('게임 완료 전에 연결 종료')); });
  ws.on('open', () => send({ type: 'create', name: 'AI 검증', title: `${players}-max smoke`, password: null,
    settings: { ...DEFAULT_ROOM_SETTINGS, maxPlayers: players, showEquity: false, showCoach: false } }));
  ws.on('message', (raw) => {
    try {
      const m = JSON.parse(raw.toString()) as ServerMessage;
      if (m.type === 'error') throw new Error(m.message);
      if (m.type === 'room' && !added) {
        added = true;
        for (let i = 0; i < players - 1; i++) send({ type: 'addBot', difficulty: 'master' });
      } else if (m.type === 'room' && m.players.length === players && !started) {
        assert.equal(m.bots.filter(Boolean).length, players - 1);
        assert(m.players.slice(1).every((name) => name.includes('최강')));
        started = true;
        send({ type: 'start' });
      } else if (m.type === 'events') {
        if (m.events.some((e) => e.t === 'handEnd')) {
          assert(started);
          console.log(`PASS: HTTP build, WebSocket room, ${players - 1} master bots, hidden player view, completed ${players}-player hand`);
          finish();
        } else if (m.view?.legal) {
          assert(!('deck' in m.view));
          assert(!('seed' in m.view));
          assert.equal(m.view.hole.length, 2);
          assert.equal(m.view.contributed.length, players);
          const key = `${m.view.handNo}/${m.view.street}/${m.view.log.length}`;
          if (key !== lastAction) {
            lastAction = key;
            send({ type: 'act', action: { type: m.view.legal.canCheck ? 'check' : 'call' } });
          }
        }
      }
    } catch (error) { finish(error as Error); }
  });
});
