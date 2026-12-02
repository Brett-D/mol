// Bachelor Bash: game constants, definitions and wire types shared by the server, the loopback and the client.

export const TICK_HZ = 20;
export const TICK_DT = 1 / TICK_HZ;
/** Client input commands are sampled at a fixed rate; each one moves the player by CMD_DT. */
export const CMD_HZ = 60;
export const CMD_DT = 1 / CMD_HZ;
export const MAX_PLAYERS = 20;

export const EYE = 0.55;
export const BODY_H = 0.72;
export const PLAYER_R = 0.24;
export const HIT_R = 0.32;
export const MAX_HP = 100;
export const WALK = 3.4;
export const GRAVITY = 10;
export const JUMP_V = 3;
export const PITCH_MAX = 0.6;
export const RESPAWN_S = 3;
export const SPAWN_PROTECT_S = 1.5;
export const START_CASH = 20;
export const TIP = 5;

export type Mode = 'ffa' | 'teams' | 'survival';
export type MapId = 'suite' | 'rooftop';
export type Difficulty = 'easy' | 'normal' | 'hard';

export interface MatchConfig {
  mode: Mode;
  map: MapId;
  /** Minutes; 0 = no limit. Ignored in survival. */
  timeLimit: number;
  /** 0 = no limit. Ignored in survival. */
  fragLimit: number;
  /** Showroom performers on the hotel suite map (server admin toggle). */
  performers: boolean;
  /** Rare power-up spawns in deathmatch/teams (always on in survival). */
  powerups: boolean;
  difficulty: Difficulty;
}

export const DEFAULT_CONFIG: MatchConfig = {
  mode: 'ffa',
  map: 'suite',
  timeLimit: 10,
  fragLimit: 25,
  performers: true,
  powerups: true,
  difficulty: 'normal',
};

export const MODES: Record<Mode, string> = {
  ffa: 'Free-for-all',
  teams: "Teams: Groom's Crew vs Best Man's Crew",
  survival: 'Survival: Protect the Bachelor',
};
export const MAPS: Record<MapId, string> = { suite: 'Vegas Hotel Suite', rooftop: 'Rooftop Pool Party' };
export const TEAM_NAMES = ["Groom's Crew", "Best Man's Crew"] as const;
export const TIME_LIMITS = [5, 10, 15, 20, 0];
export const FRAG_LIMITS = [10, 25, 50, 0];

/**
 * The public-games framework only passes a mode id, so a match's settings travel as a composite id:
 * `ffa.suite.10.25`, `teams.rooftop.15.0`, `survival.suite.hard`, and `.np` on the end for no power-ups
 * (deathmatch and teams). Showroom performers are a server setting instead.
 */
export function modeId(c: Pick<MatchConfig, 'mode' | 'map' | 'timeLimit' | 'fragLimit' | 'difficulty'> & { powerups?: boolean }): string {
  if (c.mode === 'survival') return `survival.${c.map}.${c.difficulty}`;
  return `${c.mode}.${c.map}.${c.timeLimit}.${c.fragLimit}${c.powerups === false ? '.np' : ''}`;
}

export function allModeIds(): string[] {
  const out: string[] = [modeId(DEFAULT_CONFIG)];
  const add = (id: string) => !out.includes(id) && out.push(id);
  for (const mode of ['ffa', 'teams'] as const)
    for (const map of ['suite', 'rooftop'] as const)
      for (const timeLimit of TIME_LIMITS)
        for (const fragLimit of FRAG_LIMITS)
          for (const powerups of [true, false]) add(modeId({ mode, map, timeLimit, fragLimit, difficulty: 'normal', powerups }));
  for (const map of ['suite', 'rooftop'] as const) for (const difficulty of ['easy', 'normal', 'hard'] as const) add(modeId({ mode: 'survival', map, timeLimit: 0, fragLimit: 0, difficulty }));
  return out;
}

export function parseModeId(id: string | undefined): MatchConfig {
  const [mode, map, a, b, flag] = (id ?? '').split('.');
  if (mode === 'survival') return cleanConfig({ mode, map: map as MapId, difficulty: a as Difficulty });
  return cleanConfig({ mode: mode as Mode, map: map as MapId, timeLimit: Number(a), fragLimit: Number(b), powerups: flag !== 'np' });
}
/** Sanitises an untrusted match config. */
export function cleanConfig(raw: Partial<MatchConfig> | undefined): MatchConfig {
  const c = { ...DEFAULT_CONFIG, ...(raw ?? {}) };
  const pick = (v: unknown, allowed: number[], d: number) => (typeof v === 'number' && allowed.includes(v) ? v : d);
  return {
    mode: c.mode === 'teams' || c.mode === 'survival' ? c.mode : 'ffa',
    map: c.map === 'rooftop' ? 'rooftop' : 'suite',
    timeLimit: pick(c.timeLimit, TIME_LIMITS, DEFAULT_CONFIG.timeLimit),
    fragLimit: pick(c.fragLimit, FRAG_LIMITS, DEFAULT_CONFIG.fragLimit),
    performers: c.performers !== false,
    powerups: c.powerups !== false,
    difficulty: c.difficulty === 'easy' || c.difficulty === 'hard' ? c.difficulty : 'normal',
  };
}

// ---------------------------------------------------------------- weapons

export const W_POPPER = 0;
export const W_CONFETTI = 1;
export const W_GRENADE = 2;
export const W_PISTOL = 3;
export const W_SOAKER = 4;
export const W_CASH = 5;

export interface WeaponDef {
  name: string;
  short: string;
  /** Seconds between shots. */
  cooldown: number;
  damage: number;
  pellets: number;
  spread: number;
  range: number;
  /** -1: infinite. */
  maxAmmo: number;
  startAmmo: number;
  pickupAmmo: number;
  verb: string;
}

export const WEAPONS: WeaponDef[] = [
  { name: 'Champagne-Cork Popper', short: 'Popper', cooldown: 0.55, damage: 34, pellets: 1, spread: 0.004, range: 40, maxAmmo: -1, startAmmo: -1, pickupAmmo: 0, verb: 'popped' },
  { name: 'Confetti Cannon', short: 'Confetti', cooldown: 1.0, damage: 10, pellets: 8, spread: 0.11, range: 9, maxAmmo: 24, startAmmo: 0, pickupAmmo: 8, verb: "confetti'd" },
  { name: 'Beer Grenades', short: 'Beer', cooldown: 0.8, damage: 34, pellets: 1, spread: 0, range: 0, maxAmmo: 8, startAmmo: 0, pickupAmmo: 3, verb: 'got wasted' },
  { name: 'Water Pistol', short: 'Pistol', cooldown: 0.2, damage: 12, pellets: 1, spread: 0.02, range: 14, maxAmmo: 120, startAmmo: 40, pickupAmmo: 40, verb: 'soaked' },
  { name: 'Super-Soaker', short: 'Soaker', cooldown: 0.08, damage: 7, pellets: 1, spread: 0.03, range: 6.5, maxAmmo: 200, startAmmo: 0, pickupAmmo: 80, verb: 'hosed down' },
  { name: 'Party Cash', short: 'Cash', cooldown: 0.35, damage: 0, pellets: 0, spread: 0, range: 3.5, maxAmmo: -1, startAmmo: -1, pickupAmmo: 0, verb: 'tipped' },
];
export const WEAPON_COUNT = WEAPONS.length;

export const GRENADE = { speed: 7.5, up: 2.6, fuse: 2.2, radius: 2.1, wasted: 4, reversed: 1.5, mobDamage: 60 };

// ---------------------------------------------------------------- drinks and pickups

export type Drink = 'beer' | 'bomb' | 'whiskey' | 'tequila' | 'water' | 'pizza';
export const DRINK_LIST: Drink[] = ['beer', 'bomb', 'whiskey', 'tequila', 'water', 'pizza'];
export const DRINKS: Record<Drink, { name: string; blurb: string; buzz: number }> = {
  beer: { name: 'Beer', blurb: 'Slow health regen', buzz: 12 },
  bomb: { name: 'Bomb Shot', blurb: 'Speed + rapid fire, then a crash', buzz: 25 },
  whiskey: { name: 'Whiskey', blurb: 'Liquid courage: half damage', buzz: 20 },
  tequila: { name: 'Tequila', blurb: 'Super jump + dash (Shift)', buzz: 20 },
  water: { name: 'Water', blurb: 'Sobers you up', buzz: -45 },
  pizza: { name: 'Pizza', blurb: '+35 health', buzz: 0 },
};
export const DRINK_FX = { beer: 10, beerRegen: 4, bomb: 8, crash: 3, whiskey: 12, tequila: 12, pizza: 35, hype: 10 };

export type PowerUp = 'lastcall' | 'keg' | 'double' | 'happy' | 'disco' | 'speech' | 'freeround' | 'djbooth' | 'partybus';
export const POWERUPS: Record<PowerUp, { name: string; blurb: string; secs: number }> = {
  lastcall: { name: 'Last Call', blurb: 'Every mob goes home!', secs: 0 },
  keg: { name: 'Keg Refill', blurb: 'Max ammo for everyone', secs: 0 },
  double: { name: 'Double Cash', blurb: '2x party cash', secs: 30 },
  happy: { name: 'Happy Hour', blurb: 'One-hit soaks', secs: 30 },
  disco: { name: 'Disco Ball', blurb: 'Everyone nearby freezes and dances', secs: 8 },
  speech: { name: "Best Man's Speech", blurb: 'The Bachelor is invulnerable', secs: 15 },
  freeround: { name: 'Free Round', blurb: 'A random drink for everyone', secs: 0 },
  djbooth: { name: 'DJ Booth', blurb: 'A speaker stack blasts the mobs', secs: 45 },
  partybus: { name: 'Party Bus', blurb: 'Everyone downed is back up', secs: 0 },
};
export const POWERUP_LIST = Object.keys(POWERUPS) as PowerUp[];
/** Deathmatch/teams only get a few, as rare map spawns. */
export const PVP_POWERUPS: PowerUp[] = ['happy', 'double', 'disco'];
export const PVP_POWERUP_SECS: Partial<Record<PowerUp, number>> = { happy: 12, double: 30, disco: 3 };
export const DROP_LIFE = 20;

export type PickupKind = Drink | 'cash' | 'w1' | 'w2' | 'w3' | 'w4' | 'pu';
export const PICKUP_RESPAWN: Partial<Record<PickupKind, number>> = { pizza: 25, cash: 30, pu: 75 };
export const DEFAULT_RESPAWN = 20;
export const CASH_STACK = 20;

// ---------------------------------------------------------------- buzz

export const BUZZ = { max: 100, drain: 2.5, tipsyLo: 30, tipsyHi: 80, wastedSecs: 6, wastedReversed: 1.5, after: 75, speed: 1.08, damage: 1.1 };
export type BuzzTier = 'sober' | 'tipsy' | 'buzzed' | 'wasted';

// ---------------------------------------------------------------- survival

export type MobKind = 'pooper' | 'neighbour' | 'paparazzi' | 'bouncer' | 'singer' | 'planner' | 'manager' | 'mother';
export interface MobDef {
  name: string;
  hp: number;
  speed: number;
  /** Party Meter drained per second at the Bachelor. */
  drain: number;
  /** Damage per second to a player in melee range. */
  melee: number;
  cash: number;
  radius: number;
  height: number;
  boss?: boolean;
  firstWave: number;
}
export const MOBS: Record<MobKind, MobDef> = {
  pooper: { name: 'Party Pooper', hp: 40, speed: 1.6, drain: 4, melee: 8, cash: 10, radius: 0.28, height: 0.75, firstWave: 1 },
  neighbour: { name: 'Noise-Complaint Neighbour', hp: 28, speed: 2.5, drain: 3, melee: 6, cash: 10, radius: 0.26, height: 0.72, firstWave: 2 },
  paparazzi: { name: 'Paparazzo', hp: 45, speed: 1.9, drain: 3, melee: 5, cash: 15, radius: 0.28, height: 0.74, firstWave: 3 },
  bouncer: { name: 'Hotel Bouncer', hp: 130, speed: 1.25, drain: 7, melee: 16, cash: 25, radius: 0.34, height: 0.85, firstWave: 4 },
  singer: { name: 'Bad Singer', hp: 70, speed: 1.5, drain: 5, melee: 8, cash: 20, radius: 0.28, height: 0.76, firstWave: 6 },
  planner: { name: 'The Wedding Planner', hp: 700, speed: 1.4, drain: 12, melee: 20, cash: 150, radius: 0.4, height: 0.95, boss: true, firstWave: 5 },
  manager: { name: 'The Hotel Manager', hp: 1100, speed: 1.2, drain: 15, melee: 24, cash: 200, radius: 0.42, height: 0.98, boss: true, firstWave: 10 },
  mother: { name: 'Mother of the Bride', hp: 1500, speed: 1.7, drain: 18, melee: 26, cash: 250, radius: 0.42, height: 0.95, boss: true, firstWave: 15 },
};
export const MOB_KINDS = Object.keys(MOBS) as MobKind[];
export const BOSSES: MobKind[] = ['planner', 'manager', 'mother'];
export const DIFFICULTY = { easy: { hp: 0.75, speed: 0.9, count: 0.8 }, normal: { hp: 1, speed: 1, count: 1 }, hard: { hp: 1.35, speed: 1.12, count: 1.25 } };
export const SURVIVAL = { meter: 100, breakSecs: 15, firstBreak: 8, maxAlive: 40, reviveSecs: 2.5, reviveHp: 50, flashSecs: 1.6, overSecs: 6 };

export type ShopItem = 'heal' | 'ammo' | 'w1' | 'w2' | 'w4' | Drink;
export const SHOP: { id: ShopItem; name: string; price: number }[] = [
  { id: 'heal', name: 'Bachelor pep talk (+25 Party Meter)', price: 40 },
  { id: 'ammo', name: 'Ammo refill', price: 25 },
  { id: 'w1', name: 'Confetti Cannon', price: 60 },
  { id: 'w2', name: 'Beer Grenades', price: 50 },
  { id: 'w4', name: 'Super-Soaker', price: 80 },
  { id: 'beer', name: 'Beer', price: 15 },
  { id: 'bomb', name: 'Bomb Shot', price: 30 },
  { id: 'whiskey', name: 'Whiskey', price: 30 },
  { id: 'tequila', name: 'Tequila', price: 25 },
  { id: 'water', name: 'Water', price: 5 },
  { id: 'pizza', name: 'Pizza', price: 20 },
];

// ---------------------------------------------------------------- performers

export type PerformerKind = 'showgirl' | 'revue' | 'king' | 'mascot';
export const PERFORMERS: Record<PerformerKind, { name: string; lines: string[] }> = {
  showgirl: { name: 'Sequin Showgirl', lines: ['Ooh, big spender!', 'You are too kind, sugar!', 'Five-star tipper right here!'] },
  revue: { name: 'Tuxedo Revue Dancer', lines: ['Much obliged, groomsman!', 'Watch these moves!', 'Class act, my friend!'] },
  king: { name: 'The King of Bachelors', lines: ['Uh-huh, much appreciated, baby!', 'The King thanks you kindly!', 'This one goes out to the groom!'] },
  mascot: { name: 'Lucky the Dice', lines: ['Lucky seven!', 'Roll with it!', 'Jackpot!'] },
};
export const PERFORMER_ORDER: PerformerKind[] = ['showgirl', 'revue', 'king', 'mascot'];
export const TIP_RANGE = 3.6;

// ---------------------------------------------------------------- wire types

export const BTN_FIRE = 1;
export const BTN_JUMP = 2;
export const BTN_USE = 4;
export const BTN_DASH = 8;

/** One fixed-length input step (CMD_DT seconds). */
export interface Cmd {
  /** Sequence number. */
  s: number;
  /** Strafe -1..1 (right +). */
  mx: number;
  /** Forward -1..1. */
  my: number;
  yaw: number;
  pitch: number;
  /** Buttons (BTN_*). */
  b: number;
  /** Selected weapon slot. */
  w: number;
  /** Server time (s) the client was looking at, for lag compensation. */
  v: number;
}

export type FxKey = 'regen' | 'bomb' | 'crash' | 'armor' | 'tequila' | 'wasted' | 'rev' | 'hype' | 'happy' | 'double' | 'dance' | 'blind' | 'protect' | 'hit';
export const FX_KEYS: FxKey[] = ['regen', 'bomb', 'crash', 'armor', 'tequila', 'wasted', 'rev', 'hype', 'happy', 'double', 'dance', 'blind', 'protect', 'hit'];

export type PState = 'alive' | 'dead' | 'downed';

/** Full state of a player (sent only to that player; others get the compact form). */
export interface PlayerState {
  id: number;
  x: number;
  y: number;
  z: number;
  vz: number;
  yaw: number;
  pitch: number;
  hp: number;
  st: PState;
  respawn: number;
  weapon: number;
  ammo: number[];
  owned: number;
  cd: number;
  buzz: number;
  fx: Record<FxKey, number>;
  dashT: number;
  dashCd: number;
  wob: number;
  jumpHeld: boolean;
  cash: number;
  revive: number;
}

export type GameEvent =
  | { e: 'kill'; a: number; v: number; w: number }
  | { e: 'shot'; p: number; w: number; x: number; y: number; z: number; yaw: number; pitch: number; d: number }
  | { e: 'hit'; a: number; v: number; dmg: number; w: number }
  | { e: 'burst'; x: number; y: number; z: number; a: number }
  | { e: 'pickup'; p: number; k: PickupKind; x: number; y: number }
  | { e: 'tip'; p: number; i: number; lvl: number; line: number }
  | { e: 'powerup'; p: number; k: PowerUp }
  | { e: 'wasted'; p: number }
  | { e: 'spawn'; p: number }
  | { e: 'flash'; x: number; y: number; z: number }
  | { e: 'mobdown'; m: MobKind; a: number; x: number; y: number }
  | { e: 'mobhit'; a: number }
  | { e: 'bach'; dmg: number }
  | { e: 'wave'; n: number; boss?: MobKind }
  | { e: 'cleared'; n: number }
  | { e: 'over'; wave: number }
  | { e: 'down'; p: number }
  | { e: 'revive'; p: number; by: number }
  | { e: 'buy'; p: number; item: ShopItem }
  | { e: 'wave-fx'; x: number; y: number; tx: number; ty: number };

export interface RosterEntry {
  id: number;
  name: string;
  team: number;
  bot: boolean;
}

export interface ScoreRow {
  id: number;
  frags: number;
  deaths: number;
  cash: number;
}

export interface SurvivalInfo {
  wave: number;
  phase: 'break' | 'wave' | 'over';
  /** Seconds left in the break / game-over screen. */
  t: number;
  meter: number;
  /** Mobs still to come this wave (alive + not yet spawned). */
  left: number;
  bachInvuln: number;
  bachHit: number;
  team: Partial<Record<PowerUp, number>>;
}

/** Compact snapshot sent ~20 times a second. */
export interface Snapshot {
  t: 'snap';
  /** Server tick. */
  k: number;
  /** Last command sequence the server applied for you. */
  ack: number;
  me: PlayerState | null;
  roster?: RosterEntry[];
  /** [id, x, y, z, yaw, pitch, hp, weapon, flags] (positions and angles x100). */
  ps: number[][];
  /** Projectiles: [id, kind, x, y, z] (x100). kind: 0 grenade, 1 cash bill, 2 thrown chart. */
  pj: number[][];
  /** Mobs: [id, kind index, x, y, yaw, hp%, flags] (x100). */
  mb: number[][];
  /** Availability of map pickups ('1' up, '0' taken). */
  pk: string;
  /** Dropped/spawned power-ups: [id, kind index, x, y, life x10]. */
  dr: number[][];
  /** Performers: [danceLevel, faceYaw x100, danceT x10]. */
  pf: number[][];
  /** DJ booths: [x, y, life] (x100, life x10). */
  tu: number[][];
  ev: GameEvent[];
  /** Match clock: seconds left (or elapsed when there's no limit) and team frags. */
  m: { left: number; over: boolean; teams: [number, number]; winner?: string };
  /** Scores (every 10th tick and whenever someone scores). */
  sc?: ScoreRow[];
  sv?: SurvivalInfo;
}

export type ClientMsg = { t: 'cmds'; c: Cmd[] } | { t: 'buy'; item: ShopItem } | { t: 'team'; team: number };

// flags in the compact player array
export const PF_WASTED = 1;
export const PF_DANCE = 2;
export const PF_ARMOR = 4;
export const PF_BOMB = 8;
export const PF_FIRING = 16;
export const PF_PROTECT = 32;
export const PF_HAPPY = 64;
export const PF_DOWNED = 128;
export const PF_DEAD = 256;
export const PF_HIT = 512;
export const PF_HYPE = 1024;

export const MOB_FROZEN = 1;
export const MOB_WASTED = 2;
export const MOB_HIT = 4;
export const MOB_ATTACK = 8;
