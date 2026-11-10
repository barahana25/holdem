import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Difficulty } from '../engine/ai';
import { DEFAULT_BLIND_LEVELS, type MatchConfig } from '../engine/game';

export type { Difficulty };
export type EquityMode = 'player' | 'spectator';

export type VoiceLang = 'ko' | 'en';
/** 녹음 목소리(Piper로 만든 파일, D-048) 또는 브라우저 음성 합성 */
export type VoiceKind = 'joe' | 'bryce' | 'browser';
export const VOICE_KINDS: { value: VoiceKind; label: string; hint: string }[] = [
  { value: 'joe', label: 'Joe', hint: '녹음 · 차분한 남성' },
  { value: 'bryce', label: 'Bryce', hint: '녹음 · 또렷한 남성' },
  { value: 'browser', label: '브라우저 음성', hint: '기기의 음성 합성 (언어·목소리 선택)' },
];

export interface Settings {
  difficulty: Difficulty;
  /** 시작 블라인드 = DEFAULT_BLIND_LEVELS[startLevel] */
  startLevel: number;
  blindIncrease: boolean;
  handsPerLevel: number;
  /** player = 상대 패 모름(몬테카를로), spectator = 양쪽 공개(완전 탐색) */
  equityMode: EquityMode;
  mcIterations: number;
  /** 0 = 애니메이션 끔 */
  animSpeed: number;
  autoNextHand: boolean;
  showAiDebug: boolean;
  /** 실시간 승률 패널 (끄면 계산도 하지 않는다) */
  showEquity: boolean;
  /** 핸드가 끝나면 코치 피드백 패널을 보인다 */
  showCoach: boolean;
  /** 온라인 쇼다운에서 진 패를 자동으로 숨긴다 (D-040) */
  autoMuck: boolean;
  sound: boolean;
  /** 행동 음성: 콜·체크·폴드·올인을 말로 (D-046) */
  voice: boolean;
  /** 목소리 종류: 녹음(joe·bryce) 또는 브라우저 음성 */
  voiceKind: VoiceKind;
  /** 브라우저 음성의 언어 */
  voiceLang: VoiceLang;
  /** 고른 목소리 이름 (null = 그 언어의 가장 좋은 목소리) */
  voiceName: string | null;
  /** 테이블 위 서랍(승률·코치·족보·채팅)의 열림 상태 (D-054). AI 판단 근거는 showAiDebug가 맡는다 */
  drawers: Record<DrawerId, boolean>;
  /** 배경 음악 (D-054, 기본 꺼짐) */
  music: boolean;
  /** 배경 음악 음량 0~1 */
  musicVolume: number;
}

/** 테이블 가장자리 아이콘으로 여닫는 서랍 */
export type DrawerId = 'equity' | 'coach' | 'ranks' | 'chat';

export const DEFAULT_SETTINGS: Settings = {
  difficulty: 'normal',
  startLevel: 0,
  blindIncrease: true,
  handsPerLevel: 10,
  equityMode: 'player',
  mcIterations: 200_000,
  animSpeed: 1,
  autoNextHand: false,
  showAiDebug: false,
  showEquity: true,
  showCoach: true,
  autoMuck: true,
  sound: true,
  voice: true,
  voiceKind: 'joe',
  voiceLang: 'en',
  voiceName: null,
  drawers: { equity: true, coach: true, ranks: true, chat: false },
  music: false,
  musicVolume: 0.4,
};

interface SettingsStore extends Settings {
  update(patch: Partial<Settings>): void;
  reset(): void;
}

export const useSettings = create<SettingsStore>()(
  persist(
    (set) => ({
      ...DEFAULT_SETTINGS,
      update: (patch) => set(patch),
      reset: () => set(DEFAULT_SETTINGS),
    }),
    {
      name: 'holdem-settings',
      version: 2,
      // v2: 족보 서랍을 기본으로 연다 — 이미 저장된 설정도 한 번 열린 상태로 옮긴다
      migrate: (persisted, version) => {
        const s = (persisted ?? {}) as Partial<Settings>;
        if (version < 2 && s.drawers) s.drawers = { ...s.drawers, ranks: true };
        return s as SettingsStore;
      },
    },
  ),
);

export function matchConfigFrom(s: Settings): MatchConfig {
  return {
    startingStack: 50_000,
    blindLevels: DEFAULT_BLIND_LEVELS.slice(s.startLevel),
    handsPerLevel: s.blindIncrease ? s.handsPerLevel : null,
  };
}

/** 애니메이션 시간(ms)에 속도 설정을 반영 */
export function scaled(ms: number, speed: number): number {
  return speed <= 0 ? 0 : ms / speed;
}
