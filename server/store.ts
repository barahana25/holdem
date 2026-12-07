import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// 서버 저장소 (D-040): 계정·세션·전적·업적·공유 핸드. Node 내장 SQLite라 별도 설치가 없다.
// 비밀번호는 scrypt(솔트 16바이트)로, 세션 토큰은 SHA-256으로만 저장한다 — DB가 새어도 원문이 없다.

export interface PublicUser {
  id: number;
  name: string;
}

export interface UserStats {
  matches: number;
  wins: number;
  hands: number;
  handsWon: number;
  net: number;
  bestPot: number;
  rating: number;
}

export interface Profile extends PublicUser, UserStats {
  createdAt: number;
  achievements: { key: string; at: number }[];
}

const NAME_RE = /^[0-9A-Za-z가-힣_]{2,16}$/;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const SCRYPT = { N: 16384, r: 8, p: 1 } as const;

function hashPassword(pw: string, salt = randomBytes(16)): string {
  return `${salt.toString('hex')}:${scryptSync(pw, salt, 32, SCRYPT).toString('hex')}`;
}

function checkPassword(pw: string, stored: string): boolean {
  const [saltHex, hashHex] = stored.split(':');
  if (!saltHex || !hashHex) return false;
  const want = Buffer.from(hashHex, 'hex');
  const got = scryptSync(pw, Buffer.from(saltHex, 'hex'), want.length, SCRYPT);
  return timingSafeEqual(want, got);
}

/** 이름·비밀번호 규칙 (화면에도 같은 문구를 보인다) */
export function validateCredentials(name: unknown, password: unknown): string | null {
  if (typeof name !== 'string' || !NAME_RE.test(name)) return '이름은 2~16자 (한글·영문·숫자·_)';
  if (typeof password !== 'string' || password.length < 6 || password.length > 64) return '비밀번호는 6~64자';
  return null;
}

export class Store {
  private readonly db: DatabaseSync;

  constructor(file = ':memory:', private readonly now: () => number = Date.now) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    // Different room workers share this local database, but never a rooms.json file.
    this.db.exec('PRAGMA busy_timeout = 5000');
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, pw TEXT NOT NULL, created INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, created INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS stats (
        user_id INTEGER PRIMARY KEY, matches INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0,
        hands INTEGER NOT NULL DEFAULT 0, hands_won INTEGER NOT NULL DEFAULT 0, net INTEGER NOT NULL DEFAULT 0,
        best_pot INTEGER NOT NULL DEFAULT 0, rating REAL NOT NULL DEFAULT 1000
      );
      CREATE TABLE IF NOT EXISTS achievements (
        user_id INTEGER NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, key)
      );
      CREATE TABLE IF NOT EXISTS shares (
        id TEXT PRIMARY KEY, json TEXT NOT NULL, created INTEGER NOT NULL
      );
    `);
  }

  // ── 계정 ──
  register(name: string, password: string): { user: PublicUser; token: string } | string {
    const bad = validateCredentials(name, password);
    if (bad) return bad;
    if (this.db.prepare('SELECT 1 FROM users WHERE name = ?').get(name)) return '이미 있는 이름입니다';
    const passwordHash = hashPassword(password);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const r = this.db.prepare('INSERT INTO users (name, pw, created) VALUES (?, ?, ?)').run(name, passwordHash, this.now());
      const id = Number(r.lastInsertRowid);
      this.db.prepare('INSERT INTO stats (user_id) VALUES (?)').run(id);
      const result = { user: { id, name }, token: this.newSession(id) };
      this.db.exec('COMMIT');
      return result;
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  login(name: string, password: string): { user: PublicUser; token: string } | string {
    const row = this.db.prepare('SELECT id, name, pw FROM users WHERE name = ?').get(name) as { id: number; name: string; pw: string } | undefined;
    // 없는 이름도 같은 시간이 걸리게 한 번 계산한다 (이름 존재 여부를 응답 시간으로 알 수 없게)
    const ok = row ? checkPassword(password, row.pw) : (checkPassword(password, hashPassword('x')), false);
    if (!row || !ok) return '이름 또는 비밀번호가 틀렸습니다';
    return { user: { id: row.id, name: row.name }, token: this.newSession(row.id) };
  }

  private newSession(userId: number): string {
    const token = randomBytes(32).toString('hex');
    this.db.prepare('INSERT INTO sessions (token, user_id, created) VALUES (?, ?, ?)').run(sha(token), userId, this.now());
    return token;
  }

  /** 토큰 → 사용자 (90일 지나면 만료) */
  auth(token: unknown): PublicUser | null {
    if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return null;
    const row = this.db
      .prepare('SELECT u.id, u.name, s.created FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?')
      .get(sha(token)) as { id: number; name: string; created: number } | undefined;
    if (!row) return null;
    if (this.now() - row.created > 90 * 86_400_000) {
      this.logout(token);
      return null;
    }
    return { id: row.id, name: row.name };
  }

  logout(token: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token = ?').run(sha(token));
  }

  // ── 전적 ──
  recordHand(userId: number, won: boolean, delta: number, potWon: number): void {
    this.db
      .prepare('UPDATE stats SET hands = hands + 1, hands_won = hands_won + ?, net = net + ?, best_pot = MAX(best_pot, ?) WHERE user_id = ?')
      .run(won ? 1 : 0, delta, potWon, userId);
  }

  /** 매치 결과: 등수 순서(1등 먼저)의 로그인 사용자들. 레이팅은 다인원 Elo (D-040) */
  recordMatch(order: number[]): void {
    if (!order.length) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const ratings = order.map((id) => (this.db.prepare('SELECT rating FROM stats WHERE user_id = ?').get(id) as { rating: number }).rating);
      const next = multiElo(ratings);
      order.forEach((id, i) => {
        this.db.prepare('UPDATE stats SET matches = matches + 1, wins = wins + ?, rating = ? WHERE user_id = ?').run(i === 0 ? 1 : 0, next[i]!, id);
      });
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  stats(userId: number): UserStats {
    const r = this.db.prepare('SELECT * FROM stats WHERE user_id = ?').get(userId) as Record<string, number>;
    return { matches: r.matches!, wins: r.wins!, hands: r.hands!, handsWon: r.hands_won!, net: r.net!, bestPot: r.best_pot!, rating: Math.round(r.rating!) };
  }

  /** 새로 얻었으면 true */
  grant(userId: number, key: string): boolean {
    const r = this.db.prepare('INSERT OR IGNORE INTO achievements (user_id, key, at) VALUES (?, ?, ?)').run(userId, key, this.now());
    return Number(r.changes) > 0;
  }

  profile(name: string): Profile | null {
    const u = this.db.prepare('SELECT id, name, created FROM users WHERE name = ?').get(name) as { id: number; name: string; created: number } | undefined;
    if (!u) return null;
    const achievements = this.db.prepare('SELECT key, at FROM achievements WHERE user_id = ? ORDER BY at').all(u.id) as { key: string; at: number }[];
    return { id: u.id, name: u.name, createdAt: u.created, ...this.stats(u.id), achievements };
  }

  /** 랭킹: 레이팅 순 (1게임 이상) */
  leaderboard(limit = 50): (PublicUser & UserStats)[] {
    const rows = this.db
      .prepare('SELECT u.id, u.name, s.* FROM stats s JOIN users u ON u.id = s.user_id WHERE s.matches > 0 ORDER BY s.rating DESC, s.wins DESC LIMIT ?')
      .all(limit) as Record<string, number | string>[];
    return rows.map((r) => ({
      id: r.id as number,
      name: r.name as string,
      matches: r.matches as number,
      wins: r.wins as number,
      hands: r.hands as number,
      handsWon: r.hands_won as number,
      net: r.net as number,
      bestPot: r.best_pot as number,
      rating: Math.round(r.rating as number),
    }));
  }

  // ── 공유 핸드 ──
  saveShare(json: string): string {
    const id = randomBytes(6).toString('base64url');
    this.db.prepare('INSERT INTO shares (id, json, created) VALUES (?, ?, ?)').run(id, json, this.now());
    // 30일 지난 공유는 지운다
    this.db.prepare('DELETE FROM shares WHERE created < ?').run(this.now() - 30 * 86_400_000);
    return id;
  }

  getShare(id: string): string | null {
    if (!/^[A-Za-z0-9_-]{8}$/.test(id)) return null;
    const r = this.db.prepare('SELECT json FROM shares WHERE id = ?').get(id) as { json: string } | undefined;
    return r?.json ?? null;
  }

  close(): void {
    this.db.close();
  }
}

/**
 * 다인원 Elo: 등수가 앞인 사람이 뒤의 모든 사람을 "이긴" 것으로 보고 쌍마다 기대 승률과 비교한다.
 * K는 상대 수로 나눠 인원이 많아도 한 판의 변동이 너무 커지지 않게 한다.
 */
export function multiElo(ratings: readonly number[], k = 32): number[] {
  const n = ratings.length;
  if (n < 2) return ratings.slice();
  const kk = k / (n - 1);
  return ratings.map((ri, i) => {
    let d = 0;
    ratings.forEach((rj, j) => {
      if (i === j) return;
      const expected = 1 / (1 + 10 ** ((rj - ri) / 400));
      const actual = i < j ? 1 : 0;
      d += kk * (actual - expected);
    });
    return ri + d;
  });
}
