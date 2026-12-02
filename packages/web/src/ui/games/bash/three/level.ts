// Bachelor Bash 3D: builds the level from the shared tile map: walls, floors, ceilings, baked lighting
// (neon, lamps and stage spots with real occlusion from the map) and wall-mounted props.
import * as THREE from 'three';
import { F_STAGE, F_WATER, type GameMap, isWall, lineOfSight } from '@mol/shared/bash';
import { ceilingTexture, floorTextures, signTexture, skylineTexture, wallTextures } from './tex.ts';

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

const DIRS: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

interface Buf {
  pos: number[];
  uv: number[];
  col: number[];
  nor: number[];
}
const newBuf = (): Buf => ({ pos: [], uv: [], col: [], nor: [] });

export function buildLevel(m: GameMap): Level {
  const group = new THREE.Group();
  const outdoor = m.outdoor;
  const WALL_H = outdoor ? 1.2 : 1.5;
  const animated: Level['animated'] = [];
  const disposables: { dispose(): void }[] = [];
  const track = <T extends { dispose(): void }>(x: T) => (disposables.push(x), x);

  // ---- lights
  const lights: StaticLight[] = [];
  const faces: { tx: number; ty: number; dx: number; dy: number; tile: number }[] = [];
  for (let ty = 0; ty < m.h; ty++)
    for (let tx = 0; tx < m.w; tx++) {
      const tile = m.wall[ty * m.w + tx];
      if (!tile) continue;
      for (const [dx, dy] of DIRS) if (!isWall(m, tx + dx, ty + dy)) faces.push({ tx, ty, dx, dy, tile });
    }
  const faceCenter = (f: (typeof faces)[number], out: number) => ({ x: f.tx + 0.5 + f.dx * (0.5 + out), y: f.ty + 0.5 + f.dy * (0.5 + out) });
  let n = 0;
  for (const f of faces) {
    n++;
    const at = faceCenter(f, 0.35);
    if (f.tile === 5 && n % 2 === 0) lights.push({ ...at, h: 1.1, c: n % 4 === 0 ? [1.1, 0.25, 0.8] : [0.25, 0.85, 1.1], r: 4.2 });
    if (f.tile === 12 && n % 2 === 0) lights.push({ ...at, h: 0.9, c: [0.7, 0.3, 1.2], r: 4 });
    if (f.tile === 7 && n % 3 === 0) lights.push({ ...at, h: 1.2, c: [1.1, 0.7, 0.35], r: 3.5 });
    if (f.tile === 8 && n % 2 === 0) lights.push({ ...at, h: 1.3, c: [0.9, 0.75, 0.5], r: 3 });
    if (f.tile === 3 && n % 3 === 0 && !outdoor) lights.push({ ...at, h: 1, c: [0.3, 0.35, 0.65], r: 3.2 });
    if (f.tile === 4 && n % 3 === 0) lights.push({ ...at, h: 1.2, c: [0.6, 0.12, 0.15], r: 3 });
    if (f.tile === 10 && n % 3 === 0) lights.push({ ...at, h: 0.9, c: [1.2, 0.55, 0.2], r: 3.6 });
  }
  for (const p of m.performers) lights.push({ x: p.x, y: p.y + 0.6, h: 1.4, c: [1.3, 1.1, 0.85], r: 3.2 });
  if (m.bachelor) lights.push({ x: m.bachelor.x, y: m.bachelor.y + 0.8, h: 1.3, c: [1.1, 0.9, 0.5], r: 3.5 });
  const lampTiles: { x: number; y: number }[] = [];
  for (let ty = 1; ty < m.h - 1; ty++)
    for (let tx = 1; tx < m.w - 1; tx++) {
      if (isWall(m, tx, ty) || m.floor[ty * m.w + tx] === F_WATER) continue;
      if (outdoor ? tx % 5 === 2 && ty % 6 === 3 : tx % 5 === 2 && ty % 4 === 2) {
        lampTiles.push({ x: tx + 0.5, y: ty + 0.5 });
        lights.push({ x: tx + 0.5, y: ty + 0.5, h: WALL_H - 0.1, c: outdoor ? ([[1, 0.6, 0.3], [0.9, 0.4, 0.7], [0.5, 0.8, 1]] as [number, number, number][])[(tx + ty) % 3] : [0.95, 0.8, 0.6], r: outdoor ? 3.8 : 4.6 });
      }
    }
  const ambient: [number, number, number] = outdoor ? [0.26, 0.24, 0.4] : [0.17, 0.14, 0.2];

  const bake = (px: number, py: number, h: number, sx: number, sy: number, ao: number): [number, number, number] => {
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

  // ---- geometry
  const wallBufs = new Map<number, Buf>();
  const floorBufs = new Map<number, Buf>();
  const ceil = newBuf();
  const quad = (b: Buf, v: [number, number, number][], uv: [number, number][], cols: [number, number, number][], nrm: [number, number, number]) => {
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
  for (let ty = 0; ty < m.h; ty++)
    for (let tx = 0; tx < m.w; tx++) {
      if (isWall(m, tx, ty)) continue;
      const fl = m.floor[ty * m.w + tx];
      const corners: [number, number][] = [
        [tx, ty],
        [tx + 1, ty],
        [tx + 1, ty + 1],
        [tx, ty + 1],
      ];
      const cx = tx + 0.5;
      const cy = ty + 0.5;
      const floorCols = corners.map(([x, y]) => bake(x, y, 0, x + (cx - x) * 0.1, y + (cy - y) * 0.1, 1 - wallsAround(x, y) * 0.17));
      if (fl !== F_WATER) {
        let b = floorBufs.get(fl);
        if (!b) floorBufs.set(fl, (b = newBuf()));
        const up = [3, 2, 1, 0];
        quad(b, up.map((i) => [corners[i][0], 0, corners[i][1]] as [number, number, number]), up.map((i) => [corners[i][0], -corners[i][1]] as [number, number]), up.map((i) => floorCols[i]), [0, 1, 0]);
      }
      if (!outdoor) {
        const cols = corners.map(([x, y]) => bake(x, y, WALL_H, x + (cx - x) * 0.1, y + (cy - y) * 0.1, 1 - wallsAround(x, y) * 0.15));
        quad(ceil, corners.map(([x, y]) => [x, WALL_H, y] as [number, number, number]), corners.map(([x, y]) => [x, y] as [number, number]), cols, [0, -1, 0]);
      }
    }
  for (const f of faces) {
    if (outdoor && f.tile === 3) continue; // rooftop edge: drawn as a glass railing instead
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
    quad(
      b,
      [
        [a[0], 0, a[1]],
        [bb[0], 0, bb[1]],
        [bb[0], WALL_H, bb[1]],
        [a[0], WALL_H, a[1]],
      ],
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
      [c0, c1, c2, c3],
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
  const mat = (map: THREE.Texture) => track(new THREE.MeshLambertMaterial({ map, vertexColors: true }));
  for (const [tile, b] of wallBufs) group.add(new THREE.Mesh(geo(b), mat(wallTex[tile])));
  for (const [fl, b] of floorBufs) group.add(new THREE.Mesh(geo(b), mat(floorTex[fl])));
  if (!outdoor) group.add(new THREE.Mesh(geo(ceil), mat(track(ceilingTexture()))));

  // ---- water: an animated surface over a dark pool
  const water = floorTex[F_WATER];
  const waterBuf = newBuf();
  const coping = newBuf();
  for (let ty = 0; ty < m.h; ty++)
    for (let tx = 0; tx < m.w; tx++) {
      if (isWall(m, tx, ty) || m.floor[ty * m.w + tx] !== F_WATER) continue;
      const c = bake(tx + 0.5, ty + 0.5, 0, tx + 0.5, ty + 0.5, 1);
      const lit: [number, number, number] = [c[0] + 0.15, c[1] + 0.25, c[2] + 0.35];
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
        if (isWall(m, tx + dx, ty + dy) || m.floor[(ty + dy) * m.w + tx + dx] === F_WATER) continue;
        // Stone edging along the pool.
        const x0 = dx === 1 ? tx + 0.9 : tx;
        const x1 = dx === -1 ? tx + 0.1 : tx + 1;
        const y0 = dy === 1 ? ty + 0.9 : ty;
        const y1 = dy === -1 ? ty + 0.1 : ty + 1;
        const xs = dx ? [x0, x1] : [tx, tx + 1];
        const ys = dy ? [y0, y1] : [ty, ty + 1];
        const w: [number, number, number] = [c[0] * 1.6 + 0.2, c[1] * 1.6 + 0.2, c[2] * 1.6 + 0.2];
        quad(
          coping,
          [
            [xs[0], 0.01, ys[0]],
            [xs[1], 0.01, ys[0]],
            [xs[1], 0.01, ys[1]],
            [xs[0], 0.01, ys[1]],
          ].map((v) => v as [number, number, number]).reverse(),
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
  const glow = (color: number) => track(new THREE.MeshBasicMaterial({ color }));
  const box = track(new THREE.BoxGeometry(1, 1, 1));
  const stripMat = glow(0xffd27a);
  for (let ty = 0; ty < m.h; ty++)
    for (let tx = 0; tx < m.w; tx++) {
      if (isWall(m, tx, ty) || m.floor[ty * m.w + tx] !== F_STAGE) continue;
      for (const [dx, dy] of DIRS) {
        if (isWall(m, tx + dx, ty + dy) || m.floor[(ty + dy) * m.w + tx + dx] === F_STAGE) continue;
        const s = new THREE.Mesh(box, stripMat);
        s.position.set(tx + 0.5 + dx * 0.5, 0.015, ty + 0.5 + dy * 0.5);
        s.scale.set(dx ? 0.04 : 1, 0.03, dy ? 0.04 : 1);
        group.add(s);
      }
    }

  // ---- wall props
  const neonPink = glow(0xff4fd8);
  const neonCyan = glow(0x3ff0ff);
  const brass = track(new THREE.MeshLambertMaterial({ color: 0x8a6a30 }));
  const dark = track(new THREE.MeshLambertMaterial({ color: 0x1a1a20 }));
  const place = (obj: THREE.Object3D, f: (typeof faces)[number], h: number, out = 0.02) => {
    const c = faceCenter(f, out);
    obj.position.set(c.x, h, c.y);
    obj.rotation.y = Math.atan2(f.dx, f.dy);
    group.add(obj);
    return obj;
  };
  n = 0;
  for (const f of faces) {
    n++;
    if (f.tile === 5) {
      // Neon tubes, and slot machines in the game room.
      const tube = new THREE.Mesh(box, n % 2 ? neonPink : neonCyan);
      tube.scale.set(0.9, 0.025, 0.025);
      place(tube, f, WALL_H - 0.25);
      animated.push({ obj: tube, kind: 'neon', phase: n });
      if (n % 2 === 0) {
        const slot = new THREE.Group();
        const cab = new THREE.Mesh(box, dark);
        cab.scale.set(0.34, 0.7, 0.14);
        cab.position.y = 0.35;
        const screen = new THREE.Mesh(box, glow([0xffcf5a, 0x7affc8, 0xff7ab0][n % 3]));
        screen.scale.set(0.24, 0.16, 0.02);
        screen.position.set(0, 0.5, 0.07);
        const top = new THREE.Mesh(box, n % 4 ? neonCyan : neonPink);
        top.scale.set(0.34, 0.06, 0.14);
        top.position.y = 0.73;
        const lever = new THREE.Mesh(box, brass);
        lever.scale.set(0.03, 0.18, 0.03);
        lever.position.set(0.2, 0.45, 0);
        slot.add(cab, screen, top, lever);
        place(slot, f, 0, 0.07);
      }
    } else if (f.tile === 1 && n % 5 === 0) {
      // Framed abstract art.
      const frame = new THREE.Group();
      const fr = new THREE.Mesh(box, brass);
      fr.scale.set(0.42, 0.3, 0.02);
      const art = new THREE.Mesh(box, track(new THREE.MeshLambertMaterial({ color: [0x2a5a6a, 0x6a3a2a, 0x4a4a2a, 0x3a2a5a][n % 4] })));
      art.scale.set(0.36, 0.24, 0.025);
      frame.add(fr, art);
      place(frame, f, 0.85);
    } else if (f.tile === 10 && n % 3 === 0) {
      // Tiki torches.
      const t = new THREE.Group();
      const pole = new THREE.Mesh(box, brass);
      pole.scale.set(0.04, 0.8, 0.04);
      pole.position.y = 0.4;
      const flame = new THREE.Mesh(box, glow(0xffa030));
      flame.scale.set(0.08, 0.14, 0.08);
      flame.position.y = 0.88;
      t.add(pole, flame);
      place(t, f, 0, 0.2);
      animated.push({ obj: flame, kind: 'flame', phase: n });
    }
  }
  // One neon sign per kind of room.
  const SIGNS: Record<number, [string, string]> = { 7: ['OPEN BAR', '#ffb04f'], 4: ['SHOWTIME', '#ff4fd8'], 8: ['LOBBY', '#ffe9a8'], 5: ['LUCKY 7', '#3ff0ff'], 12: ['DJ', '#b35ae8'], 10: ['TIKI BAR', '#ffa030'], 2: ['SUITE', '#ffe9a8'] };
  for (const [tile, [text, color]] of Object.entries(SIGNS)) {
    const list = faces.filter((f) => f.tile === Number(tile));
    if (!list.length) continue;
    const f = list[Math.floor(list.length / 2)];
    const tex = track(signTexture(text, color));
    const sign = new THREE.Mesh(track(new THREE.PlaneGeometry(0.9, 0.225)), track(new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide })));
    place(sign, f, WALL_H - 0.45, 0.03);
    // The map's y axis runs the other way to three's z, which mirrors anything with writing on it.
    sign.scale.x = -1;
  }
  // Ceiling lamps / string lights.
  const lampMat = glow(outdoor ? 0xffd890 : 0xfff0c8);
  for (const l of lampTiles) {
    const lamp = new THREE.Mesh(box, lampMat);
    lamp.scale.set(outdoor ? 0.08 : 0.3, 0.03, outdoor ? 0.08 : 0.3);
    lamp.position.set(l.x, WALL_H - 0.02, l.y);
    group.add(lamp);
  }
  if (outdoor) {
    // String lights between lamp posts, a glass railing round the edge and the city all around.
    const wire = track(new THREE.MeshBasicMaterial({ color: 0x222222 }));
    for (const l of lampTiles) {
      const post = new THREE.Mesh(box, dark);
      post.scale.set(0.04, WALL_H, 0.04);
      post.position.set(l.x, WALL_H / 2, l.y);
      group.add(post);
      const next = lampTiles.find((o) => o.y === l.y && o.x > l.x && o.x - l.x < 6);
      if (next) {
        const w = new THREE.Mesh(box, wire);
        w.scale.set(next.x - l.x, 0.01, 0.01);
        w.position.set((l.x + next.x) / 2, WALL_H - 0.08, l.y);
        group.add(w);
        for (let i = 1; i < 6; i++) {
          const bulb = new THREE.Mesh(box, glow([0xffd890, 0xff7ab0, 0x7ad8ff][i % 3]));
          bulb.scale.setScalar(0.04);
          bulb.position.set(l.x + ((next.x - l.x) * i) / 6, WALL_H - 0.12 - Math.sin((i / 6) * Math.PI) * 0.12, l.y);
          group.add(bulb);
        }
      }
    }
    const glass = track(new THREE.MeshLambertMaterial({ color: 0x8ab8d0, transparent: true, opacity: 0.25 }));
    const rail = track(new THREE.MeshLambertMaterial({ color: 0x9a9aa8 }));
    for (const f of faces) {
      if (f.tile !== 3) continue;
      const pane = new THREE.Mesh(box, glass);
      pane.scale.set(1, 0.5, 0.03);
      place(pane, f, 0.25, -0.5);
      const top = new THREE.Mesh(box, rail);
      top.scale.set(1, 0.03, 0.06);
      place(top, f, 0.52, -0.5);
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

  // ---- light grid for characters
  const grid = new Float32Array(m.w * m.h * 3);
  for (let ty = 0; ty < m.h; ty++)
    for (let tx = 0; tx < m.w; tx++) {
      if (isWall(m, tx, ty)) continue;
      const c = bake(tx + 0.5, ty + 0.5, 0.5, tx + 0.5, ty + 0.5, 1);
      grid.set(c, (ty * m.w + tx) * 3);
    }
  const lightAt = (x: number, y: number): [number, number, number] => {
    const tx = Math.max(0, Math.min(m.w - 1, Math.floor(x)));
    const ty = Math.max(0, Math.min(m.h - 1, Math.floor(y)));
    const i = (ty * m.w + tx) * 3;
    return [grid[i], grid[i + 1], grid[i + 2]];
  };
  return { group, lightAt, water, animated, wallH: WALL_H, dispose: () => disposables.forEach((d) => d.dispose()) };
}
