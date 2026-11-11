import { DIFFICULTY } from '../../engine/ai';
import { useGame } from '../../store/gameStore';
import { useSettings } from '../../store/settingsStore';
import { pct, won } from '../format';

// AI가 이번 결정을 내린 근거: 이길 확률, 콜에 필요한 확률, 선택지별 예상 손익과 고를 확률

export function AIDebugPanel() {
  const show = useSettings((s) => s.showAiDebug);
  const update = useSettings((s) => s.update);
  const decisions = useGame((s) => s.aiDecisions);
  if (!show) return null;
  const d = decisions.at(-1);
  // 최강(학습한 전략, D-058)은 기대값을 계산하지 않는다
  const hasEv = !!d && d.candidates.every((c) => Number.isFinite(c.ev));

  return (
    <section className="panel ai-debug">
      <header className="panel-head">
        <h2>AI 판단 근거</h2>
        <button className="chip-btn" onClick={() => update({ showAiDebug: false })}>
          닫기
        </button>
      </header>
      {!d ? (
        <div className="muted small">AI가 행동하면 근거가 표시됩니다</div>
      ) : (
        <>
          <div className="dbg-grid">
            <span>난이도</span>
            <b>{DIFFICULTY[d.difficulty].label}</b>
            <span>이길 확률</span>
            <b>{pct(d.equity)}</b>
            {d.callAmount > 0 && (
              <>
                <span>콜하려면 필요</span>
                <b>{pct(d.potOdds)}</b>
              </>
            )}
          </div>
          {!hasEv && <div className="muted small">학습한 전략에서 고를 확률</div>}
          <table className="dbg-table">
            <thead>
              <tr>
                <th>선택지</th>
                {hasEv && <th>예상 손익</th>}
                <th>고를 확률</th>
              </tr>
            </thead>
            <tbody>
              {d.candidates.map((c) => (
                <tr key={c.label} className={c.label === d.chosen ? 'chosen' : ''}>
                  <td>{c.label}</td>
                  {hasEv && <td className={c.ev >= 0 ? 'pos' : 'neg'}>{won(Math.round(c.ev))}</td>}
                  <td>
                    <div className="prob">
                      <i style={{ width: `${c.prob * 100}%` }} />
                      <span>{pct(c.prob, 0)}</span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {(d.flags.bluff || d.flags.slowplay) && <div className="dbg-flag">{d.flags.bluff ? '블러핑' : '슬로우플레이'}</div>}
        </>
      )}
    </section>
  );
}
