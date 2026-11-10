# Hold'em Lab — 설계 문서

텍사스 홀덤 시뮬레이션(컴퓨터 1대1 + 온라인 2~10명 + AI 코치). 과제: AI기초프로젝트 레벨 3, 3.3 텍사스 홀덤 시뮬레이션.
설계 결정마다 고려한 대안과 이유는 [design-decisions.md](design-decisions.md)에 `D-번호`로 기록한다.

---

## 1. 과제 요구사항 추적표

| # | 과제 요구사항 (PDF 10쪽) | 담당 모듈 | 단계 |
|---|---|---|---|
| R1 | 1대1 방식 | `engine/game` | 2 |
| R2 | 양쪽 50,000칩으로 시작 | `engine/game` `MatchConfig.startingStack` | 2 |
| R3 | 프리플랍·플랍·턴·리버마다 승률 실시간 계산 | `engine/equity`, `workers/equity.worker` | 3 |
| R4 | 10가지 족보 판별 | `engine/evaluator` | 1 |
| R5 | 카드 분배, 커뮤니티 공개, 쇼다운 | `engine/game` + `ui/components` | 2, 4 |
| R6 | 플레이어 입력(콜·레이즈·폴드 등) + 컴퓨터 전략 | `engine/game/rules`, `engine/ai` | 2, 5 |
| R7 | GUI: 카드 이미지, 승률, 족보, 진행 버튼, 승률 그래프 | `ui/` | 4 |
| R8 | 게임 종료 후 승패 결과 출력 | `ui/screens/TableScreen` (결과 오버레이) | 4 |
| R9 | 승률 기반 행동(폴드/콜/레이즈) AI | `engine/ai` | 5 |
| R10 | 누적 전적(승률, 패배 횟수 등) | `engine/stats`, `services/db` | 6 |
| R11 | 핸드별 평균 승률·발생 빈도 통계 | `engine/stats/heatmap` | 6 |
| R12 | 일별/주별/월별 집계 | `engine/stats/period` | 6 |
| R13 | 비교 예시 10개 정확 처리 | `tests/engine/evaluator.examples.test.ts` | 1 |
| 확장 | ② AI 코치 — 행동별 기대값 평가, 피드백·점수, 약점 리포트 | `engine/coach`, `workers/coach.worker.ts`, 코치 탭·테이블 패널·리플레이 연동 | 6.5 |

### 1.1 과제 문서의 비교 예시 검토 결과 (중요)

10개 예시를 카드 단위로 직접 검산한 결과, 3개에 오류가 있다. 테스트는 **실제 홀덤 규칙 기준**으로 작성하고, 문서와 다른 부분은 테스트 이름과 보고서에 명시한다 ([D-019](design-decisions.md#d-019)).

| 예시 | 문서 기재 | 실제 | 승패 영향 |
|---|---|---|---|
| 1 | A: A♠5♣ → "플러시 A♠ 9♠ 7♠ 2♠ K♦", A 승 | K♦는 스페이드가 아니다. 스페이드는 A♠ 2♠ 7♠ 9♠ 4장뿐이라 A는 **하이카드 A-K-9-7-5**. B는 Q♠J♠ + 보드 스페이드 3장으로 **플러시 Q-J-9-7-2** | **승자가 바뀜: B 승** |
| 5 | B: K♣K♦ → "풀하우스 KKK99" | 보드에 K가 없어 K는 2장뿐. **투페어 K-9, 킥커 A** | 없음 (A 승 유지) |
| 7 | B: A♠3♠ → "플러시 A♠ K♦ 8♠ 7♠ 6♠" | 스페이드 5장 A♠ 8♠ 7♠ 6♠ 3♠ → **플러시 A-8-7-6-3** (K♦ 제외) | 없음 (B 승 유지) |

나머지 7개(2, 3, 4, 6, 8, 9, 10)는 문서와 일치한다.

---

## 2. 전체 구조

```mermaid
flowchart LR
  subgraph Engine["src/engine — 순수 TypeScript (DOM·React 없음)"]
    cards[cards / deck / rng]
    eval[evaluator]
    equity[equity: exact + montecarlo]
    game[game: rules + engine]
    ai[ai: strategy]
    stats[stats: 집계·히트맵·기간]
    cards --> eval --> equity --> ai
    game --> ai
    eval --> game
  end

  subgraph Browser["브라우저"]
    worker[equity.worker] --> equity
    store[Zustand stores] --> game
    store --> ai
    store -->|요청/취소| worker
    ui[React UI + Framer Motion] --> store
    db[(IndexedDB / Dexie)]
    store --> db
    statsUI[통계·리플레이 화면] --> stats
    statsUI --> db
  end

  subgraph Node["Node (UI 없음)"]
    tests[Vitest]
    bench[bench/*.ts → results/*.csv]
    arena[scripts/arena.ts — AI끼리 대량 대전]
  end
  tests --> Engine
  bench --> Engine
  arena --> Engine
```

핵심 규칙: **`src/engine`은 어떤 UI·저장소·브라우저 API도 모른다.** 다음 두 장치로 강제한다 ([D-002](design-decisions.md#d-002)).

1. `tsconfig.engine.json` — `lib: ["ES2022"]`, `types: []`로 `src/engine`만 컴파일. `window`, `document`, `indexedDB`, `Worker`를 쓰면 타입 오류.
2. `tests/engine/boundary.test.ts` — `src/engine` 안에서 react, zustand, dexie 등을 import하면 실패.

---

## 3. 폴더 구조

```
holdem/
├─ docs/
│  ├─ architecture.md          이 문서
│  └─ design-decisions.md      설계 결정 기록 (D-001 …)
├─ src/
│  ├─ engine/                  ★ 순수 TS. Node·Worker·브라우저 어디서나 실행
│  │  ├─ cards.ts              카드 정수 인코딩, 파싱("As"), 표시("A♠")
│  │  ├─ deck.ts               덱 생성, 시드 셔플, 남은 카드 계산
│  │  ├─ rng.ts                시드 PRNG(sfc32) + 문자열 시드 해시 + 스트림 분기
│  │  ├─ startingHands.ts      169 시작핸드 키("AKs") ↔ 13×13 좌표
│  │  ├─ evaluator/
│  │  │  ├─ score.ts           HandScore 정수 포맷, 비교, 족보 이름
│  │  │  ├─ naive.ts           7장 중 21조합 × 5장 판정 (정답 기준용)
│  │  │  ├─ fast.ts            비트마스크 + 룩업 테이블 7장 직접 판정 (실사용)
│  │  │  └─ index.ts           evaluate7, bestFive, describe
│  │  ├─ equity/
│  │  │  ├─ exact.ts           양쪽 카드 공개 시 남은 보드 완전 탐색
│  │  │  ├─ montecarlo.ts      상대 핸드 무작위 가정 몬테카를로 (청크 단위 실행)
│  │  │  └─ types.ts           EquityResult { win, tie, lose, equity, n, se }
│  │  ├─ game/
│  │  │  ├─ types.ts           MatchState, HandState, Action, GameEvent
│  │  │  ├─ blinds.ts          블라인드 레벨 스케줄
│  │  │  ├─ rules.ts           getLegalActions, 최소 레이즈, 스트리트 종료 판정
│  │  │  ├─ engine.ts          createMatch, startHand, applyAction (순수 함수)
│  │  │  └─ view.ts            toPlayerView — 상대 홀카드를 가린 시점
│  │  ├─ ai/
│  │  │  ├─ types.ts           Strategy, Decision, Rationale
│  │  │  ├─ math.ts            팟 오즈, EV, softmax
│  │  │  ├─ range.ts           상대 레인지 추정 (어려움)
│  │  │  ├─ difficulty.ts      난이도별 파라미터 표
│  │  │  └─ strategy.ts        결정 함수
│  │  └─ stats/
│  │     ├─ summary.ts         누적 전적
│  │     ├─ heatmap.ts         169 핸드 빈도·평균 승률
│  │     └─ period.ts          일/주/월 버킷 집계
│  ├─ workers/
│  │  └─ equity.worker.ts      engine/equity를 감싸는 얇은 Worker
│  ├─ services/
│  │  ├─ db.ts                 Dexie 스키마
│  │  ├─ records.ts            핸드·매치 기록 저장/조회
│  │  ├─ exportImport.ts       JSON 내보내기/가져오기 + 검증
│  │  └─ equityClient.ts       Worker 요청·취소·진행 구독 (Promise/콜백 래퍼)
│  ├─ store/
│  │  ├─ settingsStore.ts      난이도·블라인드·승률 모드·애니메이션 속도 (localStorage persist)
│  │  ├─ gameStore.ts          MatchState + 연출 큐 + AI 턴 진행
│  │  └─ equityStore.ts        스트리트별 승률·수렴 과정
│  ├─ ui/
│  │  ├─ components/           PlayingCard(SVG), Table, Seat, Board, Pot, ChipStack,
│  │  │                        ActionBar, RaiseSlider, ActionLog, EquityGauge,
│  │  │                        EquityChart, HandRankBadge, ShowdownOverlay, AIDebugPanel
│  │  ├─ screens/              TableScreen, StatsScreen, ReplayScreen, SettingsScreen
│  │  └─ hooks/                useHotkeys, useAnimationDirector
│  ├─ App.tsx  main.tsx
├─ tests/engine/               Vitest (Node 환경)
├─ bench/                      벤치마크 → results/*.csv
├─ server/                     온라인 방 서버 2~10명 (room.ts 다인원 엔진·좌석 회전·차례 시간·재접속·관전·봇, index.ts WebSocket+정적 서빙, api.ts 계정·랭킹·공유 HTTP, store.ts SQLite, validate.ts 입력 검증)
│  (src/engine/multi/          다인원 엔진·사이드 팟·내 시점 기록 — D-037)
│  (src/online/               protocol.ts 메시지, remap.ts 좌석 재배치·카드 숨김, client.ts 브라우저 소켓 — D-034)
├─ scripts/arena.ts            헤드리스 AI 대전
│  (src/engine/coach/          AI 코치: review.ts 결정 평가, report.ts 약점 리포트 — 4.7)
└─ results/                    CSV 산출물
```

---

## 4. 엔진 모듈 설계

### 4.1 카드·덱·난수 ([D-003](design-decisions.md#d-003), [D-006](design-decisions.md#d-006))

```ts
// 카드 = rank * 4 + suit,  0..51
// rank: 0=2, 1=3, …, 8=T, 9=J, 10=Q, 11=K, 12=A
// suit: 0=♣(c), 1=♦(d), 2=♥(h), 3=♠(s)
export type Card = number;
parseCard('As') === 12 * 4 + 3;   // 51
formatCard(51) === 'A♠';
```

- **PRNG**: sfc32 (32비트 4워드 상태, 빠르고 통계 품질 양호). 문자열 시드는 해시로 128비트 초기 상태를 만든다.
- **스트림 분리**: 매치 시드 하나에서 `deck(handNo)`, `ai(handNo)`, `equity(jobId)` 스트림을 파생한다.
  AI 로직을 바꿔도 같은 시드의 카드 배분은 그대로 유지된다 → 리플레이·AI 비교 실험이 공정해진다.
- **셔플**: Fisher–Yates. 몬테카를로는 남은 카드 배열에서 필요한 장수만 부분 셔플한다.

### 4.2 족보 판별 ([D-004](design-decisions.md#d-004), [D-005](design-decisions.md#d-005))

**점수 포맷** — 하나의 정수로 대소 비교가 끝나도록 한다.

```
HandScore = category << 20 | r1 << 16 | r2 << 12 | r3 << 8 | r4 << 4 | r5
category: 0 하이카드, 1 원페어, 2 투페어, 3 트리플, 4 스트레이트,
          5 플러시, 6 풀하우스, 7 포카드, 8 스트레이트 플러시
r1..r5  : 비교 순서대로 나열한 랭크 (예: 풀하우스 = 트리플 랭크, 페어 랭크)
```

- 로열 스트레이트 플러시는 별도 카테고리가 아니라 "A 하이 스트레이트 플러시"로 판정하고, 표시할 때만 10번째 족보 이름을 붙인다. 비교 로직이 단순해지고 과제의 10단계 표시도 충족한다.
- 휠(A-2-3-4-5)은 최고 랭크를 5(rank=3)로 기록해 6-하이 스트레이트보다 약하게 만든다. 스틸 휠(휠 스트레이트 플러시)도 같다.
- `bestFive(cards7)`는 UI 강조 표시용으로 실제 5장을 돌려준다.

**판별기 두 개를 구현해 비교한다.**

| | `naive.ts` | `fast.ts` |
|---|---|---|
| 방식 | C(7,5)=21조합 각각 정렬·개수 세기 | 수트별 13비트 마스크 + 랭크 카운트, 8192칸 테이블(스트레이트 최고 랭크, 상위 비트 추출) |
| 역할 | 읽기 쉬운 정답 기준(오라클) | 승률 계산·AI에서 사용 |
| 메모리 | 0 | 약 50KB |

두 판별기가 무작위 10만 핸드에서 같은 점수를 내는지 교차 검증하고, 7장 전체 133,784,560조합의 족보별 개수를 알려진 분포와 대조한다(느린 테스트, `npm run bench`에 포함).
대안(Cactus Kev 소수 곱 해시, Two Plus Two 7장 테이블)과 선택 이유는 D-005에 기록하며, 1단계 벤치마크 결과로 최종 확정한다.

### 4.3 게임 엔진 ([D-007](design-decisions.md#d-007) ~ [D-010](design-decisions.md#d-010))

**상태 모델**: 불변 상태 + 순수 함수 + 이벤트.

```ts
createMatch(config: MatchConfig, seed: string): MatchState
startHand(match: MatchState): MatchState                 // 블라인드 포스팅 + 홀카드 배분
getLegalActions(hand: HandState): LegalActions
applyAction(match: MatchState, action: Action): { state: MatchState; events: GameEvent[] }
toPlayerView(hand: HandState, seat: Seat): PlayerView    // 상대 홀카드 제거
```

UI는 `events`를 연출 큐에 넣어 순서대로 애니메이션하고, 헤드리스 실행은 이벤트를 무시하면 된다.

**규칙 정리 (헤즈업)**

| 항목 | 처리 |
|---|---|
| 좌석 | `0` = 사람, `1` = 컴퓨터. 딜러 버튼은 핸드마다 교대 (첫 핸드 딜러는 시드로 결정) |
| 블라인드 | 딜러 = 스몰 블라인드, 상대 = 빅 블라인드 |
| 행동 순서 | 프리플랍: 딜러(SB) 먼저 / 플랍 이후: 비딜러(BB) 먼저 |
| 금액 표기 | 레이즈는 "이번 스트리트 총액 to" 기준 ([D-008](design-decisions.md#d-008)) |
| 최소 레이즈 | `raiseTo ≥ currentBet + lastRaiseSize`. 첫 증가분은 BB. 플랍 이후 첫 베팅 최소 = BB |
| 올인 | 남은 칩 전부. 최소 레이즈 미만이어도 허용 |
| 불완전 올인 레이즈 | 최소 레이즈 미만 올인은 액션을 재개하지 않는다. 이미 행동한 상대는 콜/폴드만 가능 ([D-009](design-decisions.md#d-009)) |
| 초과분 반환 | 콜되지 않은 금액(칩 적은 쪽 올인 시 초과분)은 베팅한 쪽에 돌려준다 (`BetReturned` 이벤트) |
| 블라인드 부족 | 블라인드보다 칩이 적으면 가진 만큼 내고 올인 |
| 올인 후 진행 | 더 이상 행동할 사람이 없으면 남은 보드를 자동 공개 (스트리트별 승률 계속 표시) |
| 찹 | 팟을 반으로 나누고 홀수 칩은 비딜러(BB)에게 ([D-010](design-decisions.md#d-010)) |
| 게임 종료 | 한쪽 칩이 0이 되면 매치 종료 |
| 블라인드 상승 | 기본 250/500, **기본 켜짐**: 10핸드마다 다음 레벨 (설정에서 끄기·주기 변경, [D-021](design-decisions.md#d-021)) |

기본 블라인드 레벨표: 250/500 → 300/600 → 400/800 → 500/1,000 → 750/1,500 → 1,000/2,000 → 1,500/3,000 → 2,000/4,000 → 3,000/6,000 (이후 유지).

**불변식 (테스트로 검사)**: 매 이벤트 후 `양쪽 스택 + 팟 + 현재 베팅 = 100,000`. 무작위 AI끼리 수천 핸드를 돌려 확인한다.

**주요 타입 (요약)**

```ts
type Seat = 0 | 1;
type Street = 'preflop' | 'flop' | 'turn' | 'river' | 'showdown';
type Action =
  | { type: 'fold' } | { type: 'check' } | { type: 'call' }
  | { type: 'raise'; to: number } | { type: 'allin' };

interface LegalActions {
  canFold: boolean; canCheck: boolean;
  callAmount: number;              // 0이면 콜 불가(체크 가능)
  minRaiseTo: number | null;       // 레이즈 불가면 null
  maxRaiseTo: number;              // = 올인 총액
}

interface HandState {
  handNo: number; seed: string; dealer: Seat; blinds: { sb: number; bb: number };
  street: Street; deck: Card[]; board: Card[]; hole: [Card[], Card[]];
  stacks: [number, number]; bets: [number, number]; pot: number;
  toAct: Seat | null; lastRaiseSize: number; actedThisStreet: [boolean, boolean];
  folded: Seat | null; allIn: [boolean, boolean];
  log: LoggedAction[];
}

type GameEvent =
  | { t: 'handStart'; handNo: number; dealer: Seat; blinds: {...} }
  | { t: 'blind'; seat: Seat; amount: number }
  | { t: 'deal'; seat: Seat; cards: Card[] }
  | { t: 'action'; seat: Seat; action: Action; amount: number; potAfter: number }
  | { t: 'street'; street: Street; cards: Card[] }
  | { t: 'betReturned'; seat: Seat; amount: number }
  | { t: 'showdown'; scores: [HandScore, HandScore]; best: [Card[], Card[]] }
  | { t: 'award'; seat: Seat | 'split'; amounts: [number, number] }
  | { t: 'handEnd' } | { t: 'matchEnd'; winner: Seat };
```

### 4.4 승률 계산 ([D-011](design-decisions.md#d-011), [D-012](design-decisions.md#d-012))

모든 결과는 `win`, `tie`, `lose` 비율과 `equity = win + tie / 2`로 표시한다.

**(a) 플레이어 시점 — 몬테카를로**
상대 홀카드 2장 + 남은 보드를 남은 카드에서 무작위로 뽑아 반복한다.
- 표준오차 `SE = sqrt(p(1-p)/n)`, 95% 신뢰구간 `±1.96·SE`를 같이 보여준다.
- 2,000회마다 중간 결과를 보내 UI에서 값이 수렴하는 모습(값 + 오차 막대가 좁아지는 애니메이션)을 그린다.
- 종료 조건: 목표 반복 횟수(설정: 1만 / 20만(기본) / 100만) 또는 95% 구간 반폭 < 목표값.
- 계산이 매우 빨라(10만 회 16ms) 중간값을 기록해 수렴 그래프로 보여준다 ([D-022](design-decisions.md#d-022)).

**(b) 관전 시점 — 완전 탐색**
양쪽 홀카드를 모두 알 때 남은 보드를 전부 나열한다.

| 단계 | 남은 보드 조합 | 판정 횟수(×2) |
|---|---|---|
| 프리플랍 | C(48,5) = 1,712,304 | 약 342만 |
| 플랍 | C(45,2) = 990 | 1,980 |
| 턴 | 44 | 88 |
| 리버 | 1 | 2 |

3단계 측정: 프리플랍 완전 탐색 약 79ms, 플랍 이후 1ms 미만 (`results/exact_timing.csv`). 진행률을 보낸다.

참고: 플레이어 시점도 플랍 이후는 완전 탐색이 가능하다(플랍: 상대 C(47,2)=1,081 × 보드 990 ≈ 107만). 벤치마크에서 이 값을 **몬테카를로 오차 측정의 참값**으로 쓴다.

**Worker 프로토콜**

```ts
// main → worker
type EquityRequest = {
  type: 'start'; jobId: number; mode: 'player' | 'exact';
  hero: Card[]; villain?: Card[]; board: Card[];
  maxIterations?: number; targetHalfWidth?: number; seed: string;
};
type CancelRequest = { type: 'cancel'; jobId: number };
// worker → main
type EquityMessage = {
  jobId: number; done: boolean; n: number;
  win: number; tie: number; lose: number; equity: number; se: number; elapsedMs: number;
};
```

Worker는 계산을 청크 단위로 쪼개고 청크 사이에 이벤트 루프를 양보해 취소 메시지를 받는다. 새 스트리트가 열리면 이전 작업을 취소한다.

### 4.5 컴퓨터 AI ([D-013](design-decisions.md#d-013), [D-014](design-decisions.md#d-014))

```ts
interface Strategy {
  decide(view: PlayerView, legal: LegalActions, rng: Rng): Decision;
}
interface Decision {
  action: Action;
  rationale: {
    equity: number; equitySamples: number; opponentModel: 'random' | 'range';
    potOdds: number;                         // callAmount / (pot + callAmount)
    candidates: { action: Action; ev: number; prob: number }[];
    flags: { bluff: boolean; slowplay: boolean };
    note: string;                            // "팟 오즈 23% < 승률 41% → 콜 이상"
  };
}
```

- AI는 `PlayerView`만 받는다. 상대 홀카드가 구조적으로 전달되지 않으므로 "치팅하지 않는 AI"가 타입 수준에서 보장된다.
- **결정 절차**: ① 승률 추정 → ② 후보 행동(폴드, 체크/콜, 레이즈 크기 2~4개, 올인)의 EV 계산 → ③ EV를 BB 단위로 정규화해 온도 τ의 softmax로 확률화 → ④ 블러핑·슬로우플레이 확률로 덮어쓰기 → ⑤ AI 전용 RNG로 샘플링.
- **EV 근사**: `EV(fold) = 0`, `EV(call) = e·(P + C) − C`, `EV(raise to R) = f·P + (1 − f)·(e'·(P + 2R') − R')` (f: 상대 폴드 확률 추정, e': 콜 받았을 때 승률, R': 추가 투입액). 향후 스트리트를 무시한 근사라는 한계를 보고서에 명시한다.
- 승률 추정은 동기 몬테카를로(수백~수천 회, 빠른 판별기로 수 ms)로 처리한다. 헤드리스 대전에서도 Worker 없이 돌아가야 하기 때문이다.

**난이도 파라미터** (아래는 0단계 초안. 5단계 튜닝 후 실제 값은 `src/engine/ai/difficulty.ts`, 보정 과정과 대전 결과는 [D-025](design-decisions.md#d-025))

| | 쉬움 | 보통 | 어려움 |
|---|---|---|---|
| 승률 표본 | 200회 + 노이즈 σ 8%p | 1,000회 + σ 3%p | 3,000회 |
| 상대 모델 | 무작위 핸드 | 무작위 핸드 | 상대 행동으로 좁힌 레인지 + 사용자 폴드율 학습 |
| 블러핑 | 3%, 무작위 | 10%, 드로우 보유 시 세미블러프 우선 | 베팅 크기에 맞춘 균형 빈도 b/(P+2b) |
| 슬로우플레이 | 없음 | 강한 핸드 15% | 보드 텍스처(드로우 위험)에 따라 0~30% |
| 레이즈 크기 | 프리플랍 2.5BB, 이후 ½팟 고정 | ½·¾팟 중 선택 | ⅓·⅔·1팟·오버벳·올인, SPR·승률에 따라 |
| softmax τ | 높음 (실수 잦음) | 중간 | 낮음 |

디버그 토글을 켜면 `rationale`을 `AIDebugPanel`에 그대로 표시한다(승률, 팟 오즈, 후보별 EV·선택 확률, 블러핑 여부).

### 4.6 통계 (순수 함수, `engine/stats`)

입력은 `HandRecord[]`, `MatchRecord[]` 배열, 출력은 화면용 집계 객체다. DB와 분리돼 있어 Node 테스트가 가능하다.

| 지표 | 정의 |
|---|---|
| 게임 수 / 승 / 패 / 게임 승률 | 종료된 매치 기준. 중도 포기 매치는 별도 표시 |
| 핸드별 획득·손실 칩 | 핸드 단위 `playerDelta` 합계, 평균, 최대 획득/손실 |
| 쇼다운 승률 | 쇼다운까지 간 핸드 중 이긴 비율 (찹은 0.5) |
| 폴드율 | 사람이 폴드한 핸드 / 전체 핸드, 프리플랍 폴드율 따로 |
| 169 히트맵 | 셀마다 발생 횟수, **이론 승률**(프리플랍 시점 계산값 평균), **실제 결과**(핸드 승률, 평균 칩 손익). 토글로 전환 ([D-020](design-decisions.md#d-020)) |
| 기간별 | 일/주(월요일 시작, ISO)/월 버킷별 매치 승패, 핸드 수, 칩 변동 합 — 로컬 시간대 기준 |

히트맵 좌표: 대각선 = 페어, 위 삼각형 = 수티드(AKs), 아래 삼각형 = 오프수트(AKo).

---


### 4.7 AI 코치 (확장 문제 ②, `engine/coach`, [D-028](design-decisions.md#d-028))

```
HandRecord ──deckFromRecord──▶ 엔진 재실행 ──(사람 차례마다)──▶ PlayerView
   PlayerView ──▶ 레인지 승률(어려움 AI 모델) ──▶ 후보별 1단계 EV(ai/candidates.ts)
   선택한 행동의 EV vs 최선 EV ──▶ lossBB · lossPot ──▶ severity ──▶ 판정·태그·한 줄 설명
HandReview[] ──buildCoachReport──▶ 평균 점수 · 판정 분포 · 태그/스트리트별 손실 · 점수 추이 · 약점 Top 3(조언·사례) · 다시 볼 결정
```

- `reviewHand(rec)` → `HandReview { decisions[], lossBB, severity, score, worst, headline }`
- `DecisionReview`에는 승률·팟 오즈·후보 EV 표·선택/최선·손실·판정·태그·주의 문구(`caveat`)·결과 참고(`oppAhead`)가 들어 있어 화면이 그대로 펼쳐 보인다.
- 상대 카드는 판정에 쓰지 않는다. 깊은 스택 올인·문턱 밖 리레이즈는 모델이 과대평가하므로 주의 문구로만 다룬다.
- Worker(`workers/coach.worker.ts`) + 캐시(`services/coachClient.ts`) + 스토어(`store/coachStore.ts`). 게임 중에는 핸드가 끝나 기록이 만들어지는 즉시 평가해 테이블 옆 패널에 보인다.

---

## 5. 데이터 스키마 (IndexedDB, Dexie)

> 6단계 구현 기준 최종 형식은 `src/engine/records.ts`의 `HandRecord`·`MatchRecord`다. 아래 초안에서 추가된 필드: `actions`(행동 목록), `preflopEquity`(169 핸드별 무작위 상대 승률), `result.showdown`·`humanFoldStreet`·`handNames`·`descriptions`. 확장 과제 AI 코치는 이 기록만으로 당시 상황을 복원해 평가한다 ([D-026](design-decisions.md#d-026)).

```ts
db.version(1).stores({
  matches: 'id, startedAt, endedAt, result',
  hands:   'id, matchId, startedAt, startingHand, [matchId+handNo]',
});
```

ID는 UUID 문자열이다. 가져오기(import) 때 같은 ID는 덮어쓰지 않고 건너뛰어 중복을 막는다 ([D-015](design-decisions.md#d-015)).

```ts
interface MatchRecord {
  id: string;
  schemaVersion: 1;
  startedAt: number;            // epoch ms
  endedAt: number | null;
  seed: string;
  config: { startingStack: 50000; blindLevels: [number, number][]; handsPerLevel: number | null;
            difficulty: 'easy' | 'normal' | 'hard' };
  result: 'win' | 'loss' | 'abandoned' | 'in-progress';
  handsPlayed: number;
  finalStacks: [number, number];
}

interface HandRecord {
  id: string;
  matchId: string;
  handNo: number;
  startedAt: number;
  engineVersion: string;        // 리플레이 재계산 호환성 확인용
  seed: string;                 // 이 핸드의 덱 시드
  dealer: 0 | 1;
  blinds: { sb: number; bb: number };
  stacksStart: [number, number];
  hole: [string[], string[]];   // ["As","Kd"] — AI 카드도 저장 (리플레이에서 공개/숨김 토글)
  board: string[];              // 실제 공개된 카드만
  startingHand: string;         // 사람 기준 169 키 "AKs"
  events: GameEvent[];          // 행동 순서 전체 (리플레이 원본)
  equity: {                     // 스트리트별 사람 승률
    street: 'preflop' | 'flop' | 'turn' | 'river';
    player?: { win: number; tie: number; lose: number; n: number };   // 플레이어 시점 MC
    exact?:  { win: number; tie: number; lose: number };              // 관전 시점
  }[];
  aiDecisions?: Decision['rationale'][];   // 디버그·분석용
  result: {
    winner: 0 | 1 | 'split';
    endedBy: 'fold' | 'showdown';
    pot: number;
    playerDelta: number;        // 사람 기준 칩 증감
    scores?: [number, number];  // HandScore
    bestFive?: [string[], string[]];
  };
}
```

설정은 기기별 선호이므로 IndexedDB가 아니라 `localStorage`(Zustand persist)에 둔다.

**내보내기 형식**

```json
{ "app": "holdem-lab", "schemaVersion": 1, "exportedAt": "2026-11-03T12:00:00+09:00",
  "matches": [ ... ], "hands": [ ... ] }
```

가져오기는 `schemaVersion` 확인 → 필드 검증 → 카드 문자열 유효성 검사 → 중복 ID 건너뜀 → 결과 요약(추가 n건, 건너뜀 m건, 오류 k건)을 보여준다.

**리플레이**: `events`를 한 단계씩 재생한다. 저장된 이벤트만으로 화면을 다시 그리므로 엔진이 바뀌어도 과거 기록이 깨지지 않는다. 테스트에서는 `seed + 행동 목록`을 현재 엔진으로 재실행한 결과가 저장된 `events`와 같은지 확인한다(결정론 검증) ([D-016](design-decisions.md#d-016)).

---

## 6. UI 구조

### 6.1 상태 관리 (Zustand)

| 스토어 | 내용 |
|---|---|
| `settingsStore` | 난이도, 시작 블라인드, 블라인드 상승 on/off·주기, 승률 모드(플레이어/관전), MC 반복 수, 애니메이션 속도(0.5×~2×, 끔), 사운드, AI 디버그 토글 — `persist` |
| `gameStore` | `MatchState`, 연출 큐, `phase`(대기/사람 차례/AI 생각 중/연출 중/핸드 종료/매치 종료). 사람 행동 → `applyAction` → 이벤트를 큐에 적재 → AI 차례면 생각 지연 후 `strategy.decide` |
| `equityStore` | 스트리트별 최신 승률, 진행 중 MC 값의 수렴 기록, 꺾은선 그래프 데이터 |

### 6.2 연출 구조 ([D-018](design-decisions.md#d-018))

엔진은 즉시 다음 상태를 계산하고, UI는 "보이는 상태"를 이벤트 큐로 따라간다.

```
applyAction ─▶ events[] ─▶ 연출 큐 ─▶ useAnimationDirector
                                      ├ deal      → 카드 딜링(덱에서 좌석으로 날아감)
                                      ├ street    → 보드 카드 뒤집기(rotateY)
                                      ├ action    → 칩이 좌석에서 베팅 위치로 이동
                                      ├ 스트리트 끝 → 베팅 칩이 팟으로 모임
                                      ├ showdown  → AI 카드 뒤집기, 최종 5장 강조, 나머지 흐리게
                                      └ award     → 팟 칩이 승자에게 이동
```

각 연출 시간 × 애니메이션 속도 설정. "끔"이면 큐를 즉시 비운다. 연출 중에는 행동 버튼과 단축키를 잠근다.

**연출 목록 (사용자 요청: 실제 게임처럼)**

| 장면 | 연출 |
|---|---|
| 매치 시작 | 테이블 중앙에서 덱 등장 → 셔플(카드 묶음이 갈라졌다 합쳐짐) → 딜러 버튼이 첫 딜러 좌석으로 미끄러져 이동 |
| 핸드 시작 | 딜러 버튼이 상대 좌석으로 굴러가듯 이동(회전 + 곡선 경로), 블라인드 칩이 스택에서 튀어나와 베팅 위치로 |
| 홀카드 배분 | 딜러가 상대(BB)부터 한 장씩 교대로(BB → SB → BB → SB) 덱에서 날려 보냄, 회전하며 착지 시 살짝 튐. 내 카드는 착지 후 뒤집힘 |
| 플랍·턴·리버 | 번 카드 1장을 옆으로 버린 뒤, 보드 카드가 뒷면으로 날아와 자리 잡고 차례로 뒤집힘(플랍은 3장 펼치기) |
| 베팅 | 칩이 좌석에서 베팅 위치로 던져지듯 이동(금액에 따라 칩 개수·색 다르게), 올인은 칩 더미 전체가 밀려나가는 연출 |
| 체크 | 좌석에 손가락 두드림 표시 + 효과음 |
| 폴드 | 카드가 뒷면 상태로 머크(중앙 버림 더미)로 날아가며 회전·페이드 |
| 스트리트 종료 | 양쪽 베팅 칩이 팟으로 모이며 합쳐짐, 팟 숫자 카운트업 |
| 초과분 반환 | 반환 칩이 팟에서 원래 좌석으로 되돌아감 |
| 쇼다운 | AI 카드 뒤집기, 최종 5장 들어올림 + 빛, 나머지 카드 어둡게, 족보 이름 크게 등장 |
| 팟 지급 | 팟 칩이 승자 쪽으로 쏟아지듯 이동, 스택 숫자 카운트업. 찹이면 반씩 갈라짐 |
| 핸드 정리 | 모든 카드가 딜러 쪽으로 회수 |
| 매치 종료 | 승리/패배 오버레이, 승리 시 칩 비 연출 |

AI 차례에는 좌석에 "생각 중" 타이머 링을 보여주고, 결정이 쉬운지에 따라 생각 시간을 다르게 한다(즉시 행동하면 부자연스러움).

### 6.3 화면

- **테이블**: 초록 펠트 타원 테이블, 위쪽 컴퓨터 좌석 / 아래쪽 사람 좌석, 딜러 버튼, 보드 5칸, 팟, 현재 족보 배지(실시간), 승률 게이지(승/무/패 3분할 막대 + 오차 범위), 스트리트별 승률 꺾은선 그래프, 행동 버튼 + 레이즈 슬라이더(최소 레이즈~올인, ½팟·¾팟·팟 프리셋), 행동 로그, AI 디버그 패널(토글).
- **쇼다운**: 양쪽 최종 5장 강조, 승자와 족보를 크게 표시, 찹 표시.
- **통계**: 요약 카드, 169 히트맵, 기간별 승패 막대 + 칩 변동 선 그래프, 내보내기/가져오기.
- **리플레이**: 매치 → 핸드 목록, 이전/다음 단계 버튼, 자동 재생, 상대 카드 공개 토글, 당시 승률 표시, 체스 복기식 결정 목록(기호 판정, 누르면 직전 장면으로 이동해 최선과 비교, ↑/↓, [D-031](design-decisions.md#d-031)), 안내 복기(처음부터 내 결정마다 멈춰 상황→근거→정당성, [D-032](design-decisions.md#d-032)).
- **온라인**: 로비(이름, 실시간 공개 방 목록·🔒 비밀번호 방, 방 만들기 + 실시간 승률·AI 코치 설정, [D-039](design-decisions.md#d-039)) → 대기방(2~10명, 게임 중에도 들어와 다음 게임 대기, 방장이 시작) → 다인원 테이블(좌석별 차례 시간 막대, 사이드 팟, 7초 뒤 자동 다음 핸드). 서버 구조는 [D-034](design-decisions.md#d-034), 다인원은 [D-037](design-decisions.md#d-037).
- **상용 기능([D-040](design-decisions.md#d-040))**: 재접속·관전·행동 예약·채팅·반응·머크/보여주기·AI 봇(대기방)·계정/랭킹/업적(랭킹 탭)·핸드 공유 링크(`#share=`).
- **방 상태 저장·복구([D-044](design-decisions.md#d-044))**: `server/persist.ts`가 방을 `rooms.json`에 적고, 재시작 때 `Room.restore`로 되살려 재접속 토큰으로 이어진다.
- **리플레이 코치 전체 평가·탈락자 선물([D-043](design-decisions.md#d-043))**: 리플레이에 핸드 전체 평가 패널과 핸드별 점수/판정, 코치 탭 다시 볼 결정 목록, 탈락자에게 칩 선물로 복귀, 졌을 때만 뜨는 카드 공개 버튼.
- **방 설정([D-042](design-decisions.md#d-042))**: 시작 칩·블라인드·상승 주기·차례 시간·관전 허용·최대 인원, 빠른 채팅 문구. 게임은 토너먼트 하나(캐시 게임·리바이·런잇 트와이스는 D-053에서 제거).
- **가독성·말풍선·칩 선물([D-041](design-decisions.md#d-041))**: 큰 행동 버튼/배지, 자리 위 채팅 말풍선, 족보표(`HandRankChart`), 핸드 사이(또는 폴드한 둘 사이) 칩 선물(`donateMulti`, 이벤트 `donate`).
- **대전 전 설정**: 컴퓨터 대전은 시작 전 화면에서 난이도·실시간 승률·AI 코치를 고른다 ([D-038](design-decisions.md#d-038)).
- **코치**: 평균 점수 링, 실수 수·기대값 손실(bb/100) 타일, 판정 분포 막대, 점수 추이(핸드별 점 + 최근 10핸드 평균선), 스트리트별 표, 약점 Top 3(조언 + 사례 → 리플레이로 이동), 다시 볼 결정 5개. 테이블 옆에는 방금 끝난 핸드의 점수와 결정별 판정을 보이는 코치 패널(설정에서 끌 수 있음).
- **설정**: 6.1의 항목 + 효과음·코치 피드백 토글.
- **연출 보강(7단계, [D-030](design-decisions.md#d-030))**: 내 차례 좌석 맥동·행동 바 강조, 스트리트/블라인드 상승 토스트, 올인 배지 팝, 승리 배너 맥동.
- **효과음([D-029](design-decisions.md#d-029))**: `ui/sound/sounds.ts`(단계 → 소리 이름, 순수) + `ui/sound/player.ts`(Web Audio 합성). 게임과 리플레이 자동 재생이 공유.
- **반응형**: 테이블은 가상 무대 확대/축소, 나머지는 1100/900/700px 구간 + `pointer: coarse`에서 단축키 표시 숨김.
- 화면 전환은 상단 탭 상태로 처리한다(라우터 없음, [D-017](design-decisions.md#d-017)).

**키보드 단축키**: `F` 폴드, `C` 체크/콜, `R` 레이즈(슬라이더 값으로), `A` 올인, `←/→` 레이즈 금액 조절, `Space` 다음 핸드. 입력란에 포커스가 있으면 무시한다.

카드는 SVG 컴포넌트로 직접 그린다(외부 이미지 없음). 앞면: 모서리 랭크·수트 + 가운데 수트 배치, 뒷면: 패턴.

---

## 7. 테스트 · 벤치마크 계획

| 대상 | 테스트 |
|---|---|
| 카드 | 파싱·표시 왕복, 52장 유일성, 시드 셔플 재현성 |
| 족보 | 과제 예시 10개(1.1의 정정 반영), 휠, 스틸 휠, 로열, 6~7장 연속 시 최고 스트레이트, 수트 6장일 때 최고 플러시 5장, 페어 3개 → 상위 2개 + 킥커, 트리플 2개 → 풀하우스, 보드 플레이 찹, 포카드 킥커, naive↔fast 무작위 10만 핸드 일치 |
| 엔진 | 블라인드·행동 순서(프리/포스트), 최소 레이즈, 불완전 올인, 초과분 반환, 찹 홀수 칩, 블라인드 부족 올인, 매치 종료, 시드 결정론, 칩 보존 불변식(무작위 대전 수천 핸드) |
| 승률 | exact가 알려진 매치업 값과 일치, MC 평균이 exact로 수렴, 시드 재현성 |
| AI | 상대 카드에 접근 불가(타입 + 런타임), 넛 핸드에서 폴드하지 않음, 합법 행동만 반환 |
| 통계 | 고정 기록 배열에 대한 집계 결과, 주 경계(일요일→월요일)·월 경계 |
| 저장 | `fake-indexeddb`로 저장·조회, 내보내기→가져오기 왕복 |

**벤치마크 (`npm run bench` → `results/*.csv`)**

| 파일 | 열 |
|---|---|
| `evaluator_bench.csv` | evaluator, hands, total_ms, evals_per_sec, run |
| `mc_error.csv` | scenario, street, iterations, runs, mean_abs_error, max_abs_error, theoretical_ci95, ci95_coverage, mean_ms |
| `exact_timing.csv` | street, combos, mean_ms |
| `hand_distribution.csv` | category, count, expected, match |

MC 오차 측정: 고정 시나리오 여러 개 × 반복 횟수 {100, 300, 1k, 3k, 10k, 30k, 100k} × 시드 30개. 참값은 완전 탐색값. 이론 오차(1/√n)와 실측 오차를 같이 기록해 보고서 그래프로 쓴다.

---

## 8. 단계별 계획과 완료 기준

| 단계 | 산출물 | 완료 기준 |
|---|---|---|
| 0 | 골격, 이 문서, 결정 기록 | `npm run dev` 자리표시 화면, `npm test` 통과, 타입검사 통과 |
| 1 | cards, deck, rng, evaluator(naive+fast), 테스트, 판별기 벤치 | 예시 10개 + 엣지 케이스 통과, 133M 분포 일치, D-005 확정 |
| 2 | game 엔진, blinds, rules, view, 테스트 | 규칙 테스트 + 칩 보존 불변식 통과, 무작위 봇 헤드리스 매치 완주 |
| 3 | equity exact/MC, Worker, equityClient, MC·exact 벤치 | CSV 생성, 프리플랍 exact 측정, 수렴 확인 |
| 4 | 테이블 UI, SVG 카드, 애니메이션, 단축키 | 사람 vs 임시 AI(콜만 하는 봇)로 매치 완주, 헤드리스 Chrome 자동 진행에서 콘솔 오류 0 |
| 5 | AI 3단계, 디버그 패널, arena 스크립트 | 어려움 > 보통 > 쉬움 대전 결과 CSV |
| 6 | Dexie 저장, 통계, 히트맵, 기간 집계, 리플레이, JSON 입출력 | 저장 왕복 테스트, 리플레이 결정론 테스트 |
| 6.5 | 확장 ② AI 코치: 평가 엔진·리포트·Worker·코치 탭·테이블 패널·리플레이 연동 | 시나리오 테스트(손해 콜·과한 폴드·소극적·올인 주의), 기록 25핸드 평가 일관성, 브라우저에서 핸드 종료 즉시 피드백 |
| 7 | 연출 다듬기(내 차례·토스트·올인·승리), 사운드(Web Audio 합성, 16종), 반응형 | 390·820·1440px에서 가로 넘침 없음, 콘솔 오류 0, 효과음 매핑 테스트 |
| 8 | 온라인 1대1(서버가 덱 보유, 좌석별 시점), 경기 후 코치 분석 | 방 테스트 8개, 브라우저 2개 실제 대전 확인 |
| 9 | 온라인 2~10명(다인원 엔진·사이드 팟·좌석 회전·차례 시간), 다인원 승률·코치(근사), 대전 전 승률/코치 설정 | 1대1 엔진과 2명 교차 검증, 브라우저 4·10개 실제 대전 |

각 단계 끝에 변경 파일 목록과 확인 방법을 정리한다.
