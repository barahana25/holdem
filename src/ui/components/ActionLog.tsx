import { useEffect, useRef } from 'react';
import type { LogEntry } from '../director/visual';
import type { MLogEntry } from '../director/multiVisual';

/** who: 좌석 → 짧은 이름 (기본: 0 = 나, 그 외 AI). 다인원은 이름을 넘긴다 */
export function ActionLog({ log, title = '행동 로그', who = (s) => (s === 0 ? '나' : 'AI') }: { log: (LogEntry | MLogEntry)[]; title?: string; who?: (seat: number) => string }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // 로그 상자 안에서만 스크롤한다. scrollIntoView는 조상(문서)까지 움직여 좁은 화면에서 페이지가 로그 쪽으로 끌려 내려갔다 (D-030)
    const box = end.current?.parentElement;
    if (box) box.scrollTop = box.scrollHeight;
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
              <span className={`who who-${e.seat === 0 ? 0 : 1}`}>{who(e.seat)}</span>
              {e.text}
              {'target' in e && e.target !== undefined && <span className={`who who-${e.target === 0 ? 0 : 1}`}>{who(e.target)}</span>}
            </div>
          ),
        )}
        <div ref={end} />
      </div>
    </section>
  );
}
