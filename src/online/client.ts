import { type ClientMessage, ONLINE_PORT, type ServerMessage } from './protocol';

// 브라우저 쪽 WebSocket 래퍼 (D-034). 재연결은 하지 않는다 — 끊기면 방이 사라지므로 로비로 돌아간다.

export type OnlineHandler = (msg: ServerMessage) => void;

export function serverUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_ONLINE_URL;
  if (env) return env;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  // 개발: vite 5199 + 서버 5200. 배포: 서버가 정적 파일도 서빙하므로 같은 origin
  const port = location.port === '5199' ? ONLINE_PORT : location.port;
  return `${proto}://${location.hostname}${port ? `:${port}` : ''}`;
}

export class OnlineClient {
  private ws: WebSocket | null = null;

  constructor(
    private readonly onMessage: OnlineHandler,
    private readonly onClose: (reason: string) => void,
  ) {}

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  connect(url = serverUrl()): Promise<void> {
    this.close();
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onopen = () => resolve();
      ws.onerror = () =>
        reject(new Error(location.port === '5199' ? '서버(5200)에 연결할 수 없습니다. npm run dev로 켜져 있는지 확인하세요.' : '서버에 연결할 수 없습니다. 잠시 뒤 다시 시도하세요 (무료 서버는 깨어나는 데 30초쯤 걸립니다).'));
      ws.onmessage = (e) => this.onMessage(JSON.parse(String(e.data)) as ServerMessage);
      ws.onclose = () => {
        if (this.ws === ws) {
          this.ws = null;
          this.onClose('연결이 끊어졌습니다');
        }
      };
    });
  }

  send(msg: ClientMessage): void {
    if (this.connected) this.ws!.send(JSON.stringify(msg));
  }

  close(): void {
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }
}
