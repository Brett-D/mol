import type { PgLobbyState, PgPhase, PgPlayer, PgSummary, ServerWsMsg } from '@mol/shared/protocol';
import type { Hub } from '../hub.ts';
import type { PgInstance, PgModule, PgRanking } from './types.ts';

/** How long the results screen shows before the next countdown can begin. */
const RESULTS_MS = 8_000;
/** Inputs per connection per second (bursts above this are dropped). */
const INPUTS_PER_SEC = 60;
/** Most ticks run in one timer wake-up to catch up; further behind than that, the game just slows. */
const MAX_CATCHUP = 5;

type Send = (userId: string, msg: ServerWsMsg) => void;
/** A public round finished with a ranking (for leaderboards). */
export type OnResults = (r: { game: string; mode: string; room: string; round: number; ranking: PgRanking[] }) => void;

class Lobby {
  phase: PgPhase = 'waiting';
  members = new Map<string, PgPlayer>();
  inst: PgInstance | null = null;
  playing = new Set<string>();
  round = 0;
  results: PgRanking[] | null = null;
  countdownEndsAt: number | null = null;
  private seed: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private loop: ReturnType<typeof setInterval> | null = null;
  private tickNo = 0;
  private roundStarted = 0;
  private loopStart = 0;
  private inputBudget = new Map<string, { n: number; at: number }>();

  constructor(
    readonly mod: PgModule,
    readonly room: string,
    public mode: string,
    private send: Send,
    private onChange: () => void,
    private onEmpty: () => void,
    private onResults?: OnResults,
  ) {}

  state(): PgLobbyState {
    return {
      game: this.mod.id,
      room: this.room,
      mode: this.mode,
      phase: this.phase,
      members: [...this.members.values()],
      playing: [...this.playing],
      countdownEndsAt: this.countdownEndsAt,
      seed: this.phase === 'countdown' || this.phase === 'playing' ? this.seed : null,
      round: this.round,
      results: this.results,
      min: this.mod.minPlayers,
      max: this.mod.maxPlayers,
      tickHz: this.mod.tickHz,
    };
  }

  private broadcast(msg: ServerWsMsg) {
    for (const id of this.members.keys()) this.send(id, msg);
  }

  private announce() {
    this.broadcast({ t: 'pg-lobby', lobby: this.state() });
    this.onChange();
  }

  join(p: PgPlayer): 'ok' | 'full' {
    if (!this.members.has(p.id) && this.members.size >= this.mod.maxPlayers * 2) return 'full';
    this.members.set(p.id, p);
    if (this.phase === 'playing' && this.inst && this.mod.joinInProgress && this.playing.size < this.mod.maxPlayers && !this.playing.has(p.id)) {
      if (this.inst.join(p)) this.playing.add(p.id);
    }
    this.announce();
    this.maybeCountdown();
    return 'ok';
  }

  leave(userId: string) {
    if (!this.members.delete(userId)) return;
    if (this.playing.delete(userId)) this.inst?.leave(userId);
    this.inputBudget.delete(userId);
    if (this.members.size === 0) {
      this.stop();
      this.onEmpty();
      return;
    }
    if (this.phase === 'countdown' && this.members.size < this.mod.minPlayers) {
      this.clearTimer();
      this.phase = 'waiting';
      this.countdownEndsAt = null;
    }
    // Everyone left mid-round: keep whatever results the game already has (e.g. finished skiers).
    if (this.phase === 'playing' && this.playing.size === 0) return this.endRound(this.safeResults() ?? []);
    this.announce();
  }

  input(userId: string, input: unknown) {
    if (this.phase !== 'playing' || !this.playing.has(userId) || !this.inst) return;
    const now = Date.now();
    const b = this.inputBudget.get(userId) ?? { n: 0, at: now };
    if (now - b.at >= 1000) {
      b.n = 0;
      b.at = now;
    }
    if (++b.n > INPUTS_PER_SEC) return;
    this.inputBudget.set(userId, b);
    this.inst.input(userId, input);
  }

  private maybeCountdown() {
    if (this.phase !== 'waiting' || this.members.size < this.mod.minPlayers) return;
    this.phase = 'countdown';
    this.seed = Math.floor(Math.random() * 0x7fffffff) + 1;
    this.countdownEndsAt = Date.now() + this.mod.countdownSec * 1000;
    this.clearTimer();
    this.timer = setTimeout(() => this.startRound(), this.mod.countdownSec * 1000);
    this.timer.unref?.();
    this.announce();
  }

  private startRound() {
    this.timer = null;
    if (this.members.size < this.mod.minPlayers) {
      this.phase = 'waiting';
      this.countdownEndsAt = null;
      this.announce();
      return;
    }
    const players = [...this.members.values()].slice(0, this.mod.maxPlayers);
    this.round++;
    this.results = null;
    this.countdownEndsAt = null;
    this.tickNo = 0;
    this.roundStarted = Date.now();
    this.playing = new Set(players.map((p) => p.id));
    const seed = this.seed ?? Math.floor(Math.random() * 0x7fffffff) + 1;
    this.inst = this.mod.create(
      {
        seed,
        mode: this.mode,
        room: this.room,
        emit: (event, to) => {
          const msg: ServerWsMsg = { t: 'pg-event', game: this.mod.id, room: this.room, event };
          if (to) this.send(to, msg);
          else this.broadcast(msg);
        },
      },
      players,
    );
    this.phase = 'playing';
    this.announce();
    // Timers are coarse (about 16 ms on Windows) and drift, so wake twice a tick and run the ticks that are due.
    this.loopStart = performance.now();
    this.loop = setInterval(() => this.catchUp(), 500 / this.mod.tickHz);
    this.loop.unref?.();
  }

  private catchUp() {
    const period = 1000 / this.mod.tickHz;
    const due = Math.floor((performance.now() - this.loopStart) / period);
    for (let n = 0; n < MAX_CATCHUP && this.phase === 'playing' && this.tickNo < due; n++) this.step();
    if (this.phase === 'playing' && this.tickNo < due) this.loopStart = performance.now() - this.tickNo * period;
  }

  /** One simulation tick (also called directly by tests). */
  step() {
    const inst = this.inst;
    if (!inst || this.phase !== 'playing') return;
    try {
      inst.tick();
    } catch (e) {
      console.error(`game ${this.mod.id} tick failed`, e);
      return this.endRound([]);
    }
    this.tickNo++;
    if (this.tickNo % this.mod.snapEvery === 0) {
      // Serialize shared snapshots once; per-player ones separately.
      const cache = new Map<unknown, string>();
      for (const id of this.members.keys()) {
        const snap = inst.snapshot(id);
        let data = cache.get(snap);
        if (data === undefined) {
          data = JSON.stringify({ t: 'pg-snap', game: this.mod.id, room: this.room, tick: this.tickNo, snap });
          if (snap && typeof snap === 'object') cache.set(snap, data);
        }
        this.send(id, { raw: data } as unknown as ServerWsMsg);
      }
    }
    const res = inst.results();
    if (res) this.endRound(res);
    else if (Date.now() - this.roundStarted > this.mod.maxRoundSec * 1000) this.endRound([]);
  }

  private safeResults(): PgRanking[] | null {
    try {
      return this.inst?.results() ?? null;
    } catch {
      return null;
    }
  }

  private endRound(results: PgRanking[]) {
    if (results.length) {
      try {
        this.onResults?.({ game: this.mod.id, mode: this.mode, room: this.room, round: this.round, ranking: results });
      } catch (e) {
        console.error('saving game results failed', e);
      }
    }
    if (this.loop) clearInterval(this.loop);
    this.loop = null;
    this.inst = null;
    this.playing.clear();
    this.results = results;
    this.phase = 'results';
    this.announce();
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      this.phase = 'waiting';
      this.announce();
      this.maybeCountdown();
    }, RESULTS_MS);
    this.timer.unref?.();
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  stop() {
    this.clearTimer();
    if (this.loop) clearInterval(this.loop);
    this.loop = null;
    this.inst = null;
  }
}

/**
 * Runs public games: one public lobby per game plus private rooms for chat-started matches.
 * Players are in at most one lobby at a time.
 */
export class LobbyManager {
  private modules = new Map<string, PgModule>();
  private lobbies = new Map<string, Lobby>();
  private where = new Map<string, string>();
  /**
   * The connections (tabs/devices) that have the player's lobby open. Players are counted once per
   * account, so they only leave when the last of these closes the game or disconnects.
   */
  private holders = new Map<string, Set<unknown>>();

  constructor(
    private hub: Hub,
    private nameOf: (userId: string) => string,
    private onResults?: OnResults,
  ) {}

  register(mod: PgModule): void {
    this.modules.set(mod.id, mod);
  }

  has(game: string): boolean {
    return this.modules.has(game);
  }

  private key = (game: string, room: string) => `${game}\u0000${room}`;

  private send: Send = (userId, msg) => {
    const raw = (msg as unknown as { raw?: string }).raw;
    if (raw !== undefined) this.hub.sendRaw(userId, raw);
    else this.hub.send(userId, msg);
  };

  join(userId: string, game: string, room: string, mode?: string, conn: unknown = null): 'ok' | 'full' | 'no_such_game' {
    const mod = this.modules.get(game);
    if (!mod) return 'no_such_game';
    const k = this.key(game, room);
    const prev = this.where.get(userId);
    if (prev && prev !== k) {
      // One lobby per player: joining another one leaves the old one for every tab, and they're told.
      const old = this.lobbies.get(prev);
      if (old) this.hub.send(userId, { t: 'pg-left', game: old.mod.id, room: old.room });
      old?.leave(userId);
      this.where.delete(userId);
      this.holders.delete(userId);
    }
    let lobby = this.lobbies.get(k);
    if (!lobby) {
      const m = mode && mod.modes.includes(mode) ? mode : mod.modes[0] ?? 'default';
      lobby = new Lobby(mod, room, m, this.send, () => this.summaryChanged(room), () => {
        this.lobbies.delete(k);
        this.summaryChanged(room);
      }, this.onResults);
      this.lobbies.set(k, lobby);
    }
    const r = lobby.join({ id: userId, name: this.nameOf(userId) });
    if (r === 'ok') {
      this.where.set(userId, k);
      let set = this.holders.get(userId);
      if (!set) this.holders.set(userId, (set = new Set()));
      set.add(conn);
    }
    return r;
  }

  /** One tab/device closed the game; the player leaves once no other connection has it open. */
  leave(userId: string, game: string, room: string, conn: unknown = null): void {
    const k = this.key(game, room);
    if (this.where.get(userId) !== k) return;
    const set = this.holders.get(userId);
    set?.delete(conn);
    if (set?.size) return;
    this.leaveAll(userId);
  }

  /** A connection closed: drop it as a holder (and leave if it was the last one). */
  dropConn(userId: string, conn: unknown): void {
    const set = this.holders.get(userId);
    if (!set?.delete(conn) || set.size) return;
    this.leaveAll(userId);
  }

  /** The player leaves their lobby whatever connections still have it open (e.g. the last one closed). */
  leaveAll(userId: string): void {
    const k = this.where.get(userId);
    this.holders.delete(userId);
    if (!k) return;
    this.where.delete(userId);
    this.lobbies.get(k)?.leave(userId);
  }

  input(userId: string, game: string, room: string, input: unknown): void {
    const k = this.key(game, room);
    if (this.where.get(userId) !== k) return;
    this.lobbies.get(k)?.input(userId, input);
  }

  summary(): PgSummary[] {
    return [...this.lobbies.values()]
      .filter((l) => l.room === 'public')
      .map((l) => ({ game: l.mod.id, members: l.members.size, phase: l.phase }));
  }

  private summaryChanged(room: string) {
    if (room === 'public') this.hub.broadcast({ t: 'pg-summary', games: this.summary() });
  }

  /** For tests: the lobby object. */
  lobby(game: string, room = 'public') {
    return this.lobbies.get(this.key(game, room));
  }

  stopAll(): void {
    for (const l of this.lobbies.values()) l.stop();
    this.lobbies.clear();
    this.where.clear();
    this.holders.clear();
  }
}
