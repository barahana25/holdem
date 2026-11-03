// 행동 음성 (D-046): "콜!", "Call!" — 파일 없이 브라우저의 음성 합성(Web Speech API)으로 말한다.
// 언어(한국어/영어)와 목소리는 설정에서 고른다. 고른 게 없으면 그 언어의 좋은 목소리(Google·Natural·Premium)를 먼저 찾는다.
// 지원하지 않는 브라우저에서는 조용히 넘어간다. 이름·문구는 sounds.ts에 (Node 테스트와 엔진 쪽 타입 검사에는 DOM이 없다)
import { useSettings, type VoiceLang } from '../../store/settingsStore';
import { VOICE_LINES, VOICE_LINES_EN, type VoiceName } from './sounds';

const LANG_TAG: Record<VoiceLang, string> = { ko: 'ko-KR', en: 'en-US' };

/** 그 언어의 목소리 목록 (설정 화면용). 목록이 아직 안 왔으면 빈 배열 — voiceschanged 뒤 다시 부른다 */
export function voicesFor(lang: VoiceLang): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const prefix = lang === 'ko' ? /^ko/i : /^en/i;
  const quality = (v: SpeechSynthesisVoice) => (/google|natural|premium|enhanced|neural/i.test(v.name) ? 0 : 1);
  return speechSynthesis
    .getVoices()
    .filter((v) => prefix.test(v.lang))
    .sort((a, b) => quality(a) - quality(b) || a.name.localeCompare(b.name));
}

function pickVoice(lang: VoiceLang, wanted: string | null): SpeechSynthesisVoice | null {
  const list = voicesFor(lang);
  if (!list.length) return null;
  return (wanted && list.find((v) => v.name === wanted)) || list[0] || null;
}

/** 문구 하나를 말한다. 설정의 언어·목소리를 따른다 */
export function speak(name: VoiceName): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    const { voiceLang, voiceName } = useSettings.getState();
    const u = new SpeechSynthesisUtterance((voiceLang === 'en' ? VOICE_LINES_EN : VOICE_LINES)[name]);
    u.lang = LANG_TAG[voiceLang];
    u.rate = voiceLang === 'en' ? 1.05 : 1.15;
    u.pitch = name === 'sayAllin' ? 1.1 : 1;
    u.volume = 1;
    const v = pickVoice(voiceLang, voiceName);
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
