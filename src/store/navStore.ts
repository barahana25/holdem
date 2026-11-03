import { create } from 'zustand';

// 탭 전환 상태. 코치 화면의 "리플레이에서 보기"처럼 다른 화면이 탭을 바꾸고 선택을 넘길 때 쓴다.

export type Tab = 'table' | 'online' | 'coach' | 'stats' | 'replay' | 'ranking' | 'settings';

interface NavStore {
  tab: Tab;
  /** 리플레이 탭이 열릴 때 미리 고를 핸드 */
  replayHandId: string | null;
  setTab(tab: Tab): void;
  openReplay(handId: string): void;
}

export const useNav = create<NavStore>()((set) => ({
  tab: 'table',
  replayHandId: null,
  setTab: (tab) => set({ tab }),
  openReplay: (handId) => set({ tab: 'replay', replayHandId: handId }),
}));
