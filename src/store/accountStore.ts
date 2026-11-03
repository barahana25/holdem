import { create } from 'zustand';

// 계정 (D-040): 가입·로그인은 HTTP(/api), 토큰은 이 브라우저에 저장. 온라인 방에서는 같은 토큰으로 WebSocket을 인증한다.
// 계정이 없어도 손님으로 온라인 게임을 할 수 있다 — 계정은 서버 전적·랭킹·업적용이다.

const TOKEN_KEY = 'holdem-token';

export interface UserStats {
  matches: number;
  wins: number;
  hands: number;
  handsWon: number;
  net: number;
  bestPot: number;
  rating: number;
}

export interface Profile extends UserStats {
  id: number;
  name: string;
  createdAt: number;
  achievements: { key: string; at: number }[];
}

export interface LeaderRow extends UserStats {
  id: number;
  name: string;
}

interface AccountStore {
  token: string | null;
  user: { id: number; name: string } | null;
  profile: Profile | null;
  busy: boolean;
  error: string | null;
  /** 저장된 토큰으로 내 정보 불러오기 (앱 시작·게임 후) */
  refresh(): Promise<void>;
  login(name: string, password: string): Promise<boolean>;
  register(name: string, password: string): Promise<boolean>;
  logout(): Promise<void>;
}

const loadToken = () => {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
};
const saveToken = (t: string | null) => {
  try {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* 저장 못 해도 이번 세션은 쓴다 */
  }
};

export async function api<T>(path: string, init: RequestInit & { token?: string | null } = {}): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  const res = await fetch(`/api${path}`, { ...init, headers });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `요청 실패 (${res.status})`);
  return body;
}

export const useAccount = create<AccountStore>()((set, get) => ({
  token: loadToken(),
  user: null,
  profile: null,
  busy: false,
  error: null,

  async refresh() {
    const token = get().token;
    if (!token) return set({ user: null, profile: null });
    try {
      const r = await api<{ user: { id: number; name: string }; profile: Profile }>('/me', { token });
      set({ user: r.user, profile: r.profile });
    } catch {
      // 만료·서버 꺼짐: 토큰은 서버가 확실히 거절할 때만 지운다
      set({ user: null, profile: null });
    }
  },

  async login(name, password) {
    set({ busy: true, error: null });
    try {
      const r = await api<{ user: { id: number; name: string }; token: string }>('/login', { method: 'POST', body: JSON.stringify({ name, password }) });
      saveToken(r.token);
      set({ token: r.token, user: r.user });
      await get().refresh();
      return true;
    } catch (e) {
      set({ error: (e as Error).message });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  async register(name, password) {
    set({ busy: true, error: null });
    try {
      const r = await api<{ user: { id: number; name: string }; token: string }>('/register', { method: 'POST', body: JSON.stringify({ name, password }) });
      saveToken(r.token);
      set({ token: r.token, user: r.user });
      await get().refresh();
      return true;
    } catch (e) {
      set({ error: (e as Error).message });
      return false;
    } finally {
      set({ busy: false });
    }
  },

  async logout() {
    const token = get().token;
    saveToken(null);
    set({ token: null, user: null, profile: null });
    if (token) await api('/logout', { method: 'POST', token }).catch(() => {});
  },
}));
