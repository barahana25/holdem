import { useState } from 'react';
import { type Card, parseCards, rankLabel, rankOf, suitOf } from '../../engine/cards';

// 족보표 (D-041): 테이블 옆에 10단계 족보를 센 것부터 보여 준다. 지금 내 패에 해당하는 줄을 강조한다.

const RANKS: { name: string; cards: string; note: string }[] = [
  { name: '로열 스트레이트 플러시', cards: 'As Ks Qs Js Ts', note: '같은 무늬 10·J·Q·K·A' },
  { name: '스트레이트 플러시', cards: '9h 8h 7h 6h 5h', note: '같은 무늬로 이어진 5장' },
  { name: '포카드', cards: 'Qc Qd Qh Qs 4d', note: '같은 숫자 4장' },
  { name: '풀하우스', cards: 'Jc Jh Js 8d 8s', note: '트리플 + 원페어' },
  { name: '플러시', cards: 'Kd Td 7d 5d 2d', note: '같은 무늬 5장' },
  { name: '스트레이트', cards: 'Tc 9d 8h 7s 6c', note: '이어진 5장 (A-2-3-4-5도 가능)' },
  { name: '트리플', cards: '7c 7d 7s Kh 2c', note: '같은 숫자 3장' },
  { name: '투페어', cards: 'Ah Ad 9c 9s 4h', note: '페어 두 개' },
  { name: '원페어', cards: 'Ks Kc 8d 5h 3c', note: '같은 숫자 2장' },
  { name: '하이카드', cards: 'Ad Jc 8s 6h 3d', note: '아무것도 없음 — 가장 높은 카드' },
];

const SUIT = ['♣', '♦', '♥', '♠'];

function MiniCard({ card }: { card: Card }) {
  const s = suitOf(card);
  return (
    <span className={`mini-card ${s === 1 || s === 2 ? 'red' : 'black'}`}>
      {rankLabel(rankOf(card))}
      <small>{SUIT[s]}</small>
    </span>
  );
}

const KEY = 'holdem-rankchart';
const loadOpen = () => {
  try {
    return localStorage.getItem(KEY) !== 'closed';
  } catch {
    return true;
  }
};

/** current: 지금 내 패의 족보 이름 (currentHandLabel().name). 없으면 강조 없음 */
export function HandRankChart({ current = null }: { current?: string | null }) {
  const [open, setOpen] = useState(loadOpen);
  const toggle = () => {
    setOpen((o) => {
      try {
        localStorage.setItem(KEY, o ? 'closed' : 'open');
      } catch {
        /* 무시 */
      }
      return !o;
    });
  };
  return (
    <section className="panel rank-chart">
      <header className="panel-head">
        <h2>족보표</h2>
        <button className="chip-btn" onClick={toggle} aria-expanded={open}>
          {open ? '접기' : '펼치기'}
        </button>
      </header>
      {open && (
        <ol className="rank-list">
          {RANKS.map((r, i) => (
            <li key={r.name} className={`rank-row${current === r.name ? ' now' : ''}`} title={r.note}>
              <span className="rank-no">{i + 1}</span>
              <span className="rank-name">{r.name}</span>
              <span className="rank-cards">
                {parseCards(r.cards).map((c, k) => (
                  <MiniCard key={k} card={c} />
                ))}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
