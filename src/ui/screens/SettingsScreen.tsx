import { useEffect, useState } from 'react';
import { DEFAULT_BLIND_LEVELS } from '../../engine/game';
import { type Difficulty, type EquityMode, useSettings, VOICE_KINDS, type VoiceKind, type VoiceLang } from '../../store/settingsStore';
import { won } from '../format';
import { playSounds } from '../sound/player';
import { voicesFor } from '../sound/voice';

/** 행동 음성 설정 (D-046): 언어·목소리 고르기 + 들어보기 */
function VoiceSettings() {
  const s = useSettings();
  const [voices, setVoices] = useState(() => voicesFor(s.voiceLang));
  useEffect(() => {
    const refresh = () => setVoices(voicesFor(s.voiceLang));
    refresh();
    // 목소리 목록은 늦게 올 수 있다 (voiceschanged). 이벤트를 지원하지 않는 환경이면 처음 한 번만
    if (typeof window !== 'undefined' && 'speechSynthesis' in window && typeof speechSynthesis.addEventListener === 'function') {
      speechSynthesis.addEventListener('voiceschanged', refresh);
      return () => speechSynthesis.removeEventListener('voiceschanged', refresh);
    }
  }, [s.voiceLang]);
  const disabled = !s.sound || !s.voice;
  const browser = s.voiceKind === 'browser';
  return (
    <div className="voice-settings">
      <Segmented<VoiceKind> value={s.voiceKind} onChange={(voiceKind) => s.update({ voiceKind })} options={VOICE_KINDS.map((k) => ({ value: k.value, label: k.label }))} />
      <span className="muted small">{VOICE_KINDS.find((k) => k.value === s.voiceKind)?.hint}</span>
      {browser && (
        <>
          <Segmented<VoiceLang> value={s.voiceLang} onChange={(voiceLang) => s.update({ voiceLang, voiceName: null })} options={[{ value: 'en', label: 'English' }, { value: 'ko', label: '한국어' }]} />
          <select value={s.voiceName ?? ''} disabled={disabled || voices.length === 0} onChange={(e) => s.update({ voiceName: e.target.value || null })} aria-label="목소리">
            <option value="">{voices.length ? '자동 (가장 좋은 목소리)' : '이 기기에는 목소리가 없습니다'}</option>
            {voices.map((v) => (
              <option key={v.name} value={v.name}>
                {v.name}
              </option>
            ))}
          </select>
        </>
      )}
      <button className="chip-btn" disabled={disabled} onClick={() => playSounds(['sayAllin'], true)}>
        🔊 들어보기
      </button>
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="set-row">
      <div>
        <div className="set-label">{label}</div>
        {hint && <div className="set-hint">{hint}</div>}
      </div>
      <div className="set-control">{children}</div>
    </div>
  );
}

function Segmented<T extends string | number>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="radiogroup">
      {options.map((o) => (
        <button key={String(o.value)} role="radio" aria-checked={o.value === value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function SettingsScreen() {
  const s = useSettings();
  return (
    <div className="settings">
      <section className="panel">
        <header className="panel-head">
          <h2>게임</h2>
          <span className="tag">새 게임부터 적용</span>
        </header>
        <Row label="난이도" hint="높을수록 AI가 정확하게 판단합니다">
          <Segmented<Difficulty> value={s.difficulty} onChange={(difficulty) => s.update({ difficulty })} options={[{ value: 'easy', label: '쉬움' }, { value: 'normal', label: '보통' }, { value: 'hard', label: '어려움' }, { value: 'master', label: '최강' }]} />
        </Row>
        <Row label="시작 블라인드">
          <select value={s.startLevel} onChange={(e) => s.update({ startLevel: Number(e.target.value) })}>
            {DEFAULT_BLIND_LEVELS.slice(0, 5).map(([sb, bb], i) => (
              <option key={i} value={i}>
                {won(sb)} / {won(bb)}
              </option>
            ))}
          </select>
        </Row>
        <Row label="블라인드 상승" hint="일정 핸드마다 다음 레벨로">
          <label className="switch">
            <input type="checkbox" checked={s.blindIncrease} onChange={(e) => s.update({ blindIncrease: e.target.checked })} />
            <span />
          </label>
          <Segmented value={s.handsPerLevel} onChange={(handsPerLevel) => s.update({ handsPerLevel })} options={[5, 10, 15, 20].map((n) => ({ value: n, label: `${n}핸드` }))} />
        </Row>
      </section>

      <section className="panel">
        <header className="panel-head">
          <h2>승률 계산</h2>
          <span className="tag">즉시 적용</span>
        </header>
        <Row label="승률 모드" hint="관전 시점에서는 컴퓨터 카드가 공개됩니다">
          <Segmented<EquityMode> value={s.equityMode} onChange={(equityMode) => s.update({ equityMode })} options={[{ value: 'player', label: '플레이어 시점' }, { value: 'spectator', label: '관전 시점' }]} />
        </Row>
        <Row label="승률 계산 횟수" hint="많을수록 정확하고 조금 느려집니다">
          <Segmented value={s.mcIterations} onChange={(mcIterations) => s.update({ mcIterations })} options={[{ value: 10_000, label: '1만' }, { value: 200_000, label: '20만' }, { value: 1_000_000, label: '100만' }]} />
        </Row>
      </section>

      <section className="panel">
        <header className="panel-head">
          <h2>화면</h2>
        </header>
        <Row label="애니메이션 속도">
          <Segmented value={s.animSpeed} onChange={(animSpeed) => s.update({ animSpeed })} options={[{ value: 0.5, label: '느리게' }, { value: 1, label: '보통' }, { value: 1.6, label: '빠르게' }, { value: 3, label: '매우 빠르게' }, { value: 0, label: '끄기' }]} />
        </Row>
        <Row label="AI 판단 근거 보기" hint="AI 패와 AI가 그 행동을 고른 이유를 보여 줍니다">
          <label className="switch">
            <input type="checkbox" checked={s.showAiDebug} onChange={(e) => s.update({ showAiDebug: e.target.checked })} />
            <span />
          </label>
        </Row>
        <Row label="효과음" hint="카드·칩·결과 소리">
          <label className="switch">
            <input type="checkbox" checked={s.sound} onChange={(e) => s.update({ sound: e.target.checked })} />
            <span />
          </label>
        </Row>
        <Row label="배경 음악" hint="잔잔한 재즈 루프 (CC0, public/music/LICENSE.txt)">
          <label className="switch">
            <input type="checkbox" checked={s.music} onChange={(e) => s.update({ music: e.target.checked })} />
            <span />
          </label>
          <input type="range" min={0} max={1} step={0.05} value={s.musicVolume} disabled={!s.music} onChange={(e) => s.update({ musicVolume: Number(e.target.value) })} aria-label="배경 음악 음량" className="volume" />
          <span className="muted small">{Math.round(s.musicVolume * 100)}%</span>
        </Row>
        <Row label="행동 음성" hint="콜·체크·폴드·레이즈·올인을 말로 외칩니다 (효과음이 켜져 있을 때)">
          <label className="switch">
            <input type="checkbox" checked={s.voice} disabled={!s.sound} onChange={(e) => s.update({ voice: e.target.checked })} />
            <span />
          </label>
        </Row>
        <Row label="목소리" hint="녹음 목소리 또는 브라우저 음성">
          <VoiceSettings />
        </Row>
        <Row label="AI 코치 피드백" hint="핸드가 끝나면 내 결정을 평가해 점수와 한 줄 조언을 보여줍니다">
          <label className="switch">
            <input type="checkbox" checked={s.showCoach} onChange={(e) => s.update({ showCoach: e.target.checked })} />
            <span />
          </label>
        </Row>
        <Row label="다음 핸드 자동 시작" hint="핸드가 끝나고 2.5초 뒤">
          <label className="switch">
            <input type="checkbox" checked={s.autoNextHand} onChange={(e) => s.update({ autoNextHand: e.target.checked })} />
            <span />
          </label>
        </Row>
        <div className="set-actions">
          <button className="btn" onClick={s.reset}>
            기본값으로
          </button>
        </div>
      </section>
    </div>
  );
}
