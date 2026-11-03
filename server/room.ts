import { type Action, applyAction, createMatch, DEFAULT_CONFIG, type GameEvent, type MatchState, type Pair, type Seat, startHand, toPlayerView } from '../src/engine/game';
import { buildHandRecord, type HandRecord } from '../src/engine/records';
import { randomSeed } from '../src/engine/rng';
import type { ServerMessage } from '../src/online/protocol';
import { eventsFor, remapHandState, remapView } from '../src/online/remap';

// 방 하나 = 두 사람 + 엔진 상태 (D-034). 소켓과 무관하게 Client 인터페이스로만 말하므로 Node 테스트에서 가짜 클라이언트로 돌린다.
// 덱은 이 안에만 있다. 밖으로 나가는 것은 eventsFor/remapView를 거친 "그 사람이 볼 수 있는 것"뿐이다.

export interface Client {
  name: string;
  send(msg: ServerMessage): void;
}

export class Room {
  readonly clients: Pair<Client | null> = [null, null];
  match: MatchState | null = null;
  matchId = '';
  private handEvents: GameEvent[] = [];
  private handStartedAt = 0;
  private ready: Pair<boolean> = [false, false];
  private handCounter = 0;

  constructor(
    readonly id: string,
    private readonly now: () => number = Date.now,
    private readonly seedFor: () => string = randomSeed,
  ) {}

  get players(): Pair<string | null> {
    return [this.clients[0]?.name ?? null, this.clients[1]?.name ?? null];
  }

  get full(): boolean {
    return this.clients[0] !== null && this.clients[1] !== null;
  }

  /** 빈 좌석에 앉힌다. 꽉 찼으면 null */
  join(client: Client): Seat | null {
    const seat: Seat | null = this.clients[0] === null ? 0 : this.clients[1] === null ? 1 : null;
    if (seat === null) return null;
    this.clients[seat] = client;
    this.broadcastRoom();
    if (this.full) this.startMatch();
    return seat;
  }

  leave(seat: Seat): void {
    if (!this.clients[seat]) return;
    this.clients[seat] = null;
    this.match = null;
    this.other(seat)?.send({ type: 'opponentLeft' });
  }

  private other(seat: Seat): Client | null {
    return this.clients[seat === 0 ? 1 : 0];
  }

  private broadcastRoom(): void {
    ([0, 1] as Seat[]).forEach((s) => this.clients[s]?.send({ type: 'room', roomId: this.id, seat: s, players: this.players }));
  }

  private startMatch(): void {
    const seed = this.seedFor();
    this.match = createMatch(DEFAULT_CONFIG, seed);
    this.matchId = `online-${this.id}-${seed}`;
    ([0, 1] as Seat[]).forEach((s) =>
      this.clients[s]?.send({
        type: 'matchStart',
        matchId: this.matchId,
        seed,
        config: this.match!.config,
        opponent: this.other(s)?.name ?? '',
        stacks: s === 0 ? [...this.match!.stacks] : [this.match!.stacks[1], this.match!.stacks[0]],
      }),
    );
    this.beginHand();
  }

  private beginHand(): void {
    if (!this.match) return;
    this.handEvents = [];
    this.handStartedAt = this.now();
    this.ready = [false, false];
    const r = startHand(this.match);
    this.match = r.state;
    this.pushEvents(r.events);
  }

  /** 이벤트를 각자 시점으로 보내고, 핸드가 끝났으면 기록까지 */
  private pushEvents(events: GameEvent[]): void {
    this.handEvents.push(...events);
    const m = this.match!;
    const h = m.hand!;
    ([0, 1] as Seat[]).forEach((s) => {
      const canAct = h.toAct === s && !h.result;
      const view = canAct ? toPlayerView(m, s) : null;
      this.clients[s]?.send({ type: 'events', events: eventsFor(events, s), view: view && s === 1 ? remapView(view) : view });
    });
    if (h.result) this.sendRecords();
  }

  private sendRecords(): void {
    const m = this.match!;
    const h = m.hand!;
    const endedAt = this.now();
    this.handCounter++;
    ([0, 1] as Seat[]).forEach((s) => {
      const record: HandRecord = buildHandRecord({
        id: `${this.matchId}-${this.handCounter}-${s}`,
        matchId: this.matchId,
        hand: s === 0 ? h : remapHandState(h),
        events: eventsFor(this.handEvents, s).map((e) => (e.t === 'hole' ? { ...e, card: s === 0 ? h.hole[e.seat][e.index]! : h.hole[e.seat === 0 ? 1 : 0][e.index]! } : e)),
        startedAt: this.handStartedAt,
        endedAt,
        equity: [],
        aiDecisions: [],
      });
      this.clients[s]?.send({ type: 'handRecord', record });
    });
  }

  act(seat: Seat, action: Action): void {
    const m = this.match;
    const client = this.clients[seat];
    if (!m?.hand || m.hand.result) return client?.send({ type: 'error', message: '진행 중인 핸드가 없습니다' });
    if (m.hand.toAct !== seat) return client?.send({ type: 'error', message: '내 차례가 아닙니다' });
    try {
      const r = applyAction(m, seat, action);
      this.match = r.state;
      this.pushEvents(r.events);
    } catch (e) {
      client?.send({ type: 'error', message: `허용되지 않는 행동: ${String((e as Error).message ?? e)}` });
    }
  }

  /** 둘 다 준비되면 다음 핸드. 매치가 끝났으면 새 매치 */
  next(seat: Seat): void {
    const m = this.match;
    if (!m || !m.hand?.result) return;
    this.ready[seat] = true;
    ([0, 1] as Seat[]).forEach((s) => this.clients[s]?.send({ type: 'waitingNext', ready: s === 0 ? [...this.ready] : [this.ready[1], this.ready[0]] }));
    if (!this.ready[0] || !this.ready[1]) return;
    if (m.winner !== null) this.startMatch();
    else this.beginHand();
  }
}
