import { I_BOMB, I_FIRE, I_SPEED, type Player } from '@mol/shared/bomber';
import { useEffect, useRef } from 'preact/hooks';
import { activeWin } from '../../../state/windows.ts';
import { isPhone } from '../../components/common.tsx';
import { itemIconUrl } from './sprites.ts';

/** What the player is pressing: held direction keys (latest last), the touch D-pad, and bomb presses so far. */
export class Pad {
  keys: number[] = [];
  touch = 0;
  presses = 0;

  dir(): number {
    return this.touch || this.keys[this.keys.length - 1] || 0;
  }

  bomb(): void {
    this.presses++;
  }
}

const KEY_DIRS: Record<string, number> = {
  ArrowUp: 1,
  KeyW: 1,
  ArrowRight: 2,
  KeyD: 2,
  ArrowDown: 3,
  KeyS: 3,
  ArrowLeft: 4,
  KeyA: 4,
};
const BOMB_KEYS = new Set(['Space', 'KeyX']);

/** Arrow keys/WASD and Space, only while window `winId` is the active one (always on phones). */
export function usePadKeys(pad: Pad, winId: string): void {
  useEffect(() => {
    const mine = () => isPhone() || activeWin.value?.id === winId;
    const down = (e: KeyboardEvent) => {
      if (!mine() || e.ctrlKey || e.altKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const d = KEY_DIRS[e.code];
      if (d) {
        e.preventDefault();
        if (!pad.keys.includes(d)) pad.keys = [...pad.keys, d];
      } else if (BOMB_KEYS.has(e.code)) {
        e.preventDefault();
        if (!e.repeat) pad.bomb();
      }
    };
    const up = (e: KeyboardEvent) => {
      const d = KEY_DIRS[e.code];
      if (d) pad.keys = pad.keys.filter((x) => x !== d);
    };
    const release = () => {
      pad.keys = [];
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', release);
    const off = activeWin.subscribe(() => {
      if (!mine()) release();
    });
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', release);
      off();
    };
  }, [pad, winId]);
}

/** Phones: a D-pad on the left and a big Bomb button on the right. */
export function TouchPad({ pad }: { pad: Pad }) {
  // One finger drives the D-pad; a second touch on it is ignored (and can't end the first).
  const owner = useRef<number | null>(null);
  const dpad = (e: PointerEvent) => {
    const el = e.currentTarget as HTMLElement;
    if (e.type === 'pointerdown') {
      if (owner.current !== null && owner.current !== e.pointerId) return;
      owner.current = e.pointerId;
      el.setPointerCapture(e.pointerId);
    } else if (e.pointerId !== owner.current || !el.hasPointerCapture(e.pointerId)) return;
    e.preventDefault();
    const r = el.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    const d = Math.hypot(dx, dy) < r.width * 0.12 ? 0 : Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 2 : 4) : dy > 0 ? 3 : 1;
    pad.touch = d;
    el.dataset.dir = String(d);
  };
  const release = (e: PointerEvent) => {
    if (e.pointerId !== owner.current) return;
    owner.current = null;
    pad.touch = 0;
    (e.currentTarget as HTMLElement).dataset.dir = '0';
  };
  return (
    <div class="bomb-pad">
      <div class="bomb-dpad" data-dir="0" onPointerDown={dpad} onPointerMove={dpad} onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}>
        <span class="u">▲</span>
        <span class="r">▶</span>
        <span class="d">▼</span>
        <span class="l">◀</span>
      </div>
      <button
        class="bomb-bombbtn"
        aria-label="Drop a bomb"
        onPointerDown={(e) => {
          e.preventDefault();
          pad.bomb();
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        Bomb
      </button>
    </div>
  );
}

/** Calls `draw(now)` every animation frame while the tab is visible. */
export function useFrames(draw: (now: number) => void, deps: unknown[]): void {
  useEffect(() => {
    let raf = 0;
    const frame = () => {
      raf = 0;
      if (document.hidden) return;
      draw(performance.now());
      raf = requestAnimationFrame(frame);
    };
    const vis = () => {
      if (!document.hidden && !raf) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    document.addEventListener('visibilitychange', vis);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', vis);
    };
  }, deps);
}

/** A player's power-ups: bombs, blast range and speed. */
export function Stats({ p }: { p: Player }) {
  return (
    <span class="bomb-stats">
      <img src={itemIconUrl(I_BOMB)} alt="" title="Bombs" />
      {p.bombs}
      <img src={itemIconUrl(I_FIRE)} alt="" title="Blast range" />
      {p.range}
      <img src={itemIconUrl(I_SPEED)} alt="" title="Speed" />
      {p.speed + 1}
    </span>
  );
}
