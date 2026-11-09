import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Store } from './store';

// HTTP API (D-040): 계정·랭킹·프로필·핸드 공유. 개발 중에는 vite가 /api를 이 서버로 넘긴다.

const MAX_BODY = 300 * 1024;

/** IP별 간단한 속도 제한 (분당 횟수) */
class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private readonly perMinute: number) {}
  allow(key: string): boolean {
    const now = Date.now();
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < 60_000);
    if (list.length >= this.perMinute) {
      this.hits.set(key, list);
      return false;
    }
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > 10_000) this.hits.clear();
    return true;
  }
}

const authLimit = new RateLimiter(10);
const shareLimit = new RateLimiter(20);

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'));
      } catch {
        reject(new Error('bad json'));
      }
    });
    req.on('error', reject);
  });
}

/** 공유할 수 있는 기록인지 대략 확인 (1대1 HandRecord 또는 다인원 MultiHandRecord) */
function looksLikeRecord(x: unknown): boolean {
  if (typeof x !== 'object' || x === null) return false;
  const r = x as Record<string, unknown>;
  return typeof r.id === 'string' && typeof r.handNo === 'number' && Array.isArray(r.events) && Array.isArray(r.actions) && Array.isArray(r.hole) && Array.isArray(r.board);
}

export function clientIp(req: IncomingMessage): string {
  const direct = req.socket.remoteAddress ?? '?';
  // Cloudflare 터널·개발 프록시는 이 PC(루프백)에서 접속하므로 그때만 원래 IP 헤더를 믿는다.
  // 같은 와이파이에서 포트로 바로 들어온 사람이 헤더를 꾸며 속도 제한을 피하지 못하게 (D-052)
  if (!/^(127\.|::1$|::ffff:127\.)/.test(direct)) return direct;
  const h = req.headers['cf-connecting-ip'] ?? req.headers['x-forwarded-for'];
  const v = Array.isArray(h) ? h[0] : h;
  return v?.split(',')[0]?.trim() || direct;
}

/** /api/* 요청이면 처리하고 true */
export async function handleApi(req: IncomingMessage, res: ServerResponse, store: Store): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://x');
  if (!url.pathname.startsWith('/api/')) return false;
  const ip = clientIp(req);
  const path = url.pathname;
  const token = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  try {
    if (req.method === 'POST' && (path === '/api/register' || path === '/api/login')) {
      if (!authLimit.allow(ip)) return send(res, 429, { error: '잠시 뒤 다시 시도하세요' }), true;
      const b = (await readBody(req)) as { name?: unknown; password?: unknown } | null;
      const name = typeof b?.name === 'string' ? b.name.trim() : '';
      const password = typeof b?.password === 'string' ? b.password : '';
      const r = path === '/api/register' ? store.register(name, password) : store.login(name, password);
      if (typeof r === 'string') return send(res, 400, { error: r }), true;
      return send(res, 200, { user: r.user, token: r.token, stats: store.stats(r.user.id) }), true;
    }
    if (req.method === 'POST' && path === '/api/logout') {
      store.logout(token);
      return send(res, 200, { ok: true }), true;
    }
    if (req.method === 'GET' && path === '/api/me') {
      const u = store.auth(token);
      return send(res, u ? 200 : 401, u ? { user: u, profile: store.profile(u.name) } : { error: '로그인이 필요합니다' }), true;
    }
    if (req.method === 'GET' && path === '/api/leaderboard') return send(res, 200, { users: store.leaderboard() }), true;
    if (req.method === 'GET' && path.startsWith('/api/profile/')) {
      const p = store.profile(decodeURIComponent(path.slice('/api/profile/'.length)));
      return send(res, p ? 200 : 404, p ? { profile: p } : { error: '없는 사용자입니다' }), true;
    }
    if (req.method === 'POST' && path === '/api/share') {
      if (!shareLimit.allow(ip)) return send(res, 429, { error: '잠시 뒤 다시 시도하세요' }), true;
      const b = (await readBody(req)) as { record?: unknown } | null;
      if (!looksLikeRecord(b?.record)) return send(res, 400, { error: '공유할 수 없는 기록입니다' }), true;
      return send(res, 200, { id: store.saveShare(JSON.stringify(b!.record)) }), true;
    }
    if (req.method === 'GET' && path.startsWith('/api/share/')) {
      const json = store.getShare(path.slice('/api/share/'.length));
      if (!json) return send(res, 404, { error: '공유가 없거나 만료되었습니다' }), true;
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=3600' });
      res.end(`{"record":${json}}`);
      return true;
    }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, 400, { error: (e as Error).message === 'too large' ? '너무 큽니다' : '잘못된 요청' });
  }
  return true;
}
