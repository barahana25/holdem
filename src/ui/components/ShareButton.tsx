import { useState } from 'react';
import type { AnyHandRecord } from '../../engine/records';
import { api } from '../../store/accountStore';

// 핸드 공유 링크 (D-040): 기록을 서버에 올리고 링크를 복사한다. 링크를 연 사람은 같은 리플레이·복기를 본다.
// 다인원 기록은 원래 "내가 본 것"만 담으므로, 공유해도 남의 숨겨진 카드는 드러나지 않는다.

export const shareUrl = (id: string) => `${location.origin}${location.pathname}#share=${id}`;

export function ShareButton({ rec }: { rec: AnyHandRecord }) {
  const [state, setState] = useState<{ url?: string; err?: string; busy?: boolean }>({});
  const share = async () => {
    setState({ busy: true });
    try {
      const { id } = await api<{ id: string }>('/share', { method: 'POST', body: JSON.stringify({ record: rec }) });
      const url = shareUrl(id);
      await navigator.clipboard?.writeText(url).catch(() => {});
      setState({ url });
    } catch (e) {
      setState({ err: (e as Error).message });
    }
  };
  return (
    <span className="share">
      <button className="chip-btn" disabled={state.busy} onClick={() => void share()} title="이 핸드를 링크로 공유">
        🔗 공유
      </button>
      {state.url && (
        <a className="small" href={state.url} target="_blank" rel="noreferrer">
          링크 복사됨
        </a>
      )}
      {state.err && <span className="neg small">{state.err}</span>}
    </span>
  );
}
