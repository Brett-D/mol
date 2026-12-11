// Bachelor Bash 3D: builds the level from the shared tile map: walls, floors, ceilings, baked lighting
// (neon, lamps and stage spots with real occlusion from the map) and the dressing: trim, rugs, recessed
// ceilings with light coves, furniture, art and lamps. All of it is visual only; the sim never sees it,
// so furniture only goes where it can't confuse movement (against walls, in corners, under the ceiling).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { F_CARPET, F_STAGE, F_WATER, type GameMap, isWall, lineOfSight } from '@mol/shared/bash';
import { ART_COUNT, artTexture, ceilingTexture, cofferTexture, floorTextures, propTexture, rugTexture, signTexture, skylineTexture, stripTexture, wallTextures } from './tex.ts';

/** The scene's ambient light is this fraction of full; baked light is divided by it so props (which only get the ambient) sit a bit darker than lit walls. */
export const LIGHT_SCALE = 0.55;

export interface StaticLight {
  x: number;
  y: number;
  h: number;
  c: [number, number, number];
  r: number;
}

export interface Level {
  group: THREE.Group;
  /** Baked light at a tile (RGB), for tinting characters as they walk through it. */
  lightAt: (x: number, y: number) => [number, number, number];
  water: THREE.Texture;
  /** Things that flicker or spin. */
  animated: { obj: THREE.Object3D; kind: 'flame' | 'neon' | 'spin'; phase: number }[];
  wallH: number;
  dispose: () => void;
}

type RGB = [number, number, number];
type V3 = [number, number, number];

const DIRS: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

// Floors (FLOOR_NAMES) and walls (1-based WALL_NAMES) the dressing cares about.
const F_MARBLE = 2;
const F_WOOD = 5;
const F_TILE = 6;
const T_PAPER = 1;
const T_WOOD = 2;
const T_GLASS = 3;
const T_CURTAIN = 4;
const T_NEON = 5;
const T_MARBLE = 6;
const T_BAR = 7;
const T_LIFT = 8;
/** How far the middle of a room's ceiling rises above the soffits round its edge. */
const RECESS = 0.2;

interface Buf {
  pos: number[];
  uv: number[];
  col: number[];
  nor: number[];
}
const newBuf = (): Buf => ({ pos: [], uv: [], col: [], nor: [] });

interface Face {
  tx: number;
  ty: number;
  dx: number;
  dy: number;
  tile: number;
}

type Prim = 'box' | 'cyl' | 'ball' | 'shade';
type Kind = 'lit' | 'glow' | 'art' | 'glass';

/** Static props, merged into one mesh per material, with the baked light at each piece in its vertex colours. */
class Statics {
  private parts = new Map<Kind, THREE.BufferGeometry[]>();
  private prims: Record<Prim, THREE.BufferGeometry> = {
    box: new THREE.BoxGeometry(1, 1, 1).toNonIndexed(),
    cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 10).toNonIndexed(),
    ball: new THREE.IcosahedronGeometry(0.5, 1),
    shade: new THREE.CylinderGeometry(0.3, 0.5, 1, 10).toNonIndexed(),
  };
  private mtx = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private col = new THREE.Color();

  constructor(private light: (x: number, y: number, h: number, sx: number, sy: number) => RGB) {}

  /** Adds a piece, placed by `parent` (e.g. a wall face's frame). `at` is a spot in the open room to test the lights' line of sight from. */
  add(kind: Kind, prim: Prim | THREE.BufferGeometry, color: number, parent: THREE.Matrix4 | null, p: V3, s: V3, r: V3 | null = null, at: [number, number] | null = null): void {
    this.e.set(r?.[0] ?? 0, r?.[1] ?? 0, r?.[2] ?? 0);
    this.q.setFromEuler(this.e);
    this.mtx.compose(this.v.set(p[0], p[1], p[2]), this.q, this.s.set(s[0], s[1], s[2]));
    if (parent) this.mtx.premultiply(parent);
    const g = (typeof prim === 'string' ? this.prims[prim] : prim).clone().applyMatrix4(this.mtx);
    this.col.setHex(color);
    if (kind !== 'glow') {
      this.v.setFromMatrixPosition(this.mtx);
      const L = this.light(this.v.x, this.v.z, this.v.y, at?.[0] ?? this.v.x, at?.[1] ?? this.v.z);
      this.col.setRGB(this.col.r * L[0], this.col.g * L[1], this.col.b * L[2]);
    }
    const n = g.attributes.position.count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i += 3) {
      c[i] = this.col.r;
      c[i + 1] = this.col.g;
      c[i + 2] = this.col.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    let list = this.parts.get(kind);
    if (!list) this.parts.set(kind, (list = []));
    list.push(g);
  }

  build(group: THREE.Group, mats: Record<Kind, THREE.Material>, track: <T extends { dispose(): void }>(x: T) => T): void {
    for (const [kind, list] of this.parts) {
      const g = mergeGeometries(list);
      for (const x of list) x.dispose();
      if (g) group.add(new THREE.Mesh(track(g), mats[kind]));
    }
    this.parts.clear();
    for (const p of Object.values(this.prims)) p.dispose();
  }
}

export function buildLevel(m: GameMap): Level {
  const group = new THREE.Group();
  const outdoor = m.outdoor;
  const WALL_H = outdoor ? 1.2 : 1.5;
  const animated: Level['animated'] = [];
  const disposables: { dispose(): void }[] = [];
  const track = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x);
  const idx = (x: number, y: number) => y * m.w + x;
  const open = (x: number, y: number) => !isWall(m, x, y);
  const floorOf = (x: number, y: number) => m.floor[idx(x, y)];

  // Tiles the game uses (spawns, pickups, decor, performers, the throne) stay clear of furniture.
  const reserved = new Uint8Array(m.w * m.h);
  for (const p of [...m.pickups, ...m.spawns[0], ...m.spawns[1], ...m.mobSpawns, ...m.decor, ...m.performers, ...(m.bachelor ? [m.bachelor] : [])]) reserved[idx(Math.floor(p.x), Math.floor(p.y))] = 1;
  const taken = new Uint8Array(m.w * m.h);
  const free = (x: number, y: number) => open(x, y) && !reserved[idx(x, y)] && !taken[idx(x, y)] && floorOf(x, y) !== F_WATER && floorOf(x, y) !== F_STAGE;

  const faces: Face[] = [];
  for (let ty = 0; ty < m.h; ty++)
    for (let tx = 0; tx < m.w; tx++) {
      const tile = m.wall[idx(tx, ty)];
      if (!tile) continue;
      for (const [dx, dy] of DIRS) if (!isWall(m, tx + dx, ty + dy)) faces.push({ tx, ty, dx, dy, tile });
    }
  const faceCenter = (f: Face, out: number) => ({ x: f.tx + 0.5 + f.dx * (0.5 + out), y: f.ty + 0.5 + f.dy * (0.5 + out) });
  const UP = new THREE.Vector3(0, 1, 0);
  const ONE = new THREE.Vector3(1, 1, 1);
  /** A frame on a wall face: origin on the face at floor level, +z out into the room, +x along the wall. */
  const faceFrame = (f: Face, out = 0) => {
    const c = faceCenter(f, out);
    return new THREE.Matrix4().compose(new THREE.Vector3(c.x, 0, c.y), new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(f.dx, f.dy)), ONE);
  };
  const faceAt = (f: Face): [number, number] => {
    const c = faceCenter(f, 0.3);
    return [c.x, c.y];
  };
  const spot = (x: number, y: number, yaw = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, 0, y), new THREE.Quaternion().setFromAxisAngle(UP, yaw), ONE);
  const nearWall = (x: number, y: number, tile: number, r: number) => {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (m.wall[idx(Math.max(0, Math.min(m.w - 1, x + dx)), Math.max(0, Math.min(m.h - 1, y + dy)))] === tile) return true;
    return false;
  };

  // ---- plan the room dressing first: its lamps go into the baked light
  const inner = new Uint8Array(m.w * m.h);
  if (!outdoor)
    for (let ty = 1; ty < m.h - 1; ty++)
      for (let tx = 1; tx < m.w - 1; tx++) {
        let ok = true;
        for (let dy = -1; dy <= 1 && ok; dy++) for (let dx = -1; dx <= 1 && ok; dx++) if (!open(tx + dx, ty + dy)) ok = false;
        inner[idx(tx, ty)] = ok ? 1 : 0;
      }
  const isInner = (x: number, y: number) => x >= 0 && y >= 0 && x < m.w && y < m.h && inner[idx(x, y)] === 1;
  const ceilAt = (x: number, y: number) => (isInner(x, y) ? WALL_H + RECESS : WALL_H);
  /** Cove light colour round a recess: neon pink and cyan in the casino, warm everywhere else. */
  const coveColor = (x: number, y: number, k: number): number => (nearWall(x, y, T_NEON, 4) ? (k % 2 ? 0xff4fd8 : 0x3ff0ff) : floorOf(x, y) === F_TILE ? 0xbfe4ff : 0xffc070);

  // Rugs: the biggest clear rectangles of marble, carpet and wood floor, inset a tile from the edges.
  const rugs: { x: number; y: number; w: number; h: number; style: number }[] = [];
  if (!outdoor) {
    const used = new Uint8Array(m.w * m.h);
    const W1 = m.w + 1;
    for (const kind of [F_MARBLE, F_CARPET, F_WOOD]) {
      for (let k = 0; k < 3; k++) {
        const S = new Int32Array(W1 * (m.h + 1));
        for (let y = 0; y < m.h; y++)
          for (let x = 0; x < m.w; x++) S[(y + 1) * W1 + x + 1] = (open(x, y) && floorOf(x, y) === kind && !used[idx(x, y)] ? 1 : 0) + S[y * W1 + x + 1] + S[(y + 1) * W1 + x] - S[y * W1 + x];
        const full = (x0: number, y0: number, x1: number, y1: number) => S[y1 * W1 + x1] - S[y0 * W1 + x1] - S[y1 * W1 + x0] + S[y0 * W1 + x0] === (x1 - x0) * (y1 - y0);
        let best: [number, number, number, number] | null = null;
        let bestA = 0;
        for (let y0 = 0; y0 < m.h; y0++)
          for (let x0 = 0; x0 < m.w; x0++)
            for (let y1 = y0 + 4; y1 <= m.h; y1++) {
              if (!full(x0, y0, Math.min(m.w, x0 + 5), y1) || x0 + 5 > m.w) break;
              for (let x1 = x0 + 5; x1 <= m.w; x1++) {
                if (!full(x0, y0, x1, y1)) break;
                const a = (x1 - x0) * (y1 - y0);
                if (a > bestA) {
                  bestA = a;
                  best = [x0, y0, x1, y1];
                }
              }
            }
        if (!best) break;
        const [x0, y0, x1, y1] = best;
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) used[idx(x, y)] = 1;
        const w = Math.min(12, x1 - x0 - 2);
        const h = Math.min(8, y1 - y0 - 2);
        const rx = x0 + 1 + Math.floor((x1 - x0 - 2 - w) / 2);
        const ry = y0 + 1 + Math.floor((y1 - y0 - 2 - h) / 2);
        const casino = nearWall(Math.floor(rx + w / 2), Math.floor(ry + h / 2), T_NEON, 6);
        rugs.push({ x: rx, y: ry, w, h, style: kind === F_MARBLE ? 0 : kind === F_WOOD ? 2 : casino ? 3 : 1 });
      }
    }
  }

  // Sofas along long, deep walls (with a side table and lamp), then art, then sconces.
  const sofas: Face[] = [];
  const art = new Set<Face>();
  const sconces: Face[] = [];
  const corners: { x: number; y: number; ax: number; ay: number; lamp: boolean }[] = [];
  const chandeliers: { x: number; y: number }[] = [];
  if (!outdoor) {
    const far = (x: number, y: number, list: { x: number; y: number }[], d: number) => list.every((o) => Math.abs(o.x - x) + Math.abs(o.y - y) >= d);
    const sofaSpots: { x: number; y: number }[] = [];
    for (const f of faces) {
      if (sofas.length >= 9 || ![T_PAPER, T_WOOD, T_MARBLE, T_CURTAIN].includes(f.tile)) continue;
      const ox = f.tx + f.dx;
      const oy = f.ty + f.dy;
      const px = f.dy;
      const py = -f.dx;
      const fl = floorOf(ox, oy);
      if (![F_CARPET, F_WOOD, F_MARBLE].includes(fl) || !free(ox, oy)) continue;
      if (!open(ox + 2 * f.dx, oy + 2 * f.dy) || !open(ox + 3 * f.dx, oy + 3 * f.dy)) continue;
      let ok = true;
      for (const s of [-1, 1]) if (!isWall(m, f.tx + s * px, f.ty + s * py) || !free(ox + s * px, oy + s * py)) ok = false;
      if (!ok || !far(ox, oy, sofaSpots, 6)) continue;
      sofas.push(f);
      sofaSpots.push({ x: ox, y: oy });
      for (const s of [-1, 0, 1]) taken[idx(ox + s * px, oy + s * py)] = 1;
      art.add(f);
    }
    let n = 0;
    for (const f of faces) {
      n++;
      if (![T_PAPER, T_WOOD, T_MARBLE].includes(f.tile) || art.has(f)) continue;
      if (n % 5 === 0) art.add(f);
      else if (n % 4 === 1 && f.tile !== T_WOOD) sconces.push(f);
    }
    // Floor lamps (or potted palms on stone floors) in the corners of rooms.
    for (let ty = 1; ty < m.h - 1; ty++)
      for (let tx = 1; tx < m.w - 1; tx++) {
        if (!free(tx, ty) || corners.length >= 14) continue;
        for (const [ax, ay] of [
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
        ]) {
          if (!isWall(m, tx + ax, ty) || !isWall(m, tx, ty + ay) || !isWall(m, tx + ax, ty + ay) || !open(tx - ax, ty) || !open(tx, ty - ay)) continue;
          if (!far(tx, ty, corners, 5) || !far(tx, ty, sofaSpots, 3)) continue;
          const fl = floorOf(tx, ty);
          corners.push({ x: tx, y: ty, ax, ay, lamp: fl !== F_MARBLE && fl !== F_TILE });
          taken[idx(tx, ty)] = 1;
          break;
        }
      }
    for (const r of rugs) if (r.style !== 2 && r.w >= 6) chandeliers.push({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  }

  // ---- lights
  const lights: StaticLight[] = [];
  let n = 0;
  for (const f of faces) {
    n++;
    const at = faceCenter(f, 0.35);
    if (f.tile === T_NEON && n % 2 === 0) lights.push({ ...at, h: 1.1, c: n % 4 === 0 ? [1.1, 0.25, 0.8] : [0.25, 0.85, 1.1], r: 4.2 });
    if (f.tile === 12 && n % 2 === 0) lights.push({ ...at, h: 0.9, c: [0.7, 0.3, 1.2], r: 4 });
    if (f.tile === T_BAR && n % 3 === 0) lights.push({ ...at, h: 1.2, c: [1.1, 0.7, 0.35], r: 3.5 });
    if (f.tile === T_LIFT && n % 2 === 0) lights.push({ ...at, h: 1.3, c: [0.9, 0.75, 0.5], r: 3 });
    if (f.tile === T_GLASS && n % 3 === 0 && !outdoor) lights.push({ ...at, h: 1, c: [0.32, 0.3, 0.62], r: 3.4 });
    if (f.tile === T_CURTAIN && n % 3 === 0) lights.push({ ...at, h: 1.2, c: [0.6, 0.12, 0.15], r: 3 });
    if (f.tile === 10 && n % 3 === 0) lights.push({ ...at, h: 0.9, c: [1.2, 0.55, 0.2], r: 3.6 });
  }
  for (const p of m.performers) lights.push({ x: p.x, y: p.y + 0.6, h: 1.4, c: [1.3, 1.1, 0.85], r: 3.2 });
  if (m.bachelor) lights.push({ x: m.bachelor.x, y: m.bachelor.y + 0.8, h: 1.3, c: [1.1, 0.9, 0.5], r: 3.5 });
  for (const f of sconces) lights.push({ ...faceCenter(f, 0.15), h: 1.05, c: [0.7, 0.48, 0.24], r: 2.3 });
  for (const f of sofas) lights.push({ ...faceCenter({ ...f, tx: f.tx + f.dy * 0.72, ty: f.ty - f.dx * 0.72 }, 0.2), h: 0.6, c: [0.75, 0.52, 0.26], r: 2 });
  for (const c of corners) if (c.lamp) lights.push({ x: c.x + 0.5 + c.ax * 0.3, y: c.y + 0.5 + c.ay * 0.3, h: 0.95, c: [0.85, 0.6, 0.32], r: 2.8 });
  for (const c of chandeliers) lights.push({ x: c.x, y: c.y, h: 1.25, c: [1, 0.84, 0.58], r: 4.8 });
  // The light coves: a soft emitter every few tiles round the rim of each recess, so they also wash the
  // walls, furniture and characters below (the glowing strips themselves are drawn further down).
  if (!outdoor)
    for (let ty = 1; ty < m.h - 1; ty++)
      for (let tx = 1; tx < m.w - 1; tx++) {
        // Stride 5 (odd) so the casino's alternating pink and cyan coves both get emitters.
        if (!isInner(tx, ty) || (tx + ty * 3) % 5) continue;
        const edge = DIRS.find(([dx, dy]) => !isInner(tx + dx, ty + dy));
        if (!edge) continue;
        const k = coveColor(tx, ty, tx + ty);
        lights.push({ x: tx + 0.5 + edge[0] * 0.45, y: ty + 0.5 + edge[1] * 0.45, h: WALL_H, c: [(((k >> 16) & 255) / 255) * 0.32, (((k >> 8) & 255) / 255) * 0.32, ((k & 255) / 255) * 0.32], r: 2.6 });
      }
  const lampTiles: { x: number; y: number }[] = [];
  for (let ty = 1; ty < m.h - 1; ty++)
    for (let tx = 1; tx < m.w - 1; tx++) {
      if (isWall(m, tx, ty) || m.floor[idx(tx, ty)] === F_WATER) continue;
      if (!(outdoor ? tx % 5 === 2 && ty % 6 === 3 : tx % 5 === 2 && ty % 4 === 2)) continue;
      if (chandeliers.some((c) => Math.abs(c.x - tx - 0.5) < 2.5 && Math.abs(c.y - ty - 0.5) < 2.5)) continue;
      lampTiles.push({ x: tx + 0.5, y: ty + 0.5 });
      lights.push({ x: tx + 0.5, y: ty + 0.5, h: WALL_H - 0.1, c: outdoor ? ([[1, 0.6, 0.3], [0.9, 0.4, 0.7], [0.5, 0.8, 1]] as RGB[])[(tx + ty) % 3] : [0.95, 0.8, 0.6], r: outdoor ? 3.8 : 4.6 });
    }
  const ambient: RGB = outdoor ? [0.26, 0.24, 0.4] : [0.17, 0.14, 0.2];

  const bake = (px: number, py: number, h: number, sx: number, sy: number, ao: number): RGB => {
    let r = ambient[0] * ao;
    let g = ambient[1] * ao;
    let b = ambient[2] * ao;
    for (const L of lights) {
      const dx = L.x - px;
      const dy = L.y - py;
      const dh = L.h - h;
      const d = Math.sqrt(dx * dx + dy * dy + dh * dh);
      if (d >= L.r) continue;
      if (!lineOfSight(m, L.x, L.y, sx, sy)) continue;
      const k = (1 - d / L.r) ** 2 * (0.65 + 0.35 * ao);
      r += L.c[0] * k;
      g += L.c[1] * k;
      b += L.c[2] * k;
    }
    return [Math.min(1.6, r) / LIGHT_SCALE, Math.min(1.6, g) / LIGHT_SCALE, Math.min(1.6, b) / LIGHT_SCALE];
  };
  const glowRGB = (hex: number, k: number): RGB => [(((hex >> 16) & 255) / 255) * k, (((hex >> 8) & 255) / 255) * k, ((hex & 255) / 255) * k];
  const plus = (a: RGB, b: RGB): RGB => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const mulRGB = (a: RGB, k: number): RGB => [a[0] * k, a[1] * k, a[2] * k];
  const statics = new Statics((x, y, h, sx, sy) => bake(x, y, h, sx, sy, 0.9));

  // ---- geometry
  const wallBufs = new Map<number, Buf>();
  const floorBufs = new Map<number, Buf>();
  const soffit = newBuf();
  const recess = newBuf();
  const quad = (b: Buf, v: V3[], uv: [number, number][], cols: RGB[], nrm: V3) => {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      b.pos.push(...v[i]);
      b.uv.push(...uv[i]);
      b.col.push(...cols[i]);
      b.nor.push(...nrm);
    }
  };
  const wallsAround = (vx: number, vy: number) => {
    let k = 0;
    for (const [ox, oy] of [
      [0, 0],
      [-1, 0],
      [0, -1],
      [-1, -1],
    ])
      if (isWall(m, vx + ox, vy + oy)) k++;
    return k;
  };
  /** Does a ceiling corner sit on the rim of a recess (so the cove lights it)? */
  const rim = (vx: number, vy: number) => {
    let i = 0;
    for (const [ox, oy] of [
      [0, 0],
      [-1, 0],
      [0, -1],
      [-1, -1],
    ])
      if (isInner(vx + ox, vy + oy)) i++;
    return i > 0 && i < 4;
  };
  const floorCorners = new Map<number, RGB[]>();
  for (let ty = 0; ty < m.h; ty++)
    for (let tx = 0; tx < m.w; tx++) {
      if (isWall(m, tx, ty)) continue;
      const fl = m.floor[idx(tx, ty)];
      const corners: [number, number][] = [
        [tx, ty],
        [tx + 1, ty],
        [tx + 1, ty + 1],
        [tx, ty + 1],
      ];
      const cx = tx + 0.5;
      const cy = ty + 0.5;
      const floorCols = corners.map(([x, y]) => bake(x, y, 0, x + (cx - x) * 0.1, y + (cy - y) * 0.1, 1 - wallsAround(x, y) * 0.17));
      floorCorners.set(idx(tx, ty), floorCols);
      if (fl !== F_WATER) {
        let b = floorBufs.get(fl);
        if (!b) floorBufs.set(fl, (b = newBuf()));
        const up = [3, 2, 1, 0];
        quad(
          b,
          up.map((i) => [corners[i][0], 0, corners[i][1]] as V3),
          up.map((i) => [corners[i][0], -corners[i][1]] as [number, number]),
          up.map((i) => floorCols[i]),
          [0, 1, 0],
        );
      }
      if (!outdoor) {
        const h = ceilAt(tx, ty);
        const inr = isInner(tx, ty);
        const cove = glowRGB(coveColor(tx, ty, tx + ty), 0.3 / LIGHT_SCALE);
        const cols = corners.map(([x, y]) => {
          const c = bake(x, y, h, x + (cx - x) * 0.1, y + (cy - y) * 0.1, 1 - wallsAround(x, y) * 0.15);
          return inr && rim(x, y) ? plus(c, cove) : c;
        });
        quad(
          inr ? recess : soffit,
          corners.map(([x, y]) => [x, h, y] as V3),
          corners.map(([x, y]) => [x, y] as [number, number]),
          cols,
          [0, -1, 0],
        );
        if (inr)
          for (const [dx, dy] of DIRS) {
            if (isInner(tx + dx, ty + dy)) continue;
            // The step down to the soffit, washed by the cove light, and the glowing cove strip itself.
            const nx = -dx;
            const ny = -dy;
            const ex = cx + dx * 0.5;
            const ey = cy + dy * 0.5;
            const a: [number, number] = [ex - ny * 0.5, ey + nx * 0.5];
            const bb: [number, number] = [ex + ny * 0.5, ey - nx * 0.5];
            const lo = plus(bake(ex, ey, WALL_H, cx, cy, 0.8), glowRGB(coveColor(tx, ty, tx + ty), 0.8 / LIGHT_SCALE));
            const hi = plus(bake(ex, ey, WALL_H + RECESS, cx, cy, 0.8), cove);
            quad(
              soffit,
              [
                [a[0], WALL_H, a[1]],
                [bb[0], WALL_H, bb[1]],
                [bb[0], WALL_H + RECESS, bb[1]],
                [a[0], WALL_H + RECESS, a[1]],
              ],
              [
                [0, 0],
                [1, 0],
                [1, RECESS],
                [0, RECESS],
              ],
              [lo, lo, hi, hi],
              [nx, 0, ny],
            );
            statics.add('glow', 'box', coveColor(tx, ty, tx + ty), spot(ex + nx * 0.03, ey + ny * 0.03, Math.atan2(nx, ny)), [0, WALL_H + 0.012, 0], [1, 0.014, 0.02]);
          }
      }
    }
  for (const f of faces) {
    if (outdoor && f.tile === T_GLASS) continue; // rooftop edge: drawn as a glass railing instead
    const nx = f.dx;
    const ny = f.dy;
    // Corner points of the face, ordered so the quad faces into the open tile.
    const ex = f.tx + 0.5 + nx * 0.5;
    const ey = f.ty + 0.5 + ny * 0.5;
    const px = ny * 0.5;
    const py = -nx * 0.5;
    const a: [number, number] = [ex - px, ey - py];
    const bb: [number, number] = [ex + px, ey + py];
    const sa = [a[0] + nx * 0.05, a[1] + ny * 0.05];
    const sb = [bb[0] + nx * 0.05, bb[1] + ny * 0.05];
    const c0 = bake(a[0], a[1], 0, sa[0] + px * 0.1, sa[1] + py * 0.1, 0.62);
    const c1 = bake(bb[0], bb[1], 0, sb[0] - px * 0.1, sb[1] - py * 0.1, 0.62);
    const c2 = bake(bb[0], bb[1], WALL_H, sb[0] - px * 0.1, sb[1] - py * 0.1, 0.85);
    const c3 = bake(a[0], a[1], WALL_H, sa[0] + px * 0.1, sa[1] + py * 0.1, 0.85);
    let b = wallBufs.get(f.tile);
    if (!b) wallBufs.set(f.tile, (b = newBuf()));
    // The windows show one long panorama, so they run on in world space rather than repeating per tile.
    const u0 = f.tile === T_GLASS ? (nx ? a[1] : a[0]) / 4 : 0;
    const u1 = f.tile === T_GLASS ? (nx ? bb[1] : bb[0]) / 4 : 1;
    quad(
      b,
      [
        [a[0], 0, a[1]],
        [bb[0], 0, bb[1]],
        [bb[0], WALL_H, bb[1]],
        [a[0], WALL_H, a[1]],
      ],
      [
        [u0, 0],
        [u1, 0],
        [u1, 1],
        [u0, 1],
      ],
      // The city outside glows on its own.
      f.tile === T_GLASS && !outdoor ? [c0, c1, c2, c3].map((c) => plus(mulRGB(c, 0.3), [1.25, 1.25, 1.3])) : [c0, c1, c2, c3],
      [nx, 0, ny],
    );
  }
  const geo = (b: Buf) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
    return track(g);
  };
  const wallTex = wallTextures();
  const floorTex = floorTextures();
  for (const t of [...wallTex, ...floorTex]) track(t);
  if (!outdoor) wallTex[T_GLASS] = track(stripTexture()) as unknown as THREE.DataTexture;
  const mat = (map: THREE.Texture) => track(new THREE.MeshLambertMaterial({ map, vertexColors: true }));
  for (const [tile, b] of wallBufs) group.add(new THREE.Mesh(geo(b), mat(wallTex[tile])));
  for (const [fl, b] of floorBufs) group.add(new THREE.Mesh(geo(b), mat(floorTex[fl])));
  if (!outdoor) {
    group.add(new THREE.Mesh(geo(soffit), mat(track(ceilingTexture()))));
    if (recess.pos.length) group.add(new THREE.Mesh(geo(recess), mat(track(cofferTexture()))));
  }

  // ---- rugs, just above the floor, lit like it
  for (const r of rugs) {
    const b = newBuf();
    for (let y = r.y; y < r.y + r.h; y++)
      for (let x = r.x; x < r.x + r.w; x++) {
        const fc = floorCorners.get(idx(x, y));
        if (!fc) continue;
        const up = [3, 2, 1, 0];
        const cs: [number, number][] = [
          [x, y],
          [x + 1, y],
          [x + 1, y + 1],
          [x, y + 1],
        ];
        quad(
          b,
          up.map((i) => [cs[i][0], 0.003, cs[i][1]] as V3),
          up.map((i) => [(cs[i][0] - r.x) / r.w, 1 - (cs[i][1] - r.y) / r.h] as [number, number]),
          up.map((i) => fc[i]),
          [0, 1, 0],
        );
      }
    const rm = track(new THREE.MeshLambertMaterial({ map: track(rugTexture(r.w, r.h, r.style)), vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }));
    group.add(new THREE.Mesh(geo(b), rm));
  }

  // ---- water: an animated surface over a dark pool
  const water = floorTex[F_WATER];
  const waterBuf = newBuf();
  const coping = newBuf();
  for (let ty = 0; ty < m.h; ty++)
    for (let tx = 0; tx < m.w; tx++) {
      if (isWall(m, tx, ty) || m.floor[idx(tx, ty)] !== F_WATER) continue;
      const c = bake(tx + 0.5, ty + 0.5, 0, tx + 0.5, ty + 0.5, 1);
      const lit: RGB = [c[0] + 0.15, c[1] + 0.25, c[2] + 0.35];
      quad(
        waterBuf,
        [
          [tx, -0.03, ty + 1],
          [tx + 1, -0.03, ty + 1],
          [tx + 1, -0.03, ty],
          [tx, -0.03, ty],
        ],
        [
          [tx, -ty - 1],
          [tx + 1, -ty - 1],
          [tx + 1, -ty],
          [tx, -ty],
        ],
        [lit, lit, lit, lit],
        [0, 1, 0],
      );
      for (const [dx, dy] of DIRS) {
        if (isWall(m, tx + dx, ty + dy) || m.floor[idx(tx + dx, ty + dy)] === F_WATER) continue;
        // Stone edging along the pool.
        const x0 = dx === 1 ? tx + 0.9 : tx;
        const x1 = dx === -1 ? tx + 0.1 : tx + 1;
        const y0 = dy === 1 ? ty + 0.9 : ty;
        const y1 = dy === -1 ? ty + 0.1 : ty + 1;
        const xs = dx ? [x0, x1] : [tx, tx + 1];
        const ys = dy ? [y0, y1] : [ty, ty + 1];
        const w: RGB = [c[0] * 1.6 + 0.2, c[1] * 1.6 + 0.2, c[2] * 1.6 + 0.2];
        quad(
          coping,
          (
            [
              [xs[0], 0.01, ys[0]],
              [xs[1], 0.01, ys[0]],
              [xs[1], 0.01, ys[1]],
              [xs[0], 0.01, ys[1]],
            ] as V3[]
          ).reverse(),
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
          ],
          [w, w, w, w],
          [0, 1, 0],
        );
      }
    }
  if (waterBuf.pos.length) {
    group.add(new THREE.Mesh(geo(waterBuf), track(new THREE.MeshLambertMaterial({ map: water, vertexColors: true, emissive: 0x06283a }))));
    group.add(new THREE.Mesh(geo(coping), track(new THREE.MeshLambertMaterial({ color: 0xc8c0b0, vertexColors: true }))));
  }

  // ---- stage edge lights
  for (let ty = 0; ty < m.h; ty++)
    for (let tx = 0; tx < m.w; tx++) {
      if (isWall(m, tx, ty) || m.floor[idx(tx, ty)] !== F_STAGE) continue;
      for (const [dx, dy] of DIRS) {
        if (isWall(m, tx + dx, ty + dy) || m.floor[idx(tx + dx, ty + dy)] === F_STAGE) continue;
        statics.add('glow', 'box', 0xffd27a, null, [tx + 0.5 + dx * 0.5, 0.015, ty + 0.5 + dy * 0.5], [dx ? 0.04 : 1, 0.03, dy ? 0.04 : 1]);
      }
    }

  // ---- wall dressing
  const glow = (color: number) => track(new THREE.MeshBasicMaterial({ color }));
  const box = track(new THREE.BoxGeometry(1, 1, 1));
  const neonPink = glow(0xff4fd8);
  const neonCyan = glow(0x3ff0ff);
  const place = (obj: THREE.Object3D, f: Face, h: number, out = 0.02) => {
    const c = faceCenter(f, out);
    obj.position.set(c.x, h, c.y);
    obj.rotation.y = Math.atan2(f.dx, f.dy);
    group.add(obj);
    return obj;
  };
  const TRIM: Record<number, [number, number]> = {
    [T_PAPER]: [0x2a1a10, 0x4a3420],
    [T_WOOD]: [0x22140a, 0x3a2414],
    [T_NEON]: [0x0e0c10, 0x16121a],
    [T_MARBLE]: [0x9a9080, 0xd0c8b8],
    [T_LIFT]: [0x2a2018, 0x6a5030],
  };
  const artGeos = Array.from({ length: ART_COUNT }, (_, i) => {
    const g = new THREE.PlaneGeometry(1, 1).toNonIndexed();
    const uv = g.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / ART_COUNT);
    return g;
  });
  n = 0;
  for (const f of faces) {
    n++;
    const F = faceFrame(f);
    const at = faceAt(f);
    const add = (kind: Kind, prim: Prim | THREE.BufferGeometry, color: number, p: V3, s: V3, r: V3 | null = null) => statics.add(kind, prim, color, F, p, s, r, at);
    if (f.tile === T_NEON) {
      // Neon tubes, and slot machines in the game room.
      const tube = new THREE.Mesh(box, n % 2 ? neonPink : neonCyan);
      tube.scale.set(0.9, 0.025, 0.025);
      place(tube, f, WALL_H - 0.25);
      animated.push({ obj: tube, kind: 'neon', phase: n });
      if (!outdoor) add('glow', 'box', n % 2 ? 0x3ff0ff : 0xff4fd8, [0, 0.1, 0.03], [1.02, 0.018, 0.018]);
      if (n % 2 === 0) {
        add('lit', 'box', 0x1a1a20, [0, 0.35, 0.07], [0.34, 0.7, 0.14]);
        add('glow', 'box', [0xffcf5a, 0x7affc8, 0xff7ab0][n % 3], [0, 0.5, 0.14], [0.24, 0.16, 0.02]);
        add('glow', 'box', n % 4 ? 0x3ff0ff : 0xff4fd8, [0, 0.73, 0.07], [0.34, 0.06, 0.14]);
        add('lit', 'box', 0x8a6a30, [0.2, 0.45, 0.07], [0.03, 0.18, 0.03]);
        add('lit', 'ball', 0xc81e2a, [0.2, 0.55, 0.07], [0.05, 0.05, 0.05]);
      }
    } else if (f.tile === 10 && n % 3 === 0) {
      // Tiki torches.
      add('lit', 'box', 0x8a6a30, [0, 0.4, 0.2], [0.04, 0.8, 0.04]);
      const flame = new THREE.Mesh(box, glow(0xffa030));
      flame.scale.set(0.08, 0.14, 0.08);
      place(flame, f, 0.88, 0.2);
      animated.push({ obj: flame, kind: 'flame', phase: n });
    } else if (f.tile === T_BAR) {
      // The bar: a counter top with a lip, a brass foot rail, taps, neon under the lip, and stools.
      add('lit', 'box', 0x2e1a0c, [0, 0.6, 0.05], [1.02, 0.045, 0.12]);
      add('lit', 'box', 0x5a3a1e, [0, 0.575, 0.1], [1.02, 0.02, 0.025]);
      add('glow', 'box', n % 2 ? 0xff4fd8 : 0xffb04f, [0, 0.55, 0.085], [1.0, 0.012, 0.012]);
      add('lit', 'cyl', 0xc09a48, [0, 0.1, 0.07], [0.025, 1.02, 0.025], [0, 0, Math.PI / 2]);
      for (const x of [-0.25, 0.25]) {
        add('lit', 'cyl', 0xb08a3a, [x, 0.67, 0.04], [0.025, 0.09, 0.025]);
        add('lit', 'box', [0x2a6a3a, 0xa83a2a, 0xd8b84a][(n + (x > 0 ? 1 : 0)) % 3], [x, 0.74, 0.04], [0.025, 0.07, 0.018]);
      }
      if (open(f.tx + f.dx, f.ty + f.dy) && !reserved[idx(f.tx + f.dx, f.ty + f.dy)]) {
        add('lit', 'cyl', 0x8a8a92, [0, 0.008, 0.36], [0.17, 0.016, 0.17]);
        add('lit', 'cyl', 0x9a9aa2, [0, 0.19, 0.36], [0.028, 0.36, 0.028]);
        add('lit', 'cyl', 0x6a1a22, [0, 0.39, 0.36], [0.19, 0.045, 0.19]);
      }
    }
    if (outdoor) continue;

    // Trim: baseboard, crown and (on the wallpaper) a chair rail; pilasters on marble; rods on curtains.
    const trim = TRIM[f.tile];
    if (trim) {
      add('lit', 'box', trim[0], [0, 0.045, 0.012], [1.04, 0.09, 0.024]);
      add('lit', 'box', trim[1], [0, WALL_H - 0.035, 0.022], [1.04, 0.07, 0.044]);
      add('lit', 'box', trim[0], [0, WALL_H - 0.08, 0.012], [1.04, 0.022, 0.024]);
    }
    if (f.tile === T_PAPER) add('lit', 'box', 0x6a4a26, [0, 0.47, 0.014], [1.02, 0.035, 0.028]);
    if (f.tile === T_MARBLE) add('lit', 'box', 0xd4ccbc, [-0.5, WALL_H / 2, 0.018], [0.1, WALL_H, 0.036]);
    if (f.tile === T_CURTAIN) add('lit', 'cyl', 0xb08a3a, [0, WALL_H - 0.07, 0.05], [0.03, 1.04, 0.03], [0, 0, Math.PI / 2]);
    if (f.tile === T_GLASS) {
      // Floor-to-ceiling windows: mullions, a sill and a header.
      add('lit', 'box', 0x1c1c22, [-0.5, WALL_H / 2, 0.02], [0.05, WALL_H, 0.05]);
      add('lit', 'box', 0x24242a, [0, 0.05, 0.04], [1.04, 0.1, 0.08]);
      add('lit', 'box', 0x24242a, [0, WALL_H - 0.03, 0.03], [1.04, 0.06, 0.06]);
    }
    if (f.tile === T_LIFT) {
      add('glow', 'box', 0xffb04f, [0, WALL_H - 0.2, 0.01], [0.2, 0.045, 0.012]);
      if (n % 2 === 0) {
        add('lit', 'box', 0xa07c3c, [0.45, 0.55, 0.008], [0.07, 0.14, 0.016]);
        add('glow', 'box', 0xfff0c8, [0.45, 0.57, 0.018], [0.025, 0.025, 0.01]);
      }
    }

    // Art, lit by a little picture light.
    if (art.has(f)) {
      const k = (f.tx * 7 + f.ty * 3) % ART_COUNT;
      const h = sofas.includes(f) ? 0.85 : 0.82;
      add('lit', 'box', f.tile === T_MARBLE ? 0x2a1a10 : 0x9a7834, [0, h, 0.015], [0.52, 0.38, 0.03]);
      add('art', artGeos[k], 0xffffff, [0, h, 0.032], [0.44, 0.31, 1]);
      add('lit', 'box', 0xb08a3a, [0, h + 0.23, 0.04], [0.2, 0.02, 0.03]);
      add('glow', 'box', 0xfff0c8, [0, h + 0.218, 0.05], [0.17, 0.006, 0.012]);
    }
    if (sconces.includes(f)) {
      add('lit', 'box', 0xa07c3c, [0, 1.0, 0.012], [0.07, 0.16, 0.024]);
      add('glow', 'shade', 0xffd8a0, [0, 1.06, 0.08], [0.11, 0.1, 0.11]);
      add('lit', 'cyl', 0xa07c3c, [0, 0.99, 0.05], [0.02, 0.07, 0.02], [Math.PI / 2, 0, 0]);
    }
    if (sofas.includes(f)) {
      // A three-seat sofa with cushions and arms, a side table and a lamp.
      const fl = floorOf(f.tx + f.dx, f.ty + f.dy);
      const k = sofas.indexOf(f);
      const fabric = fl === F_WOOD ? 0x8a6a2a : fl === F_MARBLE ? 0xb8a888 : [0x1e4a4e, 0x5a1a22, 0x2a2a4a][k % 3];
      const lighter = new THREE.Color(fabric).multiplyScalar(1.25).getHex();
      add('lit', 'box', fabric, [0, 0.11, 0.2], [0.98, 0.14, 0.36]);
      for (const x of [-0.31, 0, 0.31]) {
        add('lit', 'box', lighter, [x, 0.21, 0.22], [0.3, 0.07, 0.31]);
        add('lit', 'box', lighter, [x, 0.34, 0.1], [0.29, 0.2, 0.07], [-0.15, 0, 0]);
      }
      add('lit', 'box', fabric, [0, 0.3, 0.045], [0.98, 0.3, 0.09]);
      for (const x of [-0.5, 0.5]) add('lit', 'box', fabric, [x, 0.17, 0.2], [0.09, 0.22, 0.38]);
      for (const x of [-0.45, 0.45]) for (const z of [0.05, 0.36]) add('lit', 'box', 0x1a120c, [x, 0.02, z], [0.04, 0.04, 0.04]);
      add('lit', 'ball', [0xc8a03a, 0xd86a98, 0xe8e0c8][k % 3], [-0.32, 0.31, 0.2], [0.13, 0.13, 0.06], [0.2, 0, 0.3]);
      add('lit', 'cyl', 0x3a2414, [0.74, 0.21, 0.17], [0.22, 0.02, 0.22]);
      add('lit', 'cyl', 0x3a2414, [0.74, 0.1, 0.17], [0.04, 0.2, 0.04]);
      add('lit', 'cyl', 0xa07c3c, [0.74, 0.3, 0.17], [0.03, 0.16, 0.03]);
      add('glow', 'shade', 0xffd8a0, [0.74, 0.42, 0.17], [0.14, 0.11, 0.14]);
    }
  }

  // Floor lamps and potted palms in the corners.
  for (const c of corners) {
    const x = c.x + 0.5 + c.ax * 0.3;
    const y = c.y + 0.5 + c.ay * 0.3;
    const at: [number, number] = [c.x + 0.5, c.y + 0.5];
    const S = spot(x, y);
    if (c.lamp) {
      statics.add('lit', 'cyl', 0x1a1410, S, [0, 0.012, 0], [0.18, 0.024, 0.18], null, at);
      statics.add('lit', 'cyl', 0xa07c3c, S, [0, 0.48, 0], [0.025, 0.94, 0.025], null, at);
      statics.add('glow', 'shade', 0xffd8a0, S, [0, 0.98, 0], [0.26, 0.2, 0.26]);
    } else {
      statics.add('lit', 'shade', 0x2a2a2e, S, [0, 0.14, 0], [0.26, 0.28, 0.26], [Math.PI, 0, 0], at);
      statics.add('lit', 'cyl', 0x3a2a1a, S, [0, 0.29, 0], [0.24, 0.02, 0.24], null, at);
      statics.add('lit', 'cyl', 0x5a3e22, S, [0, 0.55, 0], [0.04, 0.52, 0.04], null, at);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        statics.add('lit', 'box', 0x2e5a26, S, [Math.cos(a) * 0.15, 0.8, Math.sin(a) * 0.15], [0.3, 0.012, 0.09], [0, -a, -0.5], at);
      }
    }
  }

  // Chandeliers over the big rugs: a brass ring of candle bulbs with crystal drops.
  for (const c of chandeliers) {
    const S = spot(c.x, c.y);
    const top = ceilAt(Math.floor(c.x), Math.floor(c.y));
    const at: [number, number] = [c.x, c.y];
    statics.add('lit', 'cyl', 0x8a6a30, S, [0, (top + 1.3) / 2, 0], [0.012, top - 1.3, 0.012], null, at);
    statics.add('lit', 'cyl', 0xa8842a, S, [0, 1.25, 0], [0.5, 0.025, 0.5], null, at);
    statics.add('glow', 'ball', 0xfff0c8, S, [0, 1.2, 0], [0.12, 0.12, 0.12]);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      statics.add('glow', 'ball', 0xffe0a0, S, [Math.cos(a) * 0.25, 1.29, Math.sin(a) * 0.25], [0.045, 0.06, 0.045]);
      statics.add('glow', 'box', 0xd8ecff, S, [Math.cos(a + 0.3) * 0.2, 1.17, Math.sin(a + 0.3) * 0.2], [0.018, 0.05, 0.018], [0, a, 0.7]);
    }
  }

  // One neon sign per kind of room (and a few more).
  const SIGNS: [number, string, string, number][] = [
    [7, 'OPEN BAR', '#ffb04f', 0.5],
    [4, 'SHOWTIME', '#ff4fd8', 0.5],
    [8, 'LOBBY', '#ffe9a8', 0.5],
    [5, 'LUCKY 7', '#3ff0ff', 0.5],
    [12, 'DJ', '#b35ae8', 0.5],
    [10, 'TIKI BAR', '#ffa030', 0.5],
    [2, 'SUITE', '#ffe9a8', 0.5],
    [5, 'JACKPOT', '#ffcf5a', 0.15],
    [1, 'COCKTAILS', '#ff7ab0', 0.3],
    [6, 'SPA', '#7ad8ff', 0.6],
  ];
  for (const [tile, text, color, where] of SIGNS) {
    const list = faces.filter((f) => f.tile === tile && !art.has(f) && !sconces.includes(f));
    if (!list.length || (outdoor && tile !== 7 && tile !== 10 && tile !== 12)) continue;
    const f = list[Math.floor(list.length * where)];
    const tex = track(signTexture(text, color));
    const sign = new THREE.Mesh(track(new THREE.PlaneGeometry(0.9, 0.225)), track(new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide })));
    place(sign, f, WALL_H - 0.45, 0.03);
  }
  // Ceiling lamps: round downlights indoors, string lights outdoors.
  for (const l of lampTiles) {
    if (outdoor) statics.add('glow', 'box', 0xffd890, null, [l.x, WALL_H - 0.02, l.y], [0.08, 0.03, 0.08]);
    else {
      const h = ceilAt(Math.floor(l.x), Math.floor(l.y));
      statics.add('lit', 'cyl', 0x6a5a40, null, [l.x, h - 0.006, l.y], [0.34, 0.012, 0.34], null, [l.x, l.y]);
      statics.add('glow', 'cyl', 0xfff0c8, null, [l.x, h - 0.012, l.y], [0.26, 0.012, 0.26]);
    }
  }
  if (outdoor) {
    // String lights between lamp posts, a glass railing round the edge and the city all around.
    for (const l of lampTiles) {
      statics.add('lit', 'box', 0x1a1a20, null, [l.x, WALL_H / 2, l.y], [0.04, WALL_H, 0.04]);
      const next = lampTiles.find((o) => o.y === l.y && o.x > l.x && o.x - l.x < 6);
      if (next) {
        statics.add('glow', 'box', 0x222222, null, [(l.x + next.x) / 2, WALL_H - 0.08, l.y], [next.x - l.x, 0.01, 0.01]);
        for (let i = 1; i < 6; i++) statics.add('glow', 'box', [0xffd890, 0xff7ab0, 0x7ad8ff][i % 3], null, [l.x + ((next.x - l.x) * i) / 6, WALL_H - 0.12 - Math.sin((i / 6) * Math.PI) * 0.12, l.y], [0.04, 0.04, 0.04]);
      }
    }
    for (const f of faces) {
      if (f.tile !== T_GLASS) continue;
      const F = faceFrame(f, -0.5);
      statics.add('glass', 'box', 0x8ab8d0, F, [0, 0.25, 0], [1, 0.5, 0.03]);
      statics.add('lit', 'box', 0x9a9aa8, F, [0, 0.52, 0], [1, 0.03, 0.06], null, faceAt(f));
    }
    const sky = track(skylineTexture());
    sky.repeat.set(3, 1);
    const cyl = new THREE.Mesh(track(new THREE.CylinderGeometry(70, 70, 60, 48, 1, true)), track(new THREE.MeshBasicMaterial({ map: sky, side: THREE.BackSide, fog: false })));
    cyl.position.set(m.w / 2, 18, m.h / 2);
    group.add(cyl);
    const moon = new THREE.Mesh(track(new THREE.CircleGeometry(3, 16)), track(new THREE.MeshBasicMaterial({ color: 0xf4ecd0, fog: false })));
    moon.position.set(m.w / 2 + 40, 35, m.h / 2 - 50);
    moon.lookAt(m.w / 2, 0, m.h / 2);
    group.add(moon);
  }
  for (const g of artGeos) g.dispose();
  statics.build(
    group,
    {
      lit: track(new THREE.MeshLambertMaterial({ map: track(propTexture()), vertexColors: true })),
      glow: track(new THREE.MeshBasicMaterial({ vertexColors: true })),
      art: track(new THREE.MeshLambertMaterial({ map: track(artTexture()), vertexColors: true })),
      glass: track(new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.25, depthWrite: false })),
    },
    track,
  );

  // ---- light grid for characters
  const grid = new Float32Array(m.w * m.h * 3);
  for (let ty = 0; ty < m.h; ty++)
    for (let tx = 0; tx < m.w; tx++) {
      if (isWall(m, tx, ty)) continue;
      const c = bake(tx + 0.5, ty + 0.5, 0.5, tx + 0.5, ty + 0.5, 1);
      grid.set(c, idx(tx, ty) * 3);
    }
  const lightAt = (x: number, y: number): [number, number, number] => {
    const tx = Math.max(0, Math.min(m.w - 1, Math.floor(x)));
    const ty = Math.max(0, Math.min(m.h - 1, Math.floor(y)));
    const i = idx(tx, ty) * 3;
    return [grid[i], grid[i + 1], grid[i + 2]];
  };
  return { group, lightAt, water, animated, wallH: WALL_H, dispose: () => disposables.forEach((d) => d.dispose()) };
}
