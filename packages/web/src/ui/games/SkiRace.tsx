import { useSignal } from '@preact/signals';
import { rankingOf } from './match.ts';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { usePublicGame } from '../../state/publicGames.ts';
import { Displaced } from './displaced.tsx';
import { me, userName } from '../../state/store.ts';
import { closeWin } from '../../state/windows.ts';
import { isPhone, useWin } from '../components/common.tsx';
import { PublicLeaderboard } from './leaderboard.tsx';
import { GONE_MS, Lobby, useMatchRoom } from './lobby.tsx';
import { inviteToGame } from './multi.tsx';
import { askTilt, canvasPointer, SkiPad, tiltAvailable, useSkiKeys, useTilt } from './ski/controls.tsx';
import { RACE_M, SLALOM_PENALTY_MS, STEP_MS, TRICKS, caughtBy, distanceM, raceTime, speedKmh, step, type Fx, type GameState, type Skier, type SkierWire } from './ski/engine.ts';
import {
  COUNTDOWN_MS,
  GHOST_DELAY_MS,
  RACE_BEAST_M,
  REPORT_MS,
  STALE_MS,
  addReport,
  asRaceMode,
  boardRows,
  finalRanking,
  fmtTime,
  ghostAt,
  goFromCountdown,
  latest,
  leaderOf,
  liveOrder,
  markDone,
  matchOver,
  newChaser,
  newRaceGame,
  ordinal,
  packSkier,
  scoreText,
  stepChaser,
  type Chaser,
  type Field,
  type Pos,
  type RaceMode,
  type Standing,
} from './ski/race.ts';
import { SKIER_PALETTES } from './ski/sprites.ts';
import { MUTE_KEY, newRig, readStore, recordTrail, render, Sfx, sizeRig, takeInput, writeStore, type Ghost, type Rig } from './ski/view.ts';
import './ski/ski.css';
import './ski/race.css';

/**
 * MOL Ski Race: everyone skis the same seeded course live and sees the others as ghosts. Each client
 * simulates only its own skier (ski/engine.ts) and reports it ~10 times a second; the transport is either
 * a chat match (end-to-end encrypted relay, a host player decides the end) or the server-run public
 * lobby "MOL Ski Open". In Longest Run, the snow beast chases whoever is in the lead.
 */
export default function SkiRace() {
  const win = useWin();
  return win.props.game === 'ski-open' ? <OpenRace /> : <ChatRace />;
}

const MODE_NAMES: Record<RaceMode, string> = {
  race: `Race to the finish (${RACE_M} m)`,
  slalom: 'Slalom (gates)',
  long: 'Longest run (the beast chases the leader)',
};

const MODE_HELP: Record<RaceMode, string> = {
  race: `First to the finish line ${RACE_M} m down wins. Crashes cost time, not the race.`,
  slalom: `Pass left of blue flags and right of red ones. Each missed gate adds ${SLALOM_PENALTY_MS / 1000} s. Fastest time wins.`,
  long: `Go as far as you can: one crash and your run is over. After ${RACE_BEAST_M} m the snow beast wakes up and chases whoever is in the lead.`,
};

const shortName = (n: string) => (n.length > 14 ? `${n.slice(0, 13)}…` : n);

type Ranking = { id: string; score: string }[];

// ---------- the race itself (shared by both transports) ----------

interface RaceProps {
  seed: number;
  mode: RaceMode;
  myId: string;
  /** Local wall-clock ms when the race starts (GO); null = not known yet. */
  goAt: number | null;
  /** False = watching only (the public lobby, if you came in mid-round). */
  racing: boolean;
  racers: string[];
  /** Everyone's reports, fed by the transport. */
  field: Field;
  name: (id: string) => string;
  sendPos: (wire: SkierWire, m: number) => void;
  sendDone: (score: number, m: number) => void;
  /** The round is over (results showing): stop and just show the overlay. */
  frozen?: boolean;
  /** Status line for spectators (e.g. "You'll join the next round"). */
  banner?: string;
  overlay?: ComponentChildren;
}

interface Row {
  id: string;
  place: number;
  name: string;
  score: string;
  me: boolean;
  done: boolean;
}

interface RaceHud {
  place: string;
  time: string;
  dist: string;
  speed: string;
  gates: string;
  rows: Row[];
  status: string;
}

function RaceView(props: RaceProps) {
  const win = useWin();
  const phone = isPhone();
  const P = useRef(props);
  P.current = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rigRef = useRef<Rig | null>(null);
  rigRef.current ??= newRig();
  const rig = rigRef.current;
  const gameRef = useRef<GameState | null>(null);
  gameRef.current ??= newRaceGame(props.seed, props.mode);
  const chaser = useRef<Chaser>(newChaser());
  const sfxRef = useRef<Sfx | null>(null);
  sfxRef.current ??= new Sfx();
  /** My final score once I'm done, and when (performance.now()). */
  const myDone = useRef<{ score: number; at: number } | null>(null);

  const muted = useSignal(readStore(MUTE_KEY) === '1');
  const tilt = useSignal(false);
  const count = useSignal<string | null>(null);
  const toast = useSignal<{ text: string; id: number } | null>(null);
  const hud = useSignal<RaceHud>({ place: '-', time: '0:00.0', dist: '0 m', speed: '0 km/h', gates: '', rows: [], status: '' });
  sfxRef.current.muted = muted.value;
  const showToast = (text: string) => (toast.value = { text, id: (toast.value?.id ?? 0) + 1 });

  const going = () => {
    const q = P.current;
    return q.goAt !== null && Date.now() >= q.goAt;
  };
  const steer = () => {
    const q = P.current;
    return q.racing && !q.frozen && myDone.current === null && going() && gameRef.current!.status === 'play';
  };

  const palette = (id: string) => {
    const ids = [...new Set(P.current.racers)].filter((x) => x !== P.current.myId).sort();
    const i = ids.indexOf(id);
    return 1 + ((i < 0 ? ids.length : i) % (SKIER_PALETTES - 1));
  };

  useEffect(() => {
    const canvas = canvasRef.current!;
    const root = rootRef.current!;
    const ctx = canvas.getContext('2d')!;
    const resize = () => sizeRig(rig, root, canvas, isPhone());
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(root);
    const sfx = sfxRef.current!;
    // Works if the player has already interacted with the page (they did, to open the race).
    sfx.unlock();

    let raf = 0;
    let last = 0;
    let acc = 0;
    let hudAt = 0;
    let reportAt = 0;
    let doneSentAt = 0;
    let lastCount = '';
    let lastTarget: string | null = null;

    const finishMe = (score: number, why: string) => {
      const q = P.current;
      const s = gameRef.current!;
      const now = performance.now();
      const m = distanceM(s.player);
      const wire = packSkier(s);
      myDone.current = { score, at: now };
      addReport(q.field, q.myId, wire, m, now);
      markDone(q.field, q.myId, score, m, now);
      q.sendPos(wire, m);
      q.sendDone(score, m);
      doneSentAt = now;
      showToast(why);
      rig.queue = [];
      rig.downHeld = false;
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = last ? Math.min(100, now - last) : 0;
      last = now;
      const q = P.current;
      const f = q.field;
      const me = q.myId;
      const isGoing = going();
      let s = gameRef.current!;

      // countdown: 3, 2, 1, GO!
      if (q.goAt !== null && !q.frozen) {
        const left = q.goAt - Date.now();
        const c = left > 3000 ? '' : left > 0 ? String(Math.ceil(left / 1000)) : left > -900 ? 'GO!' : '';
        if (c !== lastCount) {
          lastCount = c;
          count.value = c || null;
          if (c === 'GO!') sfx.tone(880, 0.35, 'square', 0.05);
          else if (c) sfx.tone(440, 0.12, 'square', 0.05);
        }
      } else if (lastCount) {
        lastCount = '';
        count.value = null;
      }

      // the others, as they were GHOST_DELAY_MS ago
      const ghostTime = now - GHOST_DELAY_MS;
      const ghosts: Ghost[] = [];
      const gpos = new Map<string, Skier>();
      for (const r of f.values()) {
        if (r.id === me) continue;
        const g = ghostAt(r, ghostTime);
        if (!g) continue;
        gpos.set(r.id, g.s);
        ghosts.push({ id: r.id, name: shortName(q.name(r.id)), s: g.s, t: g.t, palette: palette(r.id), out: r.done !== null });
      }
      const stale = (id: string) => now - (f.get(id)?.seenAt ?? 0) > STALE_MS;
      const isOut = (id: string) => (id === me ? myDone.current !== null || !q.racing : f.get(id)?.done != null || stale(id));

      if (!q.frozen) {
        acc += dt;
        const fxs = new Set<Fx>();
        while (acc >= STEP_MS) {
          acc -= STEP_MS;
          // my skier (after I'm done, only to let the beast's catch animation play out)
          if (q.racing && isGoing && (myDone.current === null || s.status !== 'play')) {
            const prev = s;
            s = step(prev, myDone.current === null ? takeInput(rig, prev.player, isPhone()) : {}, STEP_MS);
            for (const x of s.fx) fxs.add(x);
            if (s.player.style > prev.player.style) showToast(`+${s.player.style - prev.player.style} style`);
            recordTrail(rig, s);
            gameRef.current = s;
            if (myDone.current === null) {
              if (s.status === 'finished') finishMe(raceTime(s), q.mode === 'slalom' ? `Finished! ${fmtTime(raceTime(s))} with penalties` : `Finished in ${fmtTime(raceTime(s))}!`);
              else if (q.mode === 'long' && s.fx.includes('crash')) finishMe(distanceM(s.player), `Wipeout! Your run ends at ${distanceM(s.player)} m`);
            }
          }
          // the beast chases the leader
          if (q.mode === 'long' && isGoing) {
            const cands: Pos[] = [];
            if (!isOut(me) && s.status === 'play') cands.push({ id: me, x: s.player.x, y: s.player.y });
            for (const r of f.values()) {
              if (r.id === me || isOut(r.id)) continue;
              const l = latest(r);
              if (l) cands.push({ id: r.id, x: l.x, y: l.y });
            }
            const lead = leaderOf(cands);
            const gp = lead && lead.id !== me ? gpos.get(lead.id) : undefined;
            const target = lead && gp ? { id: lead.id, x: gp.x, y: gp.y } : lead;
            const res = stepChaser(chaser.current, q.seed, target, STEP_MS, isOut);
            chaser.current = res.c;
            if (res.woke) fxs.add('beast');
            if (res.reached === me && myDone.current === null && s.status === 'play') {
              s = caughtBy(s, res.c.b!);
              gameRef.current = s;
              fxs.add('caught');
              finishMe(distanceM(s.player), `Caught by the snow beast at ${distanceM(s.player)} m!`);
            }
          }
        }
        const tgt = chaser.current.b ? chaser.current.target : null;
        if (tgt && tgt !== lastTarget) showToast(tgt === me ? 'The snow beast is after YOU! Tuck!' : `The snow beast is chasing ${shortName(q.name(tgt))}!`);
        lastTarget = tgt;
        for (const x of fxs) {
          sfx.play(x);
          if (x === 'miss') showToast(`Missed gate! +${SLALOM_PENALTY_MS / 1000} s`);
          if (x === 'trick') {
            const tr = TRICKS[s.player.trick];
            if (tr) showToast(tr.name);
          }
        }

        // report myself (~10 Hz), and keep repeating "done" for anyone who missed it
        if (q.racing && now - reportAt >= REPORT_MS) {
          reportAt = now;
          const wire = packSkier(s);
          const m = distanceM(s.player);
          if (myDone.current === null) {
            addReport(f, me, wire, m, now);
            if (isGoing) q.sendPos(wire, m);
          }
        }
        if (myDone.current !== null && now - doneSentAt > 2000) {
          doneSentAt = now;
          q.sendDone(myDone.current.score, distanceM(s.player));
        }
      }

      // camera: me, or the leader's ghost once I'm done (or just watching)
      const d = myDone.current;
      const watching = !q.racing || (d !== null && now - d.at > (s.status === 'caught' ? 3000 : 1800));
      let cam: { x: number; y: number } | null = null;
      if (watching) {
        let best: Ghost | null = null;
        for (const g of ghosts) if (!best || (best.out && !g.out) || (best.out === g.out && g.s.y > best.s.y)) best = g;
        if (best) cam = { x: best.s.x, y: best.s.y };
        else if (!q.racing) cam = { x: 0, y: 0 };
      }
      render(rig, ctx, s, { ghosts, cam, hideMe: !q.racing, myName: q.racing ? 'You' : undefined, beast: q.mode === 'long' ? chaser.current.b : null });

      if (now - hudAt > 100) {
        hudAt = now;
        const ids = new Set([...q.racers, ...(q.racing ? [me] : [])]);
        const list: Standing[] = [...ids].map((id) => {
          const r = f.get(id);
          return { id, m: r?.m ?? 0, done: r?.done ?? null, doneAt: r?.doneAt ?? 0 };
        });
        const order = liveOrder(q.mode, list);
        const mine = order.findIndex((x) => x.id === me);
        const p = s.player;
        let status = '';
        if (!q.racing) status = q.banner ?? 'Watching';
        else if (d !== null) {
          const what = q.mode === 'long' ? `${s.status === 'caught' ? 'Caught' : 'Out'} at ${Math.round(d.score)} m` : `Finished: ${fmtTime(d.score)}`;
          status = `${what}${watching ? ' · watching the leader' : ''}`;
        } else if (q.goAt === null) status = 'Waiting for the start...';
        hud.value = {
          place: q.racing && mine >= 0 ? `${ordinal(mine + 1)} of ${order.length}` : '-',
          time: fmtTime(q.racing && isGoing ? raceTime(s) : 0),
          dist: q.mode === 'race' ? `${distanceM(p)} / ${RACE_M} m` : `${distanceM(p)} m`,
          speed: `${speedKmh(p)} km/h`,
          gates: `${s.gate}/${s.course.gates.length}${s.gatesMissed ? ` (${s.gatesMissed} missed)` : ''}`,
          rows: boardRows(order, me, 5).map(({ place, s: st }) => ({
            id: st.id,
            place,
            name: st.id === me ? 'You' : shortName(q.name(st.id)),
            score: scoreText(q.mode, st),
            me: st.id === me,
            done: st.done !== null,
          })),
          status,
        };
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  useSkiKeys(rig, win.id, steer, () => {
    sfxRef.current!.unlock();
    return false;
  });
  useTilt(rig, tilt.value);

  const toggleMute = () => {
    muted.value = !muted.value;
    writeStore(MUTE_KEY, muted.value ? '1' : '0');
  };
  const toggleTilt = async () => {
    if (tilt.value) tilt.value = false;
    else tilt.value = await askTilt();
  };

  const h = hud.value;
  const racingNow = props.racing && !props.frozen && myDone.current === null;
  return (
    <div class={`ski-root ski-race${phone ? ' ski-phone' : ''}`} ref={rootRef} tabIndex={-1} onPointerDown={() => sfxRef.current!.unlock()}>
      <canvas class="ski-canvas" ref={canvasRef} {...canvasPointer(rig, canvasRef, steer)} />
      <div class="ski-hud">
        {props.racing && (
          <div class="ski-place">
            <span>Place</span>
            <b>{h.place}</b>
          </div>
        )}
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
        {props.mode === 'slalom' && (
          <div>
            <span>Gates</span>
            <b>{h.gates}</b>
          </div>
        )}
      </div>
      <div class="ski-board">
        <div class="ski-board-head">
          <b>Leaderboard</b>
          <button class={`ski-mini${muted.value ? '' : ' on'}`} title={muted.value ? 'Sound is off' : 'Sound is on'} aria-label="Sound" aria-pressed={!muted.value} onClick={toggleMute}>
            ♪
          </button>
          {phone && tiltAvailable() && (
            <button class={`ski-mini${tilt.value ? ' on' : ''}`} title="Tilt to steer" aria-pressed={tilt.value} onClick={() => void toggleTilt()}>
              Tilt
            </button>
          )}
        </div>
        {h.rows.map((r) => (
          <div key={r.id} class={`ski-board-row${r.me ? ' me' : ''}${r.done ? (props.mode === 'long' ? ' out' : ' done') : ''}`}>
            <span class="pl">{r.place}</span>
            <span class="nm">{r.name}</span>
            <span class="sc">{r.score}</span>
          </div>
        ))}
      </div>
      {count.value && (
        <div class={`ski-count${count.value === 'GO!' ? ' go' : ''}`} key={count.value}>
          {count.value}
        </div>
      )}
      {toast.value && !props.frozen && (
        <div class="ski-toast" key={toast.value.id}>
          {toast.value.text}
        </div>
      )}
      {h.status && !props.frozen && <div class="ski-banner">{h.status}</div>}
      {phone && racingNow && <SkiPad rig={rig} steer={steer} />}
      {props.overlay}
    </div>
  );
}

function RankingTable({ ranking, myId, name }: { ranking: Ranking; myId: string; name: (id: string) => string }) {
  return (
    <table class="ski-results">
      <tbody>
        {ranking.map((r, i) => (
          <tr key={r.id} class={r.id === myId ? 'me' : ''}>
            <td>{ordinal(i + 1)}</td>
            <td>{r.id === myId ? 'You' : name(r.id)}</td>
            <td>{r.score}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------- transport 1: a match started from a chat (end-to-end encrypted relay) ----------

function ChatRace() {
  const win = useWin();
  const field = useRef<Field>(new Map());
  const [goAt, setGoAt] = useState<number | null>(null);
  const goRef = useRef<{ at: number; sent: number } | null>(null);
  const posted = useRef(false);
  const roomRef = useRef<ReturnType<typeof useMatchRoom> | null>(null);

  const setGo = (at: number) => {
    if (goRef.current) return;
    const now = Date.now();
    goRef.current = { at, sent: 0 };
    // Clock skew: a start far in the future can't be right, so count down from now instead.
    setGoAt(at - now > 8000 ? now + 4000 : at);
  };

  const room = useMatchRoom((from, p) => {
    const r = roomRef.current;
    const now = performance.now();
    const mode = asRaceMode(r?.match?.mode);
    if (p.k === 'pos') addReport(field.current, from, p.s, p.m, now);
    else if (p.k === 'done') markDone(field.current, from, mode === 'long' ? p.m : p.ms, p.m, now);
    else if (p.k === 'go' && from === r?.match?.host && typeof p.at === 'number' && Number.isFinite(p.at)) setGo(p.at);
    else if (p.k === 'go?' && r?.isHost && goRef.current) r.send('go', { at: goRef.current.at });
  });
  roomRef.current = room;
  const { match, myId, isHost } = room;
  const mode = asRaceMode(match?.mode);
  const started = !!match?.started;
  const over = !!match?.results;

  // The host starts the clock (and repeats it a few times); everyone else asks until they have it.
  useEffect(() => {
    if (!started || over) return;
    if (isHost && !goRef.current) {
      const at = Date.now() + 4000;
      setGo(at);
      room.send('go', { at });
    }
    const t = setInterval(() => {
      const r = roomRef.current!;
      const g = goRef.current;
      if (r.isHost && g && g.sent < 5) {
        g.sent++;
        r.send('go', { at: g.at });
      } else if (!r.isHost && !g) r.send('go?');
    }, 2000);
    return () => clearInterval(t);
  }, [started, over, isHost]);

  // The host ends the race: everyone done or gone, or the time cap.
  useEffect(() => {
    if (!isHost || !started || over || goAt === null) return;
    const t = setInterval(() => {
      const r = roomRef.current!;
      const m = r.match;
      if (!m || m.results || posted.current) return;
      const f = field.current;
      if (!matchOver(m.players, f, r.here, Date.now() - goAt, GONE_MS)) return;
      posted.current = true;
      const list: Standing[] = m.players.map((id) => ({ id, m: f.get(id)?.m ?? 0, done: f.get(id)?.done ?? null, doneAt: f.get(id)?.doneAt ?? 0 }));
      void r.finish(finalRanking(asRaceMode(m.mode), list)).catch(() => (posted.current = false));
    }, 1000);
    return () => clearInterval(t);
  }, [isHost, started, over, goAt]);

  if (!match || !match.started || match.cancelled)
    return (
      <Lobby room={room}>
        <p class="ski-lobby-help">{MODE_HELP[mode]}</p>
      </Lobby>
    );

  const ranking: Ranking | null = match.results ? rankingOf(match.results.ranking) : null;
  const racing = match.players.includes(myId);
  return (
    <RaceView
      key={match.session}
      seed={match.seed}
      mode={mode}
      myId={myId}
      goAt={goAt}
      racing={racing}
      racers={match.players}
      field={field.current}
      name={userName}
      sendPos={(s, m) => room.send('pos', { s, m })}
      sendDone={(score, m) => room.send('done', mode === 'long' ? { m: score } : { ms: score, m })}
      frozen={!!ranking}
      banner={racing ? undefined : 'Watching'}
      overlay={
        ranking && (
          <div class="ski-overlay">
            <div class="ski-panel">
              <div class="ski-title">MOL Ski Race results</div>
              <RankingTable ranking={ranking} myId={myId} name={userName} />
              <p class="muted">The results are in the chat too.</p>
              <div class="ski-buttons">
                <button class="btn" onClick={() => void inviteToGame(match.convId, match.game, match.mode)}>
                  Rematch
                </button>
                <button class="btn" onClick={() => closeWin(win.id)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        )
      }
    />
  );
}

// ---------- transport 2: the server-run public lobby, MOL Ski Open ----------

interface OpenCourse {
  seed: number;
  mode: RaceMode;
  goAt: number;
}

function OpenRace() {
  const myId = me.value?.id ?? '';
  const field = useRef<Field>(new Map());
  const [course, setCourse] = useState<OpenCourse | null>(null);
  const courseRef = useRef(course);
  const [, tick] = useState(0);

  const adopt = (seed: number, mode: unknown, goAt: number) => {
    if (courseRef.current?.seed === seed) return;
    field.current = new Map();
    const c = { seed, mode: asRaceMode(mode), goAt };
    courseRef.current = c;
    setCourse(c);
  };

  // Snapshot: { seed, mode, p: { [userId]: [SkierWire | null, metres, doneScore | null] } }
  const pg = usePublicGame('ski-open', 'public', {
    onSnap: (_tick, snap) => {
      if (!snap || typeof snap !== 'object') return;
      const sn = snap as { seed?: unknown; mode?: unknown; p?: unknown };
      if (typeof sn.seed !== 'number' || !sn.p || typeof sn.p !== 'object') return;
      // Fallback when the lobby didn't give us the seed: count down 3-2-1 from the round's first snapshot.
      adopt(sn.seed, sn.mode, Date.now() + COUNTDOWN_MS);
      const now = performance.now();
      for (const [id, v] of Object.entries(sn.p as Record<string, unknown>)) {
        if (id === myId || !Array.isArray(v)) continue;
        addReport(field.current, id, v[0], v[1], now);
        if (v[2] !== null && v[2] !== undefined) markDone(field.current, id, v[2], v[1], now);
      }
    },
  });
  const lobby = pg.lobby;
  const phase = lobby?.phase;
  const lobbySeed = lobby?.seed;

  // The course is known from the countdown on, so GO lands on the server's countdown end; waiting = no course.
  useEffect(() => {
    if (phase === 'waiting') {
      courseRef.current = null;
      setCourse(null);
    } else if ((phase === 'countdown' || phase === 'playing') && typeof lobbySeed === 'number') {
      adopt(lobbySeed, lobby!.mode, phase === 'countdown' ? goFromCountdown(lobby!.countdownEndsAt, Date.now()) : Date.now() + COUNTDOWN_MS);
    }
  }, [phase, lobbySeed]);

  // Tick the lobby countdown.
  useEffect(() => {
    if (phase !== 'countdown') return;
    const t = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(t);
  }, [phase]);

  const names = new Map((lobby?.members ?? []).map((m) => [m.id, m.name]));
  const name = (id: string) => names.get(id) || userName(id);

  if (pg.displaced || pg.error) return <Displaced pg={pg} name="MOL Ski Open" />;
  if (!lobby) return <div class="pad ski-open-wait">Joining MOL Ski Open...</div>;
  const mode = asRaceMode(course?.mode ?? lobby.mode);
  const board = <PublicLeaderboard game="ski-open" mode={lobby.mode} refresh={lobby.round} />;
  const left = lobby.countdownEndsAt ? Math.max(0, Math.ceil((lobby.countdownEndsAt - Date.now()) / 1000)) : null;

  const lobbyPanel = (
    <div class="ski-overlay">
      <div class="ski-panel ski-wide">
        <div class="ski-title">MOL Ski Open</div>
        <div class="ski-public">Public game lobby</div>
        <div class="ski-open-mode">
          <b>{MODE_NAMES[mode]}</b>
          <div class="muted">{MODE_HELP[mode]}</div>
        </div>
        <div class="ski-open-count">
          {phase === 'countdown' && left !== null
            ? `Next round in ${left} s`
            : phase === 'playing'
              ? 'A round is under way. Getting the course...'
              : phase === 'results'
                ? 'Round over. The next one starts soon.'
                : `Waiting for skiers (${lobby.members.length}/${lobby.min} to start)`}
        </div>
        <div class="ski-cols">
          <div class="ski-open-members">
            <b>
              On the slope ({lobby.members.length}/{lobby.max})
            </b>
            <ul>
              {lobby.members.map((m) => (
                <li key={m.id} class={m.id === myId ? 'me' : ''}>
                  {m.id === myId ? `${m.name} (you)` : m.name}
                </li>
              ))}
            </ul>
            {phase === 'results' && lobby.results && (
              <>
                <b>Last round</b>
                <RankingTable ranking={lobby.results} myId={myId} name={name} />
              </>
            )}
          </div>
          <div>
            <b>Best skiers</b>
            {board}
          </div>
        </div>
        <p class="muted ski-open-tip">{isPhone() ? 'Drag to steer; buttons to turn and jump.' : 'Arrows or mouse to steer, Space to jump.'} Close the window to leave.</p>
      </div>
    </div>
  );

  if (phase !== 'waiting' && course) {
    // During the countdown, the round's skiers will be the first `max` members (as on the server).
    const racers = phase === 'countdown' ? lobby.members.slice(0, lobby.max).map((m) => m.id) : lobby.playing;
    const racing = racers.includes(myId);
    // The lobby stays up until the last few seconds, then the course shows for 3-2-1-GO.
    const showLobby = phase === 'countdown' && course.goAt - Date.now() > COUNTDOWN_MS + 500;
    return (
      <RaceView
        key={course.seed}
        seed={course.seed}
        mode={course.mode}
        myId={myId}
        goAt={course.goAt}
        racing={racing}
        racers={racers}
        field={field.current}
        name={name}
        sendPos={(s, m) => pg.input({ s, m })}
        sendDone={(score, m) => pg.input({ m, done: course.mode === 'long' ? { m: score } : { ms: score } })}
        frozen={phase === 'results'}
        banner={racing ? undefined : "You'll join the next round"}
        overlay={
          showLobby
            ? lobbyPanel
            : phase === 'results' && (
                <div class="ski-overlay">
                  <div class="ski-panel ski-wide">
                    <div class="ski-title">MOL Ski Open · round {lobby.round}</div>
                    <div class="ski-public">Public game lobby</div>
                    <div class="ski-cols">
                      <div>
                        <b>This round</b>
                        <RankingTable ranking={lobby.results ?? []} myId={myId} name={name} />
                      </div>
                      <div>
                        <b>Best skiers</b>
                        {board}
                      </div>
                    </div>
                    <p class="muted">The next round starts in a few seconds.</p>
                  </div>
                </div>
              )
        }
      />
    );
  }

  return <div class={`ski-root ski-open-lobby${isPhone() ? ' ski-phone' : ''}`}>{lobbyPanel}</div>;
}
