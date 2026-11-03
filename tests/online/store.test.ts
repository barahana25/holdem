import { describe, expect, it } from 'vitest';
import { multiElo, Store, validateCredentials } from '../../server/store';

describe('서버 저장소', () => {
  it('가입·로그인·인증·로그아웃', () => {
    const s = new Store();
    const r = s.register('철수', 'secret1');
    expect(typeof r).toBe('object');
    if (typeof r === 'string') return;
    expect(s.auth(r.token)).toEqual({ id: r.user.id, name: '철수' });
    expect(s.register('철수', 'other12')).toMatch(/이미 있는/);
    expect(s.login('철수', 'wrong!!')).toMatch(/틀렸습니다/);
    expect(s.login('없는사람', 'secret1')).toMatch(/틀렸습니다/);
    const l = s.login('철수', 'secret1');
    expect(typeof l).toBe('object');
    if (typeof l === 'string') return;
    s.logout(l.token);
    expect(s.auth(l.token)).toBeNull();
    expect(s.auth('not-a-token')).toBeNull();
    expect(s.auth(r.token)).not.toBeNull();
  });

  it('토큰·비밀번호 원문은 DB에 없다', () => {
    const s = new Store();
    const r = s.register('영희', 'pass1234');
    if (typeof r === 'string') throw new Error(r);
    const dump = JSON.stringify((s as unknown as { db: { prepare(q: string): { all(): unknown[] } } }).db.prepare('SELECT * FROM users, sessions').all());
    expect(dump).not.toContain('pass1234');
    expect(dump).not.toContain(r.token);
  });

  it('토큰은 90일 뒤 만료', () => {
    let t = 0;
    const s = new Store(':memory:', () => t);
    const r = s.register('민수', 'secret1');
    if (typeof r === 'string') throw new Error(r);
    t = 91 * 86_400_000;
    expect(s.auth(r.token)).toBeNull();
  });

  it('이름·비밀번호 규칙', () => {
    expect(validateCredentials('a', 'secret1')).toMatch(/이름/);
    expect(validateCredentials('a b', 'secret1')).toMatch(/이름/);
    expect(validateCredentials('홀덤왕_1', '12345')).toMatch(/비밀번호/);
    expect(validateCredentials('홀덤왕_1', '123456')).toBeNull();
  });

  it('전적·업적·랭킹', () => {
    const s = new Store();
    const ids = ['a1', 'b2', 'c3'].map((n) => {
      const r = s.register(n, 'secret1');
      if (typeof r === 'string') throw new Error(r);
      return r.user.id;
    });
    s.recordHand(ids[0]!, true, 1500, 3000);
    s.recordHand(ids[0]!, false, -500, 0);
    s.recordMatch([ids[0]!, ids[2]!, ids[1]!]);
    expect(s.stats(ids[0]!)).toMatchObject({ hands: 2, handsWon: 1, net: 1000, bestPot: 3000, matches: 1, wins: 1 });
    expect(s.stats(ids[0]!).rating).toBeGreaterThan(1000);
    expect(s.stats(ids[1]!).rating).toBeLessThan(1000);
    expect(s.grant(ids[0]!, 'first_win')).toBe(true);
    expect(s.grant(ids[0]!, 'first_win')).toBe(false);
    expect(s.leaderboard().map((u) => u.name)).toEqual(['a1', 'c3', 'b2']);
    expect(s.profile('a1')?.achievements.map((a) => a.key)).toEqual(['first_win']);
    expect(s.profile('없음')).toBeNull();
  });

  it('다인원 Elo: 합은 보존, 1등은 오르고 꼴등은 내린다', () => {
    const next = multiElo([1000, 1000, 1000, 1000]);
    expect(next.reduce((a, b) => a + b, 0)).toBeCloseTo(4000, 6);
    expect(next[0]).toBeGreaterThan(1000);
    expect(next[3]).toBeLessThan(1000);
    // 강한 사람이 약한 사람을 이기면 조금만 오른다
    const [strong] = multiElo([1400, 1000]);
    const [weak] = multiElo([1000, 1400]);
    expect(strong! - 1400).toBeLessThan(weak! - 1000);
  });

  it('공유 핸드: 저장·조회, 잘못된 ID는 null', () => {
    const s = new Store();
    const id = s.saveShare('{"a":1}');
    expect(id).toMatch(/^[A-Za-z0-9_-]{8}$/);
    expect(s.getShare(id)).toBe('{"a":1}');
    expect(s.getShare('../etc')).toBeNull();
    expect(s.getShare('AAAAAAAA')).toBeNull();
  });
});
