import { effect, useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { activeWin } from '../../state/windows.ts';
import { isPhone, useWin } from '../components/common.tsx';
import {
  BEAST_AT_M,
  HEADING_DEG,
  SLALOM_GATES,
  SLALOM_LANE,
  SLALOM_PENALTY_MS,
  STEP_MS,
  TRICKS,
  airHeight,
  createGame,
  distanceM,
  hash,
  obstaclesIn,
  raceTime,
  speedKmh,
  step,
  type Fx,
  type GameState,
  type Mode,
  type SkiInput,
} from './ski/engine.ts';
import { beastSprite, drawSprite, gateSprite, npcSprite, obstacleSprite, poseSprite, skierSprite } from './ski/sprites.ts';
import './ski/ski.css';

type Screen = 'menu' | 'play' | 'over';
type Action = 'L' | 'R' | 'U' | 'D' | 'J';

interface Best {
  freestyle?: number;
  slalom?: number;
  long?: number;
}

interface Result {
  mode: Mode;
  caught: boolean;
  title: string;
  text: string;
  detail: string;
  record: boolean;
}

interface Hud {
  time: string;
  dist: string;
  speed: string;
  style: string;
  gates: string;
}

interface Runtime {
  state: GameState;
  acc: number;
  last: number;
  queue: Action[];
  downHeld: boolean;
  /** Pointer position in CSS px relative to the canvas. */
  pointer: { kind: 'mouse' | 'touch'; x: number; y: number } | null;
  /** The mouse steers until a key is pressed, and again once it moves. */
  mouseMode: boolean;
  tiltAim: number | null;
  /** Ski tracks (render only). */
  trail: { x: number; y: number; h: number }[];
  hudAt: number;
  /** CSS px per world px. */
  scale: number;
  dpr: number;
  camX: number;
  camY: number;
  /** Low-res world canvas (1 px = 1 world px), scaled up crisply onto the visible canvas. */
  lo: HTMLCanvasElement;
  loCtx: CanvasRenderingContext2D;
}

const MODES: { id: Mode; name: string; blurb: string }[] = [
  { id: 'freestyle', name: 'Freestyle', blurb: 'Endless run. Hit the jumps and do tricks in the air for style points.' },
  {
    id: 'slalom',
    name: 'Slalom',
    blurb: `${SLALOM_GATES} gates against the clock: pass left of blue flags and right of red ones. A missed gate costs ${SLALOM_PENALTY_MS / 1000} s.`,
  },
  { id: 'long', name: 'Long Run', blurb: 'How far can you go? Something big lives up on this mountain...' },
];

const BEST_KEY = 'mol.ski.best';
const MUTE_KEY = 'mol.ski.mute';

function readStore(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStore(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage full or blocked */
  }
}

function loadBest(): Best {
  try {
    const v = JSON.parse(readStore(BEST_KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as Best) : {};
  } catch {
    return {};
  }
}

function fmtTime(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 100));
  const m = Math.floor(t / 600);
  const s = Math.floor((t % 600) / 10);
  return `${m}:${String(s).padStart(2, '0')}.${t % 10}`;
}

const bestText = (m: Mode, b: Best) => {
  const v = b[m];
  if (v === undefined) return 'No best yet';
  return m === 'slalom' ? `Best: ${fmtTime(v)}` : m === 'long' ? `Best: ${v} m` : `Best: ${v} style`;
};

// ---------- sound: original little bleeps (WebAudio) ----------

class Sfx {
  ctx: AudioContext | null = null;
  muted = false;

  unlock() {
    try {
      this.ctx ??= new AudioContext();
      void this.ctx.resume();
    } catch {
      this.ctx = null;
    }
  }

  private tone(freq: number, dur: number, type: OscillatorType = 'square', vol = 0.05, to?: number, delay = 0) {
    const c = this.ctx;
    if (!c || this.muted) return;
    const t0 = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + dur);
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(c.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  }

  private noise(dur: number, vol = 0.08) {
    const c = this.ctx;
    if (!c || this.muted) return;
    const buf = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const src = c.createBufferSource();
    const g = c.createGain();
    g.gain.value = vol;
    src.buffer = buf;
    src.connect(g).connect(c.destination);
    src.start();
  }

  play(fx: Fx) {
    switch (fx) {
      case 'crash':
        this.noise(0.25, 0.1);
        this.tone(160, 0.25, 'triangle', 0.08, 60);
        break;
      case 'hop':
        this.tone(500, 0.08, 'square', 0.03, 800);
        break;
      case 'jump':
        this.tone(380, 0.18, 'square', 0.04, 950);
        break;
      case 'land':
        this.tone(220, 0.05, 'triangle', 0.06);
        break;
      case 'trick':
        this.tone(880, 0.05, 'square', 0.03);
        this.tone(1320, 0.06, 'square', 0.03, undefined, 0.05);
        break;
      case 'bump':
        this.tone(170, 0.06, 'triangle', 0.05);
        break;
      case 'gate':
        this.tone(1320, 0.09, 'sine', 0.06);
        break;
      case 'miss':
        this.tone(140, 0.22, 'sawtooth', 0.05);
        break;
      case 'beast':
        this.tone(110, 0.7, 'sawtooth', 0.07, 65);
        this.noise(0.4, 0.04);
        break;
      case 'caught':
        [600, 450, 300, 200].forEach((f, i) => this.tone(f, 0.14, 'square', 0.05, undefined, i * 0.13));
        break;
      case 'finish':
        [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.12, 'square', 0.04, undefined, i * 0.1));
        break;
    }
  }
}

// ---------- rendering (reads the game state, never changes it) ----------

const START_Y = -14;

function drawBanner(g: CanvasRenderingContext2D, x0: number, x1: number, y: number, color: string) {
  g.fillStyle = '#555555';
  g.fillRect(x0, y - 26, 1, 26);
  g.fillRect(x1, y - 26, 1, 26);
  g.fillStyle = color;
  g.fillRect(x0 + 1, y - 26, x1 - x0 - 1, 6);
  g.fillStyle = '#ffffff';
  for (let x = x0 + 4; x < x1 - 2; x += 6) g.fillRect(x, y - 24, 2, 2);
}

function drawCheckers(g: CanvasRenderingContext2D, x0: number, x1: number, y: number) {
  for (let x = x0, i = 0; x < x1; x += 4, i++) {
    g.fillStyle = i % 2 ? '#222222' : '#dbe6f2';
    g.fillRect(x, y, 4, 2);
    g.fillStyle = i % 2 ? '#dbe6f2' : '#222222';
    g.fillRect(x, y + 2, 4, 2);
  }
}

function render(r: Runtime, ctx: CanvasRenderingContext2D) {
  const { lo, loCtx: g, state: s } = r;
  const W = lo.width;
  const H = lo.height;
  const p = s.player;
  const camX = Math.round(p.x - W / 2);
  const camY = Math.round(p.y - H / 3);
  r.camX = camX;
  r.camY = camY;

  // snow with a little texture, fixed to the world so it scrolls
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, W, H);
  const T = 20;
  for (let ty = Math.floor(camY / T); ty <= Math.floor((camY + H) / T); ty++)
    for (let tx = Math.floor(camX / T); tx <= Math.floor((camX + W) / T); tx++) {
      const h = hash(tx, ty, 5);
      if (h % 3 === 0) {
        g.fillStyle = h % 2 ? '#eef3f9' : '#e6edf6';
        g.fillRect(tx * T + ((h >>> 8) % T) - camX, ty * T + ((h >>> 16) % T) - camY, 2 + ((h >>> 4) % 3), 1);
      }
    }

  g.fillStyle = '#e1e9f3';
  for (const tp of r.trail) {
    const sx = tp.x - camX;
    const sy = tp.y - camY;
    if (sx < -4 || sy < -4 || sx > W + 4 || sy > H + 4) continue;
    const a = (tp.h * Math.PI) / 180;
    const ox = Math.cos(a) * 2;
    const oy = -Math.sin(a) * 1.4;
    g.fillRect(Math.round(sx - ox), Math.round(sy - oy), 1, 2);
    g.fillRect(Math.round(sx + ox), Math.round(sy + oy), 1, 2);
  }

  const c = s.course;
  if (START_Y > camY - 10 && START_Y < camY + H + 30) {
    drawCheckers(g, -60 - camX, 60 - camX, START_Y - camY);
    drawBanner(g, -62 - camX, 62 - camX, START_Y - camY, '#2a63d8');
  }
  if (c.finishY !== null && c.finishY > camY - 10 && c.finishY < camY + H + 30) {
    drawCheckers(g, -SLALOM_LANE - camX, SLALOM_LANE - camX, c.finishY - camY);
    drawBanner(g, -70 - camX, 70 - camX, c.finishY - camY, '#dd2222');
  }

  // everything else, back to front
  const items: { y: number; draw: () => void }[] = [];
  for (const o of obstaclesIn(c, camX - 30, camY - 10, camX + W + 30, camY + H + 40))
    items.push({ y: o.y, draw: () => drawSprite(g, obstacleSprite(o.kind), o.x - camX, o.y - camY) });
  for (const gt of c.gates)
    if (gt.y > camY - 10 && gt.y < camY + H + 30) items.push({ y: gt.y, draw: () => drawSprite(g, gateSprite(gt.color), gt.x - camX, gt.y - camY) });
  for (const n of s.npcs)
    if (n.y > camY - 10 && n.y < camY + H + 40) items.push({ y: n.y, draw: () => drawSprite(g, npcSprite(n, s.t), n.x - camX, n.y - camY) });

  const caught = s.status === 'caught';
  if (!caught) {
    const z = airHeight(p);
    items.push({
      y: p.y + (z > 0 ? 10000 : 0),
      draw: () => {
        if (z > 0) {
          g.fillStyle = '#d3dfec';
          g.fillRect(Math.round(p.x - camX) - 5, Math.round(p.y - camY), 11, 2);
        }
        drawSprite(g, skierSprite(p, s.t), p.x - camX, p.y - camY - z);
      },
    });
  }
  const b = s.beast;
  if (b && caught) {
    // the beast lifts the skier, does a happy dance, then tosses them back up the mountain
    const ct = s.t - s.endT;
    const tossing = ct > 1800;
    const bounce = ct > 700 && !tossing ? Math.round(Math.abs(Math.sin(ct / 110)) * 6) : 0;
    const bx = b.x - camX;
    const by = b.y - camY - bounce;
    items.push({
      y: b.y + 20000,
      draw: () => {
        drawSprite(g, beastSprite('grab', Math.floor(ct / 250) % 2 === 1), bx, by);
        if (!tossing) {
          drawSprite(g, poseSprite({ body: 'air', flip: false, skis: [-40, 40] }), bx + (Math.floor(ct / 90) % 2), by - 19);
        } else {
          const k = (ct - 1800) / 1000;
          const spin = Math.round((k * 900) / 22.5) * 22.5;
          const body = Math.abs(((((spin + 180) % 360) + 360) % 360) - 180) < 90 ? 'front' : 'back';
          drawSprite(g, poseSprite({ body, flip: false, skis: [spin, spin] }), bx + k * 60, by - 19 - k * 220);
        }
      },
    });
  } else if (b) {
    items.push({ y: b.y, draw: () => drawSprite(g, beastSprite(Math.floor(s.t / 140) % 2 ? 'run1' : 'run2', b.vx < 0), b.x - camX, b.y - camY) });
  }
  items.sort((a, z) => a.y - z.y);
  for (const it of items) it.draw();

  const cv = ctx.canvas;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.drawImage(lo, 0, 0, Math.round(W * r.scale * r.dpr), Math.round(H * r.scale * r.dpr));
}

// ---------- input ----------

/** Heading towards the pointer (mouse: by angle; finger: by x offset). Above the skier = stop sideways. */
function pointerAim(r: Runtime, phone: boolean): { h: number; tuck: boolean } | null {
  const ptr = r.pointer;
  if (!ptr || (ptr.kind === 'mouse' && !r.mouseMode)) return null;
  const p = r.state.player;
  const sx = (p.x - r.camX) * r.scale;
  const sy = (p.y - r.camY - airHeight(p) - 8) * r.scale;
  const dx = ptr.x - sx;
  const dy = ptr.y - sy;
  if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return null;
  if (dy < 0) return { h: dx < 0 ? -4 : 4, tuck: false };
  if (phone || ptr.kind === 'touch') {
    const h = Math.max(-3, Math.min(3, Math.round(dx / 32)));
    return { h, tuck: h === 0 && dy > 220 };
  }
  const deg = Math.abs((Math.atan2(dx, dy) * 180) / Math.PI);
  const n = deg < 12.5 ? 0 : deg < 37.5 ? 1 : deg < 62.5 ? 2 : deg < 82 ? 3 : 4;
  return { h: n * Math.sign(dx), tuck: n === 0 && dy > 140 };
}

/** Input for one fixed step: one queued key/button press at a time, else the pointer or tilt. */
function takeInput(r: Runtime, phone: boolean): SkiInput {
  const a = r.queue.shift();
  const inp: SkiInput = { tuck: r.downHeld };
  if (a === 'L') inp.turn = -1;
  else if (a === 'R') inp.turn = 1;
  else if (a === 'U') inp.slow = true;
  else if (a === 'D') inp.downhill = true;
  else if (a === 'J') inp.jump = true;
  else {
    const aim = pointerAim(r, phone);
    if (aim) {
      inp.aim = aim.h;
      inp.tuck ||= aim.tuck;
    } else if (r.tiltAim !== null) inp.aim = r.tiltAim;
  }
  return inp;
}

function newRuntime(): Runtime {
  const lo = document.createElement('canvas');
  lo.width = 320;
  lo.height = 240;
  return {
    state: createGame(1, 'freestyle'),
    acc: 0,
    last: 0,
    queue: [],
    downHeld: false,
    pointer: null,
    mouseMode: false,
    tiltAim: null,
    trail: [],
    hudAt: 0,
    scale: 2,
    dpr: 1,
    camX: 0,
    camY: 0,
    lo,
    loCtx: lo.getContext('2d')!,
  };
}

// ---------- component ----------

export default function Ski() {
  const win = useWin();
  const phone = isPhone();
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rtRef = useRef<Runtime | null>(null);
  rtRef.current ??= newRuntime();
  const sfxRef = useRef<Sfx | null>(null);
  sfxRef.current ??= new Sfx();
  const holdTimer = useRef<number | null>(null);

  const screen = useSignal<Screen>('menu');
  const paused = useSignal(false);
  const mode = useSignal<Mode>('freestyle');
  const best = useSignal<Best>(loadBest());
  const result = useSignal<Result | null>(null);
  const muted = useSignal(readStore(MUTE_KEY) === '1');
  const tilt = useSignal(false);
  const toast = useSignal<{ text: string; id: number } | null>(null);
  const hud = useSignal<Hud>({ time: '0:00.0', dist: '0 m', speed: '0 km/h', style: '0', gates: '' });
  sfxRef.current.muted = muted.value;

  const showToast = (text: string) => (toast.value = { text, id: (toast.value?.id ?? 0) + 1 });

  const finish = () => {
    const s = rtRef.current!.state;
    const m = s.mode;
    const b = { ...best.value };
    let title = 'Run over';
    let text: string;
    let detail: string;
    let record = false;
    if (m === 'slalom') {
      const t = raceTime(s);
      title = 'Finished!';
      text = `Time ${fmtTime(t)}`;
      detail = `${s.gatesPassed} of ${s.course.gates.length} gates${s.gatesMissed ? `, ${s.gatesMissed} missed (+${(s.gatesMissed * SLALOM_PENALTY_MS) / 1000} s)` : ''}.`;
      if (b.slalom === undefined || t < b.slalom) {
        b.slalom = t;
        record = true;
      }
    } else {
      const d = distanceM(s.player);
      const st = s.player.style;
      text = m === 'long' ? `Distance ${d} m` : `Style ${st}`;
      detail = m === 'long' ? `Style ${st}, time ${fmtTime(s.endT || s.t)}.` : `Distance ${d} m, time ${fmtTime(s.endT || s.t)}.`;
      const v = m === 'long' ? d : st;
      if (v > 0 && (b[m] === undefined || v > (b[m] ?? 0))) {
        b[m] = v;
        record = true;
      }
    }
    if (s.status === 'caught') title = 'Caught by the snow beast!';
    if (record) {
      best.value = b;
      writeStore(BEST_KEY, JSON.stringify(b));
    }
    result.value = { mode: m, caught: s.status === 'caught', title, text, detail, record };
    screen.value = 'over';
    paused.value = false;
  };

  const start = (m: Mode = mode.value) => {
    const r = rtRef.current!;
    sfxRef.current!.unlock();
    mode.value = m;
    r.state = createGame(crypto.getRandomValues(new Uint32Array(1))[0], m);
    r.trail = [];
    r.queue = [];
    r.acc = 0;
    r.downHeld = false;
    result.value = null;
    toast.value = null;
    paused.value = false;
    screen.value = 'play';
    rootRef.current?.focus({ preventScroll: true });
  };

  const setPaused = (v: boolean) => {
    const r = rtRef.current!;
    if (screen.value !== 'play' || r.state.status !== 'play') return;
    paused.value = v;
    r.acc = 0;
    r.queue = [];
    r.downHeld = false;
    if (!v) rootRef.current?.focus({ preventScroll: true });
  };

  const quit = () => {
    if (screen.value === 'play' && rtRef.current!.state.mode !== 'slalom') finish();
    screen.value = 'menu';
    paused.value = false;
  };

  const push = (a: Action) => {
    const r = rtRef.current!;
    if (screen.value !== 'play' || paused.value) return;
    if (r.queue.length < 6) r.queue.push(a);
  };

  // the loop: fixed-step simulation, drawn every animation frame
  useEffect(() => {
    const r = rtRef.current!;
    const canvas = canvasRef.current!;
    const root = rootRef.current!;
    const ctx = canvas.getContext('2d')!;
    const resize = () => {
      const rect = root.getBoundingClientRect();
      const w = Math.max(1, rect.width);
      const h = Math.max(1, rect.height);
      r.dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(w * r.dpr);
      canvas.height = Math.round(h * r.dpr);
      r.scale = isPhone() ? Math.max(1, w / 230) : w >= 1200 ? 3 : 2;
      r.lo.width = Math.ceil(w / r.scale);
      r.lo.height = Math.ceil(h / r.scale);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(root);

    let raf = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = r.last ? Math.min(100, now - r.last) : 0;
      r.last = now;
      if (screen.value === 'play' && !paused.value) {
        r.acc += dt;
        const ph = isPhone();
        const fxs = new Set<Fx>();
        while (r.acc >= STEP_MS) {
          r.acc -= STEP_MS;
          const before = r.state.player.style;
          r.state = step(r.state, takeInput(r, ph), STEP_MS);
          const p = r.state.player;
          for (const f of r.state.fx) fxs.add(f);
          if (p.style > before) showToast(`+${p.style - before} style`);
          if (p.air <= 0 && p.speed > 20 && r.state.t >= p.crashedUntil && r.state.status === 'play') {
            const last = r.trail[r.trail.length - 1];
            if (!last || Math.abs(last.x - p.x) + Math.abs(last.y - p.y) >= 2)
              r.trail.push({ x: p.x, y: p.y, h: Math.sign(p.heading) * HEADING_DEG[Math.min(4, Math.abs(p.heading))] });
            if (r.trail.length > 600) r.trail.splice(0, 100);
          }
        }
        for (const f of fxs) {
          sfxRef.current!.play(f);
          if (f === 'miss') showToast(`Missed gate! +${SLALOM_PENALTY_MS / 1000} s`);
          if (f === 'beast') showToast('Uh oh... something is coming!');
          if (f === 'trick') {
            const tr = TRICKS[r.state.player.trick];
            if (tr) showToast(tr.name);
          }
        }
        const s = r.state;
        if (now - r.hudAt > 100) {
          r.hudAt = now;
          const p = s.player;
          hud.value = {
            time: fmtTime(s.mode === 'slalom' ? raceTime(s) : s.status === 'play' ? s.t : s.endT),
            dist: `${distanceM(p)} m`,
            speed: `${speedKmh(p)} km/h`,
            style: String(p.style),
            gates: `${s.gate}/${s.course.gates.length}${s.gatesMissed ? ` (${s.gatesMissed} missed)` : ''}`,
          };
        }
        if (s.status === 'finished' && s.t - s.endT > 600) finish();
        else if (s.status === 'caught' && s.t - s.endT > 2800) finish();
      }
      render(r, ctx);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  // keyboard (only while this window is the active one; always on phones)
  useEffect(() => {
    const r = rtRef.current!;
    const mine = () => isPhone() || activeWin.value?.id === win.id;
    const onDown = (e: KeyboardEvent) => {
      if (!mine()) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (k === 'F2') {
        e.preventDefault();
        start();
        return;
      }
      if (k === 'p' || k === 'Escape') {
        if (screen.value === 'play' && r.state.status === 'play') {
          e.preventDefault();
          setPaused(!paused.value);
        }
        return;
      }
      if (screen.value !== 'play') {
        if (k === 'Enter' && screen.value === 'over' && t?.tagName !== 'BUTTON') {
          e.preventDefault();
          start();
        }
        return;
      }
      if (paused.value) return;
      let a: Action | null;
      if (k === 'ArrowLeft' || k === 'a') a = 'L';
      else if (k === 'ArrowRight' || k === 'd') a = 'R';
      else if (k === 'ArrowUp' || k === 'w') a = 'U';
      else if (k === 'ArrowDown' || k === 's') {
        r.downHeld = true;
        a = e.repeat ? null : 'D';
      } else if (k === ' ' || k === 'f') a = e.repeat ? null : 'J';
      else return;
      e.preventDefault();
      r.mouseMode = false;
      if (a) push(a);
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown' || e.key.toLowerCase() === 's') r.downHeld = false;
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, []);

  // pause automatically when the window or the tab isn't active
  useEffect(() => {
    const autoPause = () => {
      if (screen.value === 'play' && !paused.value) setPaused(true);
    };
    const onVis = () => {
      if (document.hidden) autoPause();
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', autoPause);
    const dispose = effect(() => {
      const active = activeWin.value?.id === win.id;
      // outside the effect's tracking, so it only re-runs when the active window changes
      if (!isPhone() && !active) queueMicrotask(autoPause);
    });
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', autoPause);
      dispose();
    };
  }, []);

  // tilt steering (phones, opt-in)
  useEffect(() => {
    const r = rtRef.current!;
    if (!tilt.value) {
      r.tiltAim = null;
      return;
    }
    const on = (e: DeviceOrientationEvent) => {
      const gamma = e.gamma ?? 0;
      r.tiltAim = Math.abs(gamma) < 5 ? 0 : Math.max(-3, Math.min(3, Math.round(gamma / 9)));
    };
    window.addEventListener('deviceorientation', on);
    return () => {
      window.removeEventListener('deviceorientation', on);
      r.tiltAim = null;
    };
  }, [tilt.value]);

  const release = () => {
    if (holdTimer.current !== null) clearInterval(holdTimer.current);
    holdTimer.current = null;
    rtRef.current!.downHeld = false;
  };
  useEffect(() => release, []);

  const toggleTilt = async () => {
    if (tilt.value) {
      tilt.value = false;
      return;
    }
    const DOE = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
    try {
      if (DOE?.requestPermission && (await DOE.requestPermission()) !== 'granted') return;
      tilt.value = true;
    } catch {
      tilt.value = false;
    }
  };

  const toggleMute = () => {
    muted.value = !muted.value;
    writeStore(MUTE_KEY, muted.value ? '1' : '0');
  };

  // pointer: the mouse aims and clicks to jump; a finger drags to steer
  const pos = (e: PointerEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const onPointerDown = (e: PointerEvent) => {
    const r = rtRef.current!;
    if (screen.value !== 'play' || paused.value) return;
    if (e.pointerType === 'mouse') {
      if (e.button === 0) push('J');
      r.mouseMode = true;
      r.pointer = { kind: 'mouse', ...pos(e) };
      return;
    }
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    r.pointer = { kind: 'touch', ...pos(e) };
  };
  const onPointerMove = (e: PointerEvent) => {
    const r = rtRef.current!;
    if (e.pointerType === 'mouse') {
      r.mouseMode = true;
      r.pointer = { kind: 'mouse', ...pos(e) };
    } else if (r.pointer?.kind === 'touch') r.pointer = { kind: 'touch', ...pos(e) };
  };
  const onPointerEnd = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || e.type === 'pointerleave') rtRef.current!.pointer = null;
  };

  // phone buttons: press = one step, hold = repeat
  const padProps = (a: Action, repeat: boolean) => ({
    onPointerDown: (e: PointerEvent) => {
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      release();
      push(a);
      if (a === 'D') rtRef.current!.downHeld = true;
      if (repeat) holdTimer.current = window.setInterval(() => push(a), 170);
    },
    onPointerUp: release,
    onPointerCancel: release,
    onContextMenu: (e: Event) => e.preventDefault(),
  });

  const sc = screen.value;
  const res = result.value;
  const h = hud.value;
  const playing = sc === 'play';
  const soundBox = (
    <label class="ski-check">
      <input type="checkbox" checked={!muted.value} onChange={toggleMute} /> Sound
    </label>
  );

  return (
    <div class={`ski-root${phone ? ' ski-phone' : ''}`} ref={rootRef} tabIndex={-1}>
      <canvas
        class="ski-canvas"
        ref={canvasRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onPointerLeave={onPointerEnd}
        onContextMenu={(e) => e.preventDefault()}
      />
      {playing && (
        <div class="ski-hud">
          <div>
            <span>Time</span>
            <b>{h.time}</b>
          </div>
          <div>
            <span>Distance</span>
            <b>{h.dist}</b>
          </div>
          <div>
            <span>Speed</span>
            <b>{h.speed}</b>
          </div>
          {mode.value === 'slalom' ? (
            <div>
              <span>Gates</span>
              <b>{h.gates}</b>
            </div>
          ) : (
            <div>
              <span>Style</span>
              <b>{h.style}</b>
            </div>
          )}
        </div>
      )}
      {playing && toast.value && (
        <div class="ski-toast" key={toast.value.id}>
          {toast.value.text}
        </div>
      )}
      {playing && phone && !paused.value && (
        <>
          <button class="ski-pausebtn" aria-label="Pause" onClick={() => setPaused(true)}>
            II
          </button>
          <div class="ski-pad">
            <button aria-label="Turn left" {...padProps('L', true)}>
              ◀
            </button>
            <button aria-label="Stop" {...padProps('U', false)}>
              ▲
            </button>
            <button aria-label="Downhill, hold to tuck" {...padProps('D', false)}>
              ▼
            </button>
            <button aria-label="Turn right" {...padProps('R', true)}>
              ▶
            </button>
            <button class="ski-jump" aria-label="Jump" {...padProps('J', false)}>
              Jump
            </button>
          </div>
        </>
      )}
      {playing && paused.value && (
        <div class="ski-overlay">
          <div class="ski-panel">
            <div class="ski-title">Paused</div>
            <div class="ski-buttons">
              <button class="btn" onClick={() => setPaused(false)}>
                Resume
              </button>
              <button class="btn" onClick={() => start()}>
                Restart
              </button>
              <button class="btn" onClick={quit}>
                Menu
              </button>
            </div>
            {soundBox}
            {!phone && <p class="muted">Press P or Esc to resume.</p>}
          </div>
        </div>
      )}
      {sc === 'menu' && (
        <div class="ski-overlay">
          <div class="ski-panel ski-menu">
            <div class="ski-title">MOL Ski</div>
            <div class="ski-modes">
              {MODES.map((m) => (
                <button key={m.id} class="ski-mode" data-ski-mode={m.id} onClick={() => start(m.id)}>
                  <b>{m.name}</b>
                  <small>{m.blurb}</small>
                  <i>{bestText(m.id, best.value)}</i>
                </button>
              ))}
            </div>
            <p class="ski-help">
              {phone ? (
                <>
                  Drag on the snow to steer (finger left or right of the skier; above the skier to stop). Buttons: turn, stop, downhill (hold to tuck) and jump.
                  In the air, they do tricks.
                </>
              ) : (
                <>
                  <b>← →</b> turn, <b>↓</b> downhill (hold to tuck), <b>↑</b> stop, <b>Space</b> jump. In the air, the arrows and Space do tricks. Or steer
                  with the mouse and click to jump. <b>F2</b> restart, <b>P</b> pause.
                </>
              )}{' '}
              A snow beast wakes up after {BEAST_AT_M} m: tuck straight downhill to outrun it.
            </p>
            <div class="ski-opts">
              {soundBox}
              {phone && typeof DeviceOrientationEvent !== 'undefined' && (
                <label class="ski-check">
                  <input type="checkbox" checked={tilt.value} onChange={() => void toggleTilt()} /> Tilt to steer
                </label>
              )}
            </div>
          </div>
        </div>
      )}
      {sc === 'over' && res && (
        <div class="ski-overlay">
          <div class="ski-panel">
            <div class="ski-title">{res.title}</div>
            <div class="ski-result">{res.text}</div>
            <p>{res.detail}</p>
            {res.record ? <p class="ski-record">New best!</p> : <p class="muted">{bestText(res.mode, best.value)}</p>}
            <div class="ski-buttons">
              <button class="btn" onClick={() => start(res.mode)}>
                Play again
              </button>
              <button class="btn" onClick={() => (screen.value = 'menu')}>
                Menu
              </button>
            </div>
            {!phone && <p class="muted">F2 or Enter to play again.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
