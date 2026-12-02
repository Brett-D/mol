// Bachelor Bash sound: everything is synthesised with Web Audio (original), plus the browser's own
// speech voice for the showroom performers' thank-yous.
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let enabled = true;

export function setSound(on: boolean): void {
  enabled = on;
  if (master) master.gain.value = on ? 0.5 : 0;
  if (!on) window.speechSynthesis?.cancel?.();
}

/** Must be called from a user gesture (click/tap) the first time. */
export function unlockAudio(): void {
  if (ctx) {
    void ctx.resume().catch(() => undefined);
    return;
  }
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = enabled ? 0.5 : 0;
  master.connect(ctx.destination);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}

export function closeAudio(): void {
  void ctx?.close().catch(() => undefined);
  ctx = null;
  master = null;
  window.speechSynthesis?.cancel?.();
}

interface At {
  /** 0..1 loudness from distance. */
  vol?: number;
  /** -1..1 stereo position. */
  pan?: number;
}

function out(at: At): AudioNode | null {
  if (!ctx || !master || !enabled) return null;
  const g = ctx.createGain();
  g.gain.value = Math.max(0, Math.min(1, at.vol ?? 1));
  if (ctx.createStereoPanner) {
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, at.pan ?? 0));
    g.connect(p).connect(master);
  } else g.connect(master);
  return g;
}

function tone(at: At, type: OscillatorType, f0: number, f1: number, dur: number, vol = 0.4, delay = 0): void {
  const o = out(at);
  if (!o || !ctx) return;
  const t = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(f0, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  osc.connect(g).connect(o);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function noise(at: At, dur: number, freq: number, q: number, vol = 0.4, type: BiquadFilterType = 'bandpass', delay = 0, sweep = 0): void {
  const o = out(at);
  if (!o || !ctx || !noiseBuf) return;
  const t = ctx.currentTime + delay;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.setValueAtTime(freq, t);
  if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(40, sweep), t + dur);
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f).connect(g).connect(o);
  src.start(t, Math.random() * 0.5);
  src.stop(t + dur + 0.02);
}

const notes = (at: At, seq: number[], step: number, type: OscillatorType = 'square', vol = 0.18) =>
  seq.forEach((n, i) => n && tone(at, type, 440 * 2 ** ((n - 69) / 12), 440 * 2 ** ((n - 69) / 12), step * 0.9, vol, i * step));

export const sfx = {
  pop: (at: At = {}) => {
    tone(at, 'sine', 900, 120, 0.12, 0.6);
    noise(at, 0.08, 2500, 1, 0.3);
    noise(at, 0.35, 6000, 0.5, 0.08, 'highpass', 0.05);
  },
  confetti: (at: At = {}) => {
    noise(at, 0.25, 900, 0.7, 0.5, 'lowpass', 0, 200);
    for (let i = 0; i < 5; i++) tone(at, 'triangle', 1800 + i * 400, 2400 + i * 300, 0.06, 0.08, 0.05 + i * 0.04);
  },
  squirt: (at: At = {}) => noise(at, 0.09, 1800, 3, 0.25, 'bandpass', 0, 900),
  soak: (at: At = {}) => noise(at, 0.07, 1200, 1.5, 0.22, 'bandpass', 0, 2600),
  throw: (at: At = {}) => {
    noise(at, 0.12, 4000, 4, 0.25, 'bandpass', 0, 1200);
    noise(at, 0.2, 3000, 0.8, 0.15, 'highpass', 0.02);
  },
  burst: (at: At = {}) => {
    tone(at, 'sine', 160, 50, 0.3, 0.6);
    noise(at, 0.6, 3500, 0.4, 0.45, 'highpass', 0, 8000);
    noise(at, 0.4, 700, 1, 0.4, 'lowpass');
  },
  hit: () => tone({ vol: 0.5 }, 'square', 1400, 1400, 0.04, 0.12),
  ouch: () => {
    noise({ vol: 0.6 }, 0.2, 1500, 2, 0.35, 'bandpass', 0, 600);
    tone({ vol: 0.5 }, 'sawtooth', 300, 180, 0.15, 0.12);
  },
  soaked: (at: At = {}) => {
    noise(at, 0.5, 900, 1, 0.5, 'lowpass', 0, 200);
    tone(at, 'sine', 500, 90, 0.5, 0.3);
  },
  gulp: (at: At = {}) => {
    tone(at, 'sine', 220, 120, 0.12, 0.5);
    tone(at, 'sine', 240, 110, 0.12, 0.5, 0.15);
    noise(at, 0.3, 5000, 0.5, 0.06, 'highpass', 0.05);
  },
  munch: (at: At = {}) => [0, 0.12, 0.24].forEach((d) => noise(at, 0.07, 900, 2, 0.35, 'bandpass', d)),
  pickup: (at: At = {}) => notes(at, [76, 83], 0.07, 'square', 0.15),
  cash: (at: At = {}) => {
    notes(at, [88, 91], 0.06, 'square', 0.15);
    noise(at, 0.15, 6000, 2, 0.15, 'bandpass', 0.12);
  },
  spawn: () => notes({ vol: 0.6 }, [60, 64, 67, 72], 0.06, 'triangle', 0.2),
  powerup: () => notes({ vol: 0.8 }, [72, 76, 79, 84, 88], 0.07, 'square', 0.2),
  bell: () => {
    for (let i = 0; i < 3; i++) {
      tone({}, 'sine', 1320, 1300, 1.2, 0.3, i * 0.35);
      tone({}, 'sine', 2640, 2600, 0.8, 0.12, i * 0.35);
    }
  },
  wave: () => notes({}, [55, 55, 0, 58, 55, 0, 62, 60], 0.12, 'sawtooth', 0.14),
  boss: () => notes({}, [43, 0, 43, 46, 0, 41, 40], 0.16, 'sawtooth', 0.2),
  cleared: () => notes({}, [67, 72, 76, 79, 0, 76, 79, 84], 0.09, 'square', 0.18),
  over: () => notes({}, [67, 66, 65, 64, 0, 52], 0.22, 'triangle', 0.25),
  flash: (at: At = {}) => {
    noise(at, 0.04, 5000, 1, 0.4, 'highpass');
    tone(at, 'sine', 3000, 6000, 0.3, 0.08, 0.04);
  },
  poof: (at: At = {}) => noise(at, 0.25, 2000, 0.8, 0.3, 'bandpass', 0, 6000),
  mobhit: (at: At = {}) => tone(at, 'square', 600, 300, 0.05, 0.1),
  bachHit: () => tone({ vol: 0.6 }, 'sawtooth', 220, 140, 0.25, 0.15),
  buy: () => notes({}, [84, 88, 91], 0.05, 'square', 0.15),
  revive: () => notes({}, [60, 67, 72, 79], 0.08, 'triangle', 0.2),
  dash: () => noise({}, 0.18, 2000, 1, 0.25, 'bandpass', 0, 5000),
  jump: () => tone({ vol: 0.4 }, 'square', 200, 420, 0.1, 0.08),
  djwave: (at: At = {}) => tone(at, 'sawtooth', 90, 60, 0.25, 0.3),
  /** A short original show tune; longer and fancier for bigger tips. */
  dance: (at: At, level: number) => {
    const riff = [72, 76, 79, 76, 81, 79, 76, 72];
    const seq = level >= 3 ? [...riff, 84, 83, 81, 79, 84] : level === 2 ? riff : riff.slice(0, 5);
    notes(at, seq, 0.13, 'square', 0.12);
    notes(at, seq.map((n) => n - 24), 0.13, 'triangle', 0.15);
  },
};

/** A performer's spoken thank-you, if the browser can speak. */
export function say(text: string, kind: string): void {
  if (!enabled || typeof speechSynthesis === 'undefined' || typeof SpeechSynthesisUtterance === 'undefined') return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.rate = kind === 'king' ? 0.85 : kind === 'mascot' ? 1.3 : 1.05;
    u.pitch = kind === 'showgirl' ? 1.5 : kind === 'king' ? 0.6 : kind === 'mascot' ? 1.9 : 0.9;
    u.volume = 0.9;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch {
    /* no voice */
  }
}
