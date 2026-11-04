// 시드 지정 가능한 난수 생성기 (D-006)
// sfc32: 128비트 상태, 32비트 연산만 사용. 문자열 시드는 cyrb128 해시로 상태를 만든다.

export interface Rng {
  /** [0, 2^32) 정수 */
  nextU32(): number;
  /** [0, 1) 실수 */
  next(): number;
  /** [0, n) 정수 */
  int(n: number): number;
}

/** 문자열 → 32비트 정수 4개 (cyrb128) */
export function hashSeed(seed: string): [number, number, number, number] {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < seed.length; i++) {
    const k = seed.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

export function createRng(seed: string): Rng {
  let [a, b, c, d] = hashSeed(seed);

  const nextU32 = (): number => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    const t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    const out = (t + d) | 0;
    c = (c + out) | 0;
    return out >>> 0;
  };

  // 초기 상태의 상관을 없애기 위해 몇 번 버린다
  for (let i = 0; i < 12; i++) nextU32();

  return {
    nextU32,
    next: () => nextU32() / 4294967296,
    int: (n) => Math.floor((nextU32() / 4294967296) * n),
  };
}

/** 용도별 스트림 분리: deriveSeed(match, 'deck', 3) → "match/deck/3" */
export function deriveSeed(seed: string, ...parts: (string | number)[]): string {
  return [seed, ...parts].join('/');
}

/** 새 매치 시드 (사용자가 지정하지 않을 때). 온라인 덱도 이 시드로 섞으므로 예측할 수 없게 암호학적 난수 128비트를 쓴다 */
export function randomSeed(): string {
  // 엔진은 플랫폼 타입 없이 컴파일하므로(tsconfig.engine) Web Crypto를 globalThis로 꺼낸다 — 브라우저·워커·Node 19+ 공통
  const { crypto } = globalThis as unknown as { crypto: { getRandomValues(a: Uint8Array): Uint8Array } };
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}
