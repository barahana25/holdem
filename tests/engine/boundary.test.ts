import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// 아키텍처 원칙 1: src/engine은 React·UI·브라우저 저장소에 의존하면 안 된다.
const FORBIDDEN = /from\s+['"](react|react-dom|zustand|recharts|framer-motion|dexie)(\/[^'"]*)?['"]/;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
  });
}

describe('엔진 경계', () => {
  it('src/engine 아래 파일은 UI 라이브러리를 import하지 않는다', () => {
    const offenders = walk('src/engine').filter((f) => FORBIDDEN.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
