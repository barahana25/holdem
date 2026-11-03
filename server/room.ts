import { type Action, DEFAULT_CONFIG } from '../src/engine/game';
import {
  applyMultiAction,
  buildMultiHandRecord,
  createMultiMatch,
  getMultiLegal,
  leaveMulti,
  type MEvent,
  type MMatchState,
  startMultiHand,
  toMultiView,
} from '../src/engine/multi';
import { randomSeed } from '../src/engine/rng';
import { MAX_PLAYERS, NEXT_HAND_MS, PASSWORD_LOCK_MS, PASSWORD_MAX_FAILS, type RoomSettings, type RoomSummary, type ServerMessage, TURN_MS } from '../src/online/protocol';
import { eventsFor, rotateArr, rotateHand, rotateView, toDisplay } from '../src/online/remap';

// 방 하나 = 2~10명 + 다인원 엔진 (D-037). 소켓과 무관하게 Client 인터페이스로만 말하므로 Node 테스트에서 가짜 클라이언트로 돌린다.
// 덱은 이 안에만 있다. 밖으로 나가는 것은 eventsFor/rotateView를 거친 "그 사람이 볼 수 있는 것"뿐이다.

export interface Client {
  name: string;
  send(msg: ServerMessage): void;
}

/** 타이머를 테스트에서 바꿔 끼울 수 있게 */
export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(h: unknown): void;
}

const realClock: Clock = {
  now: Date.now,
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export class Room {
  /** 대기실 순서 = 게임 좌석 순서 */
  members: Client[] = [];
  host = 0;
  status: 'waiting' | 'playing' | 'ended' = 'waiting';
  match: MMatchState | null = null;
  matchId = '';
  /** 게임 좌석 → 클라이언트 (나간 사람은 null) */
  private seats: (Client | null)[] = [];
  private names: string[] = [];
  private handEvents: MEvent[] = [];
  private handStartedAt = 0;
  private handCounter = 0;
  private turnTimer: unknown = null;
  private nextTimer: unknown = null;
  /** 비밀번호 틀린 시각들 (최근 1분) */
  private fails: number[] = [];
  /** 방 상태가 바뀔 때마다 (공개 목록 갱신용) */
  onChange: () => void = () => {};

  constructor(
    readonly id: string,
    public settings: RoomSettings,
    private readonly clock: Clock = realClock,
    private readonly seedFor: () => string = randomSeed,
    readonly title = '홀덤 방',
    private readonly password: string | null = null,
  ) {}

  get locked(): boolean {
    return this.password !== null;
  }

  /** 공개 목록용 요약 (비밀번호는 담지 않는다) */
  summary(): RoomSummary {
    return {
      id: this.id,
      title: this.title,
      host: this.members[this.host]?.name ?? '',
      players: this.members.length,
      max: MAX_PLAYERS,
      status: this.status,
      locked: this.locked,
      settings: this.settings,
    };
  }

  get empty(): boolean {
    return this.members.length === 0;
  }

  private broadcastRoom(): void {
    const seated = this.members.map((c) => this.status === 'playing' && this.seats.includes(c));
    this.members.forEach((c, i) =>
      c.send({
        type: 'room',
        roomId: this.id,
        title: this.title,
        locked: this.locked,
        you: i,
        host: this.host,
        players: this.members.map((m) => m.name),
        seated,
        status: this.status,
        settings: this.settings,
      }),
    );
    this.onChange();
  }

  /**
   * 참가. 성공하면 대기실 위치, 실패하면 오류 문구.
   * 게임 중에도 들어올 수 있다 — 대기방에서 기다리다 다음 게임부터 함께한다.
   */
  join(client: Client, password: string | null = null): number | string {
    if (this.members.length >= MAX_PLAYERS) return `방이 꽉 찼습니다 (최대 ${MAX_PLAYERS}명)`;
    if (this.password !== null && this.members.length > 0) {
      const now = this.clock.now();
      this.fails = this.fails.filter((t) => now - t < PASSWORD_LOCK_MS);
      if (this.fails.length >= PASSWORD_MAX_FAILS) return '비밀번호를 여러 번 틀려 잠시 막혔습니다. 1분 뒤 다시 시도하세요';
      if (password !== this.password) {
        this.fails.push(now);
        return password === null ? '비밀번호가 필요한 방입니다' : '비밀번호가 틀렸습니다';
      }
    }
    this.members.push(client);
    this.broadcastRoom();
    return this.members.length - 1;
  }

  setSettings(client: Client, settings: RoomSettings): void {
    if (this.members[this.host] !== client) return client.send({ type: 'error', message: '방장만 바꿀 수 있습니다' });
    if (this.status === 'playing') return client.send({ type: 'error', message: '게임 중에는 바꿀 수 없습니다' });
    this.settings = settings;
    this.broadcastRoom();
  }

  start(client: Client): void {
    if (this.members[this.host] !== client) return client.send({ type: 'error', message: '방장만 시작할 수 있습니다' });
    if (this.status === 'playing') return;
    if (this.members.length < 2) return client.send({ type: 'error', message: '2명 이상이 있어야 합니다' });
    const seed = this.seedFor();
    const n = this.members.length;
    this.match = createMultiMatch(DEFAULT_CONFIG, seed, n);
    this.matchId = `online-${this.id}-${seed}`;
    this.seats = this.members.slice();
    this.names = this.members.map((m) => m.name);
    this.status = 'playing';
    this.handCounter = 0;
    this.broadcastRoom();
    this.seats.forEach((c, s) =>
      c?.send({
        type: 'matchStart',
        matchId: this.matchId,
        seed,
        config: this.match!.config,
        names: rotateArr(this.names, s),
        stacks: rotateArr(this.match!.stacks, s),
        settings: this.settings,
      }),
    );
    this.beginHand();
  }

  private beginHand(): void {
    if (!this.match || this.match.winner !== null) return;
    this.handEvents = [];
    this.handStartedAt = this.clock.now();
    const r = startMultiHand(this.match);
    this.match = r.state;
    this.push(r.events);
  }

  /** 이벤트를 각자 시점으로 보내고, 차례 타이머·핸드 종료를 처리한다 */
  private push(events: MEvent[]): void {
    this.handEvents.push(...events);
    const m = this.match!;
    const h = m.hand!;
    const n = m.n;
    this.seats.forEach((c, s) => {
      if (!c) return;
      const view = h.toAct === s && !h.result ? rotateView(toMultiView(m, s), s) : null;
      c.send({ type: 'events', events: eventsFor(events, s, n), view });
    });
    this.clock.clearTimeout(this.turnTimer);
    this.turnTimer = null;
    if (!h.result) {
      const seat = h.toAct!;
      const deadline = this.clock.now() + TURN_MS;
      this.turnTimer = this.clock.setTimeout(() => this.timeout(seat), TURN_MS);
      this.seats.forEach((c, s) => c?.send({ type: 'turn', seat: toDisplay(seat, s, n), deadline }));
      return;
    }
    this.seats.forEach((c) => c?.send({ type: 'turn', seat: null, deadline: null }));
    this.sendRecords();
    if (m.winner !== null) this.endMatch();
    else this.nextTimer = this.clock.setTimeout(() => this.beginHand(), NEXT_HAND_MS);
  }

  private sendRecords(): void {
    const h = this.match!.hand!;
    const endedAt = this.clock.now();
    this.handCounter++;
    this.seats.forEach((c, s) => {
      if (!c || !h.inHand[s]) return;
      c.send({
        type: 'handRecord',
        record: buildMultiHandRecord({
          id: `${this.matchId}-${this.handCounter}-${s}`,
          matchId: this.matchId,
          hand: rotateHand(h, s),
          events: eventsFor(this.handEvents, s, h.n),
          names: rotateArr(this.names, s),
          startedAt: this.handStartedAt,
          endedAt,
        }),
      });
    });
  }

  private endMatch(): void {
    this.status = 'ended';
    this.clock.clearTimeout(this.turnTimer);
    this.clock.clearTimeout(this.nextTimer);
    // 나간 사람은 leave()에서 이미 빠졌다. 게임 중에 들어와 기다리던 사람은 다음 게임에 함께한다
    if (this.host >= this.members.length) this.host = 0;
    this.broadcastRoom();
  }

  /** 시간 초과: 체크할 수 있으면 체크, 아니면 폴드 */
  private timeout(seat: number): void {
    const h = this.match?.hand;
    if (!h || h.result || h.toAct !== seat) return;
    this.apply(seat, getMultiLegal(h).canCheck ? { type: 'check' } : { type: 'fold' });
  }

  private apply(seat: number, action: Action): void {
    const r = applyMultiAction(this.match!, seat, action);
    this.match = r.state;
    this.push(r.events);
  }

  act(client: Client, action: Action): void {
    const seat = this.seats.indexOf(client);
    const h = this.match?.hand;
    if (this.status !== 'playing' || seat < 0 || !h || h.result) return client.send({ type: 'error', message: '진행 중인 핸드가 없습니다' });
    if (h.toAct !== seat) return client.send({ type: 'error', message: '내 차례가 아닙니다' });
    try {
      this.apply(seat, action);
    } catch (e) {
      client.send({ type: 'error', message: `허용되지 않는 행동: ${(e as Error).message ?? String(e)}` });
    }
  }

  leave(client: Client): void {
    const idx = this.members.indexOf(client);
    if (idx < 0) return;
    this.members.splice(idx, 1);
    if (this.host === idx) this.host = 0;
    else if (this.host > idx) this.host--;
    const seat = this.seats.indexOf(client);
    if (this.status === 'playing' && seat >= 0) {
      this.seats[seat] = null;
      const n = this.match!.n;
      this.seats.forEach((c, s) => c?.send({ type: 'playerLeft', seat: toDisplay(seat, s, n), name: client.name }));
      const inProgress = !!this.match!.hand && !this.match!.hand.result;
      const r = leaveMulti(this.match!, seat);
      this.match = r.state;
      if (this.seats.every((c) => c === null)) {
        this.dispose();
        return;
      }
      if (inProgress) {
        // 진행 중인 핸드: 일반 행동처럼 처리 (차례 타이머·핸드 종료·기록·다음 핸드까지)
        this.push(r.events);
      } else {
        // 핸드 사이: 알리기만 하고, 한 명만 남았으면 게임을 끝낸다
        this.seats.forEach((c, s) => c?.send({ type: 'events', events: eventsFor(r.events, s, n), view: null }));
        if (this.match.winner !== null) this.endMatch();
      }
    }
    this.broadcastRoom();
  }

  /** 서버 종료·방 삭제 시 */
  dispose(): void {
    this.clock.clearTimeout(this.turnTimer);
    this.clock.clearTimeout(this.nextTimer);
  }
}
