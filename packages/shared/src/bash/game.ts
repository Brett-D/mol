// Bachelor Bash: one round of the game behind the public-games interface (join/leave/input/tick/
// snapshot/results). The server's lobby framework and the browser's offline loopback both drive it.
import { type BotBrain, botCmds, newBrain } from './bots.ts';
import { type ClientMsg, type Cmd, CMD_DT, type MatchConfig, MAX_PLAYERS, MOB_KINDS, type MobKind, POWERUP_LIST, type PowerUp, type RosterEntry, SHOP, type ShopItem, type Snapshot, TICK_DT, WEAPON_COUNT } from './defs.ts';
import { fallPlayer, ownState, type Player, World } from './sim.ts';

export interface BashPlayerInfo {
  id: string;
  name: string;
  team?: number;
}

interface Seat {
  userId: string;
  pid: number;
  queue: Cmd[];
  budget: number;
  bot: BotBrain | null;
}

const BOT_NAMES = ['Best Man Bot', 'Uncle Gary', 'Cousin Vinnie', 'DJ Bot', 'Party Pete', 'Tipsy Tina', 'Groomsbot', 'Karaoke Kev', 'Limo Larry', 'Big Tony', 'Sir Spills', 'Captain Shots', 'Lil Splash', 'Disco Dan', 'Mister Mojito', 'The Toastmaster', 'Pool Noodle', 'Bubbly Bea', 'Confetti Carl'];

export const MOB_INDEX = Object.fromEntries(MOB_KINDS.map((k, i) => [k, i])) as Record<MobKind, number>;
export const POWER_INDEX = Object.fromEntries(POWERUP_LIST.map((k, i) => [k, i])) as Record<PowerUp, number>;

const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null);

/** Validates one untrusted command; returns null if it's malformed. */
export function cleanCmd(raw: unknown): Cmd | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  const s = num(c.s, 0, 2 ** 31);
  const mx = num(c.mx, -1, 1);
  const my = num(c.my, -1, 1);
  const yaw = num(c.yaw, -1e6, 1e6);
  const pitch = num(c.pitch, -1, 1);
  const b = num(c.b, 0, 15);
  const w = num(c.w, 0, WEAPON_COUNT - 1);
  const v = num(c.v, 0, 1e9);
  if (s === null || mx === null || my === null || yaw === null || pitch === null || b === null || w === null || v === null) return null;
  return { s: Math.floor(s), mx, my, yaw, pitch, b: b | 0, w: w | 0, v };
}

export class BashGame {
  readonly world: World;
  private seats = new Map<string, Seat>();
  private byPid = new Map<number, Seat>();
  private rosterVer = 0;
  private rosterSent = -1;
  private common: Omit<Snapshot, 'ack' | 'me'> | null = null;
  private botN = 0;
  /** Everyone (not bots) who played in this round, and the most at once, for the Survival leaderboard. */
  private humansSeen = new Map<string, string>();
  private humansPeak = 0;
  /** world.events from the last tick; anything after them was raised between ticks and waits for the next snapshot. */
  private tickEvents = 0;
  /** Tick timing (ms) for the load test. */
  stats = { ticks: 0, totalMs: 0, maxMs: 0, lastMs: 0 };

  readonly cfg: MatchConfig;
  private readonly now: () => number;

  constructor(cfg: MatchConfig, seed: number, players: BashPlayerInfo[] = [], now: () => number = () => performance.now()) {
    this.cfg = cfg;
    this.now = now;
    this.world = new World(cfg, seed);
    for (const p of players) this.join(p);
  }

  get size(): number {
    return this.seats.size;
  }

  join(info: BashPlayerInfo): boolean {
    if (this.seats.has(info.id)) return true;
    if (this.seats.size >= MAX_PLAYERS) return false;
    const p = this.world.addPlayer(info.name.slice(0, 24) || 'Guest', { team: info.team });
    const seat: Seat = { userId: info.id, pid: p.id, queue: [], budget: 0, bot: null };
    this.seats.set(info.id, seat);
    this.byPid.set(p.id, seat);
    this.rosterVer++;
    if (!info.id.startsWith('bot:')) {
      this.humansSeen.set(info.id, p.name);
      this.humansPeak = Math.max(this.humansPeak, [...this.seats.keys()].filter((id) => !id.startsWith('bot:')).length);
    }
    return true;
  }

  addBot(skill = 0.5): string | null {
    const id = `bot:${++this.botN}`;
    const name = BOT_NAMES[(this.botN - 1) % BOT_NAMES.length] + (this.botN > BOT_NAMES.length ? ` ${Math.ceil(this.botN / BOT_NAMES.length)}` : '');
    if (!this.join({ id, name })) return null;
    const seat = this.seats.get(id)!;
    seat.bot = newBrain(this.world.rand, skill);
    this.world.players.get(seat.pid)!.bot = true;
    this.rosterVer++;
    return id;
  }

  leave(userId: string): void {
    const seat = this.seats.get(userId);
    if (!seat) return;
    this.seats.delete(userId);
    this.byPid.delete(seat.pid);
    this.world.removePlayer(seat.pid);
    this.rosterVer++;
  }

  pidOf(userId: string): number | null {
    return this.seats.get(userId)?.pid ?? null;
  }

  input(userId: string, raw: unknown): void {
    const seat = this.seats.get(userId);
    if (!seat || seat.bot || !raw || typeof raw !== 'object') return;
    const msg = raw as Partial<ClientMsg> & Record<string, unknown>;
    const p = this.world.players.get(seat.pid);
    if (!p) return;
    if (msg.t === 'cmds' && Array.isArray(msg.c)) {
      let last = seat.queue.length ? seat.queue[seat.queue.length - 1].s : p.lastSeq;
      for (const r of msg.c.slice(0, 12)) {
        const c = cleanCmd(r);
        if (!c || c.s <= last) continue;
        last = c.s;
        seat.queue.push(c);
      }
      // Never let a client bank more than half a second of movement.
      if (seat.queue.length > 30) seat.queue.splice(0, seat.queue.length - 30);
    } else if (msg.t === 'buy' && typeof msg.item === 'string' && SHOP.some((s) => s.id === msg.item)) {
      this.world.buy(p, msg.item as ShopItem);
    }

  }

  tick(): void {
    const t0 = this.now();
    const w = this.world;
    // Keep events raised between ticks (shop purchases, joins) for the next snapshot.
    w.events = w.events.slice(this.tickEvents);
    for (const seat of this.seats.values()) {
      const p = w.players.get(seat.pid);
      if (!p) continue;
      if (seat.bot) {
        for (const c of botCmds(w, p, seat.bot, 3)) w.applyCmd(p, c);
        if (w.surv?.phase === 'break' && w.rand() < 0.01) {
          const affordable = SHOP.filter((s) => s.price <= p.cash);
          if (affordable.length) w.buy(p, affordable[Math.floor(w.rand() * affordable.length)].id);
        }
        continue;
      }
      // Each command is CMD_DT of movement; a client gets one tick's worth of time per tick (plus slack
      // for jitter), so it can't move faster by sending more commands.
      seat.budget = Math.min(seat.budget + TICK_DT, 0.25);
      while (seat.queue.length && seat.budget >= CMD_DT - 1e-9) {
        w.applyCmd(p, seat.queue.shift()!);
        seat.budget -= CMD_DT;
      }
      // A client that's gone quiet (its budget is full and nothing is queued) still falls back to the floor.
      if (!seat.queue.length && seat.budget >= 0.25 - 1e-9) fallPlayer(p, TICK_DT);
    }
    w.step(TICK_DT);
    this.tickEvents = w.events.length;
    this.common = null;
    const ms = this.now() - t0;
    this.stats.ticks++;
    this.stats.totalMs += ms;
    this.stats.lastMs = ms;
    this.stats.maxMs = Math.max(this.stats.maxMs, ms);
  }

  roster(): RosterEntry[] {
    return [...this.world.players.values()].map((p) => ({ id: p.id, name: p.name, team: p.team, bot: p.bot }));
  }

  private buildCommon(): Omit<Snapshot, 'ack' | 'me'> {
    const w = this.world;
    const r = (v: number) => Math.round(v * 100);
    const ps: number[][] = [];
    for (const p of w.players.values()) ps.push([p.id, r(p.x), r(p.y), r(p.z), r(p.yaw), r(p.pitch), Math.ceil(p.hp), p.weapon, w.flags(p)]);
    const sendRoster = this.rosterVer !== this.rosterSent || w.tick % 40 === 0;
    this.rosterSent = this.rosterVer;
    const limit = w.cfg.timeLimit * 60;
    return {
      t: 'snap',
      k: w.tick,
      ...(sendRoster ? { roster: this.roster() } : {}),
      ps,
      pj: w.projs.map((p) => [p.id, p.kind, r(p.x), r(p.y), r(p.z)]),
      mb: w.mobs.map((m) => [m.id, MOB_INDEX[m.kind], r(m.x), r(m.y), r(m.yaw), Math.round((m.hp / m.maxHp) * 100), (m.frozen > 0 ? 1 : 0) | (m.wasted > 0 ? 2 : 0) | (m.hitT > 0 ? 4 : 0) | (m.attacking ? 8 : 0)]),
      pk: w.pickups.map((p) => (p.up ? (p.kind === 'pu' && p.pu ? String.fromCharCode(97 + POWER_INDEX[p.pu]) : '1') : '0')).join(''),
      dr: w.drops.map((d) => [d.id, POWER_INDEX[d.kind], r(d.x), r(d.y), Math.round(d.life * 10)]),
      pf: w.performers.map((f) => [f.lvl, r(f.yaw), Math.round(f.t * 10)]),
      tu: w.gadgets.map((g) => [g.type, r(g.x), r(g.y), Math.round(g.life * 10)]),
      ev: w.events.slice(),
      m: { left: Math.round(limit > 0 ? limit - w.elapsed : w.elapsed), over: w.over, teams: w.teamFrags, ...(w.winner ? { winner: w.winner } : {}) },
      ...(w.tick % 10 === 0 || w.events.some((e) => e.e === 'kill' || e.e === 'mobdown') ? { sc: w.scores() } : {}),
      ...(w.surv ? { sv: w.survivalInfo() } : {}),
    };
  }

  snapshot(userId: string): Snapshot {
    this.common ??= this.buildCommon();
    const seat = this.seats.get(userId);
    const p = seat ? this.world.players.get(seat.pid) : undefined;
    return { ...this.common, ack: p?.lastSeq ?? 0, me: p ? ownState(p) : null };
  }

  /** The ranking once the round is over: score text, a number for the day/week boards, and places (team-mates share theirs). */
  results(): { id: string; score: string; value: number; place: number }[] | null {
    const w = this.world;
    if (!w.over) return null;
    const ranked = w.surv ? [...w.players.values()].sort((a, b) => b.kills - a.kills) : w.ranking();
    const [ta, tb] = w.teamFrags;
    const out: { id: string; score: string; value: number; place: number }[] = [];
    ranked.forEach((p, i) => {
      const seat = this.byPid.get(p.id);
      if (!seat) return;
      const place = w.cfg.mode === 'teams' ? (ta === tb ? 1 : (p.team === 0) === ta > tb ? 1 : 2) : i + 1;
      out.push({ id: seat.userId, score: w.surv ? `Wave ${w.surv.wave} · ${p.kills} mobs` : `${p.frags} frags`, value: w.surv ? p.kills : p.frags, place });
    });
    return out;
  }
  /** For the Survival leaderboard: the wave the team reached and how many people played. */
  survivalResult(): { map: string; wave: number; players: number; names: string[] } | null {
    const w = this.world;
    if (!w.surv || !w.over) return null;
    // Everyone who took part counts, even if they left before the end.
    return { map: w.cfg.map, wave: w.surv.wave, players: this.humansPeak, names: [...this.humansSeen.values()] };
  }
}
