// 행동 음성 (D-046): "콜!", "체크", "폴드", "올인!" — 파일 없이 브라우저의 음성 합성(Web Speech API)으로 말한다.
// 한국어 목소리가 있으면 그것을, 없으면 기본 목소리를 쓴다. 지원하지 않는 브라우저에서는 조용히 넘어간다.
// 이름·문구(VOICE_LINES)는 sounds.ts에 (Node 테스트와 엔진 쪽 타입 검사에는 DOM이 없다)
import { VOICE_LINES, type VoiceName } from './sounds';

let koVoice: SpeechSynthesisVoice | null | undefined;

function pickVoice(): SpeechSynthesisVoice | null {
  if (koVoice !== undefined) return koVoice;
  const voices = speechSynthesis.getVoices();
  if (!voices.length) return null; // 아직 목록이 안 왔다 — 다음에 다시 찾는다
  koVoice = voices.find((v) => /^ko/i.test(v.lang) && /google|natural|premium/i.test(v.name)) ?? voices.find((v) => /^ko/i.test(v.lang)) ?? null;
  return koVoice;
}

export function speak(name: VoiceName): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    const u = new SpeechSynthesisUtterance(VOICE_LINES[name]);
    u.lang = 'ko-KR';
    u.rate = 1.15;
    u.pitch = name === 'sayAllin' ? 1.15 : 1;
    u.volume = 1;
    const v = pickVoice();
    if (v) {
      try {
        u.voice = v;
      } catch {
        /* 목소리를 못 정하면 기본 목소리로 */
      }
    }
    // 앞 말이 아직 남아 있으면 끊고 새 말을 (행동이 빠르게 이어질 때 밀리지 않게)
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch {
    /* 음성 합성이 막혀 있으면 무시 */
  }
}
