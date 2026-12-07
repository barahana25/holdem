import type { MView } from '../multi';
import { estimateRangeTop } from './range';

/** An opponent's first raise can be a three/four-bet. Count table-wide raises,
 * not only that seat's own raises, while retaining nonzero out-of-range mass.
 */
export function estimateMultiRangeTop(v: MView, seat: number): number {
  let top = estimateRangeTop(v.log, seat);
  const n = v.inHand.filter(Boolean).length;
  let raises = 0;
  for (const action of v.log) {
    if (action.street !== 'preflop') continue;
    if (action.kind === 'raise' || action.kind === 'bet') raises++;
    if (action.seat !== seat) continue;
    if (action.kind === 'raise' || action.kind === 'bet') {
      if (raises >= 3) top = Math.min(top, n === 2 ? 0.18 : n === 3 ? 0.12 : 0.08);
      else if (raises === 2) top = Math.min(top, n === 2 ? 0.4 : n === 3 ? 0.25 : 0.18);
    } else if (action.kind === 'call') {
      if (raises >= 3) top = Math.min(top, n === 2 ? 0.3 : 0.15);
      else if (raises === 2) top = Math.min(top, n === 2 ? 0.5 : 0.35);
    }
  }
  return top;
}
