// 7장 전체 C(52,7) = 133,784,560조합을 판정해 알려진 족보 분포와 대조 → results/hand_distribution.csv
import { Category, categoryOf, CATEGORY_NAMES, evaluateFast, isRoyal, ROYAL_NAME } from '../src/engine/evaluator';
import { machine, writeCsv } from './csv';

const EXPECTED: [string, number][] = [
  [ROYAL_NAME, 4_324],
  [CATEGORY_NAMES[Category.StraightFlush], 37_260],
  [CATEGORY_NAMES[Category.Quads], 224_848],
  [CATEGORY_NAMES[Category.FullHouse], 3_473_184],
  [CATEGORY_NAMES[Category.Flush], 4_047_644],
  [CATEGORY_NAMES[Category.Straight], 6_180_020],
  [CATEGORY_NAMES[Category.Trips], 6_461_620],
  [CATEGORY_NAMES[Category.TwoPair], 31_433_400],
  [CATEGORY_NAMES[Category.OnePair], 58_627_800],
  [CATEGORY_NAMES[Category.HighCard], 23_294_460],
];

const byCategory = new Float64Array(9);
let royal = 0;
const c = new Uint8Array(7);

const t0 = performance.now();
for (c[0] = 0; c[0] < 46; c[0]++)
  for (c[1] = c[0] + 1; c[1] < 47; c[1]++)
    for (c[2] = c[1] + 1; c[2] < 48; c[2]++)
      for (c[3] = c[2] + 1; c[3] < 49; c[3]++)
        for (c[4] = c[3] + 1; c[4] < 50; c[4]++)
          for (c[5] = c[4] + 1; c[5] < 51; c[5]++)
            for (c[6] = c[5] + 1; c[6] < 52; c[6]++) {
              const s = evaluateFast(c, 7);
              if (isRoyal(s)) royal++;
              else byCategory[categoryOf(s)]!++;
            }
const ms = performance.now() - t0;

const actual = new Map<string, number>([[ROYAL_NAME, royal]]);
byCategory.forEach((n, cat) => actual.set(CATEGORY_NAMES[cat]!, n));

const total = [...actual.values()].reduce((a, b) => a + b, 0);
const rows = EXPECTED.map(([name, expected]) => ({
  hand: name,
  count: actual.get(name)!,
  expected,
  match: actual.get(name) === expected ? 'O' : 'X',
  probability: (expected / 133_784_560).toFixed(6),
}));
rows.push({ hand: '합계', count: total, expected: 133_784_560, match: total === 133_784_560 ? 'O' : 'X', probability: '1' });

console.table(rows);
console.log(`판정 ${total.toLocaleString()}회, ${(ms / 1000).toFixed(1)}초 (${Math.round(total / ms * 1000).toLocaleString()} 판정/초, ${machine.cpu})`);
writeCsv('results/hand_distribution.csv', rows);
if (rows.some((r) => r.match === 'X')) process.exit(1);
