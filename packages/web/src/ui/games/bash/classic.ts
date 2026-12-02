// Classic 2.5D: turns the frame's entities into raycaster billboards (the original pixel-art look).
import { MOBS, PF_DANCE, PF_DEAD, PF_DOWNED, PF_FIRING, PF_HIT, PF_PROTECT } from '@mol/shared/bash';
import { bachelorSprites, DECOR, FFA_COLORS, ITEMS, mobSprites, performerSprites, playerSprites, POWER_ICONS, PROJ, TEAM_COLORS } from './art.ts';
import { angDiff, type Ent } from './ents.ts';
import type { Billboard, Camera } from './render.ts';

export function billboards(ents: Ent[], cam: Camera, time: number): Billboard[] {
  const out: Billboard[] = [];
  const walk = Math.floor(time * 6) % 2;
  for (const e of ents) {
    switch (e.k) {
      case 'decor':
        out.push({ x: e.x, y: e.y, z: e.kind === 'flamingo' ? 0.02 + Math.sin(time * 1.5 + e.x) * 0.02 : 0, h: e.kind === 'palm' ? 1.15 : e.kind === 'lounger' ? 0.35 : 0.32, sprite: DECOR[e.kind] });
        break;
      case 'bachelor': {
        const sp = bachelorSprites();
        const bob = e.mood === 'hit' ? Math.sin(time * 30) * 0.02 : Math.sin(time * 2) * 0.01;
        out.push({ x: e.x, y: e.y, z: bob, h: 1.05, sprite: sp[e.mood], tint: e.invuln ? 0x60ffe14f : e.mood === 'hit' ? 0x50ff4040 : 0 });
        break;
      }
      case 'pickup': {
        const sprite = e.pu ? POWER_ICONS[e.pu] : ITEMS[e.kind];
        if (sprite) out.push({ x: e.x, y: e.y, z: 0.08 + Math.sin(time * 3 + e.i) * 0.04, h: e.pu ? 0.4 : 0.3, sprite, bright: !!e.pu });
        break;
      }
      case 'drop':
        if (!e.blink) out.push({ x: e.x, y: e.y, z: 0.15 + Math.sin(time * 4 + e.id) * 0.06, h: 0.42, sprite: POWER_ICONS[e.pu], bright: true });
        break;
      case 'gadget':
        if (e.type === 0) out.push({ x: e.x, y: e.y, z: 0, h: 0.8, sprite: DECOR.speaker, bright: true, tint: Math.floor(time * 6) % 2 ? 0x30ff4fd8 : 0 });
        else out.push({ x: e.x, y: e.y, z: 0.85, h: 0.38, sprite: DECOR.disco, bright: true, tint: (Math.floor(time * 8) % 3) * 0x20000000 + 0x00ffffff });
        break;
      case 'performer': {
        const sp = performerSprites(e.kind);
        const sprite = e.lvl > 0 ? sp.dance[Math.floor(time * (2 + e.lvl * 2)) % 2] : sp.idle;
        const hop = e.lvl > 0 ? Math.abs(Math.sin(time * (3 + e.lvl * 2))) * 0.05 * e.lvl : 0;
        out.push({ x: e.x, y: e.y, z: hop, h: e.kind === 'mascot' ? 0.85 : 0.82, sprite, tint: e.lvl >= 3 ? 0x30fff6c8 : 0 });
        break;
      }
      case 'proj': {
        const sprite = PROJ[e.kind];
        if (sprite) out.push({ x: e.x, y: e.y, z: e.z - 0.08, h: e.kind === 0 ? 0.2 : 0.16, sprite });
        break;
      }
      case 'mob': {
        const def = MOBS[e.kind];
        const sp = mobSprites(e.kind);
        const front = Math.abs(angDiff(Math.atan2(cam.y - e.y, cam.x - e.x), e.yaw)) < Math.PI / 2;
        const sprite = e.flags & 1 ? sp.dance[Math.floor(time * 4) % 2] : e.flags & 8 ? (walk ? sp.attack : sp.walk[0]) : (front ? sp.walk : sp.back)[walk];
        out.push({ x: e.x, y: e.y, z: 0, h: def.height * (def.boss ? 1.35 : 1), sprite, tint: e.flags & 4 ? 0x70ffffff : e.flags & 2 ? 0x40ffd76a : 0 });
        break;
      }
      case 'player': {
        const sp = playerSprites(e.team >= 0 ? TEAM_COLORS[e.team] : FFA_COLORS[e.id % FFA_COLORS.length], e.team, e.id * 7);
        const fr = e.speed > 0.4 ? walk : 0;
        const rel = angDiff(Math.atan2(cam.y - e.y, cam.x - e.x), e.yaw);
        let sprite =
          e.flags & PF_DEAD
            ? sp.soaked
            : e.flags & PF_DOWNED
              ? sp.down
              : e.flags & PF_DANCE
                ? sp.dance[Math.floor(time * 4) % 2]
                : e.flags & PF_FIRING && Math.abs(rel) < Math.PI / 3
                  ? sp.fire
                  : Math.abs(rel) < Math.PI / 4
                    ? sp.front[fr]
                    : Math.abs(rel) > (3 * Math.PI) / 4
                      ? sp.back[fr]
                      : rel > 0
                        ? sp.side[fr]
                        : sp.sideL[fr];
        if (e.flags & PF_PROTECT && Math.floor(time * 10) % 2) sprite = sp.front[0];
        out.push({ x: e.x, y: e.y, z: e.z, h: 0.78, sprite, tint: e.flags & PF_HIT ? 0x707fd8ff : e.flags & PF_PROTECT ? 0x40ffffff : 0 });
        break;
      }
    }
  }
  return out;
}
