import { create } from 'zustand';
import { type CfrStrategyFile, cfrStrategyLoaded, parseStrategy, setCfrStrategy } from '../engine/ai';

// "최강" 난이도의 학습한 전략표(D-058)를 브라우저에서 한 번만 받아 엔진에 등록한다.
// 파일은 public/ai/cfr-hu.json.gz — 서버가 Content-Encoding 없이 그대로 주므로 여기서 압축을 푼다
// (중간에서 압축을 미리 풀어 준 경우도 있어 첫 두 바이트로 gzip인지 확인한다).

type Status = 'idle' | 'loading' | 'ready' | 'error';
export const useCfrStrategy = create<{ status: Status }>(() => ({ status: cfrStrategyLoaded() ? 'ready' : 'idle' }));

let pending: Promise<void> | null = null;

async function readJson(res: Response): Promise<CfrStrategyFile> {
  const bytes = new Uint8Array(await res.arrayBuffer());
  const gz = bytes[0] === 0x1f && bytes[1] === 0x8b;
  const text = gz ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text() : new TextDecoder().decode(bytes);
  return JSON.parse(text) as CfrStrategyFile;
}

export function ensureCfrStrategy(): Promise<void> {
  if (cfrStrategyLoaded()) return Promise.resolve();
  if (pending) return pending;
  useCfrStrategy.setState({ status: 'loading' });
  const base = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');
  pending = fetch(`${base}ai/cfr-hu.json.gz`)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return readJson(res);
    })
    .then((file) => {
      setCfrStrategy(parseStrategy(file));
      useCfrStrategy.setState({ status: 'ready' });
    })
    .catch((err) => {
      console.error('학습 전략을 불러오지 못했습니다', err);
      useCfrStrategy.setState({ status: 'error' });
      pending = null;
    });
  return pending;
}
