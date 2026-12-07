import { fork, type ChildProcess } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { join, resolve } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import type { ClientMessage, RoomSummary, ServerMessage } from '../src/online/protocol';
import { clientIp, handleApi } from './api';
import { readRelease, serveRelease, type Release } from './releases';
import { Store } from './store';
import { parseClientMessage } from './validate';

interface Worker {
  id: string; release: Release; child: ChildProcess; key: string; port: number;
  ready: boolean; failed: boolean; draining: boolean; rooms: RoomSummary[];
  bridges: Set<WebSocket>; pending: number;
}
interface Bridge { worker: Worker; socket: WebSocket; roomId: string; intentional: boolean }
interface Session {
  socket: WebSocket; bridge: Bridge | null; token: string | null; ip: string;
  wantsList: boolean; closed: boolean; queue: Promise<void>; pending: number; alive: boolean;
}
interface Options { releasesDir: string; dataDir: string; release?: string; port?: number; adminPort?: number }
const MAX_BUFFER = 2 * 1024 * 1024;
const MAX_ROOMS = 300;
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function atomicJson(path: string, value: unknown): void {
  writeFileSync(path + '.tmp', JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(path + '.tmp', path);
}
function listen(server: Server, port: number): Promise<number> {
  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', fail);
      const address = server.address();
      if (!address || typeof address === 'string') return fail(new Error('Missing listener'));
      done(address.port);
    });
  });
}

/** Stable public sockets; a room stays on its original worker until all humans leave.
 * No live poker-state migration or automatic command replay is attempted in this version.
 */
export class Gateway {
  private workers = new Map<string, Worker>();
  private owners = new Map<string, Worker>();
  private reservations = new Map<string, Worker>();
  private sessions = new Set<Session>();
  private active: Worker | null = null;
  private store: Store;
  private http: Server;
  private admin: Server;
  private wss: WebSocketServer;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private stopping = false;
  private deploying = false;
  private adminToken = randomBytes(32).toString('hex');
  private statePath: string;
  port = 0;
  adminPort = 0;

  constructor(private readonly options: Options) {
    options.dataDir = resolve(options.dataDir);
    options.releasesDir = resolve(options.releasesDir);
    mkdirSync(options.dataDir, { recursive: true });
    this.statePath = join(options.dataDir, 'gateway-state.json');
    this.store = new Store(join(options.dataDir, 'holdem.db'));
    this.http = createServer((req, res) => {
      const path = (req.url ?? '/').split('?')[0];
      if (path === '/healthz' || path === '/readyz') {
        const ready = !!this.active?.ready && !this.active.failed && !this.stopping;
        res.writeHead(path === '/readyz' && !ready ? 503 : 200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ ok: ready, protocol: 1, build: this.active?.release.id, rooms: this.owners.size }));
      } else if (path?.startsWith('/api/')) void handleApi(req, res, this.store);
      else if (this.active) serveRelease(req, res, options.releasesDir, this.active.release.id);
      else res.writeHead(503).end('Preparing server');
    });
    this.http.requestTimeout = 15_000;
    this.http.headersTimeout = 10_000;
    this.wss = new WebSocketServer({ server: this.http, maxPayload: 4096 });
    this.wss.on('connection', (ws, req) => this.connect(ws, clientIp(req)));
    this.admin = createServer((req, res) => {
      // Separate loopback listener, not forwarded by the public HTTP server or tunnel.
      if (req.headers.authorization !== `Bearer ${this.adminToken}`) { res.writeHead(403).end(); return; }
      const reply = (status: number, value: unknown) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(value)); };
      if (req.method === 'GET' && req.url === '/status') { reply(200, this.status()); return; }
      if (req.method !== 'POST' || !['/deploy', '/activate', '/retire'].includes(req.url ?? '')) { reply(404, { error: 'not found' }); return; }
      let body = ''; let tooLarge = false;
      req.on('data', (data) => { body += data; if (Buffer.byteLength(body) > 1024) { tooLarge = true; req.destroy(); } });
      req.on('error', () => {});
      req.on('end', () => {
        if (tooLarge) return;
        void (async () => {
          try {
            const input = JSON.parse(body);
            if (typeof input.id !== 'string') throw new Error('Missing ID');
            if (req.url === '/deploy') await this.deploy(input.id);
            else if (req.url === '/activate') this.activate(input.id);
            else await this.retire(input.id);
            reply(200, this.status());
          } catch (error) { reply(409, { error: (error as Error).message }); }
        })();
      });
    });
    this.admin.requestTimeout = 15_000;
    this.admin.headersTimeout = 10_000;
  }

  async start(): Promise<void> {
    try {
      if (existsSync(this.statePath)) {
        const state = JSON.parse(readFileSync(this.statePath, 'utf8'));
        if (state.version !== 1 || !Array.isArray(state.workers) || !state.workers.length) throw new Error('Invalid gateway state');
        for (const entry of state.workers) {
          if (!/^[0-9a-f]{16}$/.test(entry.id)) throw new Error('Invalid worker ID');
          await this.boot(readRelease(this.options.releasesDir, entry.release), entry.id);
        }
        const active = this.workers.get(state.active);
        if (!active) throw new Error('Saved active worker is missing');
        this.select(active);
      } else {
        if (!this.options.release) throw new Error('First start requires --release=<id>');
        await this.deploy(this.options.release);
      }
      this.port = await listen(this.http, this.options.port ?? 5300);
      this.adminPort = await listen(this.admin, this.options.adminPort ?? 0);
      atomicJson(join(this.options.dataDir, 'control.json'), { pid: process.pid, port: this.port, adminPort: this.adminPort, token: this.adminToken });
      this.heartbeat = setInterval(() => {
        for (const session of this.sessions) {
          if (!session.alive) { session.socket.terminate(); continue; }
          session.alive = false;
          session.socket.ping();
        }
      }, 30_000);
    } catch (error) { await this.close(); throw error; }
  }

  private saveState(active = this.active): void {
    atomicJson(this.statePath, { version: 1, active: active?.id,
      workers: [...this.workers.values()].map((w) => ({ id: w.id, release: w.release.id })) });
  }

  private async boot(release: Release, id = randomBytes(8).toString('hex')): Promise<Worker> {
    const key = randomBytes(32).toString('hex');
    const child = fork(join(release.dir, 'server/index.ts'), [], {
      execArgv: ['--import', 'tsx'], cwd: release.dir, windowsHide: true, stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      env: { ...process.env, PORT: '0', HOST: '127.0.0.1', DATA_FILE: join(this.options.dataDir, 'holdem.db'),
        ROOMS_FILE: join(this.options.dataDir, 'workers', id, 'rooms.json'), DIST_DIR: join(release.dir, 'dist'),
        HOLDEM_WORKER_KEY: key, HOLDEM_BUILD_ID: release.id },
    });
    const worker: Worker = { id, release, child, key, port: 0, ready: false, failed: false, draining: true, rooms: [], bridges: new Set(), pending: 0 };
    this.workers.set(id, worker);
    try {
      await new Promise<void>((done, fail) => {
        const timer = setTimeout(() => fail(new Error('Worker readiness timed out')), 30_000);
        const reject = (error: Error) => { clearTimeout(timer); fail(error); };
        child.once('error', reject);
        child.once('exit', () => reject(new Error('Worker exited before ready')));
        child.on('message', (raw: unknown) => {
          const message = raw as { type: string; protocol: number; port: number; buildId: string; rooms: RoomSummary[] };
          if (message?.type !== 'workerReady' && message?.type !== 'workerState') return;
          try {
            if (!Array.isArray(message.rooms)) throw new Error('Invalid worker room list');
            this.updateRooms(worker, message.rooms);
            if (message.type === 'workerReady' && !worker.ready) {
              if (message.protocol !== 1 || message.buildId !== release.id || !(message.port > 0)) throw new Error('Worker protocol mismatch');
              worker.port = message.port; worker.ready = true;
              clearTimeout(timer); done();
            }
          } catch (error) {
            worker.failed = true; worker.ready = false;
            child.kill(); reject(error as Error);
          }
        });
      });
    } catch (error) {
      child.kill(); this.workers.delete(id);
      for (const [room, owner] of this.owners) if (owner === worker) this.owners.delete(room);
      throw error;
    }
    child.on('exit', () => {
      worker.failed = true; worker.ready = false;
      // Keep ownership, rather than silently routing a lost room to an unrelated worker.
      this.broadcastList();
    });
    return worker;
  }

  private updateRooms(worker: Worker, rooms: RoomSummary[]): void {
    for (const room of rooms) {
      const owner = this.owners.get(room.id) ?? this.reservations.get(room.id);
      if (owner && owner !== worker) throw new Error(`Duplicate room ID: ${room.id}`);
    }
    for (const [id, owner] of this.owners) if (owner === worker && !rooms.some((r) => r.id === id)) this.owners.delete(id);
    worker.rooms = rooms;
    for (const room of rooms) this.owners.set(room.id, worker);
    this.broadcastList();
  }

  async deploy(id: string): Promise<void> {
    if (this.deploying) throw new Error('A deployment is already in progress');
    if (this.workers.size >= 8) throw new Error('Retire empty workers before another deployment (maximum 8)');
    this.deploying = true;
    let worker: Worker | undefined;
    try {
      const release = readRelease(this.options.releasesDir, id);
      // Mutable dependencies are not upgraded underneath retained workers.
      if (this.active && readFileSync(join(release.dir, 'package-lock.json'), 'utf8') !== readFileSync(join(this.active.release.dir, 'package-lock.json'), 'utf8')) {
        throw new Error('Dependency changes need a separate installation; live deploy rejected');
      }
      worker = await this.boot(release);
      this.select(worker);
    } catch (error) {
      if (worker && this.active !== worker) { this.workers.delete(worker.id); worker.child.kill(); }
      throw error;
    } finally { this.deploying = false; }
  }

  private select(worker: Worker): void {
    if (!worker.ready || worker.failed) throw new Error('Worker is not ready');
    this.saveState(worker); // Commit before publishing a new destination.
    this.active = worker;
    for (const w of this.workers.values()) {
      w.draining = w !== worker;
      if (w.child.connected) w.child.send({ type: w.draining ? 'drain' : 'activate' });
    }
    this.broadcastList();
  }

  activate(id: string): void {
    if (this.deploying) throw new Error('Deployment in progress');
    const worker = this.workers.get(id);
    if (!worker) throw new Error('Unknown worker');
    this.select(worker); // Rollback changes only new-room placement; never terminates rooms.
  }

  async retire(id: string): Promise<void> {
    if (this.deploying) throw new Error('Deployment in progress');
    const worker = this.workers.get(id);
    if (!worker || worker === this.active) throw new Error('Cannot retire the active or an unknown worker');
    if (worker.rooms.length || worker.pending || worker.bridges.size || [...this.owners.values(), ...this.reservations.values()].includes(worker)) {
      throw new Error('Worker still owns rooms or connections; retirement refused');
    }
    if (worker.child.exitCode === null && !worker.child.killed) {
      await new Promise<void>((done, fail) => {
        const timer = setTimeout(() => fail(new Error('Worker is not empty yet; retry retirement')), 3000);
        worker.child.once('exit', () => { clearTimeout(timer); done(); });
        worker.child.send({ type: 'retire' });
      });
    }
    this.workers.delete(id);
    this.saveState();
  }

  status() {
    return { port: this.port, active: this.active?.id, connections: this.sessions.size,
      workers: [...this.workers.values()].map((w) => ({ id: w.id, release: w.release.id, pid: w.child.pid,
        ready: w.ready, failed: w.failed, draining: w.draining, rooms: w.rooms.map((r) => ({ id: r.id, status: r.status, players: r.players })),
        connections: w.bridges.size, pending: w.pending })) };
  }

  private send(session: Session, message: ServerMessage): void {
    if (session.closed || session.socket.readyState !== WebSocket.OPEN) return;
    if (session.socket.bufferedAmount > MAX_BUFFER) { session.socket.close(1013, 'slow client'); return; }
    session.socket.send(JSON.stringify(message));
  }
  private list(session: Session): void {
    if (session.wantsList && !session.bridge) this.send(session, { type: 'roomList',
      rooms: [...this.workers.values()].filter((w) => w.ready && !w.failed).flatMap((w) => w.rooms) });
  }
  private broadcastList(): void { for (const session of this.sessions) this.list(session); }

  private connect(socket: WebSocket, ip: string): void {
    if (this.stopping || [...this.sessions].filter((s) => s.ip === ip).length >= 30) { socket.close(1008, 'connection limit'); return; }
    const session: Session = { socket, bridge: null, token: null, ip, wantsList: false, closed: false, queue: Promise.resolve(), pending: 0, alive: true };
    this.sessions.add(session);
    let start = Date.now(); let count = 0;
    socket.on('pong', () => { session.alive = true; });
    socket.on('error', () => {});
    socket.on('message', (data, binary) => {
      const now = Date.now();
      if (now - start >= 1000) { start = now; count = 0; }
      if (++count > 20 || session.pending >= 32) { socket.close(1008, 'message limit'); return; }
      const message = binary ? null : parseClientMessage(data.toString());
      if (!message) { this.send(session, { type: 'error', message: '잘못된 메시지' }); return; }
      session.pending++;
      session.queue = session.queue.then(async () => { if (!session.closed) await this.route(session, message); })
        .catch((error) => { console.warn('[gateway] request:', (error as Error).message); this.send(session, { type: 'error', message: '요청을 처리하지 못했습니다. 잠시 후 다시 시도하세요.' }); })
        .finally(() => { session.pending--; });
    });
    socket.on('close', () => {
      session.closed = true; this.sessions.delete(session);
      if (session.bridge) this.detach(session.bridge, false);
      session.bridge = null;
    });
  }

  private detach(bridge: Bridge, leave: boolean): void {
    bridge.intentional = true;
    if (bridge.socket.readyState === WebSocket.OPEN) {
      if (leave) bridge.socket.send(JSON.stringify({ type: 'leave' }));
      bridge.socket.close();
    } else bridge.socket.terminate();
  }

  private async route(session: Session, message: ClientMessage): Promise<void> {
    if (message.type === 'rooms') { session.wantsList = true; this.list(session); return; }
    if (message.type === 'auth') {
      session.token = message.token;
      this.send(session, { type: 'authed', user: this.store.auth(message.token) });
      if (session.bridge?.socket.readyState === WebSocket.OPEN) session.bridge.socket.send(JSON.stringify(message));
      return;
    }
    if (message.type === 'leave') {
      if (session.bridge) this.detach(session.bridge, true);
      session.bridge = null; this.list(session); return;
    }
    if (message.type === 'create' || message.type === 'join' || message.type === 'resume') {
      let roomId: string;
      let worker: Worker | undefined | null;
      if (message.type === 'create') {
        if (this.owners.size + this.reservations.size >= MAX_ROOMS) { this.send(session, { type: 'error', message: '서버에 방이 너무 많습니다' }); return; }
        worker = this.active;
        do { roomId = Array.from({ length: 5 }, () => ROOM_ALPHABET[randomInt(ROOM_ALPHABET.length)]).join(''); }
        while (this.owners.has(roomId) || this.reservations.has(roomId));
      } else {
        roomId = message.roomId;
        if (session.bridge?.roomId === roomId) return;
        worker = this.owners.get(roomId) ?? this.reservations.get(roomId);
      }
      if (!worker?.ready || worker.failed) { this.send(session, { type: 'error', message: '방 서버를 사용할 수 없습니다. 잠시 후 다시 시도하세요.' }); return; }
      if (message.type === 'create') this.reservations.set(roomId, worker);
      worker.pending++;
      try { await this.attach(session, worker, roomId, message); }
      finally { worker.pending--; if (message.type === 'create') this.reservations.delete(roomId); }
      return;
    }
    if (session.bridge?.socket.readyState === WebSocket.OPEN) {
      if (session.bridge.socket.bufferedAmount > MAX_BUFFER) throw new Error('Worker backpressure');
      session.bridge.socket.send(JSON.stringify(message));
    }
  }

  private async attach(session: Session, worker: Worker, roomId: string, message: ClientMessage): Promise<void> {
    const socket = new WebSocket(`ws://127.0.0.1:${worker.port}`, { handshakeTimeout: 5000,
      headers: { 'x-holdem-worker-key': worker.key, 'x-holdem-room-id': roomId, 'x-forwarded-for': session.ip } });
    const bridge: Bridge = { worker, socket, roomId, intentional: false };
    worker.bridges.add(socket);
    let committed = false;
    try {
      await new Promise<void>((done, fail) => {
        const timer = setTimeout(() => fail(new Error('Room entry timed out')), 8000);
        const reject = (error: Error) => { clearTimeout(timer); fail(error); };
        socket.on('error', reject);
        socket.on('close', () => {
          worker.bridges.delete(socket);
          if (!committed) reject(new Error('Worker closed during entry'));
          if (committed && !bridge.intentional && !session.closed && session.bridge === bridge) {
            session.socket.close(1012, 'game worker unavailable'); // Actual failure, not a deployment.
          }
        });
        socket.on('open', () => {
          if (session.closed) { reject(new Error('Client left')); return; }
          if (session.token) socket.send(JSON.stringify({ type: 'auth', token: session.token }));
          socket.send(JSON.stringify(message));
        });
        socket.on('message', (raw) => {
          let response: ServerMessage;
          try {
            response = JSON.parse(raw.toString()) as ServerMessage;
            if (!response || typeof response.type !== 'string') throw new Error('Invalid response');
          } catch { socket.terminate(); reject(new Error('Invalid worker response')); return; }
          if (response.type === 'authed' || response.type === 'roomList') return;
          if (!committed) {
            if (response.type === 'error') { this.send(session, response); clearTimeout(timer); done(); this.detach(bridge, false); return; }
            if (response.type !== 'joined') return;
            if (session.closed) { this.detach(bridge, false); reject(new Error('Client left')); return; }
            if (response.roomId !== roomId) { reject(new Error('Worker returned an unexpected room')); return; }
            const previous = session.bridge;
            session.bridge = bridge;
            committed = true;
            this.owners.set(roomId, worker);
            if (previous) this.detach(previous, true);
            clearTimeout(timer); done();
          }
          if (session.bridge !== bridge) return;
          this.send(session, response);
          if (response.type === 'kicked') {
            session.bridge = null; this.detach(bridge, false); session.wantsList = true; this.list(session);
          }
        });
      });
    } catch (error) { this.detach(bridge, false); throw error; }
  }

  async close(): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    if (this.heartbeat) clearInterval(this.heartbeat);
    for (const session of this.sessions) session.socket.terminate();
    this.wss.close(); this.http.close(); this.admin.close();
    this.http.closeAllConnections(); this.admin.closeAllConnections();
    await Promise.all([...this.workers.values()].map((w) => new Promise<void>((done) => {
      if (w.child.exitCode !== null || w.child.signalCode !== null) { done(); return; }
      const timer = setTimeout(() => { w.child.kill(); done(); }, 3000);
      w.child.once('exit', () => { clearTimeout(timer); done(); });
      if (w.child.connected) w.child.send({ type: 'shutdown' }); else w.child.kill();
    })));
    this.store.close();
  }
}
