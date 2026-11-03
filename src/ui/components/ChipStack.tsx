import { memo } from 'react';

// 금액을 칩 단위로 나눠 쌓아 보여준다

const DENOMS = [
  { value: 25_000, body: '#d4a62a', edge: '#fff2c4' },
  { value: 5_000, body: '#6b3fa0', edge: '#e2d4f5' },
  { value: 1_000, body: '#1f2a33', edge: '#d9d9d9' },
  { value: 500, body: '#2563a8', edge: '#d6e6fa' },
  { value: 100, body: '#2f8a3b', edge: '#d8f1d9' },
  { value: 25, body: '#c0392b', edge: '#fadbd8' },
];

const MAX_PER_COLUMN = 6;
const MAX_COLUMNS = 3;

function breakdown(amount: number): { body: string; edge: string; count: number }[] {
  const cols: { body: string; edge: string; count: number }[] = [];
  let rest = amount;
  for (const d of DENOMS) {
    const n = Math.floor(rest / d.value);
    if (n > 0) {
      cols.push({ body: d.body, edge: d.edge, count: Math.min(n, MAX_PER_COLUMN) });
      rest -= n * d.value;
    }
    if (cols.length === MAX_COLUMNS) break;
  }
  if (cols.length === 0 && amount > 0) cols.push({ body: DENOMS.at(-1)!.body, edge: DENOMS.at(-1)!.edge, count: 1 });
  return cols;
}

export const ChipStack = memo(function ChipStack({ amount }: { amount: number }) {
  const cols = breakdown(amount);
  const w = cols.length * 24 + 4;
  return (
    <svg width={w} height={44} viewBox={`0 0 ${w} 44`} style={{ overflow: 'visible' }} aria-hidden>
      {cols.map((col, ci) =>
        Array.from({ length: col.count }, (_, i) => {
          const cx = 14 + ci * 24;
          const cy = 36 - i * 4;
          return (
            <g key={`${ci}-${i}`}>
              <ellipse cx={cx} cy={cy + 2} rx="11" ry="5" fill="rgba(0,0,0,0.35)" />
              <ellipse cx={cx} cy={cy} rx="11" ry="5" fill={col.body} />
              <ellipse cx={cx} cy={cy} rx="11" ry="5" fill="none" stroke={col.edge} strokeWidth="1.6" strokeDasharray="3 3.2" />
              <ellipse cx={cx} cy={cy - 0.4} rx="6" ry="2.6" fill="none" stroke={col.edge} strokeWidth="0.8" opacity="0.8" />
            </g>
          );
        }),
      )}
    </svg>
  );
});
