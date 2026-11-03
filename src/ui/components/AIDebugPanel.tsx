import { DIFFICULTY } from '../../engine/ai';
import { useGame } from '../../store/gameStore';
import { useSettings } from '../../store/settingsStore';
import { pct, STREET_NAME, won } from '../format';

// AI가 이번 결정을 내린 근거: 추정 승률, 팟 오즈, 후보별 EV와 선택 확률

export function AIDebugPanel() {
  const show = useSettings((s) => s.showAiDebug);
  const update = useSettings((s) => s.update);
  const decisions = useGame((s) => s.aiDecisions);
  const bb = useGame((s) => s.visual.bb) || 1;
  if (!show) return null;
  const d = decisions.at(-1);

  return (
    <section className="panel ai-debug">
      <header className="panel-head">
        <h2>AI 판단 근거</h2>
        <button className="chip-btn" onClick={() => update({ showAiDebug: false })}>
          닫기
        </button>
      </header>
      <p className="panel-note">디버그용: AI의 추정 승률이 보이므로 AI 패의 강도가 드러납니다.</p>
      {!d ? (
        <div className="muted small">AI가 행동하면 근거가 표시됩니다</div>
      ) : (
        <>
          <div className="dbg-grid">
            <span>난이도</span>
            <b>{DIFFICULTY[d.difficulty].label}</b>
            <span>단계</span>
            <b>{STREET_NAME[d.street]}</b>
            <span>추정 승률</span>
            <b>
              {pct(d.equity)}
              {d.equity !== d.rawEquity && <span className="muted"> (노이즈 전 {pct(d.rawEquity)})</span>}
            </b>
            <span>상대 모델</span>
            <b>{d.opponentModel === 'range' ? `레인지 상위 ${pct(d.rangeTop ?? 1, 0)}` : '무작위 핸드'} · {d.samples.toLocaleString()}회</b>
            <span>팟 오즈</span>
            <b>{d.callAmount > 0 ? `${pct(d.potOdds)} (콜 ${won(d.callAmount)} / 팟 ${won(d.pot)})` : '-'}</b>
            <span>상대 폴드 성향</span>
            <b>{pct(d.foldTendency, 0)}</b>
          </div>
          <table className="dbg-table">
            <thead>
              <tr>
                <th>후보</th>
                <th>EV</th>
                <th>선택 확률</th>
              </tr>
            </thead>
            <tbody>
              {d.candidates.map((c) => (
                <tr key={c.label} className={c.label === d.chosen ? 'chosen' : ''}>
                  <td>{c.label}</td>
                  <td className={c.ev >= 0 ? 'pos' : 'neg'}>{(c.ev / bb).toFixed(1)}BB</td>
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
          <p className="dbg-note">{d.note}</p>
          {decisions.length > 1 && <div className="muted small">이번 핸드 AI 결정 {decisions.length}번</div>}
        </>
      )}
    </section>
  );
}
