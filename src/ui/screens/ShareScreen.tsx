import { useEffect, useState } from 'react';
import type { AnyHandRecord } from '../../engine/records';
import { api } from '../../store/accountStore';
import { HandPlayer, isMulti, MultiHandPlayer, ReplayLog } from './ReplayScreen';

// 공유된 핸드 보기 (D-040): #share=<id> 링크로 열면 서버에서 기록을 받아 리플레이·안내 복기를 보여준다.

export function ShareScreen({ id, onClose }: { id: string; onClose: () => void }) {
  const [rec, setRec] = useState<AnyHandRecord | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api<{ record: AnyHandRecord }>(`/share/${encodeURIComponent(id)}`)
      .then((r) => setRec(r.record))
      .catch((e: unknown) => setErr((e as Error).message));
  }, [id]);
  return (
    <div className="share-screen">
      <div className="match-info">
        <span>🔗 공유된 핸드</span>
        <span className="spacer" />
        <button className="chip-btn" onClick={onClose}>내 게임으로</button>
      </div>
      {err && <div className="panel neg">{err}</div>}
      {!rec && !err && <div className="panel muted">불러오는 중…</div>}
      {rec && (
        <div className="replay-body">
          {isMulti(rec) ? <MultiHandPlayer rec={rec} active autoGuide shareable={false} /> : <HandPlayer rec={rec} active autoGuide shareable={false} />}
          <ReplayLog rec={rec} />
        </div>
      )}
    </div>
  );
}
