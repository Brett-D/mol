// Bachelor Bash: what's in the world this frame (interpolated from the server), independent of how
// it's drawn. Both the 3D renderer and the Classic 2.5D renderer draw from this.
import { lineOfSight, MOB_KINDS, type MobKind, PERFORMERS, type PerformerKind, PF_DEAD, PF_DOWNED, POWERUP_LIST, type PowerUp, type PickupKind } from '@mol/shared/bash';
import type { DecorKind } from '@mol/shared/bash';
import { PARTY_PALETTE } from './art.ts';
import { type BashClient, lerpAngle, lerpRows } from './client.ts';
import type { Scene } from './scene.ts';

export type Ent =
  | { k: 'player'; id: number; x: number; y: number; z: number; yaw: number; pitch: number; team: number; flags: number; speed: number; weapon: number; throwT: number }
  | { k: 'mob'; id: number; kind: MobKind; x: number; y: number; yaw: number; flags: number; speed: number; hp: number }
  | { k: 'pickup'; i: number; kind: PickupKind; pu: PowerUp | null; x: number; y: number }
  | { k: 'drop'; id: number; pu: PowerUp; x: number; y: number; blink: boolean }
  | { k: 'proj'; id: number; kind: number; x: number; y: number; z: number }
  | { k: 'performer'; i: number; kind: PerformerKind; x: number; y: number; lvl: number; yaw: number }
  | { k: 'bachelor'; x: number; y: number; mood: 'normal' | 'hit' | 'cheer'; invuln: boolean }
  | { k: 'gadget'; type: number; x: number; y: number }
  | { k: 'decor'; kind: DecorKind; x: number; y: number };

export interface Frame {
  ents: Ent[];
  /** Name of the player under the crosshair, if any. */
  target: string;
}

const angDiff = (a: number, b: number) => {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

export function buildFrame(c: BashClient, scene: Scene, cam: { x: number; y: number; yaw: number }, time: number): Frame {
  const ents: Ent[] = [];
  const br = c.bracket();
  const latest = c.latest;
  if (!br || !latest) return { ents, target: '' };
  const { a, b, f } = br;
  for (const d of c.map.decor) if (d.kind !== 'throne') ents.push({ k: 'decor', kind: d.kind, x: d.x, y: d.y });
  const bach = c.map.bachelor;
  if (bach) {
    const sv = latest.sv;
    const mood = scene.bachCheer > 0 || (sv?.phase === 'break' && sv.wave > 0) ? 'cheer' : sv?.bachHit ? 'hit' : 'normal';
    ents.push({ k: 'bachelor', x: bach.x, y: bach.y, mood, invuln: !!sv?.bachInvuln });
  }
  c.map.pickups.forEach((p, i) => {
    const ch = latest.pk[i];
    if (!ch || ch === '0') return;
    ents.push({ k: 'pickup', i, kind: p.kind, pu: p.kind === 'pu' ? (POWERUP_LIST[ch.charCodeAt(0) - 97] ?? 'happy') : null, x: p.x, y: p.y });
  });
  for (const d of latest.dr) ents.push({ k: 'drop', id: d[0], pu: POWERUP_LIST[d[1]], x: d[2] / 100, y: d[3] / 100, blink: d[4] < 50 && Math.floor(time * 8) % 2 === 1 });
  for (const g of latest.tu) ents.push({ k: 'gadget', type: g[0], x: g[1] / 100, y: g[2] / 100 });
  latest.pf.forEach((row, i) => {
    const def = c.map.performers[i];
    if (!def) return;
    ents.push({ k: 'performer', i, kind: def.kind, x: def.x, y: def.y, lvl: row[0], yaw: row[1] / 100 });
    if (row[0] >= 3 && Math.random() < 0.3)
      scene.parts.push({ x: def.x + (Math.random() - 0.5) * 0.6, y: def.y + (Math.random() - 0.5) * 0.6, z: 1, vx: 0, vy: 0, vz: -0.4, life: 1.2, c: PARTY_PALETTE[Math.floor(Math.random() * PARTY_PALETTE.length)], s: 0.03, g: 0.5, flake: true });
  });
  for (const r of lerpRows(a.pj, b.pj, f, [2, 3, 4])) ents.push({ k: 'proj', id: r[0], kind: r[1], x: r[2] / 100, y: r[3] / 100, z: r[4] / 100 });
  const dt = Math.max(0.05, (b.k - a.k) * 0.05);
  const prevMb = new Map(a.mb.map((r) => [r[0], r]));
  const nextMb = new Map(b.mb.map((r) => [r[0], r]));
  for (const r of lerpRows(a.mb, b.mb, f, [2, 3], 4)) {
    const p = prevMb.get(r[0]);
    const n = nextMb.get(r[0])!;
    const speed = p ? Math.hypot(n[2] - p[2], n[3] - p[3]) / 100 / dt : 0;
    ents.push({ k: 'mob', id: r[0], kind: MOB_KINDS[r[1]], x: r[2] / 100, y: r[3] / 100, yaw: r[4] / 100, flags: r[6], speed, hp: r[5] });
  }
  let target = '';
  let targetDepth = 1e9;
  const dirX = Math.cos(cam.yaw);
  const dirY = Math.sin(cam.yaw);
  const prevPs = new Map(a.ps.map((r) => [r[0], r]));
  const nextPs = new Map(b.ps.map((r) => [r[0], r]));
  for (const r of lerpRows(a.ps, b.ps, f, [1, 2, 3], 4)) {
    if (r[0] === c.you) continue;
    const ro = c.roster.get(r[0]);
    const p = prevPs.get(r[0]);
    const n = nextPs.get(r[0])!;
    const speed = p ? Math.hypot(n[1] - p[1], n[2] - p[2]) / 100 / dt : 0;
    const team = c.cfg.mode === 'teams' ? (ro?.team ?? 0) : -1;
    const x = r[1] / 100;
    const y = r[2] / 100;
    ents.push({ k: 'player', id: r[0], x, y, z: r[3] / 100, yaw: r[4] / 100, pitch: r[5] / 100, team, flags: r[8], speed, weapon: r[7], throwT: scene.throwAt.get(r[0]) ?? -9 });
    const dx = x - cam.x;
    const dy = y - cam.y;
    const depth = dx * dirX + dy * dirY;
    if (depth > 0.2 && depth < targetDepth && !(r[8] & (PF_DEAD | PF_DOWNED))) {
      const lat = (dx * -dirY + dy * dirX) / depth;
      if (Math.abs(lat) < 0.35 / depth + 0.02 && lineOfSight(c.map, cam.x, cam.y, x, y)) {
        targetDepth = depth;
        target = `${ro?.name ?? 'Player'}${team >= 0 && ro?.team === c.roster.get(c.you)?.team ? ' (teammate)' : ''}`;
      }
    }
  }
  return { ents, target };
}

/** Which way a character faces relative to the viewer: 0 front, 1 right side, 2 back, 3 left side. */
export function facing(camX: number, camY: number, x: number, y: number, yaw: number): number {
  const rel = angDiff(Math.atan2(camY - y, camX - x), yaw);
  if (Math.abs(rel) < Math.PI / 4) return 0;
  if (Math.abs(rel) > (3 * Math.PI) / 4) return 2;
  return rel > 0 ? 1 : 3;
}

export { angDiff, lerpAngle, PERFORMERS };
