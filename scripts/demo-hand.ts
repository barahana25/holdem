// 엔진만으로 핸드를 진행하며 이벤트를 한국어로 출력한다 (UI 없이 엔진 확인용)
// 사용: npx tsx scripts/demo-hand.ts [시드] [핸드 수]
import { formatCard, formatCards } from '../src/engine/cards';
import { describeScore } from '../src/engine/evaluator';
import { applyAction, createMatch, DEFAULT_CONFIG, type GameEvent, getLegalActions, startHand } from '../src/engine/game';
import { createRng } from '../src/engine/rng';
import { randomAction } from '../tests/engine/gameHelpers';

const seed = process.argv[2] ?? 'demo';
const hands = Number(process.argv[3] ?? 3);
const NAME = ['사람', '컴퓨터'] as const;
const KIND = { fold: '폴드', check: '체크', call: '콜', bet: '베팅', raise: '레이즈' } as const;
const STREET = { preflop: '프리플랍', flop: '플랍', turn: '턴', river: '리버', showdown: '쇼다운' } as const;
const n = (x: number) => x.toLocaleString();

function print(e: GameEvent): void {
  switch (e.t) {
    case 'handStart':
      return console.log(`\n=== 핸드 #${e.handNo}  블라인드 ${n(e.sb)}/${n(e.bb)}  딜러: ${NAME[e.dealer]}  스택 ${n(e.stacks[0])} / ${n(e.stacks[1])}`);
    case 'blind':
      return console.log(`  ${NAME[e.seat]} ${e.kind.toUpperCase()} ${n(e.amount)}${e.allIn ? ' (올인)' : ''}`);
    case 'hole':
      return;
    case 'action':
      return console.log(`  [${STREET[e.street]}] ${NAME[e.seat]} ${KIND[e.kind]}${e.amount ? ` ${n(e.amount)}` : ''}${e.kind === 'raise' || e.kind === 'bet' ? ` → ${n(e.to)}` : ''}${e.allIn ? ' 올인' : ''}  (팟 ${n(e.potAfter)})`);
    case 'betReturned':
      return console.log(`  ${NAME[e.seat]}에게 초과분 ${n(e.amount)} 반환`);
    case 'burn':
      return;
    case 'street':
      return console.log(`  --- ${STREET[e.street]}: ${formatCards(e.cards)}   보드 [${formatCards(e.board)}]`);
    case 'showdown':
      return console.log(`  쇼다운: 사람 ${formatCards(e.hole[0])} → ${describeScore(e.scores[0])} | 컴퓨터 ${formatCards(e.hole[1])} → ${describeScore(e.scores[1])}`);
    case 'award':
      return console.log(`  결과: ${e.winner === 'split' ? '무승부(찹)' : `${NAME[e.winner]} 승`}  획득 ${n(e.won[0])} / ${n(e.won[1])}  스택 ${n(e.stacks[0])} / ${n(e.stacks[1])}`);
    case 'matchEnd':
      return console.log(`\n### 매치 종료: ${NAME[e.winner]} 승리`);
  }
}

const rng = createRng(`demo-bot/${seed}`);
let m = createMatch(DEFAULT_CONFIG, seed);
for (let i = 0; i < hands && m.winner === null; i++) {
  const start = startHand(m);
  m = start.state;
  start.events.forEach(print);
  console.log(`  홀카드: 사람 ${m.hand!.hole[0].map(formatCard).join(' ')}, 컴퓨터 ${m.hand!.hole[1].map(formatCard).join(' ')}`);
  while (!m.hand!.result) {
    const r = applyAction(m, m.hand!.toAct!, randomAction(getLegalActions(m.hand!), rng));
    m = r.state;
    r.events.forEach(print);
  }
}
