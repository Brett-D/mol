// Bachelor Bash scene: builds the billboards and particles for a frame from the interpolated server
// state, and turns game events into sounds, particles, the kill feed and banners.
import {
  DRINKS,
  type Drink,
  EYE,
  type GameEvent,
  MOB_KINDS,
  MOBS,
  PERFORMERS,
  PF_DANCE,
  PF_DEAD,
  PF_DOWNED,
  PF_FIRING,
  PF_HIT,
  PF_PROTECT,
  POWERUP_LIST,
  POWERUPS,
  type Snapshot,
  W_CONFETTI,
  W_GRENADE,
  W_PISTOL,
  W_POPPER,
  W_SOAKER,
  WEAPONS,
} from '@mol/shared/bash';
import { hex, PARTY_PALETTE } from './art.ts';
import { say, sfx } from './audio.ts';
import type { BashClient } from './client.ts';
import type { Particle } from './render.ts';

interface Part extends Particle {
  vx: number;
  vy: number;
  vz: number;
  life: number;
  g: number;
}

export interface Pop {
  x: number;
  y: number;
  z: number;
  /** 0xRRGGBB */
  c: number;
  life: number;
  max: number;
  r: number;
}

export interface FeedItem {
  id: number;
  text: string;
  mine: boolean;
  at: number;
}

export interface Banner {
  id: number;
  text: string;
  sub?: string;
  at: number;
  ms: number;
  kind?: 'good' | 'bad' | 'info';
}

const angDiff = (a: number, b: number) => {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

const WATER = [hex('#8fd8ff'), hex('#5fb8e8'), hex('#ffffff')];
const FOAM = [hex('#fff6c8'), hex('#ffd76a'), hex('#ffffff'), hex('#e8a82a')];
const CASHC = [hex('#3fae5a'), hex('#2f8f48'), hex('#d9f0c0')];
let nextId = 1;

export class Scene {
  parts: Part[] = [];
  feed: FeedItem[] = [];
  banners: Banner[] = [];
  hitMarker = 0;
  damageFlash = 0;
  splash = 0;
  kick = 0;
  bachCheer = 0;
  targetName = '';
  /** When each player last threw a beer grenade (for the throw animation). */
  throwAt = new Map<number, number>();
  /** Short light flashes (muzzle flashes, bursts, confetti pops) for the 3D renderer. */
  pops: Pop[] = [];
  private lastBachSound = 0;

  constructor(private c: BashClient) {}

  name(id: number): string {
    if (id === this.c.you) return 'You';
    return this.c.roster.get(id)?.name ?? 'Someone';
  }

  pop(x: number, y: number, z: number, c: number, r = 4, life = 0.18): void {
    this.pops.push({ x, y, z, c, r, life, max: life });
    if (this.pops.length > 12) this.pops.shift();
  }

  private pushFeed(text: string, mine = false): void {
    this.feed = [...this.feed.slice(-5), { id: nextId++, text, mine, at: performance.now() }];
  }

  banner(text: string, sub?: string, kind: Banner['kind'] = 'info', ms = 2600): void {
    this.banners = [...this.banners.slice(-2), { id: nextId++, text, sub, at: performance.now(), ms, kind }];
  }

  private at(x: number, y: number): { vol: number; pan: number } {
    const me = this.c.me;
    if (!me) return { vol: 0.5, pan: 0 };
    const d = Math.hypot(x - me.x, y - me.y);
    const rel = angDiff(Math.atan2(y - me.y, x - me.x), this.c.yaw);
    return { vol: 1 / (1 + d * 0.22), pan: Math.sin(rel) };
  }

  burstParts(x: number, y: number, z: number, n: number, colors: number[], speed = 2, g = 6, size = 0.035): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random());
      this.parts.push({ x, y, z, vx: Math.cos(a) * s, vy: Math.sin(a) * s, vz: Math.random() * speed * 1.2, life: 0.6 + Math.random() * 0.8, c: colors[i % colors.length], s: size, g, flake: colors === PARTY_PALETTE });
    }
  }

  private ray(x: number, y: number, z: number, yaw: number, pitch: number, d: number, n: number, colors: number[], spread = 0.02, size = 0.03): void {
    for (let i = 0; i < n; i++) {
      const t = (d * (i + Math.random())) / n;
      const a = yaw + (Math.random() - 0.5) * spread * 2;
      this.parts.push({ x: x + Math.cos(a) * t, y: y + Math.sin(a) * t, z: z - 0.08 + Math.tan(pitch) * t, vx: 0, vy: 0, vz: -0.5, life: 0.15 + Math.random() * 0.2, c: colors[i % colors.length], s: size, g: 4, flake: colors === PARTY_PALETTE });
    }
  }

  /** Local muzzle effects when you fire (predicted, before the server confirms). */
  localFire(w: number): void {
    const me = this.c.me;
    if (!me) return;
    this.kick = 1;
    const z = me.z + EYE;
    if (w !== W_GRENADE) this.pop(me.x + Math.cos(this.c.yaw) * 0.4, me.y + Math.sin(this.c.yaw) * 0.4, z, w === W_POPPER ? 0xffe9a0 : w === W_CONFETTI ? 0xff7ad9 : 0x8fd8ff, 3, 0.08);
    if (w === W_POPPER) sfx.pop();
    else if (w === W_CONFETTI) {
      sfx.confetti();
      for (let i = 0; i < 30; i++) {
        const a = this.c.yaw + (Math.random() - 0.5) * 0.5;
        const s = 3 + Math.random() * 5;
        this.parts.push({ x: me.x + Math.cos(this.c.yaw) * 0.4, y: me.y + Math.sin(this.c.yaw) * 0.4, z: z - 0.1, vx: Math.cos(a) * s, vy: Math.sin(a) * s, vz: Math.random() * 2, life: 0.8, c: PARTY_PALETTE[i % PARTY_PALETTE.length], s: 0.03, g: 3, flake: true });
      }
    } else if (w === W_PISTOL) sfx.squirt();
    else if (w === W_SOAKER) sfx.soak();
    else if (w === W_GRENADE) sfx.throw();
  }

  event(e: GameEvent, s: Snapshot): void {
    const you = this.c.you;
    switch (e.e) {
      case 'shot': {
        if (e.p === you && e.w !== W_GRENADE) {
          if (e.d > 0 && e.w !== W_CONFETTI) this.ray(e.x, e.y, e.z, e.yaw, e.pitch, e.d, e.w === W_SOAKER ? 14 : 8, e.w === W_POPPER ? FOAM : WATER);
          return;
        }
        if (e.w === W_GRENADE) this.throwAt.set(e.p, performance.now() / 1000);
        if (e.p === you) return;
        const at = this.at(e.x, e.y);
        if (e.w !== W_GRENADE) this.pop(e.x + Math.cos(e.yaw) * 0.4, e.y + Math.sin(e.yaw) * 0.4, e.z, e.w === W_CONFETTI ? 0xff7ad9 : e.w === W_POPPER ? 0xffe9a0 : 0x8fd8ff, 2.5, 0.08);
        if (e.w === W_POPPER) {
          sfx.pop(at);
          if (e.d > 0) this.ray(e.x, e.y, e.z, e.yaw, e.pitch, e.d, 6, FOAM);
        } else if (e.w === W_CONFETTI) {
          sfx.confetti(at);
          this.ray(e.x, e.y, e.z, e.yaw, e.pitch, Math.max(2, e.d), 24, PARTY_PALETTE, 0.2, 0.035);
        } else if (e.w === W_PISTOL) {
          sfx.squirt(at);
          this.ray(e.x, e.y, e.z, e.yaw, e.pitch, Math.max(1, e.d), 8, WATER);
        } else if (e.w === W_SOAKER) {
          sfx.soak(at);
          this.ray(e.x, e.y, e.z, e.yaw, e.pitch, Math.max(1, e.d), 14, WATER, 0.04, 0.04);
        } else if (e.w === W_GRENADE) sfx.throw(at);
        return;
      }
      case 'hit':
        if (e.a === you) {
          this.hitMarker = 1;
          sfx.hit();
        }
        if (e.v === you) {
          this.damageFlash = 1;
          sfx.ouch();
        }
        return;
      case 'kill': {
        const w = WEAPONS[e.w];
        const verb = w ? w.verb : 'soaked';
        const text = e.a && e.a !== e.v ? `${this.name(e.a)} ${verb} ${this.name(e.v)}` : `${this.name(e.v)} soaked themselves`;
        this.pushFeed(text, e.a === you || e.v === you);
        const v = this.c.latest?.ps.find((r) => r[0] === e.v);
        if (v) {
          sfx.soaked(this.at(v[1] / 100, v[2] / 100));
          this.burstParts(v[1] / 100, v[2] / 100, 0.4, 30, e.w === W_CONFETTI ? PARTY_PALETTE : WATER, 2.5);
        }
        if (e.v === you) this.banner('SOAKED!', e.a && e.a !== you ? `by ${this.name(e.a)}` : undefined, 'bad');
        if (e.a === you && e.v !== you) this.banner(`You ${verb} ${this.name(e.v)}`, undefined, 'good', 1600);
        return;
      }
      case 'burst': {
        const x = e.x / 100;
        const y = e.y / 100;
        sfx.burst(this.at(x, y));
        this.pop(x, y, 0.4, 0xffc040, 6, 0.4);
        this.burstParts(x, y, Math.max(0.1, e.z / 100), 60, FOAM, 3.2, 5, 0.04);
        const me = this.c.me;
        if (me && Math.hypot(me.x - x, me.y - y) < 2.4) this.splash = 1;
        return;
      }
      case 'wasted':
        if (e.p === you) this.banner('WASTED!', 'Find some water to sober up', 'bad');
        return;
      case 'pickup': {
        const mine = e.p === you;
        const at = mine ? { vol: 1, pan: 0 } : this.at(e.x / 100, e.y / 100);
        if (e.k === 'cash') sfx.cash(at);
        else if (e.k === 'pizza') sfx.munch(at);
        else if (e.k in DRINKS) sfx.gulp(at);
        else sfx.pickup(at);
        if (mine) {
          if (e.k in DRINKS) this.banner(DRINKS[e.k as Drink].name, DRINKS[e.k as Drink].blurb, 'good', 1800);
          else if (e.k === 'cash') this.banner('+$20 party cash', 'Tip the showroom performers (E)', 'good', 1600);
          else if (/^w\d$/.test(e.k)) this.banner(WEAPONS[Number(e.k[1])].name, `Slot ${Number(e.k[1]) + 1}`, 'good', 1600);
        }
        return;
      }
      case 'tip': {
        const f = this.c.map.performers[e.i];
        if (!f) return;
        const def = PERFORMERS[f.kind];
        const at = this.at(f.x, f.y);
        sfx.cash(at);
        sfx.dance(at, e.lvl);
        const tipper = s.ps.find((r) => r[0] === e.p);
        if (tipper) {
          const tx = tipper[1] / 100;
          const ty = tipper[2] / 100;
          for (let i = 0; i < 6; i++) {
            const d = Math.hypot(f.x - tx, f.y - ty) || 1;
            this.parts.push({ x: tx, y: ty, z: 0.6, vx: ((f.x - tx) / d) * (2 + i * 0.3), vy: ((f.y - ty) / d) * (2 + i * 0.3), vz: 2 + Math.random(), life: 0.8, c: CASHC[i % 3], s: 0.06, g: 5 });
          }
        }
        if (e.lvl >= 3) {
          this.burstParts(f.x, f.y, 1, 50, PARTY_PALETTE, 2, 2);
          this.pop(f.x, f.y, 1.2, 0xfff0c0, 5, 1.5);
        }
        if (at.vol > 0.3 || e.p === you) say(def.lines[e.line % def.lines.length], f.kind);
        this.pushFeed(`${this.name(e.p)} tipped ${def.name} $5`, e.p === you);
        if (e.p === you) this.banner(def.lines[e.line % def.lines.length], e.lvl >= 3 ? 'Encore! Crowd Hype: +5% speed' : 'Crowd Hype: +5% speed', 'good', 2000);
        return;
      }
      case 'powerup': {
        const def = POWERUPS[e.k];
        if (e.k === 'lastcall') sfx.bell();
        else sfx.powerup();
        const coop = this.c.cfg.mode === 'survival';
        if (coop || e.p === you) this.banner(def.name.toUpperCase(), coop ? `${this.name(e.p)} grabbed it: ${def.blurb}` : def.blurb, 'good', 3000);
        if (e.k === 'speech') this.banner('"Ladies and gents, raise a glass..."', "The Best Man's Speech: the Bachelor is invulnerable", 'info', 3000);
        return;
      }
      case 'spawn':
        if (e.p === you) sfx.spawn();
        return;
      case 'flash': {
        const x = e.x / 100;
        const y = e.y / 100;
        sfx.flash(this.at(x, y));
        this.pop(x, y, 0.7, 0xffffff, 7, 0.12);
        this.burstParts(x, y, 0.6, 12, [hex('#ffffff'), hex('#fff6c8')], 1.5, 0, 0.05);
        return;
      }
      case 'mobdown': {
        const x = e.x / 100;
        const y = e.y / 100;
        sfx.poof(this.at(x, y));
        this.pop(x, y, 0.5, 0xff7ad9, 3, 0.25);
        this.burstParts(x, y, 0.4, 28, Math.random() < 0.5 ? PARTY_PALETTE : WATER, 2.2);
        if (e.a) this.pushFeed(`${this.name(e.a)} sent ${MOBS[e.m].name} home${MOBS[e.m].boss ? '!' : ''}`, e.a === you);
        if (MOBS[e.m].boss) this.banner(`${MOBS[e.m].name} gave up!`, 'Boss down', 'good', 3000);
        return;
      }
      case 'mobhit':
        if (e.a === you) {
          this.hitMarker = 1;
          sfx.mobhit();
        }
        return;
      case 'bach':
        if (performance.now() - this.lastBachSound > 900) {
          this.lastBachSound = performance.now();
          sfx.bachHit();
        }
        return;
      case 'wave':
        if (e.boss) {
          sfx.boss();
          this.banner(`WAVE ${e.n}: BOSS!`, `${MOBS[e.boss].name} is here`, 'bad', 3500);
        } else {
          sfx.wave();
          this.banner(`WAVE ${e.n}`, 'Protect the Bachelor!', 'info', 2500);
        }
        return;
      case 'cleared':
        sfx.cleared();
        this.bachCheer = 3;
        this.banner(`WAVE ${e.n} CLEARED!`, 'Shop is open: press B (or tap Shop)', 'good', 3500);
        return;
      case 'over':
        sfx.over();
        this.banner('The Bachelor got dragged home early!', `You reached wave ${e.wave}`, 'bad', 6000);
        return;
      case 'down':
        this.pushFeed(`${this.name(e.p)} is down!`, e.p === you);
        if (e.p === you) this.banner("YOU'RE DOWN!", 'Hang on: a buddy can revive you (hold E near you)', 'bad', 3500);
        return;
      case 'revive':
        sfx.revive();
        this.pushFeed(e.by ? `${this.name(e.by)} revived ${this.name(e.p)}` : `${this.name(e.p)} is back up`, e.p === you || e.by === you);
        return;
      case 'buy':
        if (e.p === you) sfx.buy();
        return;
      case 'wave-fx': {
        const x = e.x / 100;
        const y = e.y / 100;
        const tx = e.tx / 100;
        const ty = e.ty / 100;
        sfx.djwave(this.at(x, y));
        for (let i = 0; i < 10; i++) {
          const t = i / 10;
          this.parts.push({ x: x + (tx - x) * t, y: y + (ty - y) * t, z: 0.5 + Math.sin(i) * 0.1, vx: 0, vy: 0, vz: 0, life: 0.25, c: i % 2 ? hex('#b35ae8') : hex('#3ff0ff'), s: 0.06, g: 0 });
        }
        return;
      }
    }
  }

  update(dt: number): void {
    for (const p of this.parts) {
      p.vz -= p.g * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.z < 0.01) {
        p.z = 0.01;
        p.vx *= 0.6;
        p.vy *= 0.6;
        p.vz = 0;
      }
      p.life -= dt;
    }
    this.parts = this.parts.filter((p) => p.life > 0);
    if (this.parts.length > 900) this.parts.splice(0, this.parts.length - 900);
    this.hitMarker = Math.max(0, this.hitMarker - dt * 4);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 3);
    this.splash = Math.max(0, this.splash - dt * 0.8);
    this.kick = Math.max(0, this.kick - dt * 6);
    this.bachCheer = Math.max(0, this.bachCheer - dt);
    for (const p of this.pops) p.life -= dt;
    this.pops = this.pops.filter((p) => p.life > 0);
    const now = performance.now();
    if (this.feed.length && now - this.feed[0].at > 6000) this.feed = this.feed.slice(1);
    if (this.banners.length && now - this.banners[0].at > this.banners[0].ms) this.banners = this.banners.slice(1);
  }
}
