import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Difficulty } from '../engine/ai';
import { DEFAULT_BLIND_LEVELS, type MatchConfig } from '../engine/game';

export type { Difficulty };
export type EquityMode = 'player' | 'spectator';

export type VoiceLang = 'ko' | 'en';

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
  /** 음성 언어. 영어 목소리가 대체로 더 자연스럽다 */
  voiceLang: VoiceLang;
  /** 고른 목소리 이름 (null = 그 언어의 가장 좋은 목소리) */
  voiceName: string | null;
}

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
  voiceLang: 'en',
  voiceName: null,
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
    { name: 'holdem-settings', version: 1 },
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
