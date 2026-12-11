// Bachelor Bash 3D: low-poly props built from primitives: pickups, power-up icons, projectiles,
// decor, gadgets, and the Bachelor's throne and photo head.
import * as THREE from 'three';
import { POWERUP_LIST, type PowerUp } from '@mol/shared/bash';
import { POWER_ICONS } from '../art.ts';
import { shadeMaterial } from './actors.ts';
import { spriteTexture } from './tex.ts';

const mats = new Map<string, THREE.Material>();
export function lambert(color: number, emissive = 0, opts: { transparent?: boolean; opacity?: number; flat?: boolean } = {}): THREE.MeshLambertMaterial {
  const key = `${color}:${emissive}:${opts.opacity ?? 1}:${opts.flat ?? false}`;
  let m = mats.get(key) as THREE.MeshLambertMaterial | undefined;
  if (!m) {
    m = new THREE.MeshLambertMaterial({ color, emissive, transparent: !!opts.transparent, opacity: opts.opacity ?? 1, flatShading: !!opts.flat });
    mats.set(key, m);
  }
  return m;
}
export function glow(color: number): THREE.MeshBasicMaterial {
  const key = `g${color}`;
  let m = mats.get(key) as THREE.MeshBasicMaterial | undefined;
  if (!m) mats.set(key, (m = new THREE.MeshBasicMaterial({ color })));
  return m;
}

const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
const BALL = new THREE.IcosahedronGeometry(0.5, 1);
const TORUS = new THREE.TorusGeometry(0.5, 0.18, 6, 12);
const CONE = new THREE.ConeGeometry(0.5, 1, 8);

export function part(geo: THREE.BufferGeometry, mat: THREE.Material, p: [number, number, number], s: [number, number, number], r: [number, number, number] = [0, 0, 0]): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(...p);
  mesh.scale.set(...s);
  mesh.rotation.set(...r);
  return mesh;
}
const box = (c: THREE.Material, p: [number, number, number], s: [number, number, number], r?: [number, number, number]) => part(BOX, c, p, s, r);
const cyl = (c: THREE.Material, p: [number, number, number], s: [number, number, number], r?: [number, number, number]) => part(CYL, c, p, s, r);
const ball = (c: THREE.Material, p: [number, number, number], s: [number, number, number]) => part(BALL, c, p, s);
const group = (...kids: THREE.Object3D[]) => {
  const g = new THREE.Group();
  g.add(...kids);
  return g;
};

function can(): THREE.Group {
  return group(cyl(lambert(0xb08a2a), [0, 0.06, 0], [0.07, 0.12, 0.07]), cyl(lambert(0xe8e8e0), [0, 0.06, 0], [0.072, 0.04, 0.072]), cyl(lambert(0x9a9a9a), [0, 0.125, 0], [0.06, 0.01, 0.06]), box(lambert(0xa01a28), [0, 0.06, 0.036], [0.025, 0.02, 0.005]));
}

export function waterPistol(): THREE.Group {
  return group(box(lambert(0xc0602a), [0, 0.06, 0], [0.04, 0.05, 0.18]), box(lambert(0xc0602a), [0, 0, -0.04], [0.035, 0.1, 0.04], [0.3, 0, 0]), cyl(lambert(0x2a5ab0, 0x0a1a3a), [0, 0.11, -0.02], [0.045, 0.06, 0.045]), box(lambert(0x2a5ab0), [0, 0.06, 0.1], [0.015, 0.015, 0.03]));
}
export function soaker(): THREE.Group {
  return group(box(lambert(0x2a8a4a), [0, 0.05, 0], [0.06, 0.05, 0.34]), cyl(lambert(0xc8a02a, 0x1a1400), [0, 0.11, -0.02], [0.09, 0.2, 0.09], [Math.PI / 2, 0, 0]), box(lambert(0x2a8a4a), [0, -0.01, -0.07], [0.04, 0.1, 0.05], [0.3, 0, 0]), box(lambert(0x2a5ab0), [0, 0.05, 0.18], [0.02, 0.02, 0.04]), box(lambert(0x1a1a1a), [0, 0.03, 0.06], [0.07, 0.04, 0.08]));
}
export function confettiCannon(): THREE.Group {
  const g = group(cyl(lambert(0xa82a5a), [0, 0, 0], [0.09, 0.34, 0.09], [Math.PI / 2, 0, 0]), cyl(lambert(0xb89038), [0, 0, 0.17], [0.1, 0.02, 0.1], [Math.PI / 2, 0, 0]));
  for (let i = -2; i <= 2; i++) g.add(cyl(lambert(0xd8b83a), [0, 0, i * 0.06], [0.093, 0.02, 0.093], [Math.PI / 2, 0, 0]));
  return g;
}
export function popper(): THREE.Group {
  return group(
    cyl(lambert(0x1e4a2a, 0x020a04), [0, 0, 0], [0.09, 0.22, 0.09], [Math.PI / 2, 0, 0]),
    part(CONE, lambert(0x1e4a2a), [0, 0, 0.14], [0.09, 0.08, 0.09], [Math.PI / 2, 0, 0]),
    cyl(lambert(0xb89038), [0, 0, 0.2], [0.04, 0.07, 0.04], [Math.PI / 2, 0, 0]),
    cyl(lambert(0xb08a5a), [0, 0, 0.245], [0.036, 0.03, 0.036], [Math.PI / 2, 0, 0]),
    box(lambert(0xe8e0c8), [0, 0.046, -0.01], [0.05, 0.002, 0.08]),
  );
}

const ITEM_BUILDERS: Record<string, () => THREE.Object3D> = {
  beer: () => group(cyl(lambert(0xb07a1a, 0x1a0e00, { transparent: true, opacity: 0.9 }), [0, 0.07, 0], [0.09, 0.14, 0.09]), cyl(lambert(0xf0ece0), [0, 0.15, 0], [0.095, 0.03, 0.095]), part(TORUS, lambert(0xc8c8c0), [0.06, 0.07, 0], [0.06, 0.06, 0.06], [0, 0, Math.PI / 2])),
  bomb: () => group(cyl(lambert(0xa8c8d8, 0, { transparent: true, opacity: 0.6 }), [0, 0.05, 0], [0.07, 0.1, 0.07]), cyl(glow(0xd81e2a), [0, 0.04, 0], [0.06, 0.07, 0.06]), box(glow(0xffe14f), [0, 0.16, 0], [0.02, 0.08, 0.02], [0, 0, 0.5])),
  whiskey: () => group(cyl(lambert(0xa8c8d8, 0, { transparent: true, opacity: 0.5 }), [0, 0.05, 0], [0.12, 0.1, 0.12]), cyl(lambert(0x8a4a12, 0x1a0800), [0, 0.035, 0], [0.11, 0.065, 0.11]), box(lambert(0xe8f0f8), [0.02, 0.075, 0], [0.04, 0.035, 0.04], [0.4, 0.3, 0])),
  tequila: () => group(cyl(lambert(0xa8c8d8, 0, { transparent: true, opacity: 0.6 }), [0, 0.05, 0], [0.065, 0.1, 0.065]), cyl(lambert(0xd8c87a), [0, 0.04, 0], [0.055, 0.07, 0.055]), part(CYL, lambert(0x5aa02a), [0.06, 0.11, 0], [0.06, 0.02, 0.06], [Math.PI / 2, 0, 0.3])),
  water: () => group(cyl(lambert(0x7ab8d8, 0x0a1a2a, { transparent: true, opacity: 0.75 }), [0, 0.09, 0], [0.07, 0.18, 0.07]), cyl(lambert(0x2a5ab0), [0, 0.19, 0], [0.035, 0.03, 0.035]), cyl(lambert(0x2a5ab0), [0, 0.08, 0], [0.074, 0.05, 0.074])),
  pizza: () => {
    const shape = new THREE.Shape([new THREE.Vector2(-0.1, 0), new THREE.Vector2(0.1, 0), new THREE.Vector2(0, 0.2)]);
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.02, bevelEnabled: false });
    return group(part(geo, lambert(0xd8a83a), [0, 0.02, -0.08], [1, 1, 1], [-Math.PI / 2, 0, 0]), box(lambert(0x9a6a2a), [0, 0.03, -0.08], [0.21, 0.03, 0.03]), cyl(lambert(0xa82a1a), [-0.03, 0.045, 0], [0.035, 0.005, 0.035]), cyl(lambert(0xa82a1a), [0.03, 0.045, -0.04], [0.035, 0.005, 0.035]));
  },
  cash: () => group(box(lambert(0x3a7a3a), [0, 0.04, 0], [0.18, 0.08, 0.09]), box(lambert(0xe8e0c8), [0, 0.04, 0], [0.04, 0.085, 0.095]), box(lambert(0x5a9a4a), [0, 0.082, 0], [0.17, 0.005, 0.085])),
  w1: () => {
    const g = confettiCannon();
    g.position.y = 0.1;
    return group(g);
  },
  w2: () => {
    const g = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const c = can();
      c.position.set((i - 1) * 0.075, 0, 0);
      g.add(c);
    }
    return g;
  },
  w3: () => {
    const g = waterPistol();
    g.position.y = 0.05;
    return group(g);
  },
  w4: () => {
    const g = soaker();
    g.position.y = 0.05;
    return group(g);
  },
};

const protos = new Map<string, THREE.Object3D>();
export function itemModel(kind: string): THREE.Object3D {
  let p = protos.get(kind);
  if (!p) {
    p = (ITEM_BUILDERS[kind] ?? ITEM_BUILDERS.cash)();
    protos.set(kind, p);
  }
  return p.clone();
}

// ---------------------------------------------------------------- power-up icons

let glowTex: THREE.Texture | null = null;
const iconMats = new Map<PowerUp, THREE.SpriteMaterial>();
export function powerSprite(k: PowerUp): THREE.Group {
  if (!glowTex) {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(16, 16, 2, 16, 16, 16);
    grad.addColorStop(0, 'rgba(255,240,180,0.9)');
    grad.addColorStop(1, 'rgba(255,120,220,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 32, 32);
    glowTex = new THREE.CanvasTexture(c);
  }
  let m = iconMats.get(k);
  if (!m) iconMats.set(k, (m = new THREE.SpriteMaterial({ map: spriteTexture(POWER_ICONS[k]), transparent: true, fog: false })));
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  halo.scale.setScalar(0.6);
  const icon = new THREE.Sprite(m);
  icon.scale.setScalar(0.32);
  return group(halo, icon);
}
export { POWERUP_LIST };

// ---------------------------------------------------------------- projectiles

export function projModel(kind: number): THREE.Object3D {
  const key = `proj${kind}`;
  let p = protos.get(key);
  if (!p) {
    p = kind === 0 ? can() : kind === 1 ? group(box(lambert(0x4a8a4a), [0, 0, 0], [0.1, 0.004, 0.05])) : group(box(lambert(0x7a5a2a), [0, 0, 0], [0.12, 0.16, 0.012]), box(lambert(0xf0f0e8), [0, 0, 0.008], [0.1, 0.13, 0.004]));
    protos.set(key, p);
  }
  return p.clone();
}

// ---------------------------------------------------------------- decor and gadgets

export function decorModel(kind: string): THREE.Object3D {
  const key = `decor:${kind}`;
  let p = protos.get(key);
  if (!p) {
    if (kind === 'palm') {
      const g = group(cyl(lambert(0x8a4a2a), [0, 0.08, 0], [0.26, 0.16, 0.26]));
      for (let i = 0; i < 6; i++) g.add(cyl(lambert(0x6a4a2a), [Math.sin(i * 0.4) * 0.02, 0.2 + i * 0.13, 0], [0.07 - i * 0.004, 0.14, 0.07 - i * 0.004]));
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        const f = box(lambert(0x2e6a2a), [Math.cos(a) * 0.22, 1.0, Math.sin(a) * 0.22], [0.45, 0.012, 0.1], [0, -a, -0.45]);
        g.add(f);
      }
      p = g;
    } else if (kind === 'flamingo') {
      p = group(part(TORUS, lambert(0xd86a98), [0, 0.03, 0], [0.5, 0.5, 0.5], [Math.PI / 2, 0, 0]), cyl(lambert(0xd86a98), [0.18, 0.15, 0], [0.05, 0.25, 0.05]), ball(lambert(0xd86a98), [0.2, 0.28, 0], [0.08, 0.08, 0.08]), box(lambert(0x1a1a1a), [0.26, 0.27, 0], [0.06, 0.02, 0.02]));
    } else if (kind === 'lounger') {
      const g = group(box(lambert(0xe8e4d8), [0, 0.12, 0], [0.32, 0.03, 0.7]), box(lambert(0xe8e4d8), [0, 0.25, -0.38], [0.32, 0.03, 0.3], [-1.0, 0, 0]));
      for (const z of [-0.3, 0.3]) for (const x of [-0.14, 0.14]) g.add(box(lambert(0x8a8a90), [x, 0.06, z], [0.02, 0.12, 0.02]));
      for (let i = 0; i < 4; i++) g.add(box(lambert(0x2a5ab0), [0, 0.14, -0.28 + i * 0.18], [0.3, 0.012, 0.08]));
      p = g;
    } else if (kind === 'speaker') {
      const g = group(box(lambert(0x121212), [0, 0.35, 0], [0.4, 0.7, 0.35]));
      for (const y of [0.2, 0.5]) g.add(part(TORUS, glow(0xb35ae8), [0, y, 0.18], [0.24, 0.24, 0.1]), cyl(lambert(0x2a2a2a), [0, y, 0.18], [0.2, 0.02, 0.2], [Math.PI / 2, 0, 0]));
      p = g;
    } else {
      p = group(cyl(lambert(0x6a6a6a), [0, 0.3, 0], [0.01, 0.6, 0.01]), part(new THREE.IcosahedronGeometry(0.5, 1), lambert(0xc8ccd8, 0x303040, { flat: true }), [0, 0, 0], [0.3, 0.3, 0.3]));
    }
    protos.set(key, p);
  }
  return p.clone();
}

// ---------------------------------------------------------------- the Bachelor's throne and head

export function throne(): THREE.Group {
  const gold = lambert(0xa8842a, 0x1a1000);
  const red = lambert(0x6a1020);
  return group(
    box(gold, [0, 0.2, 0], [0.5, 0.06, 0.44]),
    box(red, [0, 0.24, 0], [0.42, 0.04, 0.38]),
    box(gold, [0, 0.46, -0.21], [0.5, 0.56, 0.06]),
    box(red, [0, 0.46, -0.17], [0.38, 0.44, 0.02]),
    box(gold, [0.24, 0.32, 0], [0.05, 0.24, 0.42]),
    box(gold, [-0.24, 0.32, 0], [0.05, 0.24, 0.42]),
    ...[-0.2, 0.2].flatMap((x) => [-0.18, 0.18].map((z) => box(gold, [x, 0.09, z], [0.05, 0.18, 0.05]))),
    ...[-0.2, 0.2].map((x) => ball(gold, [x, 0.78, -0.21], [0.1, 0.1, 0.08])),
    ...[-0.2, 0.2].map((x) => ball(glow(0xc81e2a), [x, 0.78, -0.17], [0.04, 0.04, 0.03])),
  );
}

/** A big bobblehead with the Bachelor's photo face wrapped round the front of it, like a mask: the photo
 * covers the front 150 degrees from crown to chin, with hair behind and ears at the sides. */
export function photoHead(faceUrl: string): THREE.Group {
  const loader = new THREE.TextureLoader();
  const tex = loader.load(faceUrl);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.LinearFilter;
  const skin = shadeMaterial(new THREE.MeshLambertMaterial({ color: 0xc8956c }));
  const hair = shadeMaterial(new THREE.MeshLambertMaterial({ color: 0x4a2e1a }));
  const face = shadeMaterial(new THREE.MeshLambertMaterial({ map: tex, transparent: true, alphaTest: 0.4 }));
  const W = 2.6;
  const head = new THREE.Group();
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 12), skin);
  skull.scale.set(0.205, 0.265, 0.215);
  const back = new THREE.Mesh(new THREE.SphereGeometry(0.5, 14, 10, Math.PI / 2 + W / 2 - 0.05, Math.PI * 2 - W + 0.1, 0, 2.3), hair);
  back.scale.set(0.216, 0.276, 0.226);
  back.position.y = 0.006;
  const front = new THREE.Mesh(new THREE.SphereGeometry(0.5, 18, 14, Math.PI / 2 - W / 2, W, 0.22, 2.35), face);
  front.scale.set(0.212, 0.272, 0.222);
  head.add(skull, back, front);
  for (const x of [-0.104, 0.104]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.5, 8, 6), skin);
    ear.scale.set(0.03, 0.06, 0.045);
    ear.position.set(x, -0.005, -0.01);
    head.add(ear);
  }
  return head;
}
