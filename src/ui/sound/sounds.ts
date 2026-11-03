import type { VisualState, VisualStep } from '../director/visual';

// 연출 단계 → 효과음 이름 (순수 함수, Node에서 테스트). 실제 합성은 player.ts (D-029)

export type SoundName =
  | 'shuffle' // 덱 리플
  | 'deal' // 카드 한 장 놓기
  | 'flip' // 카드 뒤집기
  | 'chip' // 칩 놓기 (블라인드·콜·베팅·레이즈)
  | 'check' // 테이블 두드리기
  | 'swish' // 카드 버리기·회수
  | 'allin' // 올인
  | 'collect' // 베팅 칩이 팟으로
  | 'award' // 팟이 승자에게
  | 'win' // 핸드 승리
  | 'lose' // 핸드 패배
  | 'split' // 찹
  | 'turn' // 내 차례
  | 'levelUp' // 블라인드 상승
  | 'matchWin'
  | 'matchLose';

/** 단계가 화면에 반영된 직후에 낼 소리. prev → next 는 applyStep 전후 상태 */
export function soundsForStep(step: VisualStep, prev: VisualState, next: VisualState): SoundName[] {
  switch (step.kind) {
    case 'shuffle':
      return ['shuffle'];
    case 'cleanup':
      return prev.cards.length ? ['swish'] : [];
    case 'revealHole':
    case 'revealBoard':
      return ['flip'];
    case 'engine': {
      const e = step.event;
      switch (e.t) {
        case 'handStart':
          // 첫 핸드가 아니고 레벨이 올랐으면 알림
          return prev.handNo > 0 && e.level > prev.level ? ['levelUp'] : [];
        case 'hole':
          return ['deal'];
        case 'blind':
          return ['chip'];
        case 'action':
          if (e.allIn && e.amount > 0) return ['allin'];
          if (e.kind === 'fold') return ['swish'];
          if (e.kind === 'check') return ['check'];
          return ['chip'];
        case 'collect':
          return prev.bets[0] + prev.bets[1] > 0 ? ['collect'] : [];
        case 'showdown':
          return ['flip'];
        case 'award':
          return ['award', e.winner === 'split' ? 'split' : e.winner === 0 ? 'win' : 'lose'];
        case 'matchEnd':
          return [e.winner === 0 ? 'matchWin' : 'matchLose'];
        default:
          return [];
      }
    }
  }
}
