import { motion } from 'framer-motion';
import { type EquityStoreHook, useEquity } from '../../store/equityStore';
import { useSettings } from '../../store/settingsStore';
import { pct } from '../format';

// 색: 나 = 파랑, 컴퓨터 = 주황, 무승부 = 중립 회색 (어두운 패널에서 색각 이상 검증 통과)
const ME = '#3987e5';
const AI = '#d95926';
const TIE = '#6b6f6a';

function Gauge({ store }: { store: EquityStoreHook }) {
  const live = store((s) => s.live);
  const p = live?.latest;
  const speed = useSettings((s) => s.animSpeed);
  const t = speed <= 0 ? { duration: 0 } : { duration: 0.35 / speed };
  if (!p) return <div className="gauge empty">카드를 받으면 승률을 계산합니다</div>;
  return (
    <div className="gauge">
      <div className="gauge-bar" role="img" aria-label={`승 ${pct(p.win)}, 무 ${pct(p.tie)}, 패 ${pct(p.lose)}`}>
        <motion.div className="seg" style={{ background: ME }} animate={{ flexGrow: Math.max(p.win, 0.0001) }} transition={t} />
        <motion.div className="seg" style={{ background: TIE }} animate={{ flexGrow: Math.max(p.tie, 0.0001) }} transition={t} />
        <motion.div className="seg" style={{ background: AI }} animate={{ flexGrow: Math.max(p.lose, 0.0001) }} transition={t} />
      </div>
      <div className="gauge-legend">
        <span><i style={{ background: ME }} />승 {pct(p.win)}</span>
        <span><i style={{ background: TIE }} />무 {pct(p.tie)}</span>
        <span><i style={{ background: AI }} />패 {pct(p.lose)}</span>
      </div>
      <div className="gauge-main">
        <span className="big">{pct(p.equity)}</span>
        <span className="muted">
          {p.exhaustive
            ? `정확한 값 · ${p.n.toLocaleString()}가지 보드 · ${p.elapsedMs.toFixed(0)}ms`
            : `± ${(p.halfWidth * 100).toFixed(2)}%p (95%) · ${p.n.toLocaleString()}회 · ${p.elapsedMs.toFixed(0)}ms`}
        </span>
      </div>
    </div>
  );
}

/** store: 오프라인(기본) 또는 온라인 승률 스토어 */
export function EquityPanel({ store = useEquity }: { store?: EquityStoreHook }) {
  const mode = store((s) => s.mode);
  const opponents = store((s) => s.opponents);
  return (
    <section className="panel">
      <header className="panel-head">
        <h2>실시간 승률</h2>
        <span className="tag">{mode === 'player' ? `플레이어 시점${opponents > 1 ? ` · 상대 ${opponents}명` : ''}` : '관전 시점'}</span>
      </header>
      <p className="panel-note">
        {mode === 'player'
          ? opponents > 1
            ? `남은 상대 ${opponents}명의 핸드를 무작위로 가정하고, 모두를 이길 확률`
            : '상대 패를 모르는 상태에서 상대 핸드를 무작위로 가정한 승률'
          : '양쪽 패를 모두 알고 남은 보드를 전부 나열한 정확한 승률'}
      </p>
      <Gauge store={store} />
    </section>
  );
}
