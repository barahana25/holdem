import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { handAchievements, matchAchievements } from '../src/online/achievements';
import { ONLINE_PORT, type ServerMessage } from '../src/online/protocol';
import { clientIp, handleApi } from './api';
import { RoomPersistence } from './persist';
import { type Client, Room, type RoomHooks } from './room';
import { type PublicUser, Store } from './store';
import { parseClientMessage } from './validate';
import { loadMultiPolicy } from './multiPolicy';

try {
  const policy = loadMultiPolicy();
  console.log(policy ? `[AI] ${policy.players.join('/')}인 학습 전략 ${policy.entries}개, 학습 ${policy.iterations}회 (나머지 인원은 계산 기반)` : '[AI] 다인원 전략표 없음: 최강은 몬테카를로 판단으로 작동');
} catch (error) {
  console.warn('[AI] 다인원 전략표를 읽지 못했습니다. 몬테카를로 판단으로 작동합니다.', error);
}

// 온라인 방 서버 (D-034, D-037: 2~10명): 방 만들기/입장 + 엔진 실행. 사용: npm run dev:server (개발) / npm start (배포, dist도 같이 서빙)
// 외부 공개용 보호 장치 (D-035): 메시지 크기·속도 제한, 입력 검증, 방 개수 상한, 끊긴 연결 정리

const PORT = Number(process.env.PORT ?? ONLINE_PORT);
const DIST = resolve(process.env.DIST_DIR ?? join(process.cwd(), 'dist'));
// Managed workers accept traffic only from their owning gateway. Never expose this key to clients.
const WORKER_KEY = process.env.HOLDEM_WORKER_KEY;
const BUILD_ID = process.env.HOLDEM_BUILD_ID ?? 'standalone';
let draining = false;
const MAX_ROOMS = 300;
const MAX_MESSAGE_BYTES = 4 * 1024;
/** 1초에 이보다 많이 보내면 끊는다 */
const MAX_MESSAGES_PER_SEC = 20;
const HEARTBEAT_MS = 30_000;
/** IP 하나가 동시에 열 수 있는 연결 수 (D-052: 한 사람이 연결을 잔뜩 열어 방 상한을 채우는 것을 막는다). 학교 와이파이처럼 여럿이 IP 하나를 쓰므로 넉넉히 */
const MAX_CONN_PER_IP = 30;
/** 비우면 모든 주소에서 받는다. 외부 공개(npm run share)는 127.0.0.1로 묶어 터널로만 들어오게 한다 */
const HOST = process.env.HOST || undefined;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.ogg': 'audio/ogg',
};

const rooms = new Map<string, Room>();
/** 계정·전적·공유 저장소 (D-040). 파일 위치는 DATA_FILE로 바꿀 수 있다 */
const DATA_FILE = process.env.DATA_FILE ?? join(process.cwd(), 'data', 'holdem.db');
const store = new Store(DATA_FILE);
/** 방 상태 파일 (D-044): 재시작해도 진행 중인 게임이 이어진다. 기본은 DB 옆의 rooms.json */
const persistence = new RoomPersistence(process.env.ROOMS_FILE ?? join(dirname(DATA_FILE), 'rooms.json'), () => [...rooms.values()].filter((r) => !r.empty).map((r) => r.snapshot()));

/** 방의 핸드·매치 결과를 저장소에 반영하고 새 업적을 알린다 */
const hooks: RoomHooks = {
  handEnded(h, seats) {
    seats.forEach((c, s) => {
      if (!c?.userId || !h.inHand[s] || !h.result) return;
      const won = (h.result.won[s] ?? 0) > 0;
      store.recordHand(c.userId, won, h.result.deltas[s] ?? 0, h.result.won[s] ?? 0);
      for (const key of handAchievements(h, s, store.stats(c.userId).hands)) if (store.grant(c.userId, key)) c.send({ type: 'achievement', key });
    });
  },
  matchEnded(order, n, minRatio, winner) {
    store.recordMatch(order.filter((c) => c.userId).map((c) => c.userId!));
    for (const c of order) {
      if (!c.userId) continue;
      const keys = matchAchievements({ won: c === winner, n, minStackRatio: minRatio.get(c) ?? 1, totalMatches: store.stats(c.userId).matches });
      for (const key of keys) if (store.grant(c.userId, key)) c.send({ type: 'achievement', key });
    }
  },
};
const newRoomId = () => Array.from({ length: 5 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');

/** 방을 서버에 연결한다: 목록 갱신·닫힘·저장소 훅·상태 저장 */
function openRoom(r: Room): void {
  r.onChange = broadcastList;
  r.onEmpty = () => {
    rooms.delete(r.id);
    broadcastList();
    persistence.schedule();
  };
  r.hooks = hooks;
  r.onDirty = () => persistence.schedule();
  rooms.set(r.id, r);
}

const http = createServer((req, res) => {
  if (WORKER_KEY && req.headers['x-holdem-worker-key'] !== WORKER_KEY) {
    res.writeHead(403).end();
    return;
  }
  if ((req.url ?? '').startsWith('/api/')) {
    void handleApi(req, res, store);
    return;
  }
  let url: string;
  try {
    url = decodeURIComponent((req.url ?? '/').split('?')[0]!);
  } catch {
    url = '/';
  }
  if (url === '/healthz') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(`ok rooms=${rooms.size}`);
    return;
  }
  // 숨김·시스템 폴더(.git, NAS가 만드는 @eaDir 등)는 주지 않는다 (D-052)
  if (url.split('/').some((seg) => seg.startsWith('.') || seg.startsWith('@'))) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found');
    return;
  }
  // 빌드 결과물을 정적 파일로 서빙. dist 밖으로 나가는 경로·없는 경로는 index.html (SPA)
  let file = normalize(join(DIST, url === '/' ? 'index.html' : url));
  if (!file.startsWith(DIST + sep)) file = join(DIST, 'index.html');
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
  if (!existsSync(file)) {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(`Hold'em 온라인 서버 · 방 ${rooms.size}개 (dist 없음: npm run build)`);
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

const wss = new WebSocketServer({ server: http, maxPayload: MAX_MESSAGE_BYTES,
  verifyClient: ({ req }: { req: IncomingMessage }) => !WORKER_KEY || req.headers['x-holdem-worker-key'] === WORKER_KEY,
});
const alive = new WeakMap<WebSocket, boolean>();
const connPerIp = new Map<string, number>();

/** 공개 방 목록을 받는 연결 (방에 들어가 있지 않은 동안) */
const lobby = new Set<(m: ServerMessage) => void>();
let listTimer: ReturnType<typeof setTimeout> | null = null;
const roomList = () => [...rooms.values()].filter((r) => !r.empty).map((r) => r.summary());
function reportWorker(): void {
  if (WORKER_KEY && process.connected) process.send?.({ type: 'workerState', buildId: BUILD_ID, draining, rooms: roomList() });
}
/** 방이 자주 바뀌어도 목록은 100ms에 한 번만 보낸다 */
function broadcastList(): void {
  if (listTimer) return;
  listTimer = setTimeout(() => {
    listTimer = null;
    const msg: ServerMessage = { type: 'roomList', rooms: roomList() };
    for (const send of lobby) send(msg);
    reportWorker();
  }, 100);
}

wss.on('connection', (ws: WebSocket, req) => {
  const ip = clientIp(req);
  const opened = (connPerIp.get(ip) ?? 0) + 1;
  if (!WORKER_KEY && opened > MAX_CONN_PER_IP) {
    ws.close(1008, 'too many connections');
    return;
  }
  connPerIp.set(ip, opened);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const left = (connPerIp.get(ip) ?? 1) - 1;
    if (left > 0) connPerIp.set(ip, left);
    else connPerIp.delete(ip);
  };
  let room: Room | null = null;
  let client: Client | null = null;
  let user: PublicUser | null = null;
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
  /** 방에 들어갈 때의 이름: 로그인했으면 계정 이름, 손님이 계정 이름을 쓰면 '(손님)'을 붙인다 */
  const newClient = (name: string): Client => ({
    name: user ? user.name : store.profile(name) ? `${name.slice(0, 12)}(손님)` : name,
    send: (message) => {
      send(message);
      if (message.type === 'kicked' && room?.id === message.roomId) {
        room = null;
        client = null;
        wantsList = true;
        lobby.add(send);
        send({ type: 'roomList', rooms: roomList() });
      }
    },
    userId: user?.id ?? null,
    ip,
  });
  const leave = () => {
    if (room && client) room.leave(client);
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
    // Managed traffic is already limited at the stable gateway. A second, offset
    // one-second window here could disconnect legitimate traffic at a deploy/entry boundary.
    if (++count > MAX_MESSAGES_PER_SEC && !WORKER_KEY) {
      ws.close(1008, 'too many messages');
      return;
    }
    const msg = parseClientMessage(String(raw));
    if (!msg) return send({ type: 'error', message: '잘못된 메시지' });
    switch (msg.type) {
      case 'auth':
        user = store.auth(msg.token);
        send({ type: 'authed', user });
        break;
      case 'resume': {
        const r = rooms.get(msg.roomId);
        const c = newClient('');
        if (!r || !r.resume(msg.token, c)) return send({ type: 'error', message: '이어갈 방이 없습니다' });
        enter(r, c);
        break;
      }
      case 'chat':
        if (room && client) room.chat(client, msg.text);
        break;
      case 'react':
        if (room && client) room.react(client, msg.emoji);
        break;
      case 'prefs':
        if (room && client) room.setPrefs(client, msg.autoMuck);
        break;
      case 'show':
        if (room && client) room.show(client);
        break;
      case 'addBot':
        if (room && client) room.addBot(client, msg.difficulty);
        break;
      case 'removeBot':
        if (room && client) room.removeBot(client, msg.index);
        break;
      case 'kick':
        if (room && client) room.kick(client, msg.memberId);
        break;
      case 'rooms':
        wantsList = true;
        if (!room) {
          lobby.add(send);
          send({ type: 'roomList', rooms: roomList() });
        }
        break;
      case 'create': {
        // The gateway reserves globally unique five-character room IDs before routing a create.
        const assigned = WORKER_KEY ? req.headers['x-holdem-room-id'] : undefined;
        if (WORKER_KEY && (typeof assigned !== 'string' || !/^[A-Z0-9]{5}$/.test(assigned) || rooms.has(assigned))) {
          return send({ type: 'error', message: '방 생성 요청을 다시 시도하세요' });
        }
        leave();
        if (rooms.size >= MAX_ROOMS) return send({ type: 'error', message: '서버에 방이 너무 많습니다. 잠시 뒤 다시 시도하세요' });
        let id = typeof assigned === 'string' ? assigned : newRoomId();
        while (rooms.has(id)) id = newRoomId();
        const r = new Room(id, msg.settings, undefined, undefined, msg.title, msg.password);
        openRoom(r);
        const c = newClient(msg.name);
        enter(r, c);
        r.join(c);
        break;
      }
      case 'join': {
        const r = rooms.get(msg.roomId);
        if (!r) return send({ type: 'error', message: '방이 사라졌습니다' });
        if (r === room) return;
        const c = newClient(msg.name);
        const res = r.join(c, msg.password);
        if (typeof res === 'string') return send({ type: 'error', message: res });
        // 다른 방에 있었으면 나온다 (목록 구독은 새 방에 들어가며 끈다)
        if (room && client) room.leave(client);
        enter(r, c);
        break;
      }
      case 'settings':
        if (room && client) room.setSettings(client, msg.settings);
        break;
      case 'start':
        if (room && client) room.start(client);
        break;
      case 'takeSeat':
        if (room && client) room.takeSeat(client);
        break;
      case 'donate':
        if (room && client) room.donate(client, msg.seat, msg.amount);
        break;
      case 'act':
        if (room && client) room.act(client, msg.action);
        break;
      case 'leave':
        leave();
        break;
    }
  });
  // 연결이 끊기면 바로 빼지 않는다: 방이 자리를 지키다 돌아오면 이어 준다 (D-040)
  const close = () => {
    release();
    wantsList = false;
    lobby.delete(send);
    if (room && client) room.disconnect(client);
    room = null;
    client = null;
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

// 지난 서버가 남긴 방을 되살린다 (D-044). 사람은 60초 안에 돌아오면 같은 자리로 이어진다
for (const snap of persistence.load()) {
  try {
    openRoom(Room.restore(snap));
  } catch (e) {
    console.error(`방 ${snap.id} 복구 실패 (건너뜀):`, e);
  }
}
if (rooms.size) console.log(`방 ${rooms.size}개 복구 (${persistence.file})`);

http.listen(PORT, HOST, () => {
  const address = http.address();
  const port = typeof address === 'object' && address ? address.port : PORT;
  console.log(`Hold'em 서버: http://localhost:${port} (build=${BUILD_ID})`);
  if (WORKER_KEY && process.connected) process.send?.({ type: 'workerReady', port, buildId: BUILD_ID, protocol: 1, rooms: roomList() });
});
if (WORKER_KEY) {
  process.on('message', (message: unknown) => {
    const command = message as { type?: string };
    if (command?.type === 'drain') { draining = true; reportWorker(); }
    if (command?.type === 'activate') { draining = false; reportWorker(); }
    if (command?.type === 'shutdown') { persistence.flush(); process.exit(0); }
    // The gateway can retire only an empty worker. Existing rooms are never killed by a deploy.
    if (command?.type === 'retire' && rooms.size === 0 && wss.clients.size === 0) {
      persistence.flush();
      http.close(() => process.exit(0));
    }
  });
  // A gateway crash is not a planned deploy; save state and release orphaned workers.
  process.on('disconnect', () => { persistence.flush(); process.exit(1); });
}

// 배포 플랫폼의 종료 신호에 깔끔하게 내려간다
for (const sig of ['SIGTERM', 'SIGINT'] as const)
  process.on(sig, () => {
    persistence.flush();
    http.close(() => process.exit(0));
  });
process.on('exit', () => persistence.flush());
