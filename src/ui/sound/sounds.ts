import type { VisualState, VisualStep } from '../director/visual';

/** 행동 음성 문구 (D-046). 실제 발화는 voice.ts */
export const VOICE_LINES = {
  sayCall: '콜',
  sayCheck: '체크',
  sayFold: '폴드',
  sayBet: '베팅',
  sayRaise: '레이즈',
  sayAllin: '올인!',
} as const;
export type VoiceName = keyof typeof VOICE_LINES;
/** 영어 문구 (설정에서 영어를 고르면) */
export const VOICE_LINES_EN: Record<VoiceName, string> = { sayCall: 'Call', sayCheck: 'Check', sayFold: 'Fold', sayBet: 'Bet', sayRaise: 'Raise', sayAllin: 'All in!' };
export const isVoice = (name: string): name is VoiceName => name in VOICE_LINES;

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
  | 'matchLose'
  /** 행동 음성 (D-046): 콜·체크·폴드·베팅·레이즈·올인 */
  | VoiceName;

/** 행동 → 외치는 말 */
export function voiceFor(kind: 'fold' | 'check' | 'call' | 'bet' | 'raise', allIn: boolean): VoiceName {
  if (allIn) return 'sayAllin';
  return kind === 'fold' ? 'sayFold' : kind === 'check' ? 'sayCheck' : kind === 'call' ? 'sayCall' : kind === 'bet' ? 'sayBet' : 'sayRaise';
}

/** 단계가 화면에 반영된 직후에 낼 소리. prev → next 는 applyStep 전후 상태 */
export function soundsForStep(step: VisualStep, prev: VisualState, next: VisualState): SoundName[] {
  switch (step.kind) {
    case 'shuffle':
      return ['shuffle'];
    case 'cleanup':
      return prev.cards.length ? ['swish'] : [];
    case 'revealHole':
    case 'revealBoard':
    case 'revealOne':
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
        case 'action': {
          const say = voiceFor(e.kind, e.allIn && e.amount > 0);
          if (e.allIn && e.amount > 0) return ['allin', say];
          if (e.kind === 'fold') return ['swish', say];
          if (e.kind === 'check') return ['check', say];
          return ['chip', say];
        }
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
