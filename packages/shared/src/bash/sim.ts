// Bachelor Bash: the authoritative simulation. Runs on the server (public games) and in the browser
// (offline practice loopback). Pure TypeScript, no DOM or Node APIs.
import {
  BODY_H,
  BOSSES,
  BTN_DASH,
  BTN_FIRE,
  BTN_JUMP,
  BTN_USE,
  BUZZ,
  type BuzzTier,
  CASH_STACK,
  type Cmd,
  DEFAULT_RESPAWN,
  DIFFICULTY,
  type Drink,
  DRINK_FX,
  DRINK_LIST,
  DRINKS,
  DROP_LIFE,
  EYE,
  FX_KEYS,
  type FxKey,
  type GameEvent,
  GRAVITY,
  GRENADE,
  HIT_R,
  JUMP_V,
  type MatchConfig,
  MAX_HP,
  MOB_ATTACK,
  MOB_FROZEN,
  MOB_HIT,
  MOB_KINDS,
  MOB_WASTED,
  type MobKind,
  MOBS,
  PERFORMERS,
  PF_ARMOR,
  PF_BOMB,
  PF_DANCE,
  PF_DEAD,
  PF_DOWNED,
  PF_FIRING,
  PF_HAPPY,
  PF_HIT,
  PF_HYPE,
  PF_PROTECT,
  PF_WASTED,
  PICKUP_RESPAWN,
  type PickupKind,
  PITCH_MAX,
  PLAYER_R,
  type PlayerState,
  type PowerUp,
  POWERUP_LIST,
  POWERUPS,
  PVP_POWERUP_SECS,
  PVP_POWERUPS,
  RESPAWN_S,
  type ScoreRow,
  type ShopItem,
  SHOP,
  SPAWN_PROTECT_S,
  START_CASH,
  SURVIVAL,
  type SurvivalInfo,
  TEAM_NAMES,
  TIP,
  TIP_RANGE,
  W_CASH,
  W_GRENADE,
  W_PISTOL,
  W_POPPER,
  W_SOAKER,
  WALK,
  WEAPON_COUNT,
  WEAPONS,
} from './defs.ts';
import { F_WATER, floorAt, type GameMap, flowDir, isWall, lineOfSight, slide, wallDist } from './map.ts';
import { getMap } from './maps.ts';

// ---------------------------------------------------------------- helpers

export function rng(seed: number): () => number {
  let a = seed >>> 0 || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const r2 = (v: number) => Math.round(v * 100);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function emptyFx(): Record<FxKey, number> {
  const fx = {} as Record<FxKey, number>;
  for (const k of FX_KEYS) fx[k] = 0;
  return fx;
}

export function newPlayerState(id: number): PlayerState {
  return {
    id,
    x: 1.5,
    y: 1.5,
    z: 0,
    vz: 0,
    yaw: 0,
    pitch: 0,
    hp: MAX_HP,
    st: 'dead',
    respawn: 0,
    weapon: W_POPPER,
    ammo: WEAPONS.map((w) => Math.max(0, w.startAmmo)),
    owned: (1 << W_POPPER) | (1 << W_PISTOL) | (1 << W_CASH),
    cd: 0,
    buzz: 0,
    fx: emptyFx(),
    dashT: 0,
    dashCd: 0,
    wob: 0,
    jumpHeld: false,
    cash: START_CASH,
    revive: 0,
  };
}

// ---------------------------------------------------------------- buzz and drinks (pure rules)

export function buzzTier(p: Pick<PlayerState, 'buzz' | 'fx'>): BuzzTier {
  if (p.fx.wasted > 0) return 'wasted';
  if (p.buzz >= BUZZ.tipsyHi) return 'buzzed';
  if (p.buzz >= BUZZ.tipsyLo) return 'tipsy';
  return 'sober';
}

/** Makes a player wasted (screen sway, drifting aim, stumbling, briefly reversed strafe). */
export function makeWasted(p: PlayerState, secs: number, reversed: number): void {
  p.fx.wasted = Math.max(p.fx.wasted, secs);
  p.fx.rev = Math.max(p.fx.rev, reversed);
}

/** Adds buzz; maxing it out gets you wasted. Returns true if this drink got you wasted. */
export function addBuzz(p: PlayerState, amount: number): boolean {
  p.buzz = clamp(p.buzz + amount, 0, BUZZ.max);
  if (p.buzz >= BUZZ.max) {
    makeWasted(p, BUZZ.wastedSecs, BUZZ.wastedReversed);
    p.buzz = BUZZ.after;
    return true;
  }
  return false;
}

/** Applies a drink's effect. Returns false if it would be wasted (pizza at full health). */
export function applyDrink(p: PlayerState, d: Drink): boolean {
  switch (d) {
    case 'beer':
      p.fx.regen = DRINK_FX.beer;
      break;
    case 'bomb':
      p.fx.bomb = DRINK_FX.bomb;
      p.fx.crash = 0;
      break;
    case 'whiskey':
      p.fx.armor = DRINK_FX.whiskey;
      break;
    case 'tequila':
      p.fx.tequila = DRINK_FX.tequila;
      break;
    case 'water':
      p.fx.wasted = 0;
      p.fx.rev = 0;
      break;
    case 'pizza':
      if (p.hp >= MAX_HP) return false;
      p.hp = Math.min(MAX_HP, p.hp + DRINK_FX.pizza);
      break;
  }
  addBuzz(p, DRINKS[d].buzz);
  return true;
}

/** Ticks a player's effect timers by dt seconds (server only). */
export function tickEffects(p: PlayerState, dt: number): void {
  const bombWas = p.fx.bomb;
  for (const k of FX_KEYS) if (p.fx[k] > 0) p.fx[k] = Math.max(0, p.fx[k] - dt);
  if (bombWas > 0 && p.fx.bomb === 0) p.fx.crash = DRINK_FX.crash;
  if (p.st === 'alive' && p.fx.regen > 0) p.hp = Math.min(MAX_HP, p.hp + DRINK_FX.beerRegen * dt);
  p.buzz = Math.max(0, p.buzz - BUZZ.drain * dt);
}

export function speedMult(m: GameMap, p: PlayerState): number {
  let s = 1;
  if (p.fx.bomb > 0) s *= 1.5;
  else if (p.fx.crash > 0) s *= 0.7;
  if (p.fx.hype > 0) s *= 1.05;
  const tier = buzzTier(p);
  if (tier === 'tipsy') s *= BUZZ.speed;
  if (tier === 'wasted') s *= 0.85;
  if (floorAt(m, p.x, p.y) === F_WATER && p.z <= 0.01) s *= 0.65;
  return s;
}

export function fireCooldown(p: PlayerState, w: number): number {
  return WEAPONS[w].cooldown * (p.fx.bomb > 0 ? 0.5 : 1);
}

/**
 * Moves a player by one input command. Shared by the server and the client's prediction, so it must
 * only read state that's in PlayerState.
 */
export function movePlayer(m: GameMap, p: PlayerState, c: Cmd, dt: number): void {
  p.yaw = c.yaw;
  p.pitch = clamp(c.pitch, -PITCH_MAX, PITCH_MAX);
  if (p.st !== 'alive') return;
  p.wob += dt;
  p.dashCd = Math.max(0, p.dashCd - dt);
  let mx = clamp(c.mx, -1, 1);
  let my = clamp(c.my, -1, 1);
  const len = Math.hypot(mx, my);
  if (len > 1) {
    mx /= len;
    my /= len;
  }
  if (p.fx.dance > 0) mx = my = 0;
  if (p.fx.rev > 0) mx = -mx;
  const cos = Math.cos(p.yaw);
  const sin = Math.sin(p.yaw);
  const speed = WALK * speedMult(m, p);
  let vx = (cos * my - sin * mx) * speed;
  let vy = (sin * my + cos * mx) * speed;
  if (p.fx.wasted > 0 && (mx || my)) {
    // Stumbling: a lurching sideways sway.
    const s = Math.sin(p.wob * 2.6) * 0.45 * speed;
    vx += -sin * s;
    vy += cos * s;
  }
  if (c.b & BTN_DASH && p.fx.tequila > 0 && p.dashCd <= 0 && p.fx.dance <= 0) {
    p.dashT = 0.18;
    p.dashCd = 1.1;
  }
  if (p.dashT > 0) {
    p.dashT = Math.max(0, p.dashT - dt);
    const il = Math.hypot(vx, vy);
    const dx = il > 0.01 ? vx / il : cos;
    const dy = il > 0.01 ? vy / il : sin;
    vx = dx * 10;
    vy = dy * 10;
  }
  const n = slide(m, p.x, p.y, vx * dt, vy * dt, PLAYER_R);
  p.x = n.x;
  p.y = n.y;
  const jump = (c.b & BTN_JUMP) !== 0;
  if (jump && !p.jumpHeld && p.z <= 0 && p.fx.dance <= 0) p.vz = JUMP_V * (p.fx.tequila > 0 ? 1.6 : 1);
  p.jumpHeld = jump;
  if (p.z > 0 || p.vz > 0) {
    p.vz -= GRAVITY * dt;
    p.z += p.vz * dt;
    if (p.z <= 0) {
      p.z = 0;
      p.vz = 0;
    }
  }
}

/** Gravity alone, for a player whose client has stopped sending input (a backgrounded tab mid-jump). */
export function fallPlayer(p: PlayerState, dt: number): void {
  if (p.z <= 0 && p.vz <= 0) return;
  p.vz -= GRAVITY * dt;
  p.z += p.vz * dt;
  if (p.z <= 0) {
    p.z = 0;
    p.vz = 0;
  }
}

// ---------------------------------------------------------------- world entities

export interface Player extends PlayerState {
  name: string;
  team: number;
  bot: boolean;
  frags: number;
  deaths: number;
  kills: number;
  lastSeq: number;
  useHeld: boolean;
  firingT: number;
}

export interface Mob {
  id: number;
  kind: MobKind;
  x: number;
  y: number;
  yaw: number;
  hp: number;
  maxHp: number;
  speed: number;
  frozen: number;
  wasted: number;
  hitT: number;
  atk: number;
  special: number;
  attacking: boolean;
}

export interface Proj {
  id: number;
  kind: 0 | 1 | 2;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  owner: number;
  t: number;
  life: number;
}

export interface Pickup {
  kind: PickupKind;
  x: number;
  y: number;
  up: boolean;
  t: number;
  pu: PowerUp | null;
}

export interface Drop {
  id: number;
  kind: PowerUp;
  x: number;
  y: number;
  life: number;
}

export interface Performer {
  x: number;
  y: number;
  yaw: number;
  lvl: number;
  t: number;
  recent: number;
}

export interface Gadget {
  /** 0: DJ booth, 1: disco ball. */
  type: 0 | 1;
  x: number;
  y: number;
  life: number;
  cd: number;
}

interface SurvivalState {
  wave: number;
  phase: 'break' | 'wave' | 'over';
  t: number;
  meter: number;
  queue: MobKind[];
  spawnT: number;
  bachInvuln: number;
  bachHit: number;
  team: Partial<Record<PowerUp, number>>;
}

interface HistoryEntry {
  time: number;
  pos: Map<number, [number, number, number]>;
}

export interface HitTarget {
  kind: 'player' | 'mob';
  ref: Player | Mob;
  x: number;
  y: number;
  z: number;
  r: number;
  h: number;
}

// ---------------------------------------------------------------- the world

export class World {
  readonly map: GameMap;
  readonly rand: () => number;
  tick = 0;
  time = 0;
  players = new Map<number, Player>();
  mobs: Mob[] = [];
  projs: Proj[] = [];
  pickups: Pickup[];
  drops: Drop[] = [];
  performers: Performer[];
  gadgets: Gadget[] = [];
  events: GameEvent[] = [];
  teamFrags: [number, number] = [0, 0];
  elapsed = 0;
  over = false;
  winner = '';
  surv: SurvivalState | null = null;
  private nextId = 1;
  private history: HistoryEntry[] = [];

  readonly cfg: MatchConfig;

  constructor(cfg: MatchConfig, seed: number) {
    this.cfg = cfg;
    this.map = getMap(cfg.map);
    this.rand = rng(seed);
    this.pickups = this.map.pickups.map((p) => ({
      kind: p.kind,
      x: p.x,
      y: p.y,
      up: p.kind !== 'pu' || (cfg.powerups && cfg.mode !== 'survival'),
      t: 0,
      pu: null,
    }));
    for (const p of this.pickups) if (p.kind === 'pu' && p.up) p.pu = this.pick(PVP_POWERUPS);
    const showroom = cfg.performers;
    this.performers = showroom ? this.map.performers.map((p) => ({ x: p.x, y: p.y, yaw: Math.PI / 2, lvl: 0, t: 0, recent: 0 })) : [];
    if (cfg.mode === 'survival') {
      this.surv = { wave: 0, phase: 'break', t: SURVIVAL.firstBreak, meter: SURVIVAL.meter, queue: [], spawnT: 0, bachInvuln: 0, bachHit: 0, team: {} };
    }
  }

  private pick<T>(list: T[]): T {
    return list[Math.floor(this.rand() * list.length) % list.length];
  }

  get pvp(): boolean {
    return this.cfg.mode !== 'survival';
  }

  get humans(): number {
    let n = 0;
    for (const p of this.players.values()) if (!p.bot) n++;
    return n;
  }

  // ------------------------------------------------ players

  addPlayer(name: string, opts: { bot?: boolean; team?: number } = {}): Player {
    const id = this.nextId++;
    const p: Player = {
      ...newPlayerState(id),
      name,
      team: 0,
      bot: !!opts.bot,
      frags: 0,
      deaths: 0,
      kills: 0,
      lastSeq: 0,
      useHeld: false,
      firingT: 0,
    };
    if (this.cfg.mode === 'teams') {
      const counts = [0, 0];
      for (const o of this.players.values()) counts[o.team]++;
      p.team = opts.team === 0 || opts.team === 1 ? opts.team : counts[0] <= counts[1] ? 0 : 1;
    }
    this.players.set(id, p);
    this.spawn(p);
    return p;
  }

  removePlayer(id: number): void {
    this.players.delete(id);
    for (const pr of this.projs) if (pr.owner === id) pr.owner = 0;
  }

  spawn(p: Player): void {
    const sp = this.map.spawns;
    const list = this.cfg.mode === 'teams' ? sp[p.team] : [...sp[0], ...sp[1]];
    let best = list[0];
    let bestScore = -1;
    for (const s of list) {
      let near = 1e9;
      for (const o of this.players.values()) {
        if (o === p || o.st !== 'alive' || (this.cfg.mode === 'teams' && o.team === p.team)) continue;
        near = Math.min(near, Math.hypot(o.x - s.x, o.y - s.y));
      }
      const score = near + this.rand() * 3;
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }
    const keepCash = p.cash;
    Object.assign(p, newPlayerState(p.id), { cash: keepCash });
    p.x = best.x;
    p.y = best.y;
    p.st = 'alive';
    p.fx.protect = SPAWN_PROTECT_S;
    const target = this.map.bachelor ?? { x: this.map.w / 2, y: this.map.h / 2 };
    p.yaw = Math.atan2(target.y - p.y, target.x - p.x);
    this.events.push({ e: 'spawn', p: p.id });
  }

  // ------------------------------------------------ commands

  applyCmd(p: Player, c: Cmd): void {
    p.lastSeq = c.s;
    movePlayer(this.map, p, c, 1 / 60);
    p.cd = Math.max(0, p.cd - 1 / 60);
    p.firingT = Math.max(0, p.firingT - 1 / 60);
    if (p.st !== 'alive') {
      p.useHeld = false;
      return;
    }
    const w = c.w | 0;
    if (w >= 0 && w < WEAPON_COUNT && w !== p.weapon && p.owned & (1 << w)) {
      p.weapon = w;
      p.cd = Math.max(p.cd, 0.2);
    }
    if (c.b & BTN_FIRE && p.cd <= 0 && p.fx.dance <= 0) this.fire(p, c);
    const use = (c.b & BTN_USE) !== 0;
    if (use) this.use(p, !p.useHeld, 1 / 60);
    else p.revive = 0;
    p.useHeld = use;
  }

  private use(p: Player, pressed: boolean, dt: number): void {
    if (this.surv) {
      let target: Player | null = null;
      for (const o of this.players.values()) if (o !== p && o.st === 'downed' && Math.hypot(o.x - p.x, o.y - p.y) < 1.3) target = o;
      if (target) {
        p.revive += dt;
        if (p.revive >= SURVIVAL.reviveSecs) {
          this.revive(target, p.id);
          p.revive = 0;
        }
        return;
      }
    }
    p.revive = 0;
    if (pressed) this.tip(p);
  }

  private revive(p: Player, by: number): void {
    p.st = 'alive';
    p.hp = SURVIVAL.reviveHp;
    p.fx.protect = SPAWN_PROTECT_S;
    this.events.push({ e: 'revive', p: p.id, by });
  }

  /** Tosses $5 to the nearest performer in reach. Returns true if it tipped. */
  tip(p: Player): boolean {
    if (p.cash < TIP) return false;
    let best = -1;
    let bestD = TIP_RANGE;
    this.performers.forEach((f, i) => {
      const d = Math.hypot(f.x - p.x, f.y - p.y);
      if (d < bestD && lineOfSight(this.map, p.x, p.y, f.x, f.y)) {
        bestD = d;
        best = i;
      }
    });
    if (best < 0) return false;
    const f = this.performers[best];
    p.cash -= TIP;
    f.recent += TIP;
    const lvl = f.recent >= 25 ? 3 : f.recent >= 10 ? 2 : 1;
    f.lvl = Math.max(f.lvl, lvl);
    f.t = 2.5 + f.lvl * 1.5;
    f.yaw = Math.atan2(p.y - f.y, p.x - f.x);
    p.fx.hype = DRINK_FX.hype;
    const kind = this.map.performers[best].kind;
    this.events.push({ e: 'tip', p: p.id, i: best, lvl: f.lvl, line: Math.floor(this.rand() * PERFORMERS[kind].lines.length) });
    const d = Math.hypot(f.x - p.x, f.y - p.y) || 1;
    this.projs.push({ id: this.nextId++, kind: 1, x: p.x, y: p.y, z: EYE + p.z - 0.1, vx: ((f.x - p.x) / d) * d * 1.4, vy: ((f.y - p.y) / d) * d * 1.4, vz: 2.2, owner: p.id, t: 0, life: 0.7 });
    return true;
  }

  // ------------------------------------------------ weapons

  private fire(p: Player, c: Cmd): void {
    const w = p.weapon;
    const def = WEAPONS[w];
    if (w === W_CASH) {
      if (this.tip(p)) p.cd = fireCooldown(p, w);
      return;
    }
    if (def.maxAmmo >= 0) {
      if (p.ammo[w] <= 0) {
        // Out of ammo: fall back to the popper.
        p.weapon = W_POPPER;
        return;
      }
      p.ammo[w]--;
    }
    p.cd = fireCooldown(p, w);
    p.firingT = 0.15;
    const eyeZ = p.z + EYE;
    if (w === W_GRENADE) {
      const cp = Math.cos(p.pitch);
      this.projs.push({
        id: this.nextId++,
        kind: 0,
        x: p.x + Math.cos(p.yaw) * 0.3,
        y: p.y + Math.sin(p.yaw) * 0.3,
        z: eyeZ - 0.1,
        vx: Math.cos(p.yaw) * GRENADE.speed * cp,
        vy: Math.sin(p.yaw) * GRENADE.speed * cp,
        vz: GRENADE.up + Math.sin(p.pitch) * GRENADE.speed,
        owner: p.id,
        t: 0,
        life: GRENADE.fuse,
      });
      this.events.push({ e: 'shot', p: p.id, w, x: r3(p.x), y: r3(p.y), z: r3(eyeZ), yaw: r3(p.yaw), pitch: r3(p.pitch), d: 0 });
      return;
    }
    const targets = this.targetsFor(p, c.v);
    const extra = p.fx.wasted > 0 ? 0.05 : 0;
    let firstD = -1;
    for (let i = 0; i < def.pellets; i++) {
      const yaw = p.yaw + (this.rand() - 0.5) * 2 * (def.spread + extra);
      const pitch = p.pitch + (this.rand() - 0.5) * 2 * (def.spread + extra) * 0.6;
      const hit = this.trace(p.x, p.y, eyeZ, yaw, pitch, def.range, targets);
      if (firstD < 0) firstD = hit.d;
      if (hit.t) {
        let dmg = def.damage;
        if (w === W_SOAKER) {
          // Point-blank hosing knocks people back a little.
          if (hit.t.kind === 'player') {
            const v = hit.t.ref as Player;
            const k = slide(this.map, v.x, v.y, Math.cos(yaw) * 0.05, Math.sin(yaw) * 0.05, PLAYER_R);
            v.x = k.x;
            v.y = k.y;
          }
        }
        if (w === W_POPPER && hit.d > 20) dmg *= 0.8;
        this.damage(hit.t, dmg, p, w);
      }
    }
    this.events.push({ e: 'shot', p: p.id, w, x: r3(p.x), y: r3(p.y), z: r3(eyeZ), yaw: r3(p.yaw), pitch: r3(p.pitch), d: r3(firstD) });
  }

  /** Everything a player's shots can hit, with other players rewound to what the shooter saw. */
  targetsFor(p: Player, viewTime: number): HitTarget[] {
    const out: HitTarget[] = [];
    if (this.pvp) {
      const past = this.rewind(viewTime);
      for (const o of this.players.values()) {
        if (o === p || o.st !== 'alive' || (this.cfg.mode === 'teams' && o.team === p.team)) continue;
        const pos = past.get(o.id) ?? [o.x, o.y, o.z];
        out.push({ kind: 'player', ref: o, x: pos[0], y: pos[1], z: pos[2], r: HIT_R, h: BODY_H });
      }
    }
    for (const m of this.mobs) {
      const d = MOBS[m.kind];
      out.push({ kind: 'mob', ref: m, x: m.x, y: m.y, z: 0, r: d.radius + 0.06, h: d.height });
    }
    return out;
  }

  /** Hitscan: nearest target along a ray before a wall. */
  trace(x: number, y: number, z: number, yaw: number, pitch: number, range: number, targets: HitTarget[]): { d: number; t: HitTarget | null } {
    const ux = Math.cos(yaw);
    const uy = Math.sin(yaw);
    const tp = Math.tan(pitch);
    let best = Math.min(range, wallDist(this.map, x, y, ux, uy, range));
    let hit: HitTarget | null = null;
    for (const t of targets) {
      const ox = t.x - x;
      const oy = t.y - y;
      const along = ox * ux + oy * uy;
      if (along <= 0 || along - t.r > best) continue;
      const perp2 = ox * ox + oy * oy - along * along;
      if (perp2 > t.r * t.r) continue;
      const d = along - Math.sqrt(t.r * t.r - perp2);
      if (d > best) continue;
      const hz = z + tp * Math.max(0, d);
      if (hz < t.z - 0.05 || hz > t.z + t.h + 0.05) continue;
      best = Math.max(0, d);
      hit = t;
    }
    return { d: best, t: hit };
  }

  damage(t: HitTarget, amount: number, a: Player | null, w: number): void {
    if (t.kind === 'player') this.hurtPlayer(t.ref as Player, amount, a, w);
    else this.hurtMob(t.ref as Mob, amount, a);
  }

  hurtPlayer(v: Player, amount: number, a: Player | null, w: number): void {
    if (v.st !== 'alive' || v.fx.protect > 0) return;
    if (a && a !== v) {
      if (!this.pvp) return;
      if (this.cfg.mode === 'teams' && a.team === v.team) return;
      if (a.fx.happy > 0) amount = MAX_HP * 10;
      else if (buzzTier(a) === 'tipsy') amount *= BUZZ.damage;
    }
    if (v.fx.armor > 0) amount *= 0.5;
    v.hp -= amount;
    v.fx.hit = 0.25;
    if (a) this.events.push({ e: 'hit', a: a.id, v: v.id, dmg: Math.round(amount), w });
    if (v.hp > 0) return;
    v.hp = 0;
    if (this.surv) {
      v.st = 'downed';
      v.deaths++;
      this.events.push({ e: 'down', p: v.id });
      return;
    }
    v.st = 'dead';
    v.respawn = RESPAWN_S;
    v.deaths++;
    if (a && a !== v) {
      a.frags++;
      if (this.cfg.mode === 'teams') this.teamFrags[a.team]++;
    } else if (a === v) {
      v.frags--;
      if (this.cfg.mode === 'teams') this.teamFrags[v.team]--;
    }
    this.events.push({ e: 'kill', a: a?.id ?? 0, v: v.id, w });
  }

  // ------------------------------------------------ mobs

  hurtMob(m: Mob, amount: number, a: Player | null): void {
    if (m.hp <= 0) return;
    if (a?.fx.happy) amount = 1e6;
    m.hp -= amount;
    m.hitT = 0.2;
    if (a) this.events.push({ e: 'mobhit', a: a.id });
    if (m.hp > 0) return;
    this.mobs = this.mobs.filter((x) => x !== m);
    const def = MOBS[m.kind];
    if (a) {
      a.kills++;
      a.frags++;
      a.cash += def.cash * (a.fx.double > 0 ? 2 : 1);
    }
    this.events.push({ e: 'mobdown', m: m.kind, a: a?.id ?? 0, x: r2(m.x), y: r2(m.y) });
    const wave = this.surv?.wave ?? 1;
    const chance = def.boss ? 1 : Math.min(0.15, 0.03 + 0.005 * wave);
    if (this.rand() < chance) this.dropPowerUp(m.x, m.y);
  }

  private dropPowerUp(x: number, y: number): void {
    const s = this.surv;
    const options = POWERUP_LIST.filter((k) => !(s?.team[k] ?? 0) && !this.drops.some((d) => d.kind === k) && !(k === 'partybus' && ![...this.players.values()].some((p) => p.st === 'downed')));
    if (!options.length) return;
    this.drops.push({ id: this.nextId++, kind: this.pick(options), x, y, life: DROP_LIFE });
  }

  spawnMob(kind: MobKind, x: number, y: number): Mob {
    const def = MOBS[kind];
    const s = this.surv;
    const wave = s?.wave ?? 1;
    const diff = DIFFICULTY[this.cfg.difficulty];
    const players = Math.max(1, this.players.size);
    let hp = def.hp * diff.hp * (1 + 0.1 * (wave - 1));
    if (def.boss) hp *= (1 + 0.5 * Math.floor((wave / 5 - 1) / 3)) * (1 + 0.25 * (players - 1));
    const m: Mob = {
      id: this.nextId++,
      kind,
      x,
      y,
      yaw: 0,
      hp,
      maxHp: hp,
      speed: def.speed * diff.speed * Math.min(1.6, 1 + 0.03 * (wave - 1)),
      frozen: 0,
      wasted: 0,
      hitT: 0,
      atk: 1 + this.rand() * 2,
      special: 3 + this.rand() * 3,
      attacking: false,
    };
    this.mobs.push(m);
    return m;
  }

  /** The mobs for a wave: more of them, tougher, with new kinds over time and a boss every 5 waves. */
  waveMobs(wave: number): MobKind[] {
    const diff = DIFFICULTY[this.cfg.difficulty];
    const scale = Math.min(5, 1 + 0.3 * (Math.max(1, this.players.size) - 1));
    const n = Math.round((3 + wave * 2) * diff.count * scale);
    const kinds = MOB_KINDS.filter((k) => !MOBS[k].boss && MOBS[k].firstWave <= wave);
    const out: MobKind[] = [];
    for (let i = 0; i < n; i++) out.push(this.pick(kinds));
    if (wave % 5 === 0) out.push(BOSSES[(wave / 5 - 1) % BOSSES.length]);
    return out;
  }

  private stepSurvival(dt: number): void {
    const s = this.surv!;
    const bach = this.map.bachelor!;
    s.bachInvuln = Math.max(0, s.bachInvuln - dt);
    s.bachHit = Math.max(0, s.bachHit - dt);
    for (const k of Object.keys(s.team) as PowerUp[]) {
      s.team[k] = Math.max(0, (s.team[k] ?? 0) - dt);
      if (!s.team[k]) delete s.team[k];
    }
    if (s.phase === 'over') {
      s.t -= dt;
      if (s.t <= 0) this.over = true;
      return;
    }
    if (s.phase === 'break') {
      s.t -= dt;
      if (s.t <= 0) {
        s.wave++;
        s.phase = 'wave';
        s.queue = this.waveMobs(s.wave);
        s.spawnT = 0.5;
        const boss = s.queue.find((k) => MOBS[k].boss);
        this.events.push({ e: 'wave', n: s.wave, ...(boss ? { boss } : {}) });
      }
    } else {
      s.spawnT -= dt;
      if (s.queue.length && s.spawnT <= 0 && this.mobs.length < SURVIVAL.maxAlive) {
        const kind = s.queue.shift()!;
        const sp = this.pick(this.map.mobSpawns);
        this.spawnMob(kind, sp.x + (this.rand() - 0.5) * 0.3, sp.y + (this.rand() - 0.5) * 0.3);
        s.spawnT = Math.max(0.2, 1.1 - s.wave * 0.05) / Math.sqrt(Math.max(1, this.players.size));
      }
      if (!s.queue.length && !this.mobs.length) {
        this.events.push({ e: 'cleared', n: s.wave });
        for (const p of this.players.values()) {
          if (p.st === 'downed') this.revive(p, 0);
          p.cash += 25 + s.wave * 5;
        }
        s.phase = 'break';
        s.t = SURVIVAL.breakSecs;
      }
    }
    // Mobs.
    const alivePlayers = [...this.players.values()].filter((p) => p.st === 'alive');
    for (const m of this.mobs) {
      const def = MOBS[m.kind];
      m.hitT = Math.max(0, m.hitT - dt);
      m.wasted = Math.max(0, m.wasted - dt);
      m.atk -= dt;
      m.special -= dt;
      m.attacking = false;
      if (m.frozen > 0) {
        m.frozen = Math.max(0, m.frozen - dt);
        continue;
      }
      // Nearest player in reach.
      let target: Player | null = null;
      let td = 2.6;
      for (const p of alivePlayers) {
        const d = Math.hypot(p.x - m.x, p.y - m.y);
        if (d < td && lineOfSight(this.map, m.x, m.y, p.x, p.y)) {
          td = d;
          target = p;
        }
      }
      const bd = Math.hypot(bach.x - m.x, bach.y - m.y);
      let dir: { x: number; y: number };
      if (bd < def.radius + 0.75) {
        dir = { x: 0, y: 0 };
        m.attacking = true;
        m.yaw = Math.atan2(bach.y - m.y, bach.x - m.x);
        if (!s.bachInvuln && s.phase === 'wave') {
          s.meter = Math.max(0, s.meter - def.drain * dt);
          if (s.bachHit <= 0) this.events.push({ e: 'bach', dmg: def.drain });
          s.bachHit = 0.4;
        }
      } else if (target && td < def.radius + PLAYER_R + 0.3) {
        dir = { x: 0, y: 0 };
        m.attacking = true;
        m.yaw = Math.atan2(target.y - m.y, target.x - m.x);
        if (m.atk <= 0) {
          this.hurtPlayer(target, def.melee * 0.5, null, -1);
          m.atk = 0.5;
        }
      } else if (target && !def.boss) {
        dir = { x: (target.x - m.x) / td, y: (target.y - m.y) / td };
      } else {
        dir = flowDir(this.map, m.x, m.y);
      }
      this.mobSpecial(m, alivePlayers, dt);
      // Keep a little space from other mobs.
      for (const o of this.mobs) {
        if (o === m) continue;
        const dx = m.x - o.x;
        const dy = m.y - o.y;
        const d2 = dx * dx + dy * dy;
        const rr = def.radius + MOBS[o.kind].radius;
        if (d2 < rr * rr && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          dir = { x: dir.x + (dx / d) * 0.6, y: dir.y + (dy / d) * 0.6 };
        }
      }
      const speed = m.speed * (m.wasted > 0 ? 0.5 : 1);
      const n = slide(this.map, m.x, m.y, dir.x * speed * dt, dir.y * speed * dt, def.radius * 0.8);
      if (dir.x || dir.y) m.yaw = Math.atan2(dir.y, dir.x);
      m.x = n.x;
      m.y = n.y;
    }
    if (s.meter <= 0 || (this.players.size > 0 && !alivePlayers.length)) {
      s.phase = 'over';
      s.t = SURVIVAL.overSecs;
      this.events.push({ e: 'over', wave: s.wave });
    }
  }

  private mobSpecial(m: Mob, players: Player[], dt: number): void {
    if (m.special > 0) {
      // Auras run every tick.
      if (m.kind === 'singer' || m.kind === 'mother') {
        for (const p of players) if (Math.hypot(p.x - m.x, p.y - m.y) < 2.6) this.hurtPlayer(p, (m.kind === 'mother' ? 6 : 4) * dt, null, -1);
      }
      return;
    }
    if (m.kind === 'paparazzi') {
      // Camera flash: blinds players looking its way.
      m.special = 4 + this.rand() * 2;
      let any = false;
      for (const p of players) {
        const d = Math.hypot(p.x - m.x, p.y - m.y);
        if (d > 7 || !lineOfSight(this.map, m.x, m.y, p.x, p.y)) continue;
        const facing = (Math.cos(p.yaw) * (m.x - p.x) + Math.sin(p.yaw) * (m.y - p.y)) / (d || 1);
        if (facing > 0.4) {
          p.fx.blind = Math.max(p.fx.blind, SURVIVAL.flashSecs);
          any = true;
        }
      }
      if (any || this.rand() < 0.5) this.events.push({ e: 'flash', x: r2(m.x), y: r2(m.y), z: 60 });
    } else if (m.kind === 'planner') {
      m.special = 2.5;
      const p = players.find((q) => Math.hypot(q.x - m.x, q.y - m.y) < 9 && lineOfSight(this.map, m.x, m.y, q.x, q.y));
      if (p) {
        const d = Math.hypot(p.x - m.x, p.y - m.y) || 1;
        this.projs.push({ id: this.nextId++, kind: 2, x: m.x, y: m.y, z: 0.6, vx: ((p.x - m.x) / d) * 6, vy: ((p.y - m.y) / d) * 6, vz: 0, owner: 0, t: 0, life: 2 });
      }
    } else if (m.kind === 'manager') {
      m.special = 8;
      for (let i = 0; i < 2 && this.mobs.length < SURVIVAL.maxAlive; i++) this.spawnMob('bouncer', m.x + (this.rand() - 0.5) * 0.6, m.y + (this.rand() - 0.5) * 0.6);
    } else m.special = 1;
  }

  // ------------------------------------------------ power-ups

  grantPowerUp(p: Player, k: PowerUp, x: number, y: number): void {
    this.events.push({ e: 'powerup', p: p.id, k });
    const all = [...this.players.values()];
    if (!this.surv) {
      const secs = PVP_POWERUP_SECS[k] ?? 10;
      if (k === 'happy') p.fx.happy = secs;
      else if (k === 'double') p.fx.double = secs;
      else if (k === 'disco') {
        this.gadgets.push({ type: 1, x, y, life: 4, cd: 0 });
        for (const o of all) {
          if (o === p || o.st !== 'alive' || (this.cfg.mode === 'teams' && o.team === p.team)) continue;
          if (Math.hypot(o.x - x, o.y - y) < 7 && lineOfSight(this.map, x, y, o.x, o.y)) o.fx.dance = secs;
        }
      }
      return;
    }
    const s = this.surv;
    const secs = POWERUPS[k].secs;
    if (secs) s.team[k] = secs;
    switch (k) {
      case 'lastcall':
        for (const m of this.mobs) this.events.push({ e: 'mobdown', m: m.kind, a: 0, x: r2(m.x), y: r2(m.y) });
        this.mobs = [];
        break;
      case 'keg':
        for (const o of all) for (let w = 0; w < WEAPON_COUNT; w++) if (o.owned & (1 << w) && WEAPONS[w].maxAmmo > 0) o.ammo[w] = WEAPONS[w].maxAmmo;
        break;
      case 'double':
        for (const o of all) o.fx.double = secs;
        break;
      case 'happy':
        for (const o of all) o.fx.happy = secs;
        break;
      case 'disco':
        this.gadgets.push({ type: 1, x, y, life: secs, cd: 0 });
        for (const m of this.mobs) if (Math.hypot(m.x - x, m.y - y) < 8) m.frozen = secs;
        break;
      case 'speech':
        s.bachInvuln = secs;
        break;
      case 'freeround':
        for (const o of all) if (o.st === 'alive') applyDrink(o, this.pick(DRINK_LIST.filter((d) => d !== 'water' && d !== 'pizza')));
        break;
      case 'djbooth':
        this.gadgets.push({ type: 0, x, y, life: secs, cd: 0 });
        break;
      case 'partybus':
        for (const o of all) if (o.st === 'downed') this.revive(o, p.id);
        break;
    }
  }

  // ------------------------------------------------ shop (survival breaks)

  buy(p: Player, item: ShopItem): boolean {
    const s = this.surv;
    const entry = SHOP.find((x) => x.id === item);
    if (!s || s.phase !== 'break' || !entry || p.cash < entry.price || p.st === 'dead') return false;
    switch (item) {
      case 'heal':
        if (s.meter >= SURVIVAL.meter) return false;
        s.meter = Math.min(SURVIVAL.meter, s.meter + 25);
        break;
      case 'ammo':
        for (let w = 0; w < WEAPON_COUNT; w++) if (p.owned & (1 << w) && WEAPONS[w].maxAmmo > 0) p.ammo[w] = WEAPONS[w].maxAmmo;
        break;
      case 'w1':
      case 'w2':
      case 'w4': {
        const w = Number(item[1]);
        if (p.owned & (1 << w) && p.ammo[w] >= WEAPONS[w].maxAmmo) return false;
        p.owned |= 1 << w;
        p.ammo[w] = WEAPONS[w].maxAmmo;
        p.weapon = w;
        break;
      }
      default:
        if (!applyDrink(p, item)) return false;
    }
    p.cash -= entry.price;
    this.events.push({ e: 'buy', p: p.id, item });
    return true;
  }

  // ------------------------------------------------ tick

  /** Advances everything but player input by dt (one server tick). */
  step(dt: number): void {
    this.tick++;
    this.time += dt;
    for (const p of this.players.values()) {
      tickEffects(p, dt);
      if (p.st === 'dead') {
        p.respawn -= dt;
        if (p.respawn <= 0) this.spawn(p);
      }
    }
    this.stepProjectiles(dt);
    this.stepPickups(dt);
    for (const f of this.performers) {
      f.t = Math.max(0, f.t - dt);
      if (!f.t) f.lvl = 0;
      f.recent = Math.max(0, f.recent - 2 * dt);
    }
    for (const g of this.gadgets) {
      g.life -= dt;
      if (g.type === 0) {
        g.cd -= dt;
        if (g.cd <= 0) {
          let best: Mob | null = null;
          let bd = 7;
          for (const m of this.mobs) {
            const d = Math.hypot(m.x - g.x, m.y - g.y);
            if (d < bd && lineOfSight(this.map, g.x, g.y, m.x, m.y)) {
              bd = d;
              best = m;
            }
          }
          if (best) {
            this.events.push({ e: 'wave-fx', x: r2(g.x), y: r2(g.y), tx: r2(best.x), ty: r2(best.y) });
            this.hurtMob(best, 22, null);
            g.cd = 0.6;
          }
        }
      }
    }
    this.gadgets = this.gadgets.filter((g) => g.life > 0);
    if (this.surv) this.stepSurvival(dt);
    else this.stepMatch(dt);
    this.record();
  }

  private stepMatch(dt: number): void {
    if (this.over) return;
    this.elapsed += dt;
    const lim = this.cfg.fragLimit;
    let end = this.cfg.timeLimit > 0 && this.elapsed >= this.cfg.timeLimit * 60;
    if (lim > 0) {
      if (this.cfg.mode === 'teams') end ||= this.teamFrags[0] >= lim || this.teamFrags[1] >= lim;
      else for (const p of this.players.values()) end ||= p.frags >= lim;
    }
    if (!end) return;
    this.over = true;
    if (this.cfg.mode === 'teams') {
      const [a, b] = this.teamFrags;
      this.winner = a === b ? 'Draw' : `${TEAM_NAMES[a > b ? 0 : 1]} win`;
    } else {
      const top = this.ranking()[0];
      this.winner = top ? `${top.name} wins` : '';
    }
  }

  ranking(): Player[] {
    const list = [...this.players.values()];
    if (this.cfg.mode === 'teams') {
      const lead = this.teamFrags[0] >= this.teamFrags[1] ? 0 : 1;
      return list.sort((a, b) => Number(b.team === lead) - Number(a.team === lead) || b.frags - a.frags || a.deaths - b.deaths);
    }
    return list.sort((a, b) => b.frags - a.frags || a.deaths - b.deaths);
  }

  private stepProjectiles(dt: number): void {
    const keep: Proj[] = [];
    for (const pr of this.projs) {
      pr.t += dt;
      if (pr.kind === 1) {
        pr.x += pr.vx * dt;
        pr.y += pr.vy * dt;
        pr.vz -= GRAVITY * dt;
        pr.z = Math.max(0, pr.z + pr.vz * dt);
        if (pr.t < pr.life) keep.push(pr);
        continue;
      }
      if (pr.kind === 2) {
        const nx = pr.x + pr.vx * dt;
        const ny = pr.y + pr.vy * dt;
        if (isWall(this.map, Math.floor(nx), Math.floor(ny)) || pr.t > pr.life) continue;
        pr.x = nx;
        pr.y = ny;
        const hit = [...this.players.values()].find((p) => p.st === 'alive' && Math.hypot(p.x - pr.x, p.y - pr.y) < HIT_R + 0.1);
        if (hit) {
          this.hurtPlayer(hit, 12, null, -1);
          continue;
        }
        keep.push(pr);
        continue;
      }
      // Beer grenade: arcs, bounces off walls, bursts on the floor, on a body or when the fuse runs out.
      let burst = pr.t >= pr.life;
      const sub = 3;
      for (let i = 0; i < sub && !burst; i++) {
        const h = dt / sub;
        pr.vz -= GRAVITY * h;
        const nx = pr.x + pr.vx * h;
        if (isWall(this.map, Math.floor(nx), Math.floor(pr.y))) pr.vx = -pr.vx * 0.5;
        else pr.x = nx;
        const ny = pr.y + pr.vy * h;
        if (isWall(this.map, Math.floor(pr.x), Math.floor(ny))) pr.vy = -pr.vy * 0.5;
        else pr.y = ny;
        pr.z += pr.vz * h;
        if (pr.z <= 0.05) burst = true;
        for (const p of this.players.values()) {
          if (p.id === pr.owner || p.st !== 'alive') continue;
          if (Math.hypot(p.x - pr.x, p.y - pr.y) < HIT_R + 0.08 && pr.z >= p.z && pr.z <= p.z + BODY_H) burst = true;
        }
        for (const m of this.mobs) if (Math.hypot(m.x - pr.x, m.y - pr.y) < MOBS[m.kind].radius + 0.08) burst = true;
      }
      if (burst) this.burst(pr);
      else keep.push(pr);
    }
    this.projs = keep;
  }

  burst(pr: Proj): void {
    const owner = this.players.get(pr.owner) ?? null;
    const R = GRENADE.radius;
    this.events.push({ e: 'burst', x: r2(pr.x), y: r2(pr.y), z: r2(Math.max(0, pr.z)), a: pr.owner });
    for (const p of [...this.players.values()]) {
      // Co-op: beer grenades only splash the mobs.
      if (p.st !== 'alive' || !this.pvp) continue;
      const d = Math.hypot(p.x - pr.x, p.y - pr.y);
      if (d > R || !lineOfSight(this.map, pr.x, pr.y, p.x, p.y)) continue;
      if (owner && p !== owner && this.cfg.mode === 'teams' && owner.team === p.team) continue;
      const dmg = WEAPONS[W_GRENADE].damage * (1 - (d / R) * 0.6) * (p === owner ? 0.5 : 1);
      if (p.fx.protect <= 0) {
        makeWasted(p, GRENADE.wasted, GRENADE.reversed);
        this.events.push({ e: 'wasted', p: p.id });
      }
      this.hurtPlayer(p, dmg, owner, W_GRENADE);
    }
    for (const m of [...this.mobs]) {
      const d = Math.hypot(m.x - pr.x, m.y - pr.y);
      if (d > R || !lineOfSight(this.map, pr.x, pr.y, m.x, m.y)) continue;
      m.wasted = GRENADE.wasted;
      this.hurtMob(m, GRENADE.mobDamage * (1 - (d / R) * 0.5), owner);
    }
  }

  private stepPickups(dt: number): void {
    for (const pk of this.pickups) {
      if (!pk.up) {
        if (pk.kind === 'pu' && (!this.cfg.powerups || this.surv)) continue;
        pk.t -= dt;
        if (pk.t <= 0) {
          pk.up = true;
          if (pk.kind === 'pu') pk.pu = this.pick(PVP_POWERUPS);
        }
        continue;
      }
      for (const p of this.players.values()) {
        if (p.st !== 'alive' || Math.hypot(p.x - pk.x, p.y - pk.y) > 0.6 || p.z > 0.6) continue;
        if (this.collect(p, pk)) {
          pk.up = false;
          pk.t = PICKUP_RESPAWN[pk.kind] ?? DEFAULT_RESPAWN;
          this.events.push({ e: 'pickup', p: p.id, k: pk.kind, x: r2(pk.x), y: r2(pk.y) });
          break;
        }
      }
    }
    for (const d of this.drops) {
      d.life -= dt;
      for (const p of this.players.values()) {
        if (d.life <= 0 || p.st !== 'alive' || Math.hypot(p.x - d.x, p.y - d.y) > 0.7) continue;
        this.grantPowerUp(p, d.kind, d.x, d.y);
        d.life = 0;
      }
    }
    this.drops = this.drops.filter((d) => d.life > 0);
  }

  collect(p: Player, pk: Pickup): boolean {
    const k = pk.kind;
    if (k === 'cash') {
      p.cash += CASH_STACK * (p.fx.double > 0 ? 2 : 1);
      return true;
    }
    if (k === 'pu') {
      if (!pk.pu) return false;
      this.grantPowerUp(p, pk.pu, pk.x, pk.y);
      return true;
    }
    if (/^w\d$/.test(k)) {
      const w = Number(k[1]);
      const def = WEAPONS[w];
      const had = (p.owned & (1 << w)) !== 0;
      if (had && p.ammo[w] >= def.maxAmmo) return false;
      p.owned |= 1 << w;
      p.ammo[w] = Math.min(def.maxAmmo, p.ammo[w] + def.pickupAmmo);
      if (!had && p.weapon === W_POPPER) p.weapon = w;
      return true;
    }
    return applyDrink(p, k as Drink);
  }

  // ------------------------------------------------ lag compensation

  private record(): void {
    const pos = new Map<number, [number, number, number]>();
    for (const p of this.players.values()) pos.set(p.id, [p.x, p.y, p.z]);
    this.history.push({ time: this.time, pos });
    if (this.history.length > 12) this.history.shift();
  }

  /** Player positions as they were at `t` (server time), clamped to the last ~300 ms. */
  rewind(t: number): Map<number, [number, number, number]> {
    const h = this.history;
    if (!h.length || !Number.isFinite(t)) return new Map();
    const tt = clamp(t, this.time - 0.3, this.time);
    let a = h[0];
    let b = h[h.length - 1];
    if (tt <= a.time) return a.pos;
    for (let i = h.length - 1; i > 0; i--) {
      if (h[i - 1].time <= tt) {
        a = h[i - 1];
        b = h[i];
        break;
      }
    }
    if (tt >= b.time) return b.pos;
    const f = (tt - a.time) / (b.time - a.time || 1);
    const out = new Map<number, [number, number, number]>();
    for (const [id, pa] of a.pos) {
      const pb = b.pos.get(id);
      out.set(id, pb ? [pa[0] + (pb[0] - pa[0]) * f, pa[1] + (pb[1] - pa[1]) * f, pa[2] + (pb[2] - pa[2]) * f] : pa);
    }
    return out;
  }

  // ------------------------------------------------ snapshots

  flags(p: Player): number {
    let f = 0;
    if (p.fx.wasted > 0) f |= PF_WASTED;
    if (p.fx.dance > 0) f |= PF_DANCE;
    if (p.fx.armor > 0) f |= PF_ARMOR;
    if (p.fx.bomb > 0) f |= PF_BOMB;
    if (p.firingT > 0) f |= PF_FIRING;
    if (p.fx.protect > 0) f |= PF_PROTECT;
    if (p.fx.happy > 0) f |= PF_HAPPY;
    if (p.fx.hype > 0) f |= PF_HYPE;
    if (p.fx.hit > 0) f |= PF_HIT;
    if (p.st === 'downed') f |= PF_DOWNED;
    if (p.st === 'dead') f |= PF_DEAD;
    return f;
  }

  scores(): ScoreRow[] {
    return [...this.players.values()].map((p) => ({ id: p.id, frags: p.frags, deaths: p.deaths, cash: p.cash }));
  }

  survivalInfo(): SurvivalInfo | undefined {
    const s = this.surv;
    if (!s) return undefined;
    return {
      wave: s.wave,
      phase: s.phase,
      t: Math.max(0, Math.round(s.t * 10) / 10),
      meter: Math.round(s.meter * 10) / 10,
      left: s.queue.length + this.mobs.length,
      bachInvuln: Math.round(s.bachInvuln * 10) / 10,
      bachHit: s.bachHit > 0 ? 1 : 0,
      team: Object.fromEntries(Object.entries(s.team).map(([k, v]) => [k, Math.ceil(v ?? 0)])),
    };
  }
}

/**
 * The part of a player that goes to its owner each snapshot. Effects that aren't running are left out
 * (the client treats missing ones as 0) to keep snapshots small.
 */
export function ownState(p: Player): PlayerState {
  const fx = {} as Record<FxKey, number>;
  for (const k of FX_KEYS) if (p.fx[k] > 0) fx[k] = Math.round(p.fx[k] * 100) / 100;
  return {
    id: p.id,
    x: r3(p.x),
    y: r3(p.y),
    z: r3(p.z),
    vz: r3(p.vz),
    yaw: r3(p.yaw),
    pitch: r3(p.pitch),
    hp: Math.ceil(p.hp),
    st: p.st,
    respawn: Math.round(p.respawn * 10) / 10,
    weapon: p.weapon,
    ammo: [...p.ammo],
    owned: p.owned,
    cd: r3(p.cd),
    buzz: Math.round(p.buzz * 10) / 10,
    fx,
    dashT: r3(p.dashT),
    dashCd: r3(p.dashCd),
    wob: r3(p.wob),
    jumpHeld: p.jumpHeld,
    cash: p.cash,
    revive: Math.round(p.revive * 10) / 10,
  };
}