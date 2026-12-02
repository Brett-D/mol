import { effect, useSignal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';
import { activeWin } from '../../state/windows.ts';
import { isPhone, useWin } from '../components/common.tsx';
import { askTilt, canvasPointer, SkiPad, tiltAvailable, useSkiKeys, useTilt } from './ski/controls.tsx';
import { BEAST_AT_M, SLALOM_GATES, SLALOM_PENALTY_MS, STEP_MS, TRICKS, createGame, distanceM, raceTime, speedKmh, step, type Fx, type GameState } from './ski/engine.ts';
import { fmtTime } from './ski/race.ts';
import { MUTE_KEY, newRig, readStore, recordTrail, render, resetRig, Sfx, sizeRig, takeInput, writeStore, type Rig } from './ski/view.ts';
import './ski/ski.css';

type Screen = 'menu' | 'play' | 'over';
type SoloMode = 'freestyle' | 'slalom' | 'long';

type Best = Partial<Record<SoloMode, number>>;

interface Result {
  mode: SoloMode;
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

const MODES: { id: SoloMode; name: string; blurb: string }[] = [
  { id: 'freestyle', name: 'Freestyle', blurb: 'Endless run. Hit the jumps and do tricks in the air for style points.' },
  {
    id: 'slalom',
    name: 'Slalom',
    blurb: `${SLALOM_GATES} gates against the clock: pass left of blue flags and right of red ones. A missed gate costs ${SLALOM_PENALTY_MS / 1000} s.`,
  },
  { id: 'long', name: 'Long Run', blurb: 'How far can you go? Something big lives up on this mountain...' },
];

const BEST_KEY = 'mol.ski.best';

function loadBest(): Best {
  try {
    const v = JSON.parse(readStore(BEST_KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as Best) : {};
  } catch {
    return {};
  }
}

const bestText = (m: SoloMode, b: Best) => {
  const v = b[m];
  if (v === undefined) return 'No best yet';
  return m === 'slalom' ? `Best: ${fmtTime(v)}` : m === 'long' ? `Best: ${v} m` : `Best: ${v} style`;
};

export default function Ski() {
  const win = useWin();
  const phone = isPhone();
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rigRef = useRef<Rig | null>(null);
  rigRef.current ??= newRig();
  const rig = rigRef.current;
  const gameRef = useRef<GameState | null>(null);
  gameRef.current ??= createGame(1, 'freestyle');
  const sfxRef = useRef<Sfx | null>(null);
  sfxRef.current ??= new Sfx();
  /** Unsimulated time carried over to the next frame, ms. */
  const acc = useRef(0);

  const screen = useSignal<Screen>('menu');
  const paused = useSignal(false);
  const mode = useSignal<SoloMode>('freestyle');
  const best = useSignal<Best>(loadBest());
  const result = useSignal<Result | null>(null);
  const muted = useSignal(readStore(MUTE_KEY) === '1');
  const tilt = useSignal(false);
  const toast = useSignal<{ text: string; id: number } | null>(null);
  const hud = useSignal<Hud>({ time: '0:00.0', dist: '0 m', speed: '0 km/h', style: '0', gates: '' });
  sfxRef.current.muted = muted.value;

  const showToast = (text: string) => (toast.value = { text, id: (toast.value?.id ?? 0) + 1 });
  const steer = () => screen.value === 'play' && !paused.value;

  const finish = () => {
    const s = gameRef.current!;
    const m = s.mode as SoloMode;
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

  const start = (m: SoloMode = mode.value) => {
    sfxRef.current!.unlock();
    mode.value = m;
    gameRef.current = createGame(crypto.getRandomValues(new Uint32Array(1))[0], m);
    resetRig(rig);
    acc.current = 0;
    result.value = null;
    toast.value = null;
    paused.value = false;
    screen.value = 'play';
    rootRef.current?.focus({ preventScroll: true });
  };

  const setPaused = (v: boolean) => {
    if (screen.value !== 'play' || gameRef.current!.status !== 'play') return;
    paused.value = v;
    acc.current = 0;
    rig.queue = [];
    rig.downHeld = false;
    if (!v) rootRef.current?.focus({ preventScroll: true });
  };

  const quit = () => {
    if (screen.value === 'play' && gameRef.current!.mode !== 'slalom') finish();
    screen.value = 'menu';
    paused.value = false;
  };

  // the loop: fixed-step simulation, drawn every animation frame
  useEffect(() => {
    const canvas = canvasRef.current!;
    const root = rootRef.current!;
    const ctx = canvas.getContext('2d')!;
    const resize = () => sizeRig(rig, root, canvas, isPhone());
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(root);

    let raf = 0;
    let last = 0;
    let hudAt = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = last ? Math.min(100, now - last) : 0;
      last = now;
      if (screen.value === 'play' && !paused.value) {
        acc.current += dt;
        const ph = isPhone();
        const fxs = new Set<Fx>();
        while (acc.current >= STEP_MS) {
          acc.current -= STEP_MS;
          const prev = gameRef.current!;
          const s = step(prev, takeInput(rig, prev.player, ph), STEP_MS);
          gameRef.current = s;
          for (const f of s.fx) fxs.add(f);
          if (s.player.style > prev.player.style) showToast(`+${s.player.style - prev.player.style} style`);
          recordTrail(rig, s);
        }
        const s = gameRef.current!;
        for (const f of fxs) {
          sfxRef.current!.play(f);
          if (f === 'miss') showToast(`Missed gate! +${SLALOM_PENALTY_MS / 1000} s`);
          if (f === 'beast') showToast('Uh oh... something is coming!');
          if (f === 'trick') {
            const tr = TRICKS[s.player.trick];
            if (tr) showToast(tr.name);
          }
        }
        if (now - hudAt > 100) {
          hudAt = now;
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
      render(rig, ctx, gameRef.current!);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  // keyboard (only while this window is the active one; always on phones)
  useSkiKeys(rig, win.id, steer, (k, e) => {
    if (k === 'F2') {
      e.preventDefault();
      start();
      return true;
    }
    if (k === 'p' || k === 'Escape') {
      if (screen.value === 'play' && gameRef.current!.status === 'play') {
        e.preventDefault();
        setPaused(!paused.value);
      }
      return true;
    }
    if (screen.value !== 'play') {
      if (k === 'Enter' && screen.value === 'over' && (e.target as HTMLElement | null)?.tagName !== 'BUTTON') {
        e.preventDefault();
        start();
      }
      return true;
    }
    return false;
  });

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

  useTilt(rig, tilt.value);

  const toggleTilt = async () => {
    if (tilt.value) tilt.value = false;
    else tilt.value = await askTilt();
  };

  const toggleMute = () => {
    muted.value = !muted.value;
    writeStore(MUTE_KEY, muted.value ? '1' : '0');
  };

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
      <canvas class="ski-canvas" ref={canvasRef} {...canvasPointer(rig, canvasRef, steer)} />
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
          <SkiPad rig={rig} steer={steer} />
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
              {phone && tiltAvailable() && (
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
