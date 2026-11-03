import { useEffect, useRef } from 'react';
import type { LogEntry } from '../director/visual';

export function ActionLog({ log, title = '행동 로그' }: { log: LogEntry[]; title?: string }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // 최신 Chrome의 scrollIntoView는 Promise를 돌려주므로 반환하지 않는다 (useEffect 정리 함수로 오인됨)
    void end.current?.scrollIntoView({ block: 'nearest' });
  }, [log.length]);

  return (
    <section className="panel log-panel">
      <header className="panel-head">
        <h2>{title}</h2>
      </header>
      <div className="log">
        {log.length === 0 && <div className="muted">게임을 시작하면 행동이 기록됩니다</div>}
        {log.map((e, i) =>
          e.kind === 'street' ? (
            <div key={i} className="log-street">
              {e.text}
            </div>
          ) : (
            <div key={i} className={`log-act tone-${e.tone}`}>
              <span className={`who who-${e.seat}`}>{e.seat === 0 ? '나' : 'AI'}</span>
              {e.text}
            </div>
          ),
        )}
        <div ref={end} />
      </div>
    </section>
  );
}
