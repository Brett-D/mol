import './bomber/bomber.css';
import * as S from '@mol/shared/bomber';
import type { PgLobbyState } from '@mol/shared/protocol';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { usePublicGame } from '../../state/publicGames.ts';
import { Displaced } from './displaced.tsx';
import { me, userName, users } from '../../state/store.ts';
import { closeWin } from '../../state/windows.ts';
import { BuddyIcon, isPhone, useWin } from '../components/common.tsx';
import { Pad, Stats, TouchPad, useFrames, usePadKeys } from './bomber/controls.tsx';
import { drawMinimap, drawWorld } from './bomber/draw.ts';
import { Follower, type Pos } from './bomber/follow.ts';
import { COLOURS, TILE } from './bomber/sprites.ts';
import { PublicLeaderboard } from './leaderboard.tsx';

/**
 * Bomber Royale: Bomber Arena for up to 20 players in a public lobby, run by the server
 * (packages/server/src/games/bomber/royale.ts). We send our inputs ({ t, d, b }), follow the server's
 * snapshots (predicting our own movement), and scroll the view to follow our player, or whoever we
 * watch once we're out.
 */

const GAME = 'bomber-royale';
const FEED_MS = 6000;

interface FeedLine {
  text: string;
  at: number;
  mine: boolean;
}

class RoyaleClient {
  readonly pad = new Pad();
  f: Follower | null = null;
  ids: string[] = [];
  myId: string;
  names = new Map<string, string>();
  feed: FeedLine[] = [];
  /** Who knocked us out (we watch them), and who we chose to watch instead (-1: automatic). */
  killer: string | null = null;
  pick = -1;
  send: (input: unknown) => void = () => undefined;
  private timer = 0;
  private tickAt = 0;

  constructor(myId: string) {
    this.myId = myId;
  }

  start(): void {
    this.tickAt = performance.now();
    this.timer = window.setInterval(() => this.pump(), 15);
  }

  stop(): void {
    clearInterval(this.timer);
  }

  name(i: number): string {
    const id = this.ids[i] ?? '';
    return id === this.myId ? 'You' : this.names.get(id) || userName(id);
  }

  private pump(): void {
    const now = performance.now();
    let due = Math.floor((now - this.tickAt) / S.TICK_MS);
    if (due > 40) {
      this.tickAt = now - S.TICK_MS;
      due = 1;
    }
    const f = this.f;
    for (; due > 0; due--) {
      this.tickAt += S.TICK_MS;
      if (!f) continue;
      const d = this.pad.dir();
      const t = f.tick(d);
      const p = f.w.players[f.me];
      if (p && !p.out && (p.alive || f.w.phase === S.PH_COUNT) && f.shouldSend(d, this.pad.presses, now)) this.send({ t, d, b: this.pad.presses });
    }
  }

  onSnap(raw: unknown): void {
    if (!raw || typeof raw !== 'object') return;
    const s = raw as S.Snap & { sd?: unknown; ids?: unknown };
    const now = performance.now();
    if (typeof s.sd === 'number' && Array.isArray(s.ids) && s.ids.length >= 1 && s.ids.length <= S.ROYALE_MAX && s.ids.every((x) => typeof x === 'string')) {
      const ids = s.ids as string[];
      if (!this.f || this.f.w.seed !== s.sd || ids.join() !== this.ids.join()) {
        // A new round (its arena comes from the seed and the head count).
        this.ids = ids;
        const w = S.newRoyale(s.sd, ids.length);
        const meIdx = ids.indexOf(this.myId);
        if (this.f) this.f.reset(w, meIdx);
        else this.f = new Follower(w, meIdx, now);
        this.killer = null;
        this.pick = -1;
        this.feed = [];
      }
    }
    this.f?.apply(s, now);
  }

  onEvent(e: Record<string, unknown>): void {
    const v = typeof e.v === 'string' ? e.v : '';
    const by = typeof e.by === 'string' ? e.by : null;
    const nm = (id: string) => (id === this.myId ? 'You' : this.names.get(id) || userName(id));
    let text = '';
    if (e.k === 'ko') {
      if (v === this.myId) this.killer = by;
      text = by ? `${nm(by)} knocked out ${v === this.myId ? 'you' : nm(v)}` : `${nm(v)} ${v === this.myId ? 'are' : 'is'} out`;
    } else if (e.k === 'left') text = `${nm(v)} left`;
    if (!text) return;
    this.feed = [...this.feed.slice(-4), { text, at: performance.now(), mine: v === this.myId || by === this.myId }];
  }

  /** The player index the camera follows. */
  focus(): number {
    const f = this.f;
    if (!f) return -1;
    const w = f.w;
    const mine = w.players[f.me];
    if (mine && (mine.alive || w.phase !== S.PH_PLAY || performance.now() - (f.looks.deathAt[f.me] ?? 0) < 1500)) return f.me;
    if (this.pick >= 0 && w.players[this.pick]?.alive) return this.pick;
    const k = this.killer ? this.ids.indexOf(this.killer) : -1;
    if (k >= 0 && w.players[k]?.alive) return k;
    let best = -1;
    w.players.forEach((p, i) => {
      if (p.alive && (best < 0 || p.kills > w.players[best].kills)) best = i;
    });
    return best >= 0 ? best : Math.max(0, f.me);
  }

  /** Watch the next player still in. */
  watchNext(): void {
    const w = this.f?.w;
    if (!w) return;
    const from = this.focus();
    for (let k = 1; k <= w.n; k++) {
      const i = (from + k) % w.n;
      if (w.players[i].alive) {
        this.pick = i;
        return;
      }
    }
  }

  hudKey(): string {
    const f = this.f;
    if (!f) return `none|${Math.floor(performance.now() / 1000)}`;
    const w = f.w;
    const shrink = S.nextShrinkIn(w);
    return [
      w.seed,
      w.phase,
      w.round,
      Math.ceil(w.timer / 10),
      shrink < 0 ? -1 : Math.ceil(shrink / S.TICK_HZ),
      w.winner,
      f.synced,
      this.focus(),
      this.feed.length && this.feed[this.feed.length - 1].at,
      Math.floor(performance.now() / 1000),
      ...w.players.map((p) => `${+p.alive}${p.bombs}.${p.range}.${p.speed}.${p.kills}`),
    ].join('|');
  }
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function Hud({ cl }: { cl: RoyaleClient }) {
  const f = cl.f!;
  const w = f.w;
  const meP = w.players[f.me];
  const alive = S.alivePlayers(w);
  const shrink = S.nextShrinkIn(w);
  const closing = w.phase === S.PH_PLAY && shrink >= 0 && w.timer >= w.cfg.shrinkStart - w.cfg.warnT;
  let clock = '–';
  if (w.phase === S.PH_COUNT) clock = 'Ready';
  else if (w.phase === S.PH_PLAY) clock = shrink < 0 ? 'Closed!' : mmss(Math.ceil(shrink / S.TICK_HZ));
  const id = cl.ids[f.me];
  return (
    <div class="bomb-hud bomb-rhud">
      {meP && id ? (
        <div class={`bomb-pl me${meP.alive ? '' : ' dead'}`} style={`--pc:${COLOURS[f.me % COLOURS.length].main}`}>
          <BuddyIcon user={users.value.get(id)} class="bomb-face" />
          <div class="bomb-pl-info">
            <b class="bomb-name">{cl.names.get(id) || userName(id)}</b>
            <span class="bomb-kos">
              {meP.kills} KO{meP.kills === 1 ? '' : 's'}
              {!meP.alive && <small> · out</small>}
            </span>
            <Stats p={meP} />
          </div>
        </div>
      ) : (
        <div class="bomb-pl watching">
          <div class="bomb-pl-info">
            <b>Watching</b>
            <span class="muted">You'll play next round</span>
          </div>
        </div>
      )}
      <div class="bomb-left" title="Players still in">
        <small>Players left</small>
        <b>
          {alive}
          <span>/{w.n}</span>
        </b>
      </div>
      <div class={`bomb-clock${closing ? ' hurry' : ''}`} title={w.timer < w.cfg.shrinkStart ? 'Until the arena starts closing in' : 'Until the next ring closes'}>
        <small>{w.phase === S.PH_PLAY && w.shrink > 0 ? 'Next ring' : 'Arena closes'}</small>
        <span>{clock}</span>
      </div>
    </div>
  );
}

interface Banner {
  big: string;
  small?: string;
  count?: boolean;
}

function banner(cl: RoyaleClient, playing: boolean): Banner | null {
  const f = cl.f!;
  const w = f.w;
  if (!f.synced) return { big: 'Loading the arena…' };
  const meP = w.players[f.me];
  if (w.phase === S.PH_OVER || w.phase === S.PH_DONE) {
    if (w.winner === -2) return { big: 'Draw!', small: 'The last players went out together.' };
    if (w.winner >= 0) return { big: w.winner === f.me ? 'You win!' : `${cl.name(w.winner)} wins!`, small: `${w.players[w.winner].kills} KOs` };
    return null;
  }
  if (w.phase === S.PH_COUNT) return { big: 'Get ready', small: meP ? 'Find yourself: the yellow arrow' : 'Spectating', count: true };
  if (w.timer < 15) return { big: 'Go!', count: true };
  if (meP && !meP.alive && playing) return { big: '', small: `You're out. Watching ${cl.name(cl.focus())} · the next round starts automatically.` };
  if (w.shrink === 0 && w.timer >= w.cfg.shrinkStart - w.cfg.warnT && w.timer < w.cfg.shrinkStart + 20) return { big: 'The arena is closing in!', small: 'Stay away from the flashing edge.' };
  return null;
}

function ArenaView({ cl, playing }: { cl: RoyaleClient; playing: boolean }) {
  const win = useWin();
  const phone = isPhone();
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const mini = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0, dpr: 1 });
  const cam = useRef<{ x: number; y: number; at: number; seed: number } | null>(null);
  const miniAt = useRef(0);

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      setBox((o) => (o.w === Math.floor(r.width) && o.h === Math.floor(r.height) && o.dpr === dpr ? o : { w: Math.floor(r.width), h: Math.floor(r.height), dpr }));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Tiles of TILE*s CSS pixels: whole-number scaling on the desktop, about 11 tiles across on phones.
  const s = phone ? Math.max(1, box.w / (11 * TILE)) : Math.max(1, Math.min(4, Math.floor(Math.min(box.w / (13 * TILE), box.h / (11 * TILE)))));
  const k = Math.max(1, Math.round(s * box.dpr));
  const vw = Math.round(box.w * box.dpr);
  const vh = Math.round(box.h * box.dpr);
  const mpx = phone ? 2 : 3;

  useFrames(
    (now) => {
      const f = cl.f;
      const g = cv.current?.getContext('2d');
      if (!f || !g || !vw || !vh) return;
      const w = f.w;
      const T = TILE * k;
      const pos: Pos[] = f.positions(now);
      const at = pos[cl.focus()] ?? { x: (w.W * S.SUB) / 2, y: (w.H * S.SUB) / 2 };
      const clampTo = (v: number, size: number, view: number) => (size <= view ? (size - view) / 2 : Math.max(0, Math.min(size - view, v)));
      const tx = clampTo((at.x / S.SUB) * T - vw / 2, w.W * T, vw);
      const ty = clampTo((at.y / S.SUB) * T - vh / 2, w.H * T, vh);
      let c = cam.current;
      if (!c || c.seed !== w.seed) c = cam.current = { x: tx, y: ty, at: now, seed: w.seed };
      const a = 1 - Math.exp(-(now - c.at) / 90);
      c.x += (tx - c.x) * a;
      c.y += (ty - c.y) * a;
      c.at = now;
      drawWorld(g, w, { k, camX: c.x, camY: c.y, vw, vh, pos, deathAt: f.looks.deathAt, me: f.me, label: (i) => cl.name(i), marker: true }, now);
      const mg = mini.current?.getContext('2d');
      if (mg && now - miniAt.current > 120) {
        miniAt.current = now;
        drawMinimap(mg, w, mpx, f.me, pos, now);
        // The part of the arena on screen.
        mg.strokeStyle = 'rgba(255,255,255,0.8)';
        mg.lineWidth = 1;
        mg.strokeRect(Math.round((c.x / T) * mpx) + 0.5, Math.round((c.y / T) * mpx) + 0.5, Math.round((vw / T) * mpx), Math.round((vh / T) * mpx));
      }
    },
    [cl, k, vw, vh, mpx],
  );

  usePadKeys(cl.pad, win.id);

  const f = cl.f!;
  const b = banner(cl, playing);
  const meP = f.w.players[f.me];
  const watching = !meP || (!meP.alive && f.w.phase === S.PH_PLAY);
  const now = performance.now();
  return (
    <>
      <Hud cl={cl} />
      <div class="bomb-arena" ref={wrap}>
        <canvas ref={cv} class="bomb-canvas bomb-view" width={vw} height={vh} style={{ width: `${box.w}px`, height: `${box.h}px` }} />
        <canvas ref={mini} class="bomb-mini" width={f.w.W * mpx} height={f.w.H * mpx} />
        <div class="bomb-feed">
          {cl.feed
            .filter((l) => now - l.at < FEED_MS)
            .map((l) => (
              <div key={l.at} class={l.mine ? 'mine' : ''}>
                {l.text}
              </div>
            ))}
        </div>
        {b && (b.big || b.small) && (
          <div class={`bomb-banner${b.count ? ' count' : ''}`}>
            {b.big && <b>{b.big}</b>}
            {b.small && <small>{b.small}</small>}
          </div>
        )}
        {watching && f.w.phase === S.PH_PLAY && S.alivePlayers(f.w) > 1 && (
          <button class="btn bomb-next" onClick={() => cl.watchNext()}>
            Watch someone else
          </button>
        )}
        {!meP && <div class="bomb-note">A round is under way: you'll play in the next one. Next round starts automatically.</div>}
      </div>
      {phone ? <TouchPad pad={cl.pad} /> : <div class="bomb-help">Arrow keys or WASD to move · Space to drop a bomb · Public game lobby</div>}
    </>
  );
}

function RankingList({ lobby, cl }: { lobby: PgLobbyState; cl: RoyaleClient }) {
  return (
    <ol class="bomb-ranking">
      {(lobby.results ?? []).map((r) => (
        <li key={r.id} class={r.id === cl.myId ? 'me' : ''}>
          <span>{r.id === cl.myId ? 'You' : cl.names.get(r.id) || userName(r.id)}</span>
          <small>{r.score}</small>
        </li>
      ))}
    </ol>
  );
}

function LobbyPanel({ lobby, cl }: { lobby: PgLobbyState; cl: RoyaleClient }) {
  const win = useWin();
  const left = lobby.countdownEndsAt ? Math.max(0, Math.ceil((lobby.countdownEndsAt - Date.now()) / 1000)) : null;
  const status =
    lobby.phase === 'countdown' && left !== null
      ? `Next round in ${left} s`
      : lobby.phase === 'results'
        ? 'Round over! The next one starts automatically.'
        : lobby.phase === 'playing'
          ? 'A round is under way…'
          : `Waiting for players (${lobby.members.length}/${lobby.min} to start)`;
  return (
    <div class="bomb-panel">
      <div class="bomb-title">
        <b>Bomber Royale</b>
        <i class="bomb-public">Public game lobby</i>
      </div>
      <div class={`bomb-status${lobby.phase === 'countdown' ? ' count' : ''}`}>{status}</div>
      <div class="bomb-cols">
        <div>
          {lobby.phase === 'results' && lobby.results?.length ? (
            <>
              <b>Round {lobby.round}</b>
              <RankingList lobby={lobby} cl={cl} />
            </>
          ) : (
            <>
              <b>
                In the lobby ({lobby.members.length}/{lobby.max})
              </b>
              <ul class="bomb-members">
                {lobby.members.map((m) => (
                  <li key={m.id} class={m.id === cl.myId ? 'me' : ''}>
                    {m.id === cl.myId ? `${m.name} (you)` : m.name}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        <div>
          <b>Best bombers</b>
          <PublicLeaderboard game={GAME} mode={lobby.mode} refresh={lobby.round} limit={8} />
        </div>
      </div>
      <div class="bomb-howto">
        <div>Up to 20 players in one big arena. Blast crates for power-ups and knock everyone else out; you're shielded for the first 3 seconds.</div>
        <div>After a minute the arena closes in ring by ring, so keep moving. Last one standing wins.</div>
        <div class="muted">{isPhone() ? 'Use the pad to move and the Bomb button to drop a bomb.' : 'Arrow keys or WASD to move, Space to drop a bomb.'} Close the window to leave.</div>
      </div>
      <div class="row bomb-panel-btns">
        <button class="btn" onClick={() => closeWin(win.id)}>
          Leave
        </button>
      </div>
    </div>
  );
}

export default function BomberRoyale() {
  const myId = me.value?.id ?? '';
  const ref = useRef<RoyaleClient | null>(null);
  const cl = (ref.current ??= new RoyaleClient(myId));
  const [, redraw] = useState(0);
  const pg = usePublicGame(GAME, 'public', {
    onSnap: (_tick, snap) => cl.onSnap(snap),
    onEvent: (e) => cl.onEvent(e),
  });
  cl.send = pg.input;
  const lobby = pg.lobby;
  for (const m of lobby?.members ?? []) cl.names.set(m.id, m.name);

  useEffect(() => {
    cl.start();
    let last = '';
    const t = setInterval(() => {
      const key = cl.hudKey();
      if (key !== last) {
        last = key;
        redraw((n) => n + 1);
      }
    }, 100);
    return () => {
      cl.stop();
      clearInterval(t);
    };
  }, [cl]);

  const phone = isPhone();
  const playing = !!lobby && lobby.phase === 'playing';
  // Until the new round's first full snapshot arrives, keep showing the lobby (not the last round's arena).
  const fresh = !!cl.f && (!playing || typeof lobby?.seed !== 'number' || cl.f.w.seed === lobby.seed);
  const showWorld = !!cl.f && cl.f.synced && fresh;
  const panel = lobby && (lobby.phase !== 'playing' || !showWorld) && <LobbyPanel lobby={lobby} cl={cl} />;
  if (pg.displaced || pg.error) return <Displaced pg={pg} name="Bomber Royale" />;
  return (
    <div class={`bomb-root bomb-royale${phone ? ' bomb-phone' : ''}`}>
      {!lobby ? (
        <div class="pad">Joining Bomber Royale…</div>
      ) : showWorld ? (
        <>
          <ArenaView cl={cl} playing={playing && lobby.playing.includes(myId)} />
          {panel && <div class="bomb-overlay">{panel}</div>}
        </>
      ) : (
        <div class="bomb-lobby-bg">{panel}</div>
      )}
    </div>
  );
}
