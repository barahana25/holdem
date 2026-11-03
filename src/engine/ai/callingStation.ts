import type { Action, PlayerView } from '../game';

/** 4단계 임시 상대: 항상 체크하거나 콜한다 (5단계에서 진짜 AI로 교체) */
export function callingStation(view: PlayerView): Action {
  const legal = view.legal;
  if (!legal) throw new Error('행동할 차례가 아니다');
  return legal.canCheck ? { type: 'check' } : { type: 'call' };
}
