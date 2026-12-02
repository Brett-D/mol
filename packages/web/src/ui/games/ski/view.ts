/**
 * MOL Ski's screen: rendering, input mapping and sound, shared by MOL Ski and MOL Ski Race.
 * Rendering reads the game state and never changes it.
 */
import { HEADING_DEG, SLALOM_LANE, airHeight, hash, obstaclesIn, type Beast, type Fx, type GameState, type SkiInput, type Skier } from './engine.ts';
import { beastSprite, drawSprite, gateSprite, npcSprite, obstacleSprite, poseSprite, skierSprite } from './sprites.ts';

export const MUTE_KEY = 'mol.ski.mute';

export function readStore(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStore(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage full or blocked */
  }
}

// ---------- sound: original little bleeps (WebAudio) ----------

export class Sfx {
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

  tone(freq: number, dur: number, type: OscillatorType = 'square', vol = 0.05, to?: number, delay = 0) {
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

// ---------- the rig: everything about the screen and input that isn't game state ----------

export type Action = 'L' | 'R' | 'U' | 'D' | 'J';

export interface Rig {
  queue: Action[];
  downHeld: boolean;
  /** Pointer position in CSS px relative to the canvas. */
  pointer: { kind: 'mouse' | 'touch'; x: number; y: number } | null;
  /** The finger steering on the slope (the first one down), kept across renders. */
  finger: number | null;
  /** The mouse steers until a key is pressed, and again once it moves. */
  mouseMode: boolean;
  tiltAim: number | null;
  /** Ski tracks (render only). */
  trail: { x: number; y: number; h: number }[];
  /** CSS px per world px. */
  scale: number;
  dpr: number;
  camX: number;
  camY: number;
  /** Smoothed camera focus when following someone else. */
  focus: { x: number; y: number } | null;
  /** Low-res world canvas (1 px = 1 world px), scaled up crisply onto the visible canvas. */
  lo: HTMLCanvasElement;
  loCtx: CanvasRenderingContext2D;
}

export function newRig(): Rig {
  const lo = document.createElement('canvas');
  lo.width = 320;
  lo.height = 240;
  return {
    queue: [],
    downHeld: false,
    pointer: null,
    finger: null,
    mouseMode: false,
    tiltAim: null,
    trail: [],
    scale: 2,
    dpr: 1,
    camX: 0,
    camY: 0,
    focus: null,
    lo,
    loCtx: lo.getContext('2d')!,
  };
}

/** Fits the canvases to the host element: integer 2x (3x on big screens) on desktop, fit-to-width on phones. */
export function sizeRig(r: Rig, root: HTMLElement, canvas: HTMLCanvasElement, phone: boolean) {
  const rect = root.getBoundingClientRect();
  const w = Math.max(1, rect.width);
  const h = Math.max(1, rect.height);
  r.dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * r.dpr);
  canvas.height = Math.round(h * r.dpr);
  r.scale = phone ? Math.max(1, Math.min(w, h * 0.75) / 230) : w >= 1200 ? 3 : 2;
  r.lo.width = Math.ceil(w / r.scale);
  r.lo.height = Math.ceil(h / r.scale);
}

export function resetRig(r: Rig) {
  r.trail = [];
  r.queue = [];
  r.downHeld = false;
  r.focus = null;
}

export function pushAction(r: Rig, a: Action) {
  if (r.queue.length < 6) r.queue.push(a);
}

/** Heading towards the pointer (mouse: by angle; finger: by x offset). Above the skier = stop sideways. */
function pointerAim(r: Rig, p: Skier, phone: boolean): { h: number; tuck: boolean } | null {
  const ptr = r.pointer;
  if (!ptr || (ptr.kind === 'mouse' && !r.mouseMode)) return null;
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
export function takeInput(r: Rig, p: Skier, phone: boolean): SkiInput {
  const a = r.queue.shift();
  const inp: SkiInput = { tuck: r.downHeld };
  if (a === 'L') inp.turn = -1;
  else if (a === 'R') inp.turn = 1;
  else if (a === 'U') inp.slow = true;
  else if (a === 'D') inp.downhill = true;
  else if (a === 'J') inp.jump = true;
  else {
    const aim = pointerAim(r, p, phone);
    if (aim) {
      inp.aim = aim.h;
      inp.tuck ||= aim.tuck;
    } else if (r.tiltAim !== null) inp.aim = r.tiltAim;
  }
  return inp;
}

/** Adds the skier's latest position to the ski tracks. */
export function recordTrail(r: Rig, s: GameState) {
  const p = s.player;
  if (p.air > 0 || p.speed <= 20 || s.t < p.crashedUntil || s.status !== 'play') return;
  const last = r.trail[r.trail.length - 1];
  if (!last || Math.abs(last.x - p.x) + Math.abs(last.y - p.y) >= 2) r.trail.push({ x: p.x, y: p.y, h: Math.sign(p.heading) * HEADING_DEG[Math.min(4, Math.abs(p.heading))] });
  if (r.trail.length > 600) r.trail.splice(0, 100);
}

// ---------- rendering ----------

export interface Ghost {
  id: string;
  name: string;
  s: Skier;
  /** The ghost's own game time (for its pose). */
  t: number;
  palette: number;
  /** Finished, caught or crashed out: drawn fainter. */
  out: boolean;
}

export interface SceneExtra {
  /** Follow this point instead of the player (spectating). */
  cam?: { x: number; y: number } | null;
  hideMe?: boolean;
  /** Name tag over the player. */
  myName?: string;
  ghosts?: Ghost[];
  /** A beast simulated outside the engine (multiplayer). */
  beast?: Beast | null;
}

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

function drawTag(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, dpr: number, me: boolean) {
  ctx.font = `bold ${Math.round(10 * dpr)}px Tahoma, 'Segoe UI', sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  const w = ctx.measureText(text).width + 6 * dpr;
  const h = 13 * dpr;
  ctx.fillStyle = me ? 'rgba(10, 70, 176, 0.85)' : 'rgba(255, 255, 255, 0.75)';
  ctx.fillRect(Math.round(x - w / 2), Math.round(y - h), Math.round(w), Math.round(h));
  ctx.fillStyle = me ? '#ffffff' : '#1a2a4a';
  ctx.fillText(text, Math.round(x), Math.round(y - 1.5 * dpr));
}

export function render(r: Rig, ctx: CanvasRenderingContext2D, s: GameState, extra: SceneExtra = {}) {
  const { lo, loCtx: g } = r;
  const W = lo.width;
  const H = lo.height;
  const p = s.player;
  let fx = p.x;
  let fy = p.y;
  if (extra.cam) {
    const f = r.focus;
    r.focus = !f || Math.abs(f.x - extra.cam.x) + Math.abs(f.y - extra.cam.y) > 1500 ? { ...extra.cam } : { x: f.x + (extra.cam.x - f.x) * 0.15, y: f.y + (extra.cam.y - f.y) * 0.15 };
    fx = r.focus.x;
    fy = r.focus.y;
  } else r.focus = null;
  const camX = Math.round(fx - W / 2);
  const camY = Math.round(fy - H / 3);
  r.camX = camX;
  r.camY = camY;

  // snow with a little texture, fixed to the world so it scrolls
  g.globalAlpha = 1;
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

  if (!extra.hideMe) {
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
  }

  const c = s.course;
  if (START_Y > camY - 10 && START_Y < camY + H + 30) {
    drawCheckers(g, -60 - camX, 60 - camX, START_Y - camY);
    drawBanner(g, -62 - camX, 62 - camX, START_Y - camY, '#2a63d8');
  }
  if (c.finishY !== null && c.finishY > camY - 10 && c.finishY < camY + H + 30) {
    if (c.gates.length) drawCheckers(g, -SLALOM_LANE - camX, SLALOM_LANE - camX, c.finishY - camY);
    else drawCheckers(g, Math.floor(camX / 8) * 8 - camX, W, c.finishY - camY);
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

  const tags: { text: string; x: number; y: number; me: boolean }[] = [];
  for (const gh of extra.ghosts ?? []) {
    const q = gh.s;
    if (q.y < camY - 20 || q.y > camY + H + 40 || q.x < camX - 30 || q.x > camX + W + 30) continue;
    const z = airHeight(q);
    items.push({
      y: q.y + (z > 0 ? 10000 : 0) - 0.5,
      draw: () => {
        g.globalAlpha = gh.out ? 0.3 : 0.55;
        if (z > 0) {
          g.fillStyle = '#d3dfec';
          g.fillRect(Math.round(q.x - camX) - 5, Math.round(q.y - camY), 11, 2);
        }
        drawSprite(g, skierSprite(q, gh.t, gh.palette), q.x - camX, q.y - camY - z);
        g.globalAlpha = 1;
      },
    });
    tags.push({ text: gh.name, x: q.x - camX, y: q.y - camY - z - 22, me: false });
  }

  const caught = s.status === 'caught';
  if (!caught && !extra.hideMe) {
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
    if (extra.myName) tags.push({ text: extra.myName, x: p.x - camX, y: p.y - camY - z - 22, me: true });
  }
  const b = s.beast;
  if (b && caught && !extra.hideMe) {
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
  }
  const runner = caught ? extra.beast : (extra.beast ?? b);
  if (runner) {
    const rb = runner;
    items.push({ y: rb.y, draw: () => drawSprite(g, beastSprite(Math.floor(s.t / 140) % 2 ? 'run1' : 'run2', rb.vx < 0), rb.x - camX, rb.y - camY) });
  }
  items.sort((a, z) => a.y - z.y);
  for (const it of items) it.draw();

  const cv = ctx.canvas;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.drawImage(lo, 0, 0, Math.round(W * r.scale * r.dpr), Math.round(H * r.scale * r.dpr));
  const k = r.scale * r.dpr;
  for (const t of tags) drawTag(ctx, t.text, t.x * k, t.y * k, r.dpr, t.me);
}
