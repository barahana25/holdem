import { type ClientMessage, ONLINE_PORT, RECONNECT_GRACE_MS, type ServerMessage } from './protocol';

// 브라우저 쪽 WebSocket 래퍼 (D-034, D-040).
// 연결이 예기치 않게 끊기면 서버가 자리를 지키는 동안(60초) 자동으로 다시 연결한다.
// 휴대폰 화면이 꺼졌다 켜지면(visibilitychange) 기다리지 않고 바로 다시 시도한다.

export type OnlineHandler = (msg: ServerMessage) => void;

export function serverUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_ONLINE_URL;
  if (env) return env;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  // 개발: vite 5199 + 서버 5200. 배포: 서버가 정적 파일도 서빙하므로 같은 origin
  const port = location.port === '5199' ? ONLINE_PORT : location.port;
  return `${proto}://${location.hostname}${port ? `:${port}` : ''}`;
}

export interface ClientEvents {
  onMessage: OnlineHandler;
  /** 다시 연결된 직후 (resume·rooms를 다시 보내는 곳) */
  onReconnect: () => void;
  /** 끊겼고 다시 연결을 시도하는 중 */
  onReconnecting: () => void;
  /** 끝내 다시 연결하지 못했다 */
  onGiveUp: (reason: string) => void;
}

export class OnlineClient {
  private ws: WebSocket | null = null;
  private closedByUs = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private lostAt = 0;
  private readonly onVisible = () => {
    if (document.visibilityState === 'visible' && !this.connected && !this.closedByUs && this.lostAt) this.retry(0);
  };

  constructor(private readonly ev: ClientEvents) {}

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  connect(url = serverUrl()): Promise<void> {
    this.closedByUs = false;
    document.addEventListener('visibilitychange', this.onVisible);
    return this.open(url, true);
  }

  private open(url: string, first: boolean): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onopen = () => {
        if (!first) {
          this.lostAt = 0;
          this.ev.onReconnect();
        }
        resolve();
      };
      ws.onerror = () =>
        reject(new Error(location.port === '5199' ? '서버(5200)에 연결할 수 없습니다. npm run dev로 켜져 있는지 확인하세요.' : '서버에 연결할 수 없습니다. 잠시 뒤 다시 시도하세요.'));
      ws.onmessage = (e) => this.ev.onMessage(JSON.parse(String(e.data)) as ServerMessage);
      ws.onclose = () => {
        if (this.ws !== ws || this.closedByUs) return;
        this.ws = null;
        if (!this.lostAt) this.lostAt = Date.now();
        this.ev.onReconnecting();
        this.retry(1500);
      };
    });
  }

  private retry(delay: number) {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (Date.now() - this.lostAt > RECONNECT_GRACE_MS) {
      this.ev.onGiveUp('연결이 끊어졌습니다');
      return;
    }
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.open(serverUrl(), false).catch(() => {
        /* onclose가 다음 시도를 예약한다 */
      });
    }, delay);
  }

  send(msg: ClientMessage): void {
    if (this.connected) this.ws!.send(JSON.stringify(msg));
  }

  close(): void {
    this.closedByUs = true;
    document.removeEventListener('visibilitychange', this.onVisible);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }
}
