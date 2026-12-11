// Bachelor Bash 3D: low-poly characters. Every body part of every character is an instance of one of
// four shapes (box, ball, cylinder, cone), so a full 20-player match with 40 mobs is a handful of draw
// calls. Animation is procedural: walk, run, fire, throw, flinch, dance, downed and soaked.
import * as THREE from 'three';
import { MOBS, type MobKind, type PerformerKind } from '@mol/shared/bash';
import { FACE_COLS, FACE_ROWS, FACES, fabricTexture, faceAtlas } from './tex.ts';

/** Shapes: Limb is a lathe-turned tapered limb (wide at the top), Torso a rounded chest that narrows to
 * the waist, Face a curved patch on the front of a head that shows one cell of the pixel-face atlas. */
export const G = { Box: 0, Ball: 1, Cyl: 2, Cone: 3, Limb: 4, Torso: 5, Face: 6 } as const;
export type G = (typeof G)[keyof typeof G];
export const B = { Root: 0, Torso: 1, Head: 2, ArmL: 3, ArmR: 4, LegL: 5, LegR: 6 } as const;
export type B = (typeof B)[keyof typeof B];

export interface Part {
  g: G;
  b: B;
  p: [number, number, number];
  s: [number, number, number];
  c: number;
  r?: [number, number, number];
  /** Unlit (neon, screens). */
  glow?: boolean;
  /** Skipped on the Bachelor, whose photo head is a separate mesh. */
  face?: boolean;
  /** Which pixel face (G.Face only). */
  f?: number;
}

export interface Pose {
  torso: [number, number, number];
  head: [number, number, number];
  armL: [number, number, number];
  armR: [number, number, number];
  legL: [number, number, number];
  legR: [number, number, number];
  /** Body lift (negative sits down). */
  lift: number;
  /** Whole-body tilt about the hips (lying down when soaked). */
  tilt: number;
}

export const restPose = (): Pose => ({ torso: [0, 0, 0], head: [0, 0, 0], armL: [0, 0, 0.08], armR: [0, 0, -0.08], legL: [0, 0, 0], legR: [0, 0, 0], lift: 0, tilt: 0 });

// ---------------------------------------------------------------- rigs

interface Look {
  skin: number;
  hair: number;
  style?: 'short' | 'long' | 'bald' | 'pomp' | 'bun' | 'curlers' | 'buzz';
  shirt: number;
  jacket?: number;
  tie?: number;
  pants: number;
  shoes?: number;
  dress?: number;
  shades?: boolean;
  bulk?: number;
  /** Pixel face (see FACES). */
  face?: number;
}

export function humanoid(L: Look, extra: Part[] = []): Part[] {
  const bulk = L.bulk ?? 1;
  const top = L.jacket ?? L.shirt;
  const shoes = L.shoes ?? 0x1c1410;
  const parts: Part[] = [];
  if (L.dress) parts.push({ g: G.Cone, b: B.Root, p: [0, 0.19, 0], s: [0.36, 0.38, 0.3], c: L.dress });
  else {
    parts.push({ g: G.Ball, b: B.Root, p: [0, 0.37, 0], s: [0.21 * bulk, 0.1, 0.13 * bulk], c: L.pants });
    for (const b of [B.LegL, B.LegR]) {
      parts.push({ g: G.Limb, b, p: [0, -0.17, 0], s: [0.1 * bulk, 0.36, 0.11 * bulk], c: L.pants });
      parts.push({ g: G.Ball, b, p: [0, -0.345, 0.028], s: [0.088 * bulk, 0.065, 0.165], c: shoes });
    }
  }
  parts.push({ g: G.Torso, b: B.Torso, p: [0, 0.135, 0], s: [0.25 * bulk, 0.27, 0.14 * bulk], c: top });
  for (const x of [-0.115, 0.115]) parts.push({ g: G.Ball, b: B.Torso, p: [x * bulk, 0.222, 0], s: [0.1 * bulk, 0.085, 0.11 * bulk], c: top });
  if (L.jacket) {
    // Shirt and lapels in a V, and the tie.
    parts.push({ g: G.Box, b: B.Torso, p: [0, 0.19, 0.066 * bulk], s: [0.075, 0.13, 0.012], c: L.shirt });
    for (const s of [-1, 1]) parts.push({ g: G.Box, b: B.Torso, p: [s * 0.032, 0.17, 0.07 * bulk], s: [0.028, 0.15, 0.01], c: top, r: [0, 0, s * 0.22] });
    if (L.tie) parts.push({ g: G.Box, b: B.Torso, p: [0, 0.17, 0.074 * bulk], s: [0.024, 0.14, 0.008], c: L.tie, r: [0.05, 0, 0] });
  }
  for (const b of [B.ArmL, B.ArmR]) {
    parts.push({ g: G.Limb, b, p: [0, -0.115, 0], s: [0.074 * bulk, 0.25, 0.08 * bulk], c: top });
    if (L.jacket) parts.push({ g: G.Cyl, b, p: [0, -0.232, 0.002], s: [0.058, 0.02, 0.064], c: L.shirt });
    parts.push({ g: G.Ball, b, p: [0, -0.262, 0.008], s: [0.06, 0.075, 0.066], c: L.skin });
  }
  parts.push({ g: G.Cyl, b: B.Head, p: [0, 0.012, 0], s: [0.055, 0.05, 0.055], c: L.skin });
  parts.push({ g: G.Ball, b: B.Head, p: [0, 0.085, 0], s: [0.13, 0.15, 0.14], c: L.skin, face: true });
  parts.push({ g: G.Face, b: B.Head, p: [0, 0.085, 0], s: [0.134, 0.155, 0.145], c: 0xffffff, f: L.face ?? 0, face: true });
  parts.push({ g: G.Ball, b: B.Head, p: [0, 0.074, 0.068], s: [0.022, 0.03, 0.024], c: L.skin, face: true });
  for (const x of [-0.064, 0.064]) parts.push({ g: G.Ball, b: B.Head, p: [x, 0.08, -0.004], s: [0.018, 0.036, 0.028], c: L.skin, face: true });
  const style = L.style ?? 'short';
  const hair = (p: Part) => parts.push({ ...p, face: true });
  if (style === 'short' || style === 'long' || style === 'pomp' || style === 'bun' || style === 'curlers') hair({ g: G.Ball, b: B.Head, p: [0, 0.118, -0.014], s: [0.142, 0.1, 0.152], c: L.hair });
  if (style === 'buzz') hair({ g: G.Ball, b: B.Head, p: [0, 0.108, -0.012], s: [0.136, 0.1, 0.146], c: L.hair });
  if (style === 'long') hair({ g: G.Limb, b: B.Head, p: [0, 0.05, -0.045], s: [0.15, 0.17, 0.06], c: L.hair, r: [0, 0, Math.PI] });
  if (style === 'pomp') hair({ g: G.Ball, b: B.Head, p: [0, 0.165, 0.028], s: [0.12, 0.065, 0.12], c: L.hair });
  if (style === 'bun') hair({ g: G.Ball, b: B.Head, p: [0, 0.17, -0.05], s: [0.065, 0.065, 0.065], c: L.hair });
  if (style === 'curlers') for (let i = 0; i < 4; i++) hair({ g: G.Cyl, b: B.Head, p: [-0.045 + i * 0.03, 0.17, 0], s: [0.025, 0.08, 0.025], c: 0xd87aa8, r: [Math.PI / 2, 0, 0] });
  if (L.shades) {
    for (const x of [-0.03, 0.03]) hair({ g: G.Box, b: B.Head, p: [x, 0.092, 0.07], s: [0.05, 0.028, 0.012], c: 0x0a0a0a });
    hair({ g: G.Box, b: B.Head, p: [0, 0.1, 0.071], s: [0.12, 0.008, 0.01], c: 0x0a0a0a });
  }
  return [...parts, ...extra];
}
const SKIN = [0xd8a47a, 0xb07a50, 0x7a4e30, 0xe4b894, 0x94603a];
const HAIR = [0x2a1a0e, 0x8a6a30, 0x141414, 0x6a2e14, 0x4a3420];
const FFA = [0xb8403a, 0x3a64b0, 0xc8a03a, 0x3a8a5a, 0x7a4aa0, 0xc06a2a, 0x2a9a9a, 0xb04a80, 0x6a9a2a, 0xb0b0b0];

const rigCache = new Map<string, Part[]>();
export function playerRig(team: number, id: number): Part[] {
  const key = `p${team}:${team < 0 ? id % 50 : id % 25}`;
  let r = rigCache.get(key);
  if (r) return r;
  const skin = SKIN[id % 5];
  const hair = HAIR[(id >> 1) % 5];
  const style = (['short', 'long', 'buzz', 'pomp', 'bald'] as const)[(id >> 2) % 5];
  const face = FACES.player + ((id * 7) % FACES.players);
  r =
    team === 0
      ? humanoid({ skin, hair, style, face, shirt: 0xe8e8e8, jacket: 0x1c1c22, tie: 0x0a0a0a, pants: 0x1c1c22 }, [{ g: G.Box, b: B.Torso, p: [0.07, 0.21, 0.07], s: [0.03, 0.03, 0.01], c: 0xe8e8e8 }])
      : team === 1
        ? humanoid({ skin, hair, style, face, shirt: 0xd8c8c8, jacket: 0x5a1626, tie: 0xb89038, pants: 0x24242a })
        : humanoid({ skin, hair, style, face, shirt: FFA[id % FFA.length], pants: [0x2a3248, 0x3a3a3a, 0x4a3a2a][id % 3] });
  rigCache.set(key, r);
  return r;
}

const MOB_RIGS: Record<MobKind, () => Part[]> = {
  pooper: () =>
    humanoid({ face: FACES.pooper, skin: 0xd8b898, hair: 0x5a5a5a, style: 'buzz', shirt: 0xc8c8c8, jacket: 0x4a5058, tie: 0x2a2a2a, pants: 0x3a3e46 }, [
      { g: G.Box, b: B.ArmL, p: [0, -0.24, 0.07], s: [0.12, 0.16, 0.012], c: 0x7a5a2a, r: [0.4, 0, 0] },
      { g: G.Box, b: B.ArmL, p: [0, -0.23, 0.078], s: [0.1, 0.13, 0.008], c: 0xe8e8e0, r: [0.4, 0, 0] },
      { g: G.Box, b: B.Head, p: [-0.03, 0.09, 0.071], s: [0.035, 0.022, 0.006], c: 0x8a8a90, face: true },
      { g: G.Box, b: B.Head, p: [0.03, 0.09, 0.071], s: [0.035, 0.022, 0.006], c: 0x8a8a90, face: true },
      { g: G.Box, b: B.Head, p: [-0.03, 0.09, 0.073], s: [0.022, 0.012, 0.004], c: 0x141014, face: true },
      { g: G.Box, b: B.Head, p: [0.03, 0.09, 0.073], s: [0.022, 0.012, 0.004], c: 0x141014, face: true },
    ]),
  neighbour: () =>
    humanoid({ face: FACES.neighbour, skin: 0xe0b898, hair: 0x8a7a6a, style: 'curlers', shirt: 0xc87a98, pants: 0xc87a98, shoes: 0xe8a8c8 }, [
      { g: G.Torso, b: B.Torso, p: [0, -0.1, 0], s: [0.27, 0.26, 0.16], c: 0xc87a98, r: [0, 0, Math.PI] },
      { g: G.Box, b: B.Torso, p: [0, 0.0, 0.072], s: [0.26, 0.025, 0.01], c: 0xe8b0c8 },
    ]),
  paparazzi: () =>
    humanoid({ face: FACES.paparazzi, skin: 0xc8946a, hair: 0x1a1a1a, style: 'short', shirt: 0x3a3a3a, jacket: 0x6a6a4a, pants: 0x3a3a30 }, [
      { g: G.Box, b: B.ArmR, p: [0, -0.26, 0.06], s: [0.12, 0.08, 0.07], c: 0x141414 },
      { g: G.Cyl, b: B.ArmR, p: [0, -0.26, 0.11], s: [0.05, 0.05, 0.05], c: 0x2a2a2a, r: [Math.PI / 2, 0, 0] },
      { g: G.Box, b: B.ArmR, p: [0, -0.21, 0.06], s: [0.05, 0.03, 0.04], c: 0xe8e8e8, glow: true },
    ]),
  bouncer: () =>
    humanoid({ face: FACES.bouncer, skin: 0x6a4228, hair: 0x101010, style: 'bald', shirt: 0x141414, pants: 0x141414, shades: true, bulk: 1.25 }, [
      { g: G.Box, b: B.Torso, p: [0, 0.2, 0.084], s: [0.24, 0.04, 0.01], c: 0xc8a82a },
      { g: G.Box, b: B.Head, p: [0.07, 0.08, 0], s: [0.012, 0.03, 0.012], c: 0x2a2a2a },
    ]),
  singer: () =>
    humanoid({ face: FACES.singer, skin: 0xd8a47a, hair: 0xb8902a, style: 'pomp', shirt: 0x1a1a1a, jacket: 0x8a2a7a, pants: 0x1a1a1a }, [
      { g: G.Cyl, b: B.ArmR, p: [0, -0.28, 0.02], s: [0.02, 0.1, 0.02], c: 0x6a6a6a },
      { g: G.Ball, b: B.ArmR, p: [0, -0.34, 0.02], s: [0.04, 0.04, 0.04], c: 0x2a2a2a },
    ]),
  planner: () =>
    humanoid({ face: FACES.planner, skin: 0xe4b894, hair: 0x3a2412, style: 'bun', shirt: 0xe8e8e8, jacket: 0x5a2a8a, pants: 0x3a1a5a }, [
      { g: G.Box, b: B.Head, p: [-0.075, 0.09, 0.02], s: [0.015, 0.05, 0.015], c: 0x1a1a1a, face: true },
      { g: G.Box, b: B.Head, p: [-0.05, 0.06, 0.07], s: [0.05, 0.01, 0.01], c: 0x1a1a1a, face: true },
      { g: G.Box, b: B.ArmL, p: [0, -0.24, 0.07], s: [0.16, 0.2, 0.012], c: 0x7a5a2a, r: [0.4, 0, 0] },
      { g: G.Box, b: B.ArmL, p: [0, -0.23, 0.078], s: [0.14, 0.17, 0.008], c: 0xf0f0e8, r: [0.4, 0, 0] },
    ]),
  manager: () =>
    humanoid({ face: FACES.manager, skin: 0xd8b898, hair: 0x8a8a8a, style: 'short', shirt: 0xe8e8e8, jacket: 0x1c2438, tie: 0xa01a28, pants: 0x1c2438, bulk: 1.15 }, [
      { g: G.Ball, b: B.Torso, p: [0, 0.06, 0.04], s: [0.27, 0.18, 0.16], c: 0x1c2438 },
      { g: G.Box, b: B.Torso, p: [0.08, 0.2, 0.072], s: [0.05, 0.02, 0.01], c: 0xc8a82a },
    ]),
  mother: () =>
    humanoid({ face: FACES.mother, skin: 0xe0b898, hair: 0xb8b8b8, style: 'bun', shirt: 0x7ab0a8, dress: 0x3a7a70, pants: 0x3a7a70 }, [
      { g: G.Cyl, b: B.Head, p: [0, 0.16, 0], s: [0.32, 0.015, 0.32], c: 0x8a1622, face: true },
      { g: G.Cyl, b: B.Head, p: [0, 0.19, 0], s: [0.13, 0.06, 0.13], c: 0x8a1622, face: true },
      { g: G.Ball, b: B.Head, p: [0.06, 0.2, 0.06], s: [0.05, 0.05, 0.05], c: 0xe8d8c8, face: true },
      { g: G.Box, b: B.Torso, p: [0, 0.22, 0.066], s: [0.12, 0.012, 0.01], c: 0xf0f0f0 },
    ]),
};
export function mobRig(kind: MobKind): Part[] {
  let r = rigCache.get(`m${kind}`);
  if (!r) rigCache.set(`m${kind}`, (r = MOB_RIGS[kind]()));
  return r;
}

export function performerRig(kind: PerformerKind): Part[] {
  let r = rigCache.get(`f${kind}`);
  if (r) return r;
  if (kind === 'showgirl') {
    const plumes: Part[] = [];
    for (let i = 0; i < 7; i++) {
      const a = (i - 3) * 0.32;
      plumes.push({ g: G.Box, b: B.Head, p: [Math.sin(a) * 0.12, 0.25 + Math.cos(a) * 0.08, -0.03], s: [0.035, 0.26, 0.012], c: i % 2 ? 0xe8d8f0 : 0xd86aa8, r: [0, 0, -a], face: true });
    }
    r = humanoid({ face: FACES.showgirl, skin: 0xc8946a, hair: 0x2a1a0e, style: 'long', shirt: 0x7a3aa0, dress: 0x6a2a90, pants: 0x6a2a90, shoes: 0xc8a03a }, [
      ...plumes,
      { g: G.Box, b: B.Head, p: [0, 0.155, 0.02], s: [0.15, 0.025, 0.13], c: 0xc8a03a, face: true },
      { g: G.Torso, b: B.Torso, p: [0, 0.135, 0.002], s: [0.255, 0.275, 0.145], c: 0x7a3aa0 },
    ]);
  } else if (kind === 'revue') {
    r = humanoid({ face: FACES.revue, skin: 0x7a4e30, hair: 0x101010, style: 'buzz', shirt: 0xe8e8e8, jacket: 0x101010, tie: 0xa01a28, pants: 0x101010 }, [
      { g: G.Cyl, b: B.Head, p: [0, 0.165, 0], s: [0.2, 0.015, 0.2], c: 0x101010, face: true },
      { g: G.Cyl, b: B.Head, p: [0, 0.23, 0], s: [0.13, 0.13, 0.13], c: 0x101010, face: true },
      { g: G.Cyl, b: B.Head, p: [0, 0.18, 0], s: [0.135, 0.025, 0.135], c: 0xa01a28, face: true },
      { g: G.Cyl, b: B.ArmR, p: [0, -0.34, 0.06], s: [0.018, 0.34, 0.018], c: 0xc8a03a },
    ]);
  } else if (kind === 'king') {
    r = humanoid({ face: FACES.king, skin: 0xe0b08a, hair: 0x0e0e0e, style: 'pomp', shirt: 0xf0f0ea, jacket: 0xf0f0ea, pants: 0xf0f0ea, shoes: 0xf0f0ea, shades: true }, [
      { g: G.Box, b: B.Torso, p: [0, 0.27, -0.02], s: [0.26, 0.08, 0.1], c: 0xf0f0ea },
      { g: G.Box, b: B.Torso, p: [0, 0.01, 0.068], s: [0.25, 0.035, 0.01], c: 0xc8a03a },
      { g: G.Box, b: B.Torso, p: [0, 0.05, -0.075], s: [0.32, 0.4, 0.01], c: 0x8a1622 },
      { g: G.Box, b: B.Torso, p: [0, 0.18, 0.066], s: [0.012, 0.15, 0.01], c: 0xc8a03a },
    ]);
  } else {
    // Lucky the Dice: a big friendly die on legs.
    const pips: Part[] = [];
    for (const [x, y] of [
      [-0.09, 0.09],
      [0.09, 0.09],
      [0, 0],
      [-0.09, -0.09],
      [0.09, -0.09],
    ])
      pips.push({ g: G.Box, b: B.Torso, p: [x, 0.2 + y, 0.165], s: [0.05, 0.05, 0.01], c: 0x9a1622 });
    r = [
      ...humanoid({ skin: 0xf0f0f0, hair: 0xf0f0f0, style: 'bald', shirt: 0xf0f0f0, pants: 0x141414, shoes: 0x9a1622 }).filter((p) => p.b !== B.Head && !(p.b === B.Torso)),
      { g: G.Box, b: B.Torso, p: [0, 0.2, 0], s: [0.32, 0.32, 0.32], c: 0xf0f0ea },
      ...pips,
      { g: G.Box, b: B.Torso, p: [-0.06, 0.3, 0.166], s: [0.025, 0.025, 0.01], c: 0x141414 },
      { g: G.Box, b: B.Torso, p: [0.06, 0.3, 0.166], s: [0.025, 0.025, 0.01], c: 0x141414 },
    ];
  }
  rigCache.set(`f${kind}`, r);
  return r;
}

export function bachelorRig(): Part[] {
  let r = rigCache.get('bach');
  if (!r)
    rigCache.set(
      'bach',
      (r = humanoid({ skin: 0xe0b08a, hair: 0x4a2e18, shirt: 0xe8e8e8, jacket: 0x1c1c22, tie: 0x0a0a0a, pants: 0x1c1c22 }, [
        // "Groom-to-Be" sash.
        { g: G.Box, b: B.Torso, p: [0, 0.13, 0.072], s: [0.06, 0.36, 0.012], c: 0xc82a5a, r: [0, 0, 0.75] },
        { g: G.Box, b: B.Torso, p: [0, 0.13, 0.08], s: [0.012, 0.2, 0.005], c: 0xf0f0f0, r: [0, 0, 0.75] },
      ]).filter((p) => !p.face)),
    );
  return r;
}

// ---------------------------------------------------------------- the instanced renderer

const MAX = [3000, 2400, 900, 200, 1600, 300, 300];

/** Turns a profile into a closed, smooth lathe solid of height 1 (y -0.5..0.5) and diameter 1. */
function lathe(profile: [number, number][], segs: number): THREE.BufferGeometry {
  return new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    segs,
  );
}

/** A soft key light from the viewer's upper left, so rounded parts read as round (the level's light is
 * baked into vertex colours, and characters are tinted with it, so they get no other shading). */
export function shadeMaterial<T extends THREE.Material>(mat: T): T {
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight *= 0.72 + 0.5 * max(dot(normal, vec3(-0.36, 0.6, 0.71)), 0.0);\n#include <opaque_fragment>');
  };
  return mat;
}

export class Actors {
  meshes: THREE.InstancedMesh[];
  glowMeshes: THREE.InstancedMesh[];
  private counts = [0, 0, 0, 0, 0, 0, 0];
  private glowCounts = [0, 0, 0, 0, 0, 0, 0];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private sc = new THREE.Vector3();
  private col = new THREE.Color();
  private bones: THREE.Matrix4[] = Array.from({ length: 7 }, () => new THREE.Matrix4());
  private tex: THREE.Texture;
  private faces: THREE.Texture;
  private faceIdx: THREE.InstancedBufferAttribute;
  /** The head bone of the last character drawn (for the Bachelor's photo head). */
  head = new THREE.Matrix4();

  constructor(group: THREE.Group) {
    this.tex = fabricTexture();
    this.faces = faceAtlas();
    const limb = lathe(
      [
        [0, -0.5],
        [0.3, -0.49],
        [0.4, -0.44],
        [0.42, -0.3],
        [0.46, 0],
        [0.5, 0.3],
        [0.47, 0.43],
        [0.33, 0.49],
        [0, 0.5],
      ],
      8,
    );
    const torso = lathe(
      [
        [0, -0.5],
        [0.4, -0.5],
        [0.43, -0.3],
        [0.47, 0],
        [0.5, 0.24],
        [0.48, 0.4],
        [0.36, 0.48],
        [0.12, 0.5],
        [0, 0.5],
      ],
      10,
    );
    // The front of a head: about 140 degrees across and from brow to chin, so the face wraps the curve.
    const face = new THREE.SphereGeometry(0.5, 9, 7, Math.PI / 2 - 1.2, 2.4, 0.75, 1.6);
    this.faceIdx = new THREE.InstancedBufferAttribute(new Float32Array(MAX[G.Face]), 1).setUsage(THREE.DynamicDrawUsage);
    face.setAttribute('faceIdx', this.faceIdx);
    const geos = [new THREE.BoxGeometry(1, 1, 1), new THREE.IcosahedronGeometry(0.5, 1), new THREE.CylinderGeometry(0.5, 0.5, 1, 8), new THREE.CylinderGeometry(0.28, 0.5, 1, 8), limb, torso, face];
    const lit = shadeMaterial(new THREE.MeshLambertMaterial({ map: this.tex }));
    const faceMat = shadeMaterial(new THREE.MeshLambertMaterial({ map: this.faces, alphaTest: 0.5 }));
    const shade = faceMat.onBeforeCompile;
    faceMat.onBeforeCompile = (sh, r) => {
      shade(sh, r);
      sh.vertexShader = sh.vertexShader
        .replace('void main() {', 'attribute float faceIdx;\nvoid main() {')
        .replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv = (vMapUv + vec2(mod(faceIdx, ${FACE_COLS}.0), ${FACE_ROWS - 1}.0 - floor(faceIdx / ${FACE_COLS}.0))) / vec2(${FACE_COLS}.0, ${FACE_ROWS}.0);`);
    };
    const unlit = new THREE.MeshBasicMaterial();
    this.meshes = geos.map((g, i) => {
      const mesh = new THREE.InstancedMesh(g, i === G.Face ? faceMat : lit, MAX[i]);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, new THREE.Color());
      mesh.frustumCulled = false;
      group.add(mesh);
      return mesh;
    });
    this.glowMeshes = geos.map((g) => {
      const mesh = new THREE.InstancedMesh(g, unlit, 200);
      mesh.setColorAt(0, new THREE.Color());
      mesh.frustumCulled = false;
      group.add(mesh);
      return mesh;
    });
  }

  begin(): void {
    this.counts.fill(0);
    this.glowCounts.fill(0);
  }

  end(): void {
    this.meshes.forEach((m, i) => {
      m.count = this.counts[i];
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    });
    this.glowMeshes.forEach((m, i) => {
      m.count = this.glowCounts[i];
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    });
    this.faceIdx.needsUpdate = true;
  }

  /** Adds one loose shape (puddles, sparkles). */
  shape(g: G, matrix: THREE.Matrix4, color: number, light: [number, number, number] = [1, 1, 1], glow = false): void {
    const mesh = glow ? this.glowMeshes[g] : this.meshes[g];
    const counts = glow ? this.glowCounts : this.counts;
    const i = counts[g];
    if (i >= mesh.instanceMatrix.count) return;
    mesh.setMatrixAt(i, matrix);
    this.col.setHex(color);
    if (!glow) this.col.setRGB(this.col.r * light[0], this.col.g * light[1], this.col.b * light[2]);
    mesh.setColorAt(i, this.col);
    counts[g] = i + 1;
  }

  /** Draws a rigged character at (x, y) on the map facing `yaw`. */
  draw(rig: Part[], pose: Pose, x: number, y: number, z: number, yaw: number, scale: number, light: [number, number, number], tint: number | null = null, skipFace = false): void {
    const { m, q, e, v, sc, bones } = this;
    // Root: map (x, y) -> world (x, z); local +z faces the character's yaw.
    const root = bones[B.Root];
    e.set(pose.tilt, Math.PI / 2 - yaw, 0, 'YXZ');
    q.setFromEuler(e);
    root.compose(v.set(x, z + pose.lift * scale, y), q, sc.set(scale, scale, scale));
    const child = (out: THREE.Matrix4, parent: THREE.Matrix4, px: number, py: number, pz: number, rot: [number, number, number]) => {
      e.set(rot[0], rot[1], rot[2], 'XYZ');
      q.setFromEuler(e);
      m.compose(v.set(px, py, pz), q, sc.set(1, 1, 1));
      out.multiplyMatrices(parent, m);
    };
    child(bones[B.Torso], root, 0, 0.36, 0, pose.torso);
    child(bones[B.Head], bones[B.Torso], 0, 0.26, 0, pose.head);
    child(bones[B.ArmL], bones[B.Torso], -0.155, 0.235, 0, pose.armL);
    child(bones[B.ArmR], bones[B.Torso], 0.155, 0.235, 0, pose.armR);
    child(bones[B.LegL], root, -0.065, 0.36, 0, pose.legL);
    child(bones[B.LegR], root, 0.065, 0.36, 0, pose.legR);
    this.head.copy(bones[B.Head]);
    const tr = tint === null ? 1 : ((tint >> 16) & 255) / 255;
    const tg = tint === null ? 1 : ((tint >> 8) & 255) / 255;
    const tb = tint === null ? 1 : (tint & 255) / 255;
    for (const p of rig) {
      if (skipFace && p.face) continue;
      const mesh = p.glow ? this.glowMeshes[p.g] : this.meshes[p.g];
      const counts = p.glow ? this.glowCounts : this.counts;
      const i = counts[p.g];
      if (i >= mesh.instanceMatrix.count) continue;
      e.set(p.r?.[0] ?? 0, p.r?.[1] ?? 0, p.r?.[2] ?? 0, 'XYZ');
      q.setFromEuler(e);
      m.compose(v.set(p.p[0], p.p[1], p.p[2]), q, sc.set(p.s[0], p.s[1], p.s[2]));
      m.premultiply(bones[p.b]);
      mesh.setMatrixAt(i, m);
      if (p.g === G.Face) this.faceIdx.setX(i, p.f ?? 0);
      this.col.setHex(p.c);
      if (!p.glow) this.col.setRGB(Math.min(2, this.col.r * light[0] * tr), Math.min(2, this.col.g * light[1] * tg), Math.min(2, this.col.b * light[2] * tb));
      mesh.setColorAt(i, this.col);
      counts[p.g] = i + 1;
    }
  }

  dispose(): void {
    for (const mesh of [...this.meshes, ...this.glowMeshes]) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.tex.dispose();
    this.faces.dispose();
  }
}

/** Scale of a mob's body: a rig stands 0.78 tall, and the drawn body matches the mob's hit height. */
export const mobScale = (kind: MobKind) => MOBS[kind].height / 0.78;
