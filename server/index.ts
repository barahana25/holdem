import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Seat } from '../src/engine/game';
import { type ClientMessage, ONLINE_PORT, type ServerMessage } from '../src/online/protocol';
import { type Client, Room } from './room';

// 온라인 1대1 서버 (D-034): 방 만들기/입장 + 엔진 실행. 사용: npm run dev:server (개발) / tsx server/index.ts (배포, dist도 같이 서빙)

const PORT = Number(process.env.PORT ?? ONLINE_PORT);
const DIST = join(process.cwd(), 'dist');
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png' };

const rooms = new Map<string, Room>();
const newRoomId = () => Array.from({ length: 5 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');

const http = createServer((req, res) => {
  // 빌드 결과물이 있으면 정적 파일로 서빙 (없으면 개발 중: vite가 담당)
  const url = (req.url ?? '/').split('?')[0]!;
  let file = normalize(join(DIST, url === '/' ? 'index.html' : url));
  if (!file.startsWith(DIST)) file = join(DIST, 'index.html');
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
  if (!existsSync(file)) {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(`Hold'em Lab 온라인 서버 · 방 ${rooms.size}개`);
    return;
  }
  res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
});

const wss = new WebSocketServer({ server: http });

wss.on('connection', (ws: WebSocket) => {
  let room: Room | null = null;
  let seat: Seat | null = null;
  const send = (m: ServerMessage) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));
  const leave = () => {
    if (room && seat !== null) {
      room.leave(seat);
      if (!room.clients[0] && !room.clients[1]) rooms.delete(room.id);
    }
    room = null;
    seat = null;
  };

  ws.on('message', (raw) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(raw)) as ClientMessage;
    } catch {
      return send({ type: 'error', message: '잘못된 메시지' });
    }
    const name = 'name' in msg ? String(msg.name).slice(0, 16).trim() || '손님' : '';
    const client: Client = { name, send };
    switch (msg.type) {
      case 'create': {
        leave();
        let id = newRoomId();
        while (rooms.has(id)) id = newRoomId();
        room = new Room(id);
        rooms.set(id, room);
        seat = room.join(client);
        break;
      }
      case 'join': {
        leave();
        const r = rooms.get(String(msg.roomId).toUpperCase());
        if (!r) return send({ type: 'error', message: '그 코드의 방이 없습니다' });
        const s = r.join(client);
        if (s === null) return send({ type: 'error', message: '방이 꽉 찼습니다' });
        room = r;
        seat = s;
        break;
      }
      case 'act':
        if (room && seat !== null) room.act(seat, msg.action);
        break;
      case 'next':
        if (room && seat !== null) room.next(seat);
        break;
      case 'leave':
        leave();
        break;
    }
  });
  ws.on('close', leave);
});

http.listen(PORT, () => console.log(`온라인 서버: http://localhost:${PORT}  (ws 동일 포트)`));
