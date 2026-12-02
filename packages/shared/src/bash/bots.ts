// Bachelor Bash bots: simple, beatable AI used for offline practice and load tests.
import { BTN_FIRE, BTN_JUMP, BTN_USE, type Cmd, EYE, MOBS, W_CASH, W_CONFETTI, W_GRENADE, W_PISTOL, W_POPPER, W_SOAKER, WEAPONS } from './defs.ts';
import { isBlocked, lineOfSight, type Pt } from './map.ts';
import type { Player, World } from './sim.ts';

export interface BotBrain {
  goal: Pt | null;
  path: Pt[];
  strafe: number;
  strafeT: number;
  aimErr: number;
  aimPhase: number;
  seq: number;
  stuckT: number;
  lastX: number;
  lastY: number;
  useToggle: boolean;
  skill: number;
  /** Which tile the current path leads to. */
  pathTo: number;
}

export function newBrain(rand: () => number, skill = 0.5): BotBrain {
  return { goal: null, path: [], strafe: 1, strafeT: 0, aimErr: 0.3, aimPhase: rand() * 6, seq: 0, stuckT: 0, lastX: 0, lastY: 0, useToggle: false, skill, pathTo: -1 };
}

function bfsPath(w: World, from: Pt, to: Pt): Pt[] {
  const m = w.map;
  const sx = Math.floor(from.x);
  const sy = Math.floor(from.y);
  const gx = Math.floor(to.x);
  const gy = Math.floor(to.y);
  if (isBlocked(m, gx, gy)) return [];
  const prev = new Int32Array(m.w * m.h).fill(-1);
  const start = sy * m.w + sx;
  const goal = gy * m.w + gx;
  prev[start] = start;
  const q = [start];
  for (let h = 0; h < q.length && prev[goal] < 0; h++) {
    const i = q[h];
    const x = i % m.w;
    const y = (i - x) / m.w;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = x + dx;
      const ny = y + dy;
      if (isBlocked(m, nx, ny)) continue;
      const j = ny * m.w + nx;
      if (prev[j] >= 0) continue;
      prev[j] = i;
      q.push(j);
    }
  }
  if (prev[goal] < 0) return [];
  const out: Pt[] = [];
  for (let i = goal; i !== start; i = prev[i]) out.push({ x: (i % m.w) + 0.5, y: Math.floor(i / m.w) + 0.5 });
  return out.reverse();
}

const angDiff = (a: number, b: number) => {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

interface Target {
  x: number;
  y: number;
  z: number;
  h: number;
  d: number;
}

function findTarget(w: World, p: Player): Target | null {
  let best: Target | null = null;
  const range = 14;
  if (w.pvp) {
    for (const o of w.players.values()) {
      if (o === p || o.st !== 'alive' || (w.cfg.mode === 'teams' && o.team === p.team)) continue;
      const d = Math.hypot(o.x - p.x, o.y - p.y);
      if (d < range && (!best || d < best.d) && lineOfSight(w.map, p.x, p.y, o.x, o.y)) best = { x: o.x, y: o.y, z: o.z, h: 0.72, d };
    }
  } else {
    for (const m of w.mobs) {
      const d = Math.hypot(m.x - p.x, m.y - p.y);
      if (d < range && (!best || d < best.d) && lineOfSight(w.map, p.x, p.y, m.x, m.y)) best = { x: m.x, y: m.y, z: 0, h: MOBS[m.kind].height, d };
    }
  }
  return best;
}

function chooseWeapon(p: Player, d: number, rand: () => number): number {
  const has = (wi: number) => (p.owned & (1 << wi)) !== 0 && (WEAPONS[wi].maxAmmo < 0 || p.ammo[wi] > 0);
  if (has(W_GRENADE) && d > 3 && d < 8 && rand() < 0.02) return W_GRENADE;
  if (has(W_SOAKER) && d < 5.5) return W_SOAKER;
  if (has(W_CONFETTI) && d < 6) return W_CONFETTI;
  if (has(W_PISTOL) && d < 10 && p.weapon === W_PISTOL) return W_PISTOL;
  if (p.weapon !== W_CASH && has(p.weapon) && p.weapon !== W_GRENADE) return p.weapon;
  return has(W_PISTOL) && d < 8 ? W_PISTOL : W_POPPER;
}

/** Produces `n` input commands (one server tick's worth) for a bot. */
export function botCmds(w: World, p: Player, b: BotBrain, n: number): Cmd[] {
  const rand = w.rand;
  const dt = n / 60;
  let mx = 0;
  let my = 0;
  let buttons = 0;
  let yaw = p.yaw;
  let pitch = 0;
  let weapon = p.weapon === W_CASH ? W_POPPER : p.weapon;
  if (p.st === 'alive') {
    // Stuck? Jump and pick somewhere else.
    if (Math.hypot(p.x - b.lastX, p.y - b.lastY) < 0.02 * n) b.stuckT += dt;
    else b.stuckT = 0;
    b.lastX = p.x;
    b.lastY = p.y;
    if (b.stuckT > 0.6) {
      buttons |= BTN_JUMP;
      b.goal = null;
      b.pathTo = -1;
      b.stuckT = 0;
    }
    const target = findTarget(w, p);
    let moveTo: Pt | null = null;
    // Co-op: go and revive anyone who's down.
    const downed = w.surv ? [...w.players.values()].find((o) => o.st === 'downed') : undefined;
    if (downed && (!target || target.d > 4)) {
      const d = Math.hypot(downed.x - p.x, downed.y - p.y);
      if (d < 1.1) buttons |= BTN_USE;
      else moveTo = downed;
    } else if (target) {
      b.aimPhase += dt * 3;
      b.aimErr = Math.max(0.02, b.aimErr - dt * (0.3 + b.skill * 0.6));
      const wobble = Math.sin(b.aimPhase) * b.aimErr + (p.fx.wasted > 0 ? Math.sin(b.aimPhase * 0.7) * 0.25 : 0);
      const want = Math.atan2(target.y - p.y, target.x - p.x) + wobble;
      const turn = angDiff(want, yaw);
      const maxTurn = (4 + b.skill * 4) * dt;
      yaw += Math.max(-maxTurn, Math.min(maxTurn, turn));
      pitch = Math.atan2(target.z + target.h * 0.6 - (p.z + EYE), target.d);
      weapon = chooseWeapon(p, target.d, rand);
      if (Math.abs(angDiff(want, yaw)) < 0.12 + 0.3 / Math.max(1, target.d) && p.owned & (1 << weapon)) buttons |= BTN_FIRE;
      b.strafeT -= dt;
      if (b.strafeT <= 0) {
        b.strafe = rand() < 0.5 ? -1 : 1;
        b.strafeT = 0.5 + rand();
      }
      mx = b.strafe;
      my = target.d > 6 ? 1 : target.d < 2.5 ? -0.6 : 0;
      if (rand() < 0.01) buttons |= BTN_JUMP;
    } else {
      b.aimErr = Math.min(0.35, b.aimErr + dt * 0.5);
      if (!b.goal || Math.hypot(b.goal.x - p.x, b.goal.y - p.y) < 0.6) {
        b.goal = pickGoal(w, p, rand);
        b.pathTo = -1;
      }
      moveTo = b.goal;
      // Tip the showroom performers now and then.
      if (p.cash >= 5 && w.performers.some((f) => Math.hypot(f.x - p.x, f.y - p.y) < 3) && rand() < 0.05) {
        b.useToggle = !b.useToggle;
        if (b.useToggle) buttons |= BTN_USE;
      }
    }
    if (moveTo) {
      // Path to whatever we're heading for (a pickup, the Bachelor, or a buddy to revive), recomputed when it moves to another tile.
      const tile = Math.floor(moveTo.y) * w.map.w + Math.floor(moveTo.x);
      if (tile !== b.pathTo) {
        b.path = bfsPath(w, p, moveTo);
        b.pathTo = tile;
      }
      while (b.path.length && Math.hypot(b.path[0].x - p.x, b.path[0].y - p.y) < 0.4) b.path.shift();
      const wp = b.path[0] ?? moveTo;
      const want = Math.atan2(wp.y - p.y, wp.x - p.x);
      if (!target) {
        const turn = angDiff(want, yaw);
        yaw += Math.max(-6 * dt, Math.min(6 * dt, turn));
        my = Math.abs(turn) < 1 ? 1 : 0.2;
      } else {
        // Strafe-walk toward the waypoint while facing the target.
        const rel = want - yaw;
        my = Math.cos(rel);
        mx = Math.sin(rel);
      }
    }
  }
  const out: Cmd[] = [];
  for (let i = 0; i < n; i++) out.push({ s: ++b.seq, mx, my, yaw, pitch, b: buttons, w: weapon, v: w.time });
  return out;
}

function pickGoal(w: World, p: Player, rand: () => number): Pt | null {
  if (w.surv && w.map.bachelor && rand() < 0.7) {
    const b = w.map.bachelor;
    for (let i = 0; i < 10; i++) {
      const x = b.x + (rand() - 0.5) * 7;
      const y = b.y + (rand() - 0.5) * 7;
      if (!isBlocked(w.map, Math.floor(x), Math.floor(y))) return { x, y };
    }
  }
  const ups = w.pickups.filter((k) => k.up);
  if (ups.length && rand() < 0.75) {
    const k = ups[Math.floor(rand() * ups.length)];
    return { x: k.x, y: k.y };
  }
  const sp = [...w.map.spawns[0], ...w.map.spawns[1]];
  return sp[Math.floor(rand() * sp.length)] ?? null;
}
