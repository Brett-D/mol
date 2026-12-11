// Bachelor Bash renderer: a classic textured raycaster (walls, floor/ceiling casting, sky, depth-sorted
// billboard sprites and particles) into a small pixel buffer, scaled up crisp.
import { castRay, F_WATER, type GameMap, type RayHit } from '@mol/shared/bash';
import { CEIL_TEX, FLOOR_TEX, type Sprite, SKY, TEX, VIEW, VIEW_FIRE, WALL_TEX, shade } from './art.ts';

export interface Billboard {
  x: number;
  y: number;
  /** Height of the sprite's bottom above the floor. */
  z: number;
  /** Height in world units (walls are 1). */
  h: number;
  sprite: Sprite;
  /** Ignore distance fog (neon, power-ups). */
  bright?: boolean;
  /** Tint the sprite (0xAABBGGRR, alpha = strength). */
  tint?: number;
}

export interface Particle {
  x: number;
  y: number;
  z: number;
  c: number;
  s: number;
  /** Seconds left (the 3D renderer fades the last bit). */
  life?: number;
  /** Paper confetti (a tumbling flake) rather than a liquid droplet. */
  flake?: boolean;
  /** A flake's spin phase (set by the 3D renderer the first time it draws it). */
  ph?: number;
}

export interface Camera {
  x: number;
  y: number;
  /** Eye height above the floor. */
  eye: number;
  yaw: number;
  pitch: number;
  /** Extra vertical shift in pixels (bob, sway). */
  shift: number;
}

const ray: RayHit = { perp: 0, dist: 0, tile: 0, side: 0, u: 0, tx: 0, ty: 0 };

export class Renderer {
  W = 320;
  H = 180;
  focal = 160;
  buf = new Uint32Array(0);
  zbuf = new Float32Array(0);
  private img: ImageData | null = null;
  private off: HTMLCanvasElement;
  private offCtx: CanvasRenderingContext2D;
  private rayX = new Float32Array(0);
  private rayY = new Float32Array(0);
  time = 0;

  constructor() {
    this.off = document.createElement('canvas');
    this.offCtx = this.off.getContext('2d', { alpha: false })!;
  }

  /** Sets the internal resolution from the display aspect ratio. */
  resize(aspect: number, height: number): void {
    const H = Math.round(height);
    const W = Math.max(160, Math.min(560, Math.round(H * aspect)));
    if (W === this.W && H === this.H && this.img) return;
    this.W = W;
    this.H = H;
    this.focal = H * 0.85;
    this.off.width = W;
    this.off.height = H;
    this.img = this.offCtx.createImageData(W, H);
    this.buf = new Uint32Array(this.img.data.buffer);
    this.zbuf = new Float32Array(W);
    this.rayX = new Float32Array(W);
    this.rayY = new Float32Array(W);
  }

  get canvas(): HTMLCanvasElement {
    return this.off;
  }

  render(m: GameMap, cam: Camera, sprites: Billboard[], particles: Particle[], weapon: { w: number; firing: boolean; bob: number; kick: number } | null): void {
    const { W, H, focal, buf, zbuf } = this;
    const dirX = Math.cos(cam.yaw);
    const dirY = Math.sin(cam.yaw);
    const plX = -dirY;
    const plY = dirX;
    const horizon = Math.round(H / 2 + Math.tan(cam.pitch) * focal + cam.shift);
    const eye = cam.eye;
    const fogD = m.outdoor ? 22 : 15;
    for (let x = 0; x < W; x++) {
      const cx = (x - W / 2) / focal;
      this.rayX[x] = dirX + plX * cx;
      this.rayY[x] = dirY + plY * cx;
    }
    const rx0 = this.rayX[0];
    const ry0 = this.rayY[0];
    const rx1 = this.rayX[W - 1];
    const ry1 = this.rayY[W - 1];
    const water = FLOOR_TEX[F_WATER];
    const wave = Math.floor(this.time * 8) & 63;

    // Floor and ceiling (or sky).
    for (let y = 0; y < H; y++) {
      const below = y > horizon;
      const dy = below ? y - horizon : horizon - y;
      const row = y * W;
      if (dy < 1) {
        for (let x = 0; x < W; x++) buf[row + x] = 0xff100810;
        continue;
      }
      if (!below && m.outdoor) {
        // Sky panorama scrolls with yaw.
        const sy = Math.max(0, Math.min(SKY.h - 1, Math.floor(SKY.h - 1 - (dy / (H * 0.6)) * SKY.h)));
        const base = (cam.yaw / (Math.PI * 2)) * SKY.w * 2;
        for (let x = 0; x < W; x++) {
          const sx = ((Math.floor(base + (x * SKY.w) / (W * 1.6)) % SKY.w) + SKY.w) % SKY.w;
          buf[row + x] = SKY.px[sy * SKY.w + sx];
        }
        continue;
      }
      const dist = ((below ? eye : 1 - eye) * focal) / dy;
      const f = Math.max(0.18, Math.min(1, 1.15 - dist / fogD));
      let wx = cam.x + dist * rx0;
      let wy = cam.y + dist * ry0;
      const stepX = (dist * (rx1 - rx0)) / W;
      const stepY = (dist * (ry1 - ry0)) / W;
      for (let x = 0; x < W; x++) {
        const tx = Math.floor(wx);
        const ty = Math.floor(wy);
        const u = Math.floor((wx - tx) * TEX) & (TEX - 1);
        const v = Math.floor((wy - ty) * TEX) & (TEX - 1);
        let c: number;
        if (below) {
          const fl = tx >= 0 && ty >= 0 && tx < m.w && ty < m.h ? m.floor[ty * m.w + tx] : 0;
          const t = FLOOR_TEX[fl];
          c = t === water ? t[v * TEX + ((u + wave) & 63)] : t[v * TEX + u];
        } else c = CEIL_TEX[v * TEX + u];
        buf[row + x] = f < 0.99 ? shade(c, f) : c;
        wx += stepX;
        wy += stepY;
      }
    }

    // Walls.
    for (let x = 0; x < W; x++) {
      castRay(m, cam.x, cam.y, this.rayX[x], this.rayY[x], 64, ray);
      const d = Math.max(0.05, ray.perp);
      zbuf[x] = d;
      if (!ray.tile) continue;
      const top = horizon - ((1 - eye) * focal) / d;
      const bot = horizon + (eye * focal) / d;
      const t = WALL_TEX[ray.tile];
      const tu = Math.floor(ray.u * TEX) & (TEX - 1);
      const col = tu * TEX;
      const neon = ray.tile === 5 || ray.tile === 12;
      const f = neon ? 1 : Math.max(0.18, Math.min(1, 1.15 - d / fogD)) * (ray.side ? 0.82 : 1);
      const y0 = Math.max(0, Math.ceil(top));
      const y1 = Math.min(H - 1, Math.floor(bot));
      const step = TEX / (bot - top);
      let tv = (y0 - top) * step;
      for (let y = y0; y <= y1; y++) {
        const c = t[col + (Math.floor(tv) & (TEX - 1))];
        buf[y * W + x] = f < 0.99 ? shade(c, f) : c;
        tv += step;
      }
    }

    // Sprites, far to near.
    const vis: { b: Billboard; depth: number; lat: number }[] = [];
    for (const b of sprites) {
      const dx = b.x - cam.x;
      const dy = b.y - cam.y;
      const depth = dx * dirX + dy * dirY;
      if (depth < 0.12) continue;
      vis.push({ b, depth, lat: dx * plX + dy * plY });
    }
    vis.sort((a, b) => b.depth - a.depth);
    for (const { b, depth, lat } of vis) {
      const s = b.sprite;
      const sh = (b.h * focal) / depth;
      const sw = (sh * s.w) / s.h;
      const sx = W / 2 + (lat / depth) * focal;
      const bottom = horizon + ((eye - b.z) * focal) / depth;
      const top = bottom - sh;
      const x0 = Math.max(0, Math.ceil(sx - sw / 2));
      const x1 = Math.min(W - 1, Math.floor(sx + sw / 2));
      const y0 = Math.max(0, Math.ceil(top));
      const y1 = Math.min(H - 1, Math.floor(bottom));
      if (x0 > x1 || y0 > y1) continue;
      const f = b.bright ? 1 : Math.max(0.22, Math.min(1, 1.15 - depth / fogD));
      const tint = b.tint ?? 0;
      const ta = (tint >>> 24) / 255;
      for (let x = x0; x <= x1; x++) {
        if (zbuf[x] < depth) continue;
        const u = Math.min(s.w - 1, Math.floor(((x - (sx - sw / 2)) / sw) * s.w));
        for (let y = y0; y <= y1; y++) {
          const v = Math.min(s.h - 1, Math.floor(((y - top) / sh) * s.h));
          let c = s.px[v * s.w + u];
          if (!c) continue;
          if (ta) c = blend(c, tint, ta);
          buf[y * W + x] = f < 0.99 ? shade(c, f) : c;
        }
      }
    }

    // Particles (confetti, water, cash...).
    for (const p of particles) {
      const dx = p.x - cam.x;
      const dy = p.y - cam.y;
      const depth = dx * dirX + dy * dirY;
      if (depth < 0.1) continue;
      const sx = Math.floor(W / 2 + ((dx * plX + dy * plY) / depth) * focal);
      const sy = Math.floor(horizon + ((eye - p.z) * focal) / depth);
      const size = Math.max(1, Math.round((p.s * focal) / depth));
      for (let j = 0; j < size; j++)
        for (let i = 0; i < size; i++) {
          const xx = sx + i;
          const yy = sy + j;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H || zbuf[xx] < depth) continue;
          buf[yy * W + xx] = p.c;
        }
    }

    // First-person weapon.
    if (weapon && VIEW[weapon.w]) {
      const s = (weapon.firing ? VIEW_FIRE : VIEW)[weapon.w];
      const scale = (H * 0.36) / s.h;
      const dw = Math.round(s.w * scale);
      const dh = Math.round(s.h * scale);
      const ox = Math.round(W / 2 - dw / 2 + W * 0.16 + Math.sin(weapon.bob * 2) * 3);
      const oy = Math.round(H - dh + Math.abs(Math.cos(weapon.bob * 2)) * 3 + weapon.kick * 6);
      for (let y = 0; y < dh; y++) {
        const yy = oy + y;
        if (yy < 0 || yy >= H) continue;
        const v = Math.floor(y / scale);
        for (let x = 0; x < dw; x++) {
          const xx = ox + x;
          if (xx < 0 || xx >= W) continue;
          const c = s.px[v * s.w + Math.floor(x / scale)];
          if (c) buf[yy * W + xx] = c;
        }
      }
    }
    this.offCtx.putImageData(this.img!, 0, 0);
  }
}

function blend(a: number, b: number, t: number): number {
  const r = (a & 255) + ((b & 255) - (a & 255)) * t;
  const g = ((a >> 8) & 255) + (((b >> 8) & 255) - ((a >> 8) & 255)) * t;
  const bl = ((a >> 16) & 255) + (((b >> 16) & 255) - ((a >> 16) & 255)) * t;
  return ((255 << 24) | (bl << 16) | (g << 8) | r) >>> 0;
}
