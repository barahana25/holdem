import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { ONLINE_PORT, type ServerMessage } from '../src/online/protocol';
import { type Client, Room } from './room';
import { parseClientMessage } from './validate';

// 온라인 방 서버 (D-034, D-037: 2~10명): 방 만들기/입장 + 엔진 실행. 사용: npm run dev:server (개발) / npm start (배포, dist도 같이 서빙)
// 외부 공개용 보호 장치 (D-035): 메시지 크기·속도 제한, 입력 검증, 방 개수 상한, 끊긴 연결 정리

const PORT = Number(process.env.PORT ?? ONLINE_PORT);
const DIST = join(process.cwd(), 'dist');
const MAX_ROOMS = 300;
const MAX_MESSAGE_BYTES = 4 * 1024;
/** 1초에 이보다 많이 보내면 끊는다 */
const MAX_MESSAGES_PER_SEC = 20;
const HEARTBEAT_MS = 30_000;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const rooms = new Map<string, Room>();
const newRoomId = () => Array.from({ length: 5 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');

const http = createServer((req, res) => {
  const url = decodeURIComponent((req.url ?? '/').split('?')[0]!);
  if (url === '/healthz') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(`ok rooms=${rooms.size}`);
    return;
  }
  // 빌드 결과물을 정적 파일로 서빙. dist 밖으로 나가는 경로·없는 경로는 index.html (SPA)
  let file = normalize(join(DIST, url === '/' ? 'index.html' : url));
  if (!file.startsWith(DIST + sep)) file = join(DIST, 'index.html');
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
  if (!existsSync(file)) {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(`Hold'em Lab 온라인 서버 · 방 ${rooms.size}개 (dist 없음: npm run build)`);
    return;
  }
  const headers: Record<string, string> = {
    'content-type': MIME[extname(file)] ?? 'application/octet-stream',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  };
  // 해시가 붙은 빌드 산출물은 오래 캐시, index.html은 매번 확인
  headers['cache-control'] = file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache';
  res.writeHead(200, headers);
  createReadStream(file).pipe(res);
});

const wss = new WebSocketServer({ server: http, maxPayload: MAX_MESSAGE_BYTES });
const alive = new WeakMap<WebSocket, boolean>();

/** 공개 방 목록을 받는 연결 (방에 들어가 있지 않은 동안) */
const lobby = new Set<(m: ServerMessage) => void>();
let listTimer: ReturnType<typeof setTimeout> | null = null;
const roomList = () => [...rooms.values()].filter((r) => !r.empty).map((r) => r.summary());
/** 방이 자주 바뀌어도 목록은 100ms에 한 번만 보낸다 */
function broadcastList(): void {
  if (listTimer) return;
  listTimer = setTimeout(() => {
    listTimer = null;
    const msg: ServerMessage = { type: 'roomList', rooms: roomList() };
    for (const send of lobby) send(msg);
  }, 100);
}

wss.on('connection', (ws: WebSocket) => {
  let room: Room | null = null;
  let client: Client | null = null;
  let wantsList = false;
  let windowStart = Date.now();
  let count = 0;
  alive.set(ws, true);
  ws.on('pong', () => alive.set(ws, true));

  const send = (m: ServerMessage) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));
  const enter = (r: Room, c: Client) => {
    room = r;
    client = c;
    lobby.delete(send);
  };
  const leave = () => {
    if (room && client) {
      room.leave(client);
      if (room.empty) {
        room.dispose();
        rooms.delete(room.id);
        broadcastList();
      }
    }
    room = null;
    client = null;
    if (wantsList) {
      lobby.add(send);
      send({ type: 'roomList', rooms: roomList() });
    }
  };

  ws.on('message', (raw) => {
    // 속도 제한
    const now = Date.now();
    if (now - windowStart > 1000) {
      windowStart = now;
      count = 0;
    }
    if (++count > MAX_MESSAGES_PER_SEC) {
      ws.close(1008, 'too many messages');
      return;
    }
    const msg = parseClientMessage(String(raw));
    if (!msg) return send({ type: 'error', message: '잘못된 메시지' });
    switch (msg.type) {
      case 'rooms':
        wantsList = true;
        if (!room) {
          lobby.add(send);
          send({ type: 'roomList', rooms: roomList() });
        }
        break;
      case 'create': {
        leave();
        if (rooms.size >= MAX_ROOMS) return send({ type: 'error', message: '서버에 방이 너무 많습니다. 잠시 뒤 다시 시도하세요' });
        let id = newRoomId();
        while (rooms.has(id)) id = newRoomId();
        const r = new Room(id, msg.settings, undefined, undefined, msg.title, msg.password);
        r.onChange = broadcastList;
        rooms.set(id, r);
        const c: Client = { name: msg.name, send };
        enter(r, c);
        r.join(c);
        break;
      }
      case 'join': {
        const r = rooms.get(msg.roomId);
        if (!r) return send({ type: 'error', message: '방이 사라졌습니다' });
        if (r === room) return;
        const c: Client = { name: msg.name, send };
        const res = r.join(c, msg.password);
        if (typeof res === 'string') return send({ type: 'error', message: res });
        // 다른 방에 있었으면 나온다 (목록 구독은 새 방에 들어가며 끈다)
        if (room && client) {
          const prev: Room = room;
          prev.leave(client);
          if (prev.empty) {
            prev.dispose();
            rooms.delete(prev.id);
          }
        }
        enter(r, c);
        break;
      }
      case 'settings':
        if (room && client) room.setSettings(client, msg.settings);
        break;
      case 'start':
        if (room && client) room.start(client);
        break;
      case 'act':
        if (room && client) room.act(client, msg.action);
        break;
      case 'leave':
        leave();
        break;
    }
  });
  const close = () => {
    wantsList = false;
    lobby.delete(send);
    leave();
  };
  ws.on('close', close);
  ws.on('error', close);
});

// 응답 없는 연결 정리 (모바일 절전·네트워크 끊김으로 close가 안 오는 경우)
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (alive.get(ws) === false) {
      ws.terminate();
      continue;
    }
    alive.set(ws, false);
    ws.ping();
  }
}, HEARTBEAT_MS);
wss.on('close', () => clearInterval(heartbeat));

http.listen(PORT, () => console.log(`Hold'em Lab 서버: http://localhost:${PORT}  (WebSocket 같은 포트, dist ${existsSync(DIST) ? '서빙' : '없음'})`));

// 배포 플랫폼의 종료 신호에 깔끔하게 내려간다
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => http.close(() => process.exit(0)));
