import { randomBytes } from 'node:crypto';
import { createMultiAI, DIFFICULTY, type MultiAI } from '../src/engine/ai';
import type { Card } from '../src/engine/cards';
import { type Action, blindLevelsFrom, type MatchConfig } from '../src/engine/game';
import {
  applyMultiAction,
  buildMultiHandRecord,
  canRebuy,
  createMultiMatch,
  declineRebuy,
  donateMulti,
  endMultiMatch,
  getMultiLegal,
  rebuyMulti,
  leaveMulti,
  type MEvent,
  type MHandState,
  type MMatchState,
  startMultiHand,
  toMultiView,
} from '../src/engine/multi';
import { randomSeed } from '../src/engine/rng';
import {
  type BotDifficulty,
  DEFAULT_ROOM_SETTINGS,
  DONATE_INTERVAL_MS,
  HIDDEN_CARD,
  MAX_PLAYERS,
  NEXT_HAND_MS,
  PASSWORD_LOCK_MS,
  PASSWORD_MAX_FAILS,
  type Reaction,
  REBUY_WAIT_MS,
  RECONNECT_GRACE_MS,
  type RoomSettings,
  type RoomSummary,
  type ServerMessage,
  TURN_MS,
} from '../src/online/protocol';
import { rotateArr, rotateEvent, rotateHand, rotateView, toDisplay } from '../src/online/remap';

// 방 하나 = 2~10명(사람 + AI 봇) + 다인원 엔진 (D-037, D-040).
// 소켓과 무관하게 Client 인터페이스로만 말하므로 Node 테스트에서 가짜 클라이언트·가짜 시계로 돌린다.
// 덱은 이 안에만 있다. 밖으로 나가는 것은 viewFor()를 거친 "그 사람이 볼 수 있는 것"뿐이다.

export interface Client {
  name: string;
  send(msg: ServerMessage): void;
  /** 로그인 사용자 (전적·랭킹·업적) */
  userId?: number | null;
  /** 접속 IP (비밀번호 잠금을 사람별로 걸 때 쓴다) */
  ip?: string;
}

/** 방 안의 한 사람(또는 봇) */
interface Member {
  client: Client;
  /** 다시 연결용 토큰 (사람만) */
  token: string;
  connected: boolean;
  /** 연결이 끊긴 뒤 자리를 비울 타이머 */
  graceTimer: unknown;
  bot: MultiAI | null;
  /** 봇을 다시 만들 때 필요한 것 (저장·복구용) */
  botSpec: { difficulty: BotDifficulty; seed: string } | null;
  /** 쇼다운에서 진 패 자동 숨김 */
  autoMuck: boolean;
  lastChat: number;
  lastDonate: number;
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

/** 서버가 저장소와 잇는 지점 (방은 저장소를 모른다) */
export interface RoomHooks {
  /** 핸드가 끝났을 때: 실제 좌석 기준 상태와 좌석별 참가자 */
  handEnded?(h: MHandState, seats: (Client | null)[]): void;
  /** 매치가 끝났을 때: 등수 순서(1등 먼저)의 사람 참가자, 인원, 최저 스택 비율, 우승자(봇이면 null) */
  matchEnded?(order: Client[], n: number, minRatio: Map<Client, number>, winner: Client | null): void;
}

/** 저장되는 방 상태 (D-044). 소켓은 뺀다 — 사람은 토큰으로 돌아오고, 봇은 난이도·시드로 다시 만든다 */
export interface RoomSnapshot {
  v: 1;
  id: string;
  title: string;
  password: string | null;
  settings: RoomSettings;
  host: number;
  status: 'waiting' | 'playing' | 'ended';
  matchId: string;
  members: { name: string; userId: number | null; token: string; bot: { difficulty: BotDifficulty; seed: string } | null; autoMuck: boolean }[];
  /** 좌석 → 멤버 번호 (나간 자리는 -1) */
  seats: number[];
  names: string[];
  match: MMatchState | null;
  handEvents: MEvent[];
  handStartedAt: number;
  handCounter: number;
  revealed: number[];
  outOrder: number[];
  /** 멤버 번호 순서의 최저 스택 비율 */
  minRatio: (number | null)[];
  leftClients: { name: string; userId: number | null }[];
  turnDeadline: number;
  endAfterHand: boolean;
  botCount: number;
  /** 칩 선물이 오갔는지 (없으면 false, 예전 저장 파일 호환) */
  gifted?: boolean;
}

const CHAT_INTERVAL_MS = 700;
const BOT_THINK_MS = [700, 1600] as const;

export class Room {
  /** 대기실 순서 = 다음 게임의 좌석 순서 */
  private members: Member[] = [];
  host = 0;
  status: 'waiting' | 'playing' | 'ended' = 'waiting';
  match: MMatchState | null = null;
  matchId = '';
  /** 게임 좌석 → 참가자 (나간 사람은 null) */
  private seats: (Member | null)[] = [];
  private names: string[] = [];
  private handEvents: MEvent[] = [];
  private handStartedAt = 0;
  private handCounter = 0;
  private turnTimer: unknown = null;
  private botTimer: unknown = null;
  private nextTimer: unknown = null;
  /** 이번 핸드에서 모두에게 공개된 좌석 (쇼다운 공개·보여주기) */
  private revealed = new Set<number>();
  /** 탈락·퇴장 순서 (먼저 나간 사람이 앞) — 등수 계산용 */
  private outOrder: number[] = [];
  private minRatio = new Map<Client, number>();
  /** IP별 비밀번호 실패 시각 (D-052: 방 전체를 잠그면 남이 일부러 틀려 친구를 막을 수 있다) */
  private fails = new Map<string, number[]>();
  /** 이번 게임에서 칩 선물이 오갔으면 랭킹에 넣지 않는다 (D-052: 부계정으로 칩을 몰아주는 조작 방지) */
  private gifted = false;
  private botCount = 0;
  /** 방 상태가 바뀔 때마다 (공개 목록 갱신용) */
  onChange: () => void = () => {};
  /** 사람이 모두 나가 방이 닫힐 때 (서버가 목록에서 지운다) */
  onEmpty: () => void = () => {};
  /** 저장할 만한 상태가 바뀔 때마다 (D-044) */
  onDirty: () => void = () => {};
  hooks: RoomHooks = {};

  constructor(
    readonly id: string,
    public settings: RoomSettings,
    private readonly clock: Clock = realClock,
    private readonly seedFor: () => string = randomSeed,
    readonly title = '홀덤 방',
    private readonly password: string | null = null,
  ) {}

  /** 사람이 한 명도 없으면 비었다 (봇만 남은 방은 닫는다) */
  get empty(): boolean {
    return !this.members.some((m) => !m.bot);
  }

  get locked(): boolean {
    return this.password !== null;
  }

  summary(): RoomSummary {
    return {
      id: this.id,
      title: this.title,
      host: this.members[this.host]?.client.name ?? '',
      players: this.members.length,
      max: this.settings.maxPlayers,
      status: this.status,
      locked: this.locked,
      settings: this.settings,
    };
  }

  private memberOf(c: Client): Member | undefined {
    return this.members.find((m) => m.client === c);
  }

  private seatOf(m: Member): number {
    return this.seats.indexOf(m);
  }

  private broadcastRoom(): void {
    const seated = this.members.map((m) => this.status === 'playing' && this.seats.includes(m));
    const players = this.members.map((m) => m.client.name);
    const connected = this.members.map((m) => m.connected);
    const bots = this.members.map((m) => m.bot !== null);
    this.members.forEach((m, i) =>
      m.client.send({ type: 'room', roomId: this.id, title: this.title, locked: this.locked, you: i, host: this.host, players, seated, connected, bots, status: this.status, settings: this.settings }),
    );
    this.onChange();
    this.onDirty();
  }

  /** 방장은 항상 사람 */
  private fixHost(): void {
    if (this.members[this.host] && !this.members[this.host]!.bot) return;
    const h = this.members.findIndex((m) => !m.bot);
    this.host = h < 0 ? 0 : h;
  }

  /**
   * 참가. 성공하면 대기실 위치, 실패하면 오류 문구.
   * 게임 중에도 들어올 수 있다 — 관전하며 기다리다 다음 게임부터 함께한다.
   */
  join(client: Client, password: string | null = null): number | string {
    if (this.members.length >= this.settings.maxPlayers) return `방이 꽉 찼습니다 (최대 ${this.settings.maxPlayers}명)`;
    if (this.status === 'playing' && !this.settings.allowSpectators) return '이 방은 게임 중 입장(관전)을 막아 두었습니다. 게임이 끝나면 들어올 수 있습니다';
    if (client.userId != null && this.members.some((m) => !m.bot && m.client.userId === client.userId))
      return '이 계정은 이미 이 방에 있습니다 (한 계정은 한 자리만, 끊긴 자리는 60초 뒤 비워집니다)';
    if (this.password !== null && !this.empty) {
      const now = this.clock.now();
      const key = client.ip ?? '?';
      for (const [k, list] of this.fails) {
        const live = list.filter((t) => now - t < PASSWORD_LOCK_MS);
        if (live.length) this.fails.set(k, live);
        else this.fails.delete(k);
      }
      const mine = this.fails.get(key) ?? [];
      if (mine.length >= PASSWORD_MAX_FAILS) return '비밀번호를 여러 번 틀려 잠시 막혔습니다. 1분 뒤 다시 시도하세요';
      if (password !== this.password) {
        this.fails.set(key, [...mine, now]);
        return password === null ? '비밀번호가 필요한 방입니다' : '비밀번호가 틀렸습니다';
      }
    }
    const m: Member = { client, token: randomBytes(16).toString('hex'), connected: true, graceTimer: null, bot: null, botSpec: null, autoMuck: true, lastChat: 0, lastDonate: 0 };
    this.members.push(m);
    this.fixHost();
    client.send({ type: 'joined', roomId: this.id, token: m.token });
    this.broadcastRoom();
    if (this.status === 'playing') this.sendSnapshot(m);
    return this.members.length - 1;
  }

  // ── 다시 연결 (D-040) ──

  /** 연결이 끊겼다: 바로 빼지 않고 RECONNECT_GRACE_MS 동안 자리를 지킨다 (차례가 오면 시간 초과로 처리) */
  disconnect(client: Client): void {
    const m = this.memberOf(client);
    if (!m || !m.connected) return;
    m.connected = false;
    m.client = { ...client, send: () => {} };
    m.graceTimer = this.clock.setTimeout(() => this.leave(m.client), RECONNECT_GRACE_MS);
    // 제한 시간이 없는 방: 끊긴 사람의 차례는 30초 뒤 처리한다 (안 그러면 게임이 영영 멈춘다)
    const h = this.match?.hand;
    const seat = this.seatOf(m);
    if (this.status === 'playing' && h && !h.result && h.toAct === seat && this.turnTimer === null) {
      this.turnDeadline = this.clock.now() + TURN_MS;
      this.turnTimer = this.clock.setTimeout(() => this.timeout(seat), TURN_MS);
      this.toEveryone((x, v) => x.client.send({ type: 'turn', seat: toDisplay(seat, v, h.n), deadline: this.turnDeadline, ms: TURN_MS }));
    }
    this.broadcastRoom();
  }

  /** 같은 토큰으로 돌아왔다: 새 연결로 바꾸고 지금 상황을 다시 보낸다 */
  resume(token: string, client: Client): boolean {
    const m = this.members.find((x) => !x.bot && x.token === token);
    if (!m) return false;
    this.clock.clearTimeout(m.graceTimer);
    m.graceTimer = null;
    m.connected = true;
    // 새 연결의 객체를 그대로 쓴다 (이후 act·disconnect가 이 객체로 찾는다). 이름은 처음 들어올 때의 것
    client.name = m.client.name;
    client.userId = m.client.userId ?? client.userId;
    m.client = client;
    client.send({ type: 'joined', roomId: this.id, token: m.token });
    // 제한 시간이 없는 방에서 끊긴 동안 걸어 둔 30초 타이머는 돌아왔으니 푼다
    const h = this.match?.hand;
    const seat = this.seatOf(m);
    if (this.settings.turnSeconds === null && this.status === 'playing' && h && !h.result && h.toAct === seat && this.turnTimer !== null) {
      this.clock.clearTimeout(this.turnTimer);
      this.turnTimer = null;
      this.toEveryone((x, v) => x.client.send({ type: 'turn', seat: toDisplay(seat, v, h.n), deadline: null }));
    }
    this.broadcastRoom();
    if (this.status === 'playing') this.sendSnapshot(m, true);
    return true;
  }

  /** 진행 중인 게임의 지금 상태: 매치 시작 + 이번 핸드 이벤트 전체 + 차례 */
  private sendSnapshot(m: Member, resumed = false): void {
    const match = this.match;
    if (!match) return;
    const seat = this.seatOf(m);
    const spectator = seat < 0;
    const v = spectator ? 0 : seat;
    m.client.send({
      type: 'matchStart',
      matchId: this.matchId,
      config: match.config,
      names: rotateArr(this.names, v),
      stacks: rotateArr(match.hand ? match.hand.stacksStart : match.stacks, v),
      settings: this.settings,
      spectator,
      resumed,
    });
    if (!match.hand) return;
    const h = match.hand;
    const view = !spectator && h.toAct === seat && !h.result ? rotateView(toMultiView(match, seat), seat) : null;
    m.client.send({ type: 'events', events: this.viewFor(this.handEvents, spectator ? null : seat), view });
    for (const s of this.revealed) {
      if (!h.result?.shown.some((x) => x.seat === s)) m.client.send({ type: 'shown', seat: toDisplay(s, v, h.n), cards: h.hole[s]!.slice() });
    }
    if (!h.result && h.toAct !== null) m.client.send({ type: 'turn', seat: toDisplay(h.toAct, v, h.n), deadline: this.turnTimer === null ? null : this.turnDeadline, ms: this.settings.turnSeconds !== null ? this.settings.turnSeconds * 1000 : undefined });
  }

  private turnDeadline = 0;

  // ── 대기실 ──

  setSettings(client: Client, settings: RoomSettings): void {
    if (this.members[this.host]?.client !== client) return client.send({ type: 'error', message: '방장만 바꿀 수 있습니다' });
    if (this.status === 'playing') return client.send({ type: 'error', message: '게임 중에는 바꿀 수 없습니다' });
    if (settings.maxPlayers < this.members.length) return client.send({ type: 'error', message: `지금 ${this.members.length}명이 있어 최대 인원을 그보다 줄일 수 없습니다` });
    this.settings = settings;
    this.broadcastRoom();
  }

  addBot(client: Client, difficulty: BotDifficulty): void {
    if (this.members[this.host]?.client !== client) return client.send({ type: 'error', message: '방장만 AI를 넣을 수 있습니다' });
    if (this.status === 'playing') return client.send({ type: 'error', message: '게임 중에는 넣을 수 없습니다' });
    if (this.members.length >= this.settings.maxPlayers) return client.send({ type: 'error', message: '자리가 없습니다' });
    const k = ++this.botCount;
    const name = `🤖 ${DIFFICULTY[difficulty].label} ${k}`;
    const seed = `${this.seedFor()}/bot/${k}`;
    this.members.push({ client: { name, send: () => {} }, token: '', connected: true, graceTimer: null, bot: createMultiAI(difficulty, seed), botSpec: { difficulty, seed }, autoMuck: true, lastChat: 0, lastDonate: 0 });
    this.broadcastRoom();
  }

  removeBot(client: Client, index: number): void {
    if (this.members[this.host]?.client !== client) return;
    if (this.status === 'playing' || !this.members[index]?.bot) return;
    this.members.splice(index, 1);
    if (this.host > index) this.host--;
    this.broadcastRoom();
  }

  setPrefs(client: Client, autoMuck: boolean): void {
    const m = this.memberOf(client);
    if (m) m.autoMuck = autoMuck;
    this.onDirty();
  }

  // ── 채팅·반응 ──

  chat(client: Client, text: string): void {
    const m = this.memberOf(client);
    if (!m) return;
    const now = this.clock.now();
    if (now - m.lastChat < CHAT_INTERVAL_MS) return;
    m.lastChat = now;
    const seat = this.seatOf(m);
    for (const x of this.members) {
      x.client.send({ type: 'chat', from: m.client.name, seat: this.displaySeat(seat, x), text, at: now });
    }
  }

  react(client: Client, emoji: Reaction): void {
    const m = this.memberOf(client);
    if (!m) return;
    const now = this.clock.now();
    if (now - m.lastChat < CHAT_INTERVAL_MS / 2) return;
    m.lastChat = now;
    const seat = this.seatOf(m);
    for (const x of this.members) x.client.send({ type: 'react', from: m.client.name, seat: this.displaySeat(seat, x), emoji });
  }

  /** 좌석 s를 받는 사람 x의 시점으로 (게임 중이 아니면 null, 관전자는 실제 좌석) */
  private displaySeat(s: number, x: Member): number | null {
    if (s < 0 || this.status !== 'playing' || !this.match) return null;
    const v = this.seatOf(x);
    return toDisplay(s, v < 0 ? 0 : v, this.match.n);
  }

  // ── 게임 ──

  start(client: Client): void {
    if (this.members[this.host]?.client !== client) return client.send({ type: 'error', message: '방장만 시작할 수 있습니다' });
    if (this.status === 'playing') return;
    if (this.members.length < 2) return client.send({ type: 'error', message: '2명 이상이 있어야 합니다' });
    const seed = this.seedFor();
    const n = this.members.length;
    this.match = createMultiMatch(this.matchConfig(), seed, n);
    this.endAfterHand = false;
    // 시드를 알면 엔진 코드로 덱 전체를 재현할 수 있으므로 서버 밖으로 내보내지 않는다 — matchId는 시드와 무관한 값
    this.matchId = `online-${this.id}-${randomBytes(8).toString('hex')}`;
    this.seats = this.members.slice();
    this.names = this.members.map((m) => m.client.name);
    this.status = 'playing';
    this.handCounter = 0;
    this.outOrder = [];
    this.gifted = false;
    this.minRatio = new Map(this.members.map((m) => [m.client, 1]));
    this.broadcastRoom();
    this.seats.forEach((m, s) =>
      m?.client.send({
        type: 'matchStart',
        matchId: this.matchId,
        config: this.match!.config,
        names: rotateArr(this.names, s),
        stacks: rotateArr(this.match!.stacks, s),
        settings: this.settings,
      }),
    );
    this.beginHand();
  }

  /** 방 설정 → 엔진 설정 (D-042). 캐시 게임은 블라인드가 오르지 않는다 */
  private matchConfig(): MatchConfig {
    const s = this.settings;
    return {
      startingStack: s.startingStack,
      blindLevels: blindLevelsFrom(s.startingBB),
      handsPerLevel: s.mode === 'cash' ? null : s.blindHands,
      mode: s.mode,
      rebuys: s.rebuys,
      runItTwice: s.runItTwice,
    };
  }

  private activeCount(): number {
    const m = this.match!;
    return m.stacks.filter((x, s) => x > 0 && !m.out[s] && !m.left[s]).length;
  }

  /** 핸드가 끝난 뒤: 방장이 끝내기를 눌렀으면 끝, 둘 이상 남았으면 다음 핸드, 아니면 다시 살 사람을 기다린다 */
  private scheduleNext(): void {
    const m = this.match!;
    if (m.winner !== null) return this.endMatch();
    if (this.endAfterHand) {
      const r = endMultiMatch(m);
      this.match = r.state;
      this.announce(r.events);
      return this.endMatch();
    }
    // 봇은 바로 다시 산다
    this.seats.forEach((x, s) => {
      if (x?.bot && canRebuy(this.match!, s)) {
        const r = rebuyMulti(this.match!, s);
        this.match = r.state;
        this.announce(r.events);
      }
    });
    this.clock.clearTimeout(this.nextTimer);
    if (this.activeCount() >= 2) {
      this.nextTimer = this.clock.setTimeout(() => this.beginHand(), NEXT_HAND_MS);
      return;
    }
    // 다시 살 사람을 기다린다. 시간이 지나면 모두 거절 처리 → 한 명 남았으면 우승
    this.nextTimer = this.clock.setTimeout(() => {
      const events: MEvent[] = [];
      let mm = this.match!;
      for (let s = 0; s < mm.n; s++) {
        if (!canRebuy(mm, s)) continue;
        const r = declineRebuy(mm, s);
        mm = r.state;
        events.push(...r.events);
      }
      this.match = mm;
      if (events.length) this.announce(events);
      if (mm.winner !== null) this.endMatch();
      else this.scheduleNext();
    }, REBUY_WAIT_MS);
  }

  /** 다시 사기 (D-042): 탈락한 사람이 시작 칩으로 돌아온다 */
  rebuy(client: Client): void {
    const m = this.memberOf(client);
    const seat = m ? this.seatOf(m) : -1;
    const match = this.match;
    if (!m || this.status !== 'playing' || seat < 0 || !match) return client.send({ type: 'error', message: '게임 중에 자리에 앉아 있어야 합니다' });
    if (!canRebuy(match, seat)) return client.send({ type: 'error', message: '다시 살 수 없습니다' });
    const r = rebuyMulti(match, seat);
    this.match = r.state;
    this.announce(r.events);
    if (!this.match.hand || this.match.hand.result) this.scheduleNext();
  }

  /** 다시 사기 거절: 탈락 확정. 그 결과 한 명만 남으면 게임이 끝난다 */
  declineRebuy(client: Client): void {
    const m = this.memberOf(client);
    const seat = m ? this.seatOf(m) : -1;
    const match = this.match;
    if (!m || this.status !== 'playing' || seat < 0 || !match || !canRebuy(match, seat)) return;
    const r = declineRebuy(match, seat);
    this.match = r.state;
    if (r.events.length) this.announce(r.events);
    if (!this.match.hand || this.match.hand.result) this.scheduleNext();
  }

  private endAfterHand = false;

  // ── 저장·복구 (D-044) ──

  /** 지금 상태를 JSON으로 적을 수 있는 모양으로 */
  snapshot(): RoomSnapshot {
    return {
      v: 1,
      id: this.id,
      title: this.title,
      password: this.password,
      settings: this.settings,
      host: this.host,
      status: this.status,
      matchId: this.matchId,
      members: this.members.map((m) => ({ name: m.client.name, userId: m.client.userId ?? null, token: m.token, bot: m.botSpec, autoMuck: m.autoMuck })),
      seats: this.seats.map((x) => (x ? this.members.indexOf(x) : -1)),
      names: this.names.slice(),
      match: this.match,
      handEvents: this.handEvents.slice(),
      handStartedAt: this.handStartedAt,
      handCounter: this.handCounter,
      revealed: [...this.revealed],
      outOrder: this.outOrder.slice(),
      minRatio: this.members.map((m) => this.minRatio.get(m.client) ?? null),
      leftClients: this.leftClients.map((c) => ({ name: c.name, userId: c.userId ?? null })),
      turnDeadline: this.turnDeadline,
      endAfterHand: this.endAfterHand,
      botCount: this.botCount,
      gifted: this.gifted,
    };
  }

  /**
   * 저장된 상태로 방을 다시 만든다. 사람은 모두 "연결 끊김"으로 시작해 60초 안에 토큰으로 돌아오면 이어지고,
   * 아무도 돌아오지 않으면 평소처럼 자리를 비운다. 봇은 난이도·시드로 다시 만든다.
   */
  static restore(snap: RoomSnapshot, clock: Clock = realClock, seedFor: () => string = randomSeed): Room {
    const r = new Room(snap.id, { ...DEFAULT_ROOM_SETTINGS, ...snap.settings }, clock, seedFor, snap.title, snap.password);
    r.members = snap.members.map((m) => {
      const client: Client = { name: m.name, userId: m.userId, send: () => {} };
      const bot = m.bot ? createMultiAI(m.bot.difficulty, m.bot.seed) : null;
      return { client, token: m.token, connected: bot !== null, graceTimer: null, bot, botSpec: m.bot, autoMuck: m.autoMuck, lastChat: 0, lastDonate: 0 };
    });
    r.host = Math.min(snap.host, Math.max(0, r.members.length - 1));
    r.status = snap.status;
    r.matchId = snap.matchId;
    r.match = snap.match
      ? {
          ...snap.match,
          rebuysUsed: snap.match.rebuysUsed ?? Array(snap.match.n).fill(0),
          declined: snap.match.declined ?? Array(snap.match.n).fill(false),
          hand: snap.match.hand ? { ...snap.match.hand, board2: snap.match.hand.board2 ?? null, runItTwice: snap.match.hand.runItTwice ?? false } : null,
        }
      : null;
    r.seats = snap.seats.map((i) => (i >= 0 ? (r.members[i] ?? null) : null));
    r.names = snap.names.slice();
    r.handEvents = snap.handEvents.slice();
    r.handStartedAt = snap.handStartedAt;
    r.handCounter = snap.handCounter;
    r.revealed = new Set(snap.revealed);
    r.outOrder = snap.outOrder.slice();
    snap.minRatio.forEach((x, i) => {
      if (x !== null && r.members[i]) r.minRatio.set(r.members[i]!.client, x);
    });
    r.leftClients = snap.leftClients.map((c) => ({ name: c.name, userId: c.userId, send: () => {} }));
    r.turnDeadline = snap.turnDeadline;
    r.endAfterHand = snap.endAfterHand;
    r.botCount = snap.botCount;
    r.gifted = snap.gifted ?? false;
    // 사람은 돌아오기를 기다린다
    for (const m of r.members) if (!m.bot) m.graceTimer = clock.setTimeout(() => r.leave(m.client), RECONNECT_GRACE_MS);
    r.resumeTimers();
    return r;
  }

  /** 복구한 뒤 멈춰 있던 흐름을 다시 돌린다: 차례 타이머·봇·다음 핸드 */
  private resumeTimers(): void {
    const m = this.match;
    if (this.status !== 'playing' || !m) return;
    const h = m.hand;
    if (h && !h.result && h.toAct !== null) {
      const seat = h.toAct;
      if (this.seats[seat]?.bot) {
        this.botTimer = this.clock.setTimeout(() => this.botAct(seat), BOT_THINK_MS[0]);
        return;
      }
      // 남은 시간만큼 (이미 지났으면 돌아올 여유 5초). 무제한 방은 "끊긴 사람 30초" 규칙 — 돌아오면 resume이 푼다
      const now = this.clock.now();
      const remain = this.settings.turnSeconds !== null ? Math.max(5_000, this.turnDeadline - now) : TURN_MS;
      this.turnDeadline = now + remain;
      this.turnTimer = this.clock.setTimeout(() => this.timeout(seat), remain);
      return;
    }
    if (m.winner !== null) this.endMatch();
    else this.scheduleNext();
  }

  /** 방장이 캐시 게임을 끝낸다. 핸드 중이면 이번 핸드가 끝난 뒤에 */
  endGame(client: Client): void {
    if (this.members[this.host]?.client !== client) return client.send({ type: 'error', message: '방장만 끝낼 수 있습니다' });
    const m = this.match;
    if (this.status !== 'playing' || !m) return;
    if (this.settings.mode !== 'cash') return client.send({ type: 'error', message: '토너먼트는 한 명이 남으면 끝납니다' });
    if (m.hand && !m.hand.result) {
      this.endAfterHand = true;
      for (const x of this.members) x.client.send({ type: 'chat', from: '🏁', seat: null, text: '방장이 이번 핸드 뒤에 게임을 끝냅니다', at: this.clock.now() });
      return;
    }
    this.clock.clearTimeout(this.nextTimer);
    const r = endMultiMatch(m);
    this.match = r.state;
    this.announce(r.events);
    this.endMatch();
  }

  private beginHand(): void {
    if (!this.match || this.match.winner !== null || this.activeCount() < 2) return;
    this.handEvents = [];
    this.revealed = new Set();
    this.handStartedAt = this.clock.now();
    const r = startMultiHand(this.match);
    this.match = r.state;
    this.push(r.events);
  }

  /**
   * 받는 사람의 시점으로 바꾼다 (seat = null이면 관전자).
   * 남의 홀카드는 가리고, 쇼다운에서 진 사람이 자동 숨김을 켰으면 그 손도 뺀다(본인에게는 보인다).
   */
  private viewFor(events: readonly MEvent[], seat: number | null): MEvent[] {
    const n = this.match!.n;
    const end = events.find((e) => e.t === 'handEnd');
    const winners = new Set(end && end.t === 'handEnd' ? end.result.winners : []);
    const mucked = (s: number) => s !== seat && !winners.has(s) && (this.seats[s]?.autoMuck ?? true);
    return events.map((e) => {
      let x: MEvent = e;
      if (e.t === 'hole' && e.seat !== seat) x = { ...e, card: HIDDEN_CARD };
      else if (e.t === 'showdown') x = { ...e, hands: e.hands.filter((h) => !mucked(h.seat)) };
      else if (e.t === 'handEnd') x = { ...e, result: { ...e.result, shown: e.result.shown.filter((h) => !mucked(h.seat)) } };
      return seat === null ? x : rotateEvent(x, seat, n);
    });
  }

  /** 이벤트를 각자에게 보내고, 차례 타이머·봇·핸드 종료를 처리한다 */
  private push(events: MEvent[]): void {
    this.handEvents.push(...events);
    this.onDirty();
    const m = this.match!;
    const h = m.hand!;
    const n = m.n;
    for (const e of events) if (e.t === 'playerOut') this.outOrder.push(e.seat);
    this.seats.forEach((x, s) => {
      if (!x || x.bot) return;
      const view = h.toAct === s && !h.result ? rotateView(toMultiView(m, s), s) : null;
      x.client.send({ type: 'events', events: this.viewFor(events, s), view });
    });
    for (const x of this.spectators()) x.client.send({ type: 'events', events: this.viewFor(events, null), view: null });

    this.clock.clearTimeout(this.turnTimer);
    this.clock.clearTimeout(this.botTimer);
    this.turnTimer = null;
    this.botTimer = null;
    if (!h.result) {
      const seat = h.toAct!;
      // 제한 시간: 방 설정. 무제한이면 연결이 끊긴 사람만 30초
      const ms = this.settings.turnSeconds !== null ? this.settings.turnSeconds * 1000 : this.seats[seat]?.connected === false ? TURN_MS : null;
      if (ms !== null) {
        this.turnDeadline = this.clock.now() + ms;
        this.turnTimer = this.clock.setTimeout(() => this.timeout(seat), ms);
      }
      this.toEveryone((x, v) => x.client.send({ type: 'turn', seat: toDisplay(seat, v, n), deadline: ms === null ? null : this.turnDeadline, ms: ms ?? undefined }));
      const bot = this.seats[seat]?.bot;
      if (bot) {
        const think = BOT_THINK_MS[0] + Math.random() * (BOT_THINK_MS[1] - BOT_THINK_MS[0]);
        this.botTimer = this.clock.setTimeout(() => this.botAct(seat), think);
      }
      return;
    }
    this.toEveryone((x) => x.client.send({ type: 'turn', seat: null, deadline: null }));
    // 쇼다운에서 공개된 손은 모두가 본 것으로 친다 (보여주기 중복 방지)
    for (const x of h.result.shown) if (!(this.seats[x.seat]?.autoMuck ?? true) || h.result.winners.includes(x.seat)) this.revealed.add(x.seat);
    // 최저 스택 비율 (역전승 업적)
    this.seats.forEach((x, s) => {
      if (!x) return;
      const r = m.stacks[s]! / m.config.startingStack;
      this.minRatio.set(x.client, Math.min(this.minRatio.get(x.client) ?? 1, r));
    });
    this.sendRecords();
    this.hooks.handEnded?.(h, this.seats.map((x) => (x && !x.bot ? x.client : null)));
    this.scheduleNext();
  }

  /** 게임 중인데 좌석이 없는 사람 = 관전자 */
  private spectators(): Member[] {
    return this.members.filter((x) => !this.seats.includes(x) && !x.bot);
  }

  /** 좌석에 앉은 사람과 관전자 모두에게 (v = 받는 사람의 시점 기준 좌석) */
  private toEveryone(fn: (x: Member, v: number) => void): void {
    this.seats.forEach((x, s) => x && !x.bot && fn(x, s));
    for (const x of this.spectators()) fn(x, 0);
  }

  private sendRecords(): void {
    const h = this.match!.hand!;
    const endedAt = this.clock.now();
    this.handCounter++;
    this.seats.forEach((x, s) => {
      if (!x || x.bot || !h.inHand[s]) return;
      const record = buildMultiHandRecord({
        id: `${this.matchId}-${this.handCounter}-${s}`,
        matchId: this.matchId,
        hand: rotateHand(h, s),
        events: this.viewFor(this.handEvents, s),
        names: rotateArr(this.names, s),
        startedAt: this.handStartedAt,
        endedAt,
      });
      // 자동 숨김으로 내가 못 본 카드는 기록에서도 뺀다
      const seen = new Set(record.events.flatMap((e) => (e.t === 'showdown' ? e.hands.map((x) => x.seat) : [])));
      record.hole = record.hole.map((c, d) => (d === 0 || seen.has(d) ? c : []));
      x.client.send({ type: 'handRecord', record });
    });
  }

  private endMatch(): void {
    this.status = 'ended';
    this.clock.clearTimeout(this.turnTimer);
    this.clock.clearTimeout(this.botTimer);
    this.clock.clearTimeout(this.nextTimer);
    const m = this.match!;
    // 캐시 게임은 리바이로 칩이 비교되지 않으므로 전적·레이팅에 넣지 않는다 (핸드 통계는 핸드마다 이미 반영됨)
    // 칩 선물이 오간 게임도 등수가 실력이 아니므로 넣지 않는다 (D-052)
    if (m.winner !== null && this.settings.mode !== 'cash' && !this.gifted) {
      // 등수: 우승자, 그 다음은 늦게 나간 순서
      const order = [m.winner, ...[...this.outOrder].reverse()].filter((s, i, a) => a.indexOf(s) === i);
      const clients = order.map((s) => this.seats[s]).filter((x): x is Member => !!x && !x.bot).map((x) => x.client);
      // 게임 중에 나간 사람(좌석 null)은 seats에서 빠졌지만 순서에는 남아 있을 수 있다 → leftClients로 보완
      const w = this.seats[m.winner];
      this.hooks.matchEnded?.([...clients, ...this.leftClients.filter((c) => !clients.includes(c))], m.n, this.minRatio, w && !w.bot ? w.client : null);
    }
    this.leftClients = [];
    if (this.host >= this.members.length) this.host = 0;
    this.fixHost();
    this.broadcastRoom();
  }

  /** 게임 중에 나간 사람 (등수 끝에 넣는다) */
  private leftClients: Client[] = [];

  /** 시간 초과: 체크할 수 있으면 체크, 아니면 폴드 */
  private timeout(seat: number): void {
    const h = this.match?.hand;
    if (!h || h.result || h.toAct !== seat) return;
    this.apply(seat, getMultiLegal(h).canCheck ? { type: 'check' } : { type: 'fold' });
  }

  private botAct(seat: number): void {
    const m = this.match;
    const bot = this.seats[seat]?.bot;
    if (!m?.hand || m.hand.result || m.hand.toAct !== seat || !bot) return;
    let action: Action;
    try {
      action = bot.decide(toMultiView(m, seat));
    } catch {
      action = getMultiLegal(m.hand).canCheck ? { type: 'check' } : { type: 'fold' };
    }
    this.apply(seat, action);
  }

  private apply(seat: number, action: Action): void {
    const r = applyMultiAction(this.match!, seat, action);
    this.match = r.state;
    this.push(r.events);
  }

  act(client: Client, action: Action): void {
    const m = this.memberOf(client);
    const seat = m ? this.seatOf(m) : -1;
    const h = this.match?.hand;
    if (this.status !== 'playing' || seat < 0 || !h || h.result) return client.send({ type: 'error', message: '진행 중인 핸드가 없습니다' });
    if (h.toAct !== seat) return client.send({ type: 'error', message: '내 차례가 아닙니다' });
    try {
      this.apply(seat, action);
    } catch (e) {
      client.send({ type: 'error', message: `허용되지 않는 행동: ${(e as Error).message ?? String(e)}` });
    }
  }

  /** 엔진 흐름(차례·타이머)을 바꾸지 않는 이벤트를 모두에게 알린다. 차례인 사람의 view는 그대로 다시 보낸다 */
  private announce(events: MEvent[]): void {
    this.handEvents.push(...events);
    this.onDirty();
    const m = this.match!;
    const h = m.hand;
    this.seats.forEach((x, s) => {
      if (!x || x.bot) return;
      const view = h && h.toAct === s && !h.result ? rotateView(toMultiView(m, s), s) : null;
      x.client.send({ type: 'events', events: this.viewFor(events, s), view });
    });
    for (const x of this.spectators()) x.client.send({ type: 'events', events: this.viewFor(events, null), view: null });
  }

  /** 칩 선물 (D-041): 내 시점 좌석 → 실제 좌석으로 바꿔 엔진에 맡긴다 */
  donate(client: Client, displaySeat: number, amount: number): void {
    const m = this.memberOf(client);
    const seat = m ? this.seatOf(m) : -1;
    const match = this.match;
    if (!m || this.status !== 'playing' || seat < 0 || !match) return client.send({ type: 'error', message: '게임 중에 자리에 앉아 있어야 합니다' });
    const now = this.clock.now();
    if (now - m.lastDonate < DONATE_INTERVAL_MS) return;
    const n = match.n;
    if (displaySeat < 0 || displaySeat >= n) return client.send({ type: 'error', message: '없는 좌석입니다' });
    const to = (displaySeat + seat) % n;
    if (!this.seats[to]) return client.send({ type: 'error', message: '나간 사람입니다' });
    try {
      const r = donateMulti(match, seat, to, amount);
      m.lastDonate = now;
      this.gifted = true;
      this.match = r.state;
      this.announce(r.events);
      // 탈락자가 살아났으면 (다시 살 사람을 기다리던 중이었을 수 있다) 다음 핸드 예약을 다시 잡는다
      if (match.out[to] && (!this.match.hand || this.match.hand.result)) this.scheduleNext();
    } catch (e) {
      client.send({ type: 'error', message: `선물할 수 없습니다: ${(e as Error).message ?? String(e)}` });
    }
  }

  /** 핸드가 끝난 뒤 내 카드 보여주기 (폴드하지 않았고 아직 모두에게 공개되지 않았을 때) */
  show(client: Client): void {
    const m = this.memberOf(client);
    const seat = m ? this.seatOf(m) : -1;
    const h = this.match?.hand;
    if (seat < 0 || !h?.result || !h.inHand[seat] || h.folded[seat] || this.revealed.has(seat)) return;
    this.revealed.add(seat);
    this.onDirty();
    const cards: Card[] = h.hole[seat]!.slice();
    this.toEveryone((x, v) => x.client.send({ type: 'shown', seat: toDisplay(seat, v, h.n), cards }));
  }

  leave(client: Client): void {
    const idx = this.members.findIndex((m) => m.client === client);
    if (idx < 0) return;
    const m = this.members[idx]!;
    this.clock.clearTimeout(m.graceTimer);
    this.members.splice(idx, 1);
    if (this.host === idx) this.host = 0;
    else if (this.host > idx) this.host--;
    this.fixHost();
    const seat = this.seatOf(m);
    if (this.status === 'playing' && seat >= 0) {
      this.seats[seat] = null;
      if (!m.bot) this.leftClients.unshift(m.client);
      const n = this.match!.n;
      this.toEveryone((x, v) => x.client.send({ type: 'playerLeft', seat: toDisplay(seat, v, n), name: m.client.name }));
      const inProgress = !!this.match!.hand && !this.match!.hand.result;
      const r = leaveMulti(this.match!, seat);
      this.match = r.state;
      if (this.empty) {
        this.dispose();
        this.onEmpty();
        return;
      }
      if (inProgress) {
        // 진행 중인 핸드: 일반 행동처럼 처리 (차례 타이머·핸드 종료·기록·다음 핸드까지)
        this.push(r.events);
      } else {
        // 핸드 사이: 알리기만 하고, 한 명만 남았으면 게임을 끝낸다
        this.handEvents.push(...r.events);
        for (const e of r.events) if (e.t === 'playerOut') this.outOrder.push(e.seat);
        this.seats.forEach((x, s) => x && !x.bot && x.client.send({ type: 'events', events: this.viewFor(r.events, s), view: null }));
        for (const x of this.spectators()) x.client.send({ type: 'events', events: this.viewFor(r.events, null), view: null });
        if (this.match.winner !== null) this.endMatch();
      }
    }
    if (this.empty) {
      this.dispose();
      this.onEmpty();
      return;
    }
    this.broadcastRoom();
  }

  /** 서버 종료·방 삭제 시 */
  dispose(): void {
    this.clock.clearTimeout(this.turnTimer);
    this.clock.clearTimeout(this.botTimer);
    this.clock.clearTimeout(this.nextTimer);
    for (const m of this.members) this.clock.clearTimeout(m.graceTimer);
  }
}
