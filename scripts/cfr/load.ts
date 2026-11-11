// Node(대전 실험·테스트)에서 전략표 파일을 읽어 엔진에 등록한다 (브라우저는 src/services/cfrStrategy.ts)
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { type CfrStrategy, parseStrategy, setCfrStrategy } from '../../src/engine/ai';

export const STRATEGY_PATH = 'public/ai/cfr-hu.json.gz';

export function loadStrategy(path = STRATEGY_PATH): CfrStrategy | null {
  if (!existsSync(path)) return null;
  const s = parseStrategy(JSON.parse(gunzipSync(readFileSync(path)).toString('utf8')));
  setCfrStrategy(s);
  return s;
}
