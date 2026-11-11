import { readFileSync } from 'node:fs';
import { ALL_STARTING_HANDS } from '../../src/engine/startingHands';
const lines = readFileSync(process.argv[2]!, 'utf8').trim().split('\n');
const m = new Map(lines.map((l) => { const [k, w, p] = l.split('\t'); return [k!, { w: Number(w), p: p!.split(',').map(Number) }]; }));
for (const h of ['AA', 'KK', 'AKs', 'AKo', 'QJs', 'T9s', '22', 'K7o', '72o', '32o']) {
  const b = ALL_STARTING_HANDS.indexOf(h).toString(36);
  const root = m.get(`00${b}:`);
  const vsOpen = m.get(`10${b}:2`); // BB가 버튼의 1팟 레이즈(3BB)를 마주함
  const fmt = (x?: { p: number[] }, labels?: string) => (x ? x.p.map((v, i) => `${labels![i]}${Math.round((v / 255) * 100)}`).join(' ') : '-');
  console.log(h.padEnd(4), '버튼 첫 행동[f c ½ 1 a]', fmt(root, 'fc12a').padEnd(28), '| BB vs 3BB[f c 1 a]', fmt(vsOpen, 'fc2a'));
}
