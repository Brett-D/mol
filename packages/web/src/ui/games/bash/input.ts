// Bachelor Bash input: keyboard + pointer-lock mouse on PCs; twin virtual sticks, buttons and optional
// gyro aim on phones.
import { BTN_DASH, BTN_FIRE, BTN_JUMP, BTN_USE, WEAPON_COUNT } from '@mol/shared/bash';

export interface InputFrame {
  mx: number;
  my: number;
  /** Look change this frame (radians). */
  dYaw: number;
  dPitch: number;
  buttons: number;
  /** Weapon slot requested this frame, or -1 for "next", -2 for "previous", null for none. */
  weapon: number | null;
}

interface Stick {
  id: number;
  ox: number;
  oy: number;
  x: number;
  y: number;
}

export class Input {
  keys = new Set<string>();
  private mouseDX = 0;
  private mouseDY = 0;
  private mouseDown = false;
  private weaponReq: number | null = null;
  private tapped = 0;
  move: Stick | null = null;
  look: Stick | null = null;
  private lookLastX = 0;
  private lookLastY = 0;
  private lookDragX = 0;
  private lookDragY = 0;
  touchFire = false;
  touchJump = false;
  touchUse = false;
  touchDash = false;
  private gyroYaw = 0;
  private gyroPitch = 0;
  gyro = false;
  sensitivity = 1;
  onKey?: (key: string, down: boolean) => void;
  /** Whether this game window has the keyboard (another MOL window may be in front). */
  owns: () => boolean = () => true;
  /** A menu (pause, shop) is open: let its buttons have the keyboard. */
  menuOpen: () => boolean = () => false;
  private off: (() => void)[] = [];

  constructor(private el: HTMLElement) {
    const kd = (e: KeyboardEvent) => {
      // Typing in a chat (or any field) is never game input.
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
      if (!this.owns()) return;
      const k = e.code;
      if (this.menuOpen()) {
        // Only the keys that close the menu; Tab, Space and Enter work the menu as usual.
        if (k === 'Escape' || k === 'KeyB') this.onKey?.(k, true);
        return;
      }
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k)) e.preventDefault();
      if (!this.keys.has(k)) this.onKey?.(k, true);
      this.keys.add(k);
      if (/^Digit[1-9]$/.test(k)) {
        const n = Number(k.slice(5)) - 1;
        if (n < WEAPON_COUNT) this.weaponReq = n;
      }
      if (k === 'KeyQ') this.weaponReq = -2;
    };
    const ku = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
      this.onKey?.(e.code, false);
    };
    const blur = () => {
      this.keys.clear();
      this.mouseDown = false;
    };
    const mm = (e: MouseEvent) => {
      if (document.pointerLockElement !== this.el) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    };
    const md = (e: MouseEvent) => {
      if (document.pointerLockElement === this.el && e.button === 0) this.mouseDown = true;
    };
    const mu = (e: MouseEvent) => e.button === 0 && (this.mouseDown = false);
    const wheel = (e: WheelEvent) => {
      if (document.pointerLockElement !== this.el) return;
      e.preventDefault();
      this.weaponReq = e.deltaY > 0 ? -1 : -2;
    };
    const motion = (e: DeviceMotionEvent) => {
      if (!this.gyro || !e.rotationRate) return;
      const a = (screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 90) as number;
      const beta = ((e.rotationRate.beta ?? 0) * Math.PI) / 180;
      const gamma = ((e.rotationRate.gamma ?? 0) * Math.PI) / 180;
      const dt = (e.interval || 16) > 1 ? (e.interval || 16) / 1000 : e.interval || 0.016;
      const s = a === 270 || a === -90 ? 1 : -1;
      this.gyroYaw += s * beta * dt;
      this.gyroPitch += s * gamma * dt;
    };
    window.addEventListener('keydown', kd);
    window.addEventListener('keyup', ku);
    window.addEventListener('blur', blur);
    document.addEventListener('mousemove', mm);
    el.addEventListener('mousedown', md);
    window.addEventListener('mouseup', mu);
    el.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('devicemotion', motion);
    this.off.push(
      () => window.removeEventListener('keydown', kd),
      () => window.removeEventListener('keyup', ku),
      () => window.removeEventListener('blur', blur),
      () => document.removeEventListener('mousemove', mm),
      () => el.removeEventListener('mousedown', md),
      () => window.removeEventListener('mouseup', mu),
      () => el.removeEventListener('wheel', wheel),
      () => window.removeEventListener('devicemotion', motion),
    );
  }

  destroy(): void {
    for (const f of this.off) f();
    if (document.pointerLockElement === this.el) document.exitPointerLock?.();
  }

  lock(): void {
    try {
      const r = this.el.requestPointerLock?.() as unknown as Promise<void> | undefined;
      void r?.catch?.(() => undefined);
    } catch {
      /* not allowed */
    }
  }

  get locked(): boolean {
    return document.pointerLockElement === this.el;
  }

  selectWeapon(n: number): void {
    this.weaponReq = n;
  }

  /** One-frame taps from touch buttons (jump, tip). */
  tap(btn: number): void {
    this.tapped |= btn;
  }

  /** Lets go of every on-screen control (when they're hidden mid-press). */
  releaseTouch(): void {
    this.touchFire = this.touchJump = this.touchUse = this.touchDash = false;
    this.move = this.look = null;
  }

  // ---- touch sticks (called by the on-screen controls)
  stickStart(which: 'move' | 'look', id: number, x: number, y: number): void {
    const s = { id, ox: x, oy: y, x, y };
    if (which === 'move') this.move = s;
    else {
      this.look = s;
      this.lookLastX = x;
      this.lookLastY = y;
    }
  }
  stickMove(id: number, x: number, y: number): void {
    if (this.move?.id === id) {
      this.move.x = x;
      this.move.y = y;
    }
    if (this.look?.id === id) {
      this.look.x = x;
      this.look.y = y;
      this.lookDragX += x - this.lookLastX;
      this.lookDragY += y - this.lookLastY;
      this.lookLastX = x;
      this.lookLastY = y;
    }
  }
  stickEnd(id: number): void {
    if (this.move?.id === id) this.move = null;
    if (this.look?.id === id) this.look = null;
  }

  read(dt: number, turnScale: number): InputFrame {
    const k = this.keys;
    let mx = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    let my = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    const R = 56;
    if (this.move) {
      const dx = (this.move.x - this.move.ox) / R;
      const dy = (this.move.y - this.move.oy) / R;
      const l = Math.hypot(dx, dy);
      const c = l > 1 ? 1 / l : 1;
      mx = dx * c;
      my = -dy * c;
      if (Math.hypot(mx, my) < 0.15) mx = my = 0;
    }
    const sens = this.sensitivity * turnScale;
    let dYaw = this.mouseDX * 0.0025 * sens;
    let dPitch = -this.mouseDY * 0.0022 * sens;
    this.mouseDX = this.mouseDY = 0;
    if (this.look) {
      // Drag to aim, and hold the stick off-centre to keep turning.
      dYaw += this.lookDragX * 0.006 * sens;
      dPitch -= this.lookDragY * 0.005 * sens;
      const ex = (this.look.x - this.look.ox) / R;
      const ey = (this.look.y - this.look.oy) / R;
      if (Math.abs(ex) > 0.6) dYaw += Math.sign(ex) * (Math.min(1.6, Math.abs(ex)) - 0.6) * 3.2 * dt * sens;
      if (Math.abs(ey) > 0.8) dPitch -= Math.sign(ey) * (Math.min(1.6, Math.abs(ey)) - 0.8) * 1.5 * dt * sens;
    }
    this.lookDragX = this.lookDragY = 0;
    if (this.gyro) {
      dYaw += this.gyroYaw * sens;
      dPitch += this.gyroPitch * sens;
    }
    this.gyroYaw = this.gyroPitch = 0;
    if (k.has('KeyJ')) dYaw -= 2.4 * dt;
    if (k.has('KeyL')) dYaw += 2.4 * dt;
    let buttons = this.tapped;
    this.tapped = 0;
    if (this.mouseDown || this.touchFire || k.has('KeyF') || k.has('ControlLeft')) buttons |= BTN_FIRE;
    if (k.has('Space') || this.touchJump) buttons |= BTN_JUMP;
    if (k.has('KeyE') || this.touchUse) buttons |= BTN_USE;
    if (k.has('ShiftLeft') || k.has('ShiftRight') || this.touchDash) buttons |= BTN_DASH;
    const weapon = this.weaponReq;
    this.weaponReq = null;
    return { mx, my, dYaw, dPitch, buttons, weapon };
  }
}

/** iOS needs a permission prompt (from a tap) before motion events flow. */
export async function enableGyro(): Promise<boolean> {
  const DM = (window as unknown as { DeviceMotionEvent?: { requestPermission?: () => Promise<string> } }).DeviceMotionEvent;
  if (!DM) return false;
  if (typeof DM.requestPermission === 'function') {
    try {
      return (await DM.requestPermission()) === 'granted';
    } catch {
      return false;
    }
  }
  return true;
}
