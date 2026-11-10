import { useEffect } from 'react';
import { useSettings } from '../../store/settingsStore';

// 배경 음악 (D-054): CC0 라운지 재즈 루프 한 곡 (public/music/coffee-house-bump.ogg, 출처 public/music/LICENSE.txt).
// 기본은 꺼짐. 설정에서 켜면 반복 재생, 음량 조절. 브라우저가 사용자 입력 전 재생을 막으면 첫 클릭·키 입력에서 다시 시도한다.

const TRACK = 'music/coffee-house-bump.ogg';
let audio: HTMLAudioElement | null = null;
let retryArmed = false;

function element(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!audio) {
    const base = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');
    audio = new Audio(`${base}${TRACK}`);
    audio.loop = true;
    audio.preload = 'none';
  }
  return audio;
}

/** 재생을 시도하고, 막히면(자동 재생 정책) 다음 사용자 입력에서 한 번 더 */
function tryPlay(): void {
  const a = element();
  if (!a) return;
  a.play().catch(() => {
    if (retryArmed) return;
    retryArmed = true;
    const again = () => {
      retryArmed = false;
      window.removeEventListener('pointerdown', again);
      window.removeEventListener('keydown', again);
      if (useSettings.getState().music) tryPlay();
    };
    window.addEventListener('pointerdown', again, { once: true });
    window.addEventListener('keydown', again, { once: true });
  });
}

export function setMusic(on: boolean, volume: number): void {
  const a = element();
  if (!a) return;
  a.volume = Math.max(0, Math.min(1, volume));
  if (on) {
    if (a.paused) tryPlay();
  } else if (!a.paused) a.pause();
}

/** 설정(배경 음악·음량)을 따라 재생 상태를 맞춘다. App에서 한 번만 쓴다 */
export function useBackgroundMusic(): void {
  const on = useSettings((s) => s.music);
  const volume = useSettings((s) => s.musicVolume);
  useEffect(() => {
    setMusic(on, volume);
  }, [on, volume]);
}
