import { isVoice, type SoundName, type VoiceName } from './sounds';
import { speak } from './voice';

// Web Audio 합성 효과음 (D-029). 외부 오디오 파일 없이 오실레이터·노이즈로 만든다.
// 브라우저는 사용자 제스처 전에는 소리를 막으므로 첫 재생 때 AudioContext를 만들고 resume한다.

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;

function context(): { c: AudioContext; out: GainNode } | null {
  if (typeof window === 'undefined' || typeof AudioContext === 'undefined') return null;
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = 0.55;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return { c: ctx, out: master! };
}

/** 첫 클릭·키 입력에서 미리 열어 두면 첫 효과음이 잘리지 않는다 */
export function unlockAudio(): void {
  context();
}

function noise(c: AudioContext): AudioBuffer {
  if (!noiseBuffer) {
    noiseBuffer = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noiseBuffer.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuffer;
}

interface Ctx {
  c: AudioContext;
  out: GainNode;
}

/** 감쇠 포락선: attack 뒤 지수 감쇠 */
function envelope({ c, out }: Ctx, t0: number, attack: number, decay: number, peak: number): GainNode {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(peak, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
  g.connect(out);
  return g;
}

function tone(x: Ctx, t0: number, freq: number, dur: number, opts: { type?: OscillatorType; peak?: number; slideTo?: number; attack?: number } = {}) {
  const o = x.c.createOscillator();
  o.type = opts.type ?? 'sine';
  o.frequency.setValueAtTime(freq, t0);
  if (opts.slideTo) o.frequency.exponentialRampToValueAtTime(opts.slideTo, t0 + dur);
  const g = envelope(x, t0, opts.attack ?? 0.004, dur, opts.peak ?? 0.2);
  o.connect(g);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}

function burst(x: Ctx, t0: number, dur: number, opts: { filter?: BiquadFilterType; freq?: number; q?: number; peak?: number; attack?: number } = {}) {
  const s = x.c.createBufferSource();
  s.buffer = noise(x.c);
  const f = x.c.createBiquadFilter();
  f.type = opts.filter ?? 'bandpass';
  f.frequency.value = opts.freq ?? 2000;
  f.Q.value = opts.q ?? 1;
  const g = envelope(x, t0, opts.attack ?? 0.003, dur, opts.peak ?? 0.2);
  s.connect(f);
  f.connect(g);
  s.start(t0);
  s.stop(t0 + dur + 0.05);
}

/** 칩이 부딪히는 소리: 높은 두 음을 아주 짧게 */
function clink(x: Ctx, t0: number, peak = 0.16) {
  const detune = 1 + (Math.random() - 0.5) * 0.08;
  tone(x, t0, 2600 * detune, 0.07, { type: 'triangle', peak });
  tone(x, t0 + 0.012, 3900 * detune, 0.05, { type: 'sine', peak: peak * 0.6 });
  burst(x, t0, 0.03, { freq: 5000, q: 2, peak: peak * 0.5 });
}

const SYNTH: Record<Exclude<SoundName, VoiceName>, (x: Ctx, t: number) => void> = {
  shuffle(x, t) {
    for (let i = 0; i < 11; i++) burst(x, t + i * 0.042, 0.035, { freq: 2300 + (i % 3) * 400, q: 1.5, peak: 0.09 });
    burst(x, t + 0.5, 0.09, { filter: 'lowpass', freq: 1200, peak: 0.12 });
  },
  deal(x, t) {
    burst(x, t, 0.05, { freq: 3200, q: 1.2, peak: 0.2 });
  },
  flip(x, t) {
    burst(x, t, 0.1, { freq: 1400, q: 0.9, peak: 0.16 });
    tone(x, t, 700, 0.06, { peak: 0.04, slideTo: 1500 });
  },
  chip(x, t) {
    clink(x, t);
    clink(x, t + 0.055, 0.12);
  },
  check(x, t) {
    for (const d of [0, 0.14]) {
      tone(x, t + d, 170, 0.08, { peak: 0.45, slideTo: 120 });
      burst(x, t + d, 0.04, { filter: 'lowpass', freq: 500, peak: 0.25 });
    }
  },
  swish(x, t) {
    burst(x, t, 0.22, { filter: 'lowpass', freq: 900, peak: 0.13, attack: 0.03 });
  },
  allin(x, t) {
    for (let i = 0; i < 5; i++) clink(x, t + i * 0.045, 0.13);
    tone(x, t + 0.05, 280, 0.38, { type: 'sawtooth', peak: 0.07, slideTo: 900, attack: 0.05 });
  },
  collect(x, t) {
    for (let i = 0; i < 4; i++) clink(x, t + i * 0.06, 0.11 - i * 0.015);
  },
  award(x, t) {
    for (let i = 0; i < 7; i++) clink(x, t + i * 0.05, 0.1 + i * 0.012);
  },
  win(x, t) {
    [523, 659, 784, 1046].forEach((f, i) => tone(x, t + 0.25 + i * 0.09, f, 0.38, { type: 'triangle', peak: 0.16 }));
  },
  lose(x, t) {
    tone(x, t + 0.2, 196, 0.32, { peak: 0.18 });
    tone(x, t + 0.42, 165, 0.45, { peak: 0.16 });
  },
  split(x, t) {
    tone(x, t + 0.2, 440, 0.18, { type: 'triangle', peak: 0.14 });
    tone(x, t + 0.42, 440, 0.25, { type: 'triangle', peak: 0.14 });
  },
  turn(x, t) {
    tone(x, t, 880, 0.14, { peak: 0.1 });
    tone(x, t + 0.07, 1320, 0.16, { peak: 0.08 });
  },
  levelUp(x, t) {
    [660, 880, 1100].forEach((f, i) => tone(x, t + i * 0.12, f, 0.22, { type: 'triangle', peak: 0.12 }));
  },
  matchWin(x, t) {
    [523, 659, 784, 1046, 784, 1046, 1318].forEach((f, i) => tone(x, t + 0.3 + i * 0.1, f, 0.4, { type: 'triangle', peak: 0.15 }));
    [523, 659, 784].forEach((f) => tone(x, t + 1.1, f, 1.2, { type: 'triangle', peak: 0.1, attack: 0.05 }));
  },
  matchLose(x, t) {
    [220, 196, 165, 110].forEach((f, i) => tone(x, t + 0.3 + i * 0.3, f, 0.5, { peak: 0.16 }));
  },
};

/** 여러 소리를 동시에 (같은 단계에서 나온 소리는 순서대로 겹쳐 낸다). voice: 행동 음성(D-046)도 낼지 */
export function playSounds(names: readonly SoundName[], voice = true): void {
  if (!names.length) return;
  const x = context();
  if (!x) return;
  const t = x.c.currentTime + 0.01;
  for (const n of names) {
    if (isVoice(n)) {
      if (voice) speak(n);
    } else SYNTH[n](x, t);
  }
}

export const playSound = (name: SoundName) => playSounds([name]);
