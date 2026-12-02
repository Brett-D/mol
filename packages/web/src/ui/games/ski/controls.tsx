import { useEffect, useRef } from 'preact/hooks';
import type { RefObject } from 'preact';
import { activeWin } from '../../../state/windows.ts';
import { isPhone } from '../../components/common.tsx';
import { pushAction, type Action, type Rig } from './view.ts';

/**
 * MOL Ski's controls, shared by MOL Ski and MOL Ski Race. `steer()` says whether the skier takes input
 * right now; `special` gets every key first (return true when it handled it).
 */
export function useSkiKeys(rig: Rig, winId: string, steer: () => boolean, special?: (k: string, e: KeyboardEvent) => boolean) {
  const st = useRef(steer);
  st.current = steer;
  const sp = useRef(special);
  sp.current = special;
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (!isPhone() && activeWin.value?.id !== winId) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (sp.current?.(k, e)) return;
      if (!st.current()) return;
      let a: Action | null;
      if (k === 'ArrowLeft' || k === 'a') a = 'L';
      else if (k === 'ArrowRight' || k === 'd') a = 'R';
      else if (k === 'ArrowUp' || k === 'w') a = 'U';
      else if (k === 'ArrowDown' || k === 's') {
        rig.downHeld = true;
        a = e.repeat ? null : 'D';
      } else if (k === ' ' || k === 'f') a = e.repeat ? null : 'J';
      else return;
      e.preventDefault();
      rig.mouseMode = false;
      if (a) pushAction(rig, a);
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown' || e.key.toLowerCase() === 's') rig.downHeld = false;
    };
    // A key released while another app has focus never sends keyup here.
    const onBlur = () => void (rig.downHeld = false);
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [rig, winId]);
}

/** Tilt steering (phones, opt-in). */
export function useTilt(rig: Rig, on: boolean) {
  useEffect(() => {
    if (!on) {
      rig.tiltAim = null;
      return;
    }
    const handler = (e: DeviceOrientationEvent) => {
      const gamma = e.gamma ?? 0;
      rig.tiltAim = Math.abs(gamma) < 5 ? 0 : Math.max(-3, Math.min(3, Math.round(gamma / 9)));
    };
    window.addEventListener('deviceorientation', handler);
    return () => {
      window.removeEventListener('deviceorientation', handler);
      rig.tiltAim = null;
    };
  }, [rig, on]);
}

export const tiltAvailable = () => typeof DeviceOrientationEvent !== 'undefined';

/** Asks for motion permission where the browser wants it (iOS); call from a tap. */
export async function askTilt(): Promise<boolean> {
  const DOE = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
  try {
    return !DOE?.requestPermission || (await DOE.requestPermission()) === 'granted';
  } catch {
    return false;
  }
}

/** Canvas pointer handlers: the mouse aims and clicks to jump; a finger drags to steer. */
export function canvasPointer(rig: Rig, canvasRef: RefObject<HTMLCanvasElement | null>, steer: () => boolean) {
  const pos = (e: PointerEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  // Only the first finger on the slope steers; a second one can't take over or end it.
  let finger: number | null = null;
  const end = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') {
      if (e.type === 'pointerleave') rig.pointer = null;
    } else if (e.pointerId === finger) {
      finger = null;
      rig.pointer = null;
    }
  };
  return {
    onPointerDown: (e: PointerEvent) => {
      if (!steer()) return;
      if (e.pointerType === 'mouse') {
        if (e.button === 0) pushAction(rig, 'J');
        rig.mouseMode = true;
        rig.pointer = { kind: 'mouse', ...pos(e) };
        return;
      }
      e.preventDefault();
      if (finger !== null) return;
      finger = e.pointerId;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      rig.pointer = { kind: 'touch', ...pos(e) };
    },
    onPointerMove: (e: PointerEvent) => {
      if (e.pointerType === 'mouse') {
        rig.mouseMode = true;
        rig.pointer = { kind: 'mouse', ...pos(e) };
      } else if (e.pointerId === finger) rig.pointer = { kind: 'touch', ...pos(e) };
    },
    onPointerUp: end,
    onPointerCancel: end,
    onPointerLeave: end,
    onContextMenu: (e: Event) => e.preventDefault(),
  };
}

/** On-screen buttons for phones: press = one step, hold = repeat; ▼ held = tuck. */
export function SkiPad({ rig, steer }: { rig: Rig; steer: () => boolean }) {
  // Each finger has its own button, so holding ◀ or ▼ while tapping Jump keeps the hold going.
  const held = useRef(new Map<number, { timer: number | null; tuck: boolean }>());
  const releaseOne = (id: number) => {
    const h = held.current.get(id);
    if (!h) return;
    if (h.timer !== null) clearInterval(h.timer);
    held.current.delete(id);
    rig.downHeld = [...held.current.values()].some((x) => x.tuck);
  };
  const release = (e: PointerEvent) => releaseOne(e.pointerId);
  useEffect(() => () => [...held.current.keys()].forEach(releaseOne), []);
  const push = (a: Action) => {
    if (steer()) pushAction(rig, a);
  };
  const props = (a: Action, repeat: boolean) => ({
    onPointerDown: (e: PointerEvent) => {
      e.preventDefault();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      releaseOne(e.pointerId);
      push(a);
      if (a === 'D') rig.downHeld = true;
      held.current.set(e.pointerId, { timer: repeat ? window.setInterval(() => push(a), 170) : null, tuck: a === 'D' });
    },
    onPointerUp: release,
    onPointerCancel: release,
    onContextMenu: (e: Event) => e.preventDefault(),
  });
  return (
    <div class="ski-pad">
      <button aria-label="Turn left" {...props('L', true)}>
        ◀
      </button>
      <button aria-label="Stop" {...props('U', false)}>
        ▲
      </button>
      <button aria-label="Downhill, hold to tuck" {...props('D', false)}>
        ▼
      </button>
      <button aria-label="Turn right" {...props('R', true)}>
        ▶
      </button>
      <button class="ski-jump" aria-label="Jump" {...props('J', false)}>
        Jump
      </button>
    </div>
  );
}
