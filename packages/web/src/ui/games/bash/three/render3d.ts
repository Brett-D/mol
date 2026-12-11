// Bachelor Bash 3D renderer (three.js / WebGL2). Draws the same frame entities as the Classic 2.5D
// raycaster, in real 3D: lit rooms, low-poly animated characters, props, particles and light pops.
import * as THREE from 'three';
import { BOSSES, type GameMap, MOBS, PF_DANCE, PF_DEAD, PF_DOWNED, PF_FIRING, PF_HAPPY, PF_HIT, PF_PROTECT, PF_WASTED, W_CASH, W_CONFETTI, W_GRENADE, W_PISTOL, W_POPPER, W_SOAKER } from '@mol/shared/bash';
import { FACE_URL } from '../art.ts';
import type { Ent } from '../ents.ts';
import type { Particle } from '../render.ts';
import type { Pop } from '../scene.ts';
import { Actors, B, bachelorRig, G, mobRig, mobScale, type Part, performerRig, playerRig, type Pose, restPose } from './actors.ts';
import { buildLevel, LIGHT_SCALE, type Level } from './level.ts';
import { decorModel, itemModel, photoHead, powerSprite, projModel, throne } from './props.ts';
import { ViewModel } from './view.ts';

export type Quality = 'low' | 'medium' | 'high';
const SCALE: Record<Quality, number> = { low: 0.34, medium: 0.5, high: 1 };
const POP_LIGHTS: Record<Quality, number> = { low: 2, medium: 4, high: 6 };

export interface Cam3 {
  x: number;
  y: number;
  eye: number;
  yaw: number;
  pitch: number;
  roll: number;
}

export function webgl2Available(): boolean {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

/** What each character holds in its right hand. */
const HELD: Part[][] = (() => {
  const h = (parts: Part[]) => parts;
  return [
    h([{ g: G.Cyl, b: B.ArmR, p: [0, -0.27, 0.06], s: [0.05, 0.14, 0.05], c: 0x1e4a2a, r: [Math.PI / 2, 0, 0] }]),
    h([
      { g: G.Cyl, b: B.ArmR, p: [0, -0.27, 0.06], s: [0.06, 0.2, 0.06], c: 0xa82a5a, r: [Math.PI / 2, 0, 0] },
      { g: G.Cyl, b: B.ArmR, p: [0, -0.27, 0.05], s: [0.063, 0.02, 0.063], c: 0xd8b83a, r: [Math.PI / 2, 0, 0] },
    ]),
    h([{ g: G.Cyl, b: B.ArmR, p: [0, -0.28, 0.02], s: [0.045, 0.08, 0.045], c: 0xb08a2a }]),
    h([{ g: G.Box, b: B.ArmR, p: [0, -0.27, 0.05], s: [0.03, 0.04, 0.12], c: 0xc0602a }]),
    h([
      { g: G.Box, b: B.ArmR, p: [0, -0.27, 0.07], s: [0.04, 0.04, 0.22], c: 0x2a8a4a },
      { g: G.Cyl, b: B.ArmR, p: [0, -0.22, 0.05], s: [0.06, 0.12, 0.06], c: 0xc8a02a, r: [Math.PI / 2, 0, 0] },
    ]),
    h([{ g: G.Box, b: B.ArmR, p: [0, -0.27, 0.03], s: [0.07, 0.004, 0.035], c: 0x4a8a4a }]),
  ];
})();

const POST_FRAG = `
uniform sampler2D tDiffuse;
uniform vec2 res;
varying vec2 vUv;
float bayer(vec2 p) {
  int x = int(mod(p.x, 4.0)); int y = int(mod(p.y, 4.0));
  int i = x + y * 4;
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return float(m[i]) / 16.0 - 0.5;
}
void main() {
  vec3 c = texture2D(tDiffuse, vUv).rgb;
  vec2 px = vUv * res;
  c += bayer(px) / 24.0;
  c = floor(c * 24.0 + 0.5) / 24.0;
  c *= 0.86 + 0.14 * step(0.5, fract(px.y * 0.5));
  vec2 d = vUv - 0.5;
  c *= 1.0 - dot(d, d) * 0.7;
  gl_FragColor = vec4(c, 1.0);
}`;

const PART_VERT = `
attribute vec3 pcolor;
attribute float psize;
attribute float pfade;
attribute float pflake;
attribute float prot;
uniform float scale;
uniform float maxPx;
varying vec3 vCol;
varying float vFade;
varying float vFlake;
varying float vRot;
#include <fog_pars_vertex>
void main() {
  vCol = pcolor;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  float d = max(0.01, -mvPosition.z);
  // Spray that starts at the muzzle would otherwise fill the screen; fade it in over the first half metre.
  vFade = pfade * smoothstep(0.15, 0.5, d);
  vFlake = pflake;
  vRot = prot;
  gl_PointSize = clamp(psize * scale / d, 1.0, maxPx);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const PART_FRAG = `
varying vec3 vCol;
varying float vFade;
varying float vFlake;
varying float vRot;
#include <fog_pars_fragment>
void main() {
  vec2 p = gl_PointCoord - 0.5;
  float a;
  vec3 col = vCol;
  if (vFlake > 0.5) {
    // A paper flake, tumbling: a thin rectangle at a random angle.
    float c = cos(vRot), s = sin(vRot);
    vec2 q = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
    a = step(abs(q.x), 0.42) * step(abs(q.y), 0.17 + 0.12 * abs(c));
  } else {
    // A droplet: a soft disc with a little highlight.
    a = 1.0 - smoothstep(0.3, 0.5, length(p));
    col = mix(col, vec3(1.0), (1.0 - smoothstep(0.0, 0.18, length(p + vec2(0.12, 0.12)))) * 0.45);
  }
  a *= vFade;
  if (a < 0.03) discard;
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export class Renderer3D {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(62, 1, 0.03, 140);
  private level: Level;
  private actors: Actors;
  private view = new ViewModel();
  private objs = new Map<string, { obj: THREE.Object3D; seen: number }>();
  private frame = 0;
  private phases = new Map<string, number>();
  private points: THREE.Points;
  private pointMat: THREE.ShaderMaterial;
  private pointPos: Float32Array;
  private pointCol: Float32Array;
  private pointSize: Float32Array;
  private pointFade: Float32Array;
  private pointFlake: Float32Array;
  private pointRot: Float32Array;
  private col = new THREE.Color();
  private popLights: THREE.PointLight[] = [];
  private head: THREE.Group;
  private headOffset = new THREE.Matrix4().makeTranslation(0, 0.13, 0.01);
  private bang: THREE.Sprite;
  private halo: THREE.Mesh;
  private rt: THREE.WebGLRenderTarget | null = null;
  private post: { scene: THREE.Scene; cam: THREE.OrthographicCamera; mat: THREE.ShaderMaterial } | null = null;
  private tmp = new THREE.Matrix4();
  private tmp2 = new THREE.Matrix4();
  private size = { w: 0, h: 0 };

  constructor(
    canvas: HTMLCanvasElement,
    readonly map: GameMap,
    readonly quality: Quality,
    private crt: boolean,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.level = buildLevel(map);
    this.scene.add(this.level.group);
    this.scene.background = new THREE.Color(map.outdoor ? 0x0a0816 : 0x0c0810);
    this.scene.fog = map.outdoor ? new THREE.Fog(0x120c20, 9, 38) : new THREE.Fog(0x0c0810, 4, 19);
    this.scene.add(new THREE.AmbientLight(0xffffff, Math.PI * LIGHT_SCALE));
    for (let i = 0; i < POP_LIGHTS[quality]; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 5, 2);
      this.popLights.push(l);
      this.scene.add(l);
    }
    this.actors = new Actors(this.level.group);
    const N = quality === 'low' ? 400 : 900;
    this.pointPos = new Float32Array(N * 3);
    this.pointCol = new Float32Array(N * 3);
    this.pointSize = new Float32Array(N);
    this.pointFade = new Float32Array(N);
    this.pointFlake = new Float32Array(N);
    this.pointRot = new Float32Array(N);
    const pg = new THREE.BufferGeometry();
    const dyn = (a: Float32Array, n: number) => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
    pg.setAttribute('position', dyn(this.pointPos, 3));
    pg.setAttribute('pcolor', dyn(this.pointCol, 3));
    pg.setAttribute('psize', dyn(this.pointSize, 1));
    pg.setAttribute('pfade', dyn(this.pointFade, 1));
    pg.setAttribute('pflake', dyn(this.pointFlake, 1));
    pg.setAttribute('prot', dyn(this.pointRot, 1));
    this.pointMat = new THREE.ShaderMaterial({
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), scale: { value: 300 }, maxPx: { value: 8 } },
      vertexShader: PART_VERT,
      fragmentShader: PART_FRAG,
      transparent: true,
      depthWrite: false,
      fog: true,
    });
    this.points = new THREE.Points(pg, this.pointMat);
    this.points.frustumCulled = false;
    this.scene.add(this.points);
    if (map.bachelor) {
      const t = throne();
      t.position.set(map.bachelor.x, 0, map.bachelor.y);
      t.rotation.y = Math.PI / 2 - this.bachYaw();
      this.scene.add(t);
    }
    this.head = photoHead(FACE_URL);
    this.head.matrixAutoUpdate = false;
    this.scene.add(this.head);
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const g = c.getContext('2d')!;
    g.font = 'bold 30px Impact, sans-serif';
    g.fillStyle = '#ff3a3a';
    g.textAlign = 'center';
    g.fillText('!', 16, 28);
    this.bang = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, fog: false }));
    this.bang.scale.setScalar(0.2);
    this.scene.add(this.bang);
    this.halo = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.012, 6, 16), new THREE.MeshBasicMaterial({ color: 0xffe14f }));
    this.halo.rotation.x = Math.PI / 2;
    this.scene.add(this.halo);
  }

  /** The Bachelor faces the most open way out of his corner. */
  private bachYaw(): number {
    const b = this.map.bachelor!;
    let best = 0;
    let bestN = -1;
    for (const a of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      let n = 0;
      for (let d = 1; d < 12; d++) {
        const x = Math.floor(b.x + Math.cos(a) * d);
        const y = Math.floor(b.y + Math.sin(a) * d);
        if (x < 0 || y < 0 || x >= this.map.w || y >= this.map.h || this.map.wall[y * this.map.w + x]) break;
        n++;
      }
      if (n > bestN) {
        bestN = n;
        best = a;
      }
    }
    return best;
  }

  setCrt(on: boolean): void {
    this.crt = on;
  }

  private resize(cssW: number, cssH: number): void {
    const s = SCALE[this.quality] * (this.quality === 'high' ? Math.min(2, window.devicePixelRatio || 1) : 1);
    const w = Math.max(160, Math.round(cssW * s));
    const h = Math.max(90, Math.round(cssH * s));
    if (w === this.size.w && h === this.size.h) return;
    this.size = { w, h };
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.rt?.dispose();
    this.rt = null;
  }

  private pose(key: string, speed: number, dt: number, time: number): Pose {
    const p = restPose();
    const ph = (this.phases.get(key) ?? Math.random() * 6) + dt * Math.min(14, speed * 4.2);
    this.phases.set(key, ph);
    const amp = Math.min(0.85, speed * 0.3);
    p.legL[0] = Math.sin(ph) * amp;
    p.legR[0] = -Math.sin(ph) * amp;
    p.armL[0] = -Math.sin(ph) * amp * 0.8;
    p.armR[0] = Math.sin(ph) * amp * 0.8;
    p.lift = Math.abs(Math.cos(ph)) * 0.02 * Math.min(1, speed);
    p.torso[0] = Math.min(0.2, speed * 0.03);
    p.torso[2] = Math.sin(time * 1.3 + ph) * 0.01;
    return p;
  }

  private dance(p: Pose, time: number, k: number, energy = 1): void {
    const t = time * (5 + energy * 2) + k;
    p.armL = [-2.6 + Math.sin(t) * 0.4 * energy, 0, 0.3 + Math.sin(t * 0.5) * 0.2];
    p.armR = [-2.6 - Math.sin(t) * 0.4 * energy, 0, -0.3 - Math.sin(t * 0.5) * 0.2];
    p.torso[2] = Math.sin(t * 0.5) * 0.2 * energy;
    p.head[2] = Math.sin(t * 0.5 + 1) * 0.15;
    p.legL[0] = Math.max(0, Math.sin(t)) * 0.5 * energy;
    p.legR[0] = Math.max(0, -Math.sin(t)) * 0.5 * energy;
    p.lift = Math.abs(Math.sin(t)) * 0.05 * energy;
  }

  private sit(p: Pose): void {
    p.legL = [-1.45, 0, 0.05];
    p.legR = [-1.45, 0, -0.05];
    p.lift = -0.13;
  }

  private obj(key: string, make: () => THREE.Object3D): THREE.Object3D {
    let o = this.objs.get(key);
    if (!o) {
      o = { obj: make(), seen: 0 };
      this.objs.set(key, o);
      this.scene.add(o.obj);
    }
    o.seen = this.frame;
    return o.obj;
  }

  render(cam: Cam3, ents: Ent[], parts: Particle[], pops: Pop[], weapon: { w: number; firing: boolean; bob: number; kick: number } | null, time: number, dt: number, cssW: number, cssH: number): void {
    this.frame++;
    this.resize(cssW, cssH);
    const { camera, actors, level } = this;
    camera.position.set(cam.x, cam.eye, cam.y);
    camera.rotation.set(cam.pitch, -cam.yaw - Math.PI / 2, cam.roll, 'YXZ');
    const shadows = this.quality !== 'low';
    const shadowM = new THREE.Matrix4();
    const shadow = (x: number, y: number, r: number) => {
      if (!shadows) return;
      shadowM.compose(new THREE.Vector3(x, 0.006, y), new THREE.Quaternion(), new THREE.Vector3(r, 0.004, r));
      actors.shape(G.Cyl, shadowM, 0x050308);
    };
    actors.begin();
    this.bang.visible = false;
    this.halo.visible = false;
    this.head.visible = false;
    for (const e of ents) {
      switch (e.k) {
        case 'player': {
          const key = `p${e.id}`;
          const p = this.pose(key, e.flags & (PF_DEAD | PF_DOWNED) ? 0 : e.speed, dt, time);
          if (e.flags & PF_DANCE) this.dance(p, time, e.id);
          else if (time - e.throwT < 0.45) p.armR = [-2.8 + ((time - e.throwT) / 0.45) * 2, 0, -0.1];
          else if (e.flags & PF_FIRING) p.armR = [-1.45 - e.pitch, 0, 0];
          else p.armR[0] = Math.min(p.armR[0], -0.5);
          if (e.flags & PF_HIT) p.torso[0] = -0.3;
          if (e.flags & PF_WASTED) {
            p.torso[2] += Math.sin(time * 3 + e.id) * 0.18;
            p.head[2] = Math.sin(time * 2.3 + e.id) * 0.25;
          }
          if (e.flags & PF_DOWNED) {
            this.sit(p);
            p.torso[0] = -0.3;
            p.armL[0] = p.armR[0] = -0.4;
            p.head[1] = Math.sin(time * 2) * 0.4;
          }
          if (e.flags & PF_DEAD) {
            p.tilt = -Math.PI / 2;
            p.lift = 0.07;
            p.armL = [-2.8, 0, 0.4];
            p.armR = [-2.8, 0, -0.4];
            const pm = new THREE.Matrix4().compose(new THREE.Vector3(e.x, 0.005, e.y), new THREE.Quaternion(), new THREE.Vector3(0.9, 0.004, 0.9));
            actors.shape(G.Cyl, pm, 0x3a7ab0, level.lightAt(e.x, e.y));
          }
          if (e.flags & PF_PROTECT && Math.floor(time * 10) % 2) continue;
          const light = level.lightAt(e.x, e.y);
          const tint = e.flags & PF_HIT ? 0x9fd8ff : e.flags & PF_HAPPY ? 0xffd0f0 : null;
          const rig = playerRig(e.team, e.id);
          actors.draw(rig, p, e.x, e.y, e.z, e.yaw, 1, light, tint);
          if (!(e.flags & PF_DEAD)) actors.draw(HELD[e.weapon] ?? HELD[0], p, e.x, e.y, e.z, e.yaw, 1, light);
          shadow(e.x, e.y, 0.3);
          break;
        }
        case 'mob': {
          const def = MOBS[e.kind];
          const p = this.pose(`m${e.id}`, e.flags & 1 ? 0 : e.speed, dt, time);
          if (e.flags & 1) this.dance(p, time, e.id);
          else if (e.flags & 8) {
            p.armL = [-1.3 + Math.sin(time * 10 + e.id) * 0.35, 0, 0.1];
            p.armR = [-1.3 - Math.sin(time * 10 + e.id) * 0.35, 0, -0.1];
          }
          if (e.kind === 'paparazzi') p.armR = [-1.6, 0, 0];
          if (e.kind === 'singer') p.armR = [-2.2, 0, -0.3];
          if (e.flags & 2) p.torso[2] = Math.sin(time * 3 + e.id) * 0.2;
          const s = mobScale(e.kind);
          actors.draw(mobRig(e.kind), p, e.x, e.y, 0, e.yaw, s, level.lightAt(e.x, e.y), e.flags & 4 ? 0xffffff : null);
          shadow(e.x, e.y, def.radius * (BOSSES.includes(e.kind) ? 1.6 : 1.2));
          break;
        }
        case 'performer': {
          const p = this.pose(`f${e.i}`, 0, dt, time);
          if (e.lvl > 0) this.dance(p, time, e.i * 2, 0.6 + e.lvl * 0.4);
          else {
            p.torso[2] = Math.sin(time * 1.5 + e.i) * 0.05;
            p.armR[2] = -0.25 - Math.sin(time * 1.5 + e.i) * 0.1;
          }
          actors.draw(performerRig(e.kind), p, e.x, e.y, 0, e.yaw, e.kind === 'mascot' ? 1.05 : 1.02, level.lightAt(e.x, e.y), e.lvl >= 3 ? 0xfff0d0 : null);
          shadow(e.x, e.y, 0.28);
          break;
        }
        case 'bachelor': {
          const p = restPose();
          this.sit(p);
          p.armL = [-0.55, 0, 0.25];
          p.armR = [-0.55, 0, -0.25];
          if (e.mood === 'cheer') this.dance(p, time, 0, 1), this.sit(p);
          if (e.mood === 'hit') {
            p.head[1] = Math.sin(time * 28) * 0.35;
            p.armL = [-2.4, 0, 0.6];
            p.armR = [-2.4, 0, -0.6];
          }
          p.lift = -0.12;
          const light = level.lightAt(e.x, e.y);
          actors.draw(bachelorRig(), p, e.x, e.y, 0.0, this.bachYaw(), 1, light, e.invuln ? 0xffe890 : null);
          this.head.visible = true;
          this.tmp.multiplyMatrices(actors.head, this.headOffset);
          this.head.matrix.copy(this.tmp);
          this.head.matrixWorldNeedsUpdate = true;
          const hp = new THREE.Vector3().setFromMatrixPosition(this.tmp);
          if (e.mood === 'hit') {
            this.bang.visible = true;
            this.bang.position.set(hp.x, hp.y + 0.28 + Math.sin(time * 20) * 0.02, hp.z);
          }
          if (e.invuln) {
            this.halo.visible = true;
            this.halo.position.set(hp.x, hp.y + 0.22, hp.z);
          }
          break;
        }
        case 'decor': {
          const o = this.obj(`d${e.x},${e.y}`, () => decorModel(e.kind));
          o.position.set(e.x, e.kind === 'flamingo' ? 0.01 + Math.sin(time * 1.5 + e.x) * 0.02 : 0, e.y);
          if (e.kind === 'flamingo') o.rotation.y = Math.sin(time * 0.3 + e.y) * 0.6;
          if (e.kind === 'lounger') o.rotation.y = Math.PI / 2;
          break;
        }
        case 'pickup': {
          const o = this.obj(`k${e.i}:${e.pu ?? e.kind}`, () => (e.pu ? powerSprite(e.pu) : itemModel(e.kind)));
          o.position.set(e.x, (e.pu ? 0.3 : 0.06) + Math.sin(time * 2.5 + e.i) * 0.04, e.y);
          o.rotation.y = time * 1.4 + e.i;
          break;
        }
        case 'drop': {
          const o = this.obj(`r${e.id}`, () => powerSprite(e.pu));
          o.position.set(e.x, 0.3 + Math.sin(time * 4 + e.id) * 0.06, e.y);
          o.visible = !e.blink;
          break;
        }
        case 'proj': {
          const o = this.obj(`j${e.id}`, () => projModel(e.kind));
          o.position.set(e.x, Math.max(0.02, e.z - 0.06), e.y);
          o.rotation.set(time * 9, time * 5, 0);
          break;
        }
        case 'gadget': {
          const o = this.obj(`g${e.type}:${Math.round(e.x * 10)},${Math.round(e.y * 10)}`, () => decorModel(e.type === 0 ? 'speaker' : 'disco'));
          o.position.set(e.x, e.type === 0 ? 0 : 0.95, e.y);
          if (e.type === 1) o.rotation.y = time * 2;
          else o.scale.setScalar(1 + Math.max(0, Math.sin(time * 12)) * 0.04);
          break;
        }
      }
    }
    actors.end();
    for (const [k, o] of this.objs)
      if (o.seen !== this.frame) {
        this.scene.remove(o.obj);
        this.objs.delete(k);
      }

    // Particles: soft droplets and tumbling confetti flakes, sized in world units but capped on screen.
    const n = Math.min(parts.length, this.pointSize.length);
    for (let i = 0; i < n; i++) {
      const p = parts[parts.length - 1 - i];
      this.pointPos[i * 3] = p.x;
      this.pointPos[i * 3 + 1] = p.z;
      this.pointPos[i * 3 + 2] = p.y;
      // Particle colours are 0xAABBGGRR.
      this.col.setRGB((p.c & 255) / 255, ((p.c >> 8) & 255) / 255, ((p.c >> 16) & 255) / 255, THREE.SRGBColorSpace);
      this.pointCol[i * 3] = this.col.r;
      this.pointCol[i * 3 + 1] = this.col.g;
      this.pointCol[i * 3 + 2] = this.col.b;
      this.pointSize[i] = p.s * (p.flake ? 1.3 : 1);
      this.pointFade[i] = Math.min(1, (p.life ?? 1) / 0.25);
      this.pointFlake[i] = p.flake ? 1 : 0;
      if (p.flake) {
        // Each flake keeps its own phase and spin rate, so it tumbles smoothly wherever it is.
        p.ph ??= Math.random() * Math.PI * 2;
        this.pointRot[i] = p.ph + time * (3 + (p.ph % 1) * 6);
      }
    }
    const pg = this.points.geometry;
    pg.setDrawRange(0, n);
    for (const a of ['position', 'pcolor', 'psize', 'pfade', 'pflake', 'prot']) pg.attributes[a].needsUpdate = true;
    this.pointMat.uniforms.scale.value = this.size.h / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    this.pointMat.uniforms.maxPx.value = Math.max(2, this.size.h * 0.02);

    // Light pops: muzzle flashes, bursts, confetti.
    const live = [...pops].sort((a, b) => b.life / b.max - a.life / a.max);
    this.popLights.forEach((l, i) => {
      const p = live[i];
      if (!p) {
        l.intensity = 0;
        return;
      }
      l.position.set(p.x, p.z, p.y);
      l.color.setHex(p.c);
      l.distance = p.r;
      l.intensity = Math.PI * 2.4 * (p.life / p.max);
    });

    // Ambient life: neon flicker, torch flames, the pool.
    for (const a of level.animated) {
      if (a.kind === 'flame') a.obj.scale.y = 0.12 + Math.sin(time * 17 + a.phase) * 0.03 + Math.random() * 0.02;
      else if (a.kind === 'neon') a.obj.visible = !(Math.sin(time * 0.7 + a.phase * 3) > 0.995 && Math.random() < 0.5);
    }
    level.water.offset.set((time * 0.05) % 1, (time * 0.03) % 1);

    // Draw: the world, then the weapon on top.
    const r = this.renderer;
    if (this.crt) {
      if (!this.rt) {
        this.rt = new THREE.WebGLRenderTarget(this.size.w, this.size.h, { magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
        if (!this.post) {
          const mat = new THREE.ShaderMaterial({ uniforms: { tDiffuse: { value: null }, res: { value: new THREE.Vector2() } }, vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: POST_FRAG });
          const scene = new THREE.Scene();
          scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat));
          this.post = { scene, cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), mat };
        }
      }
      r.setRenderTarget(this.rt);
    } else r.setRenderTarget(null);
    r.autoClear = true;
    r.render(this.scene, camera);
    if (weapon) {
      this.view.setLight(level.lightAt(cam.x, cam.y));
      this.view.update(weapon.w, weapon.bob, weapon.kick, weapon.firing, this.size.w / this.size.h);
      r.autoClear = false;
      r.clearDepth();
      r.render(this.view.scene, this.view.camera);
    }
    if (this.crt && this.rt && this.post) {
      r.setRenderTarget(null);
      this.post.mat.uniforms.tDiffuse.value = this.rt.texture;
      this.post.mat.uniforms.res.value.set(this.size.w, this.size.h);
      r.autoClear = true;
      r.render(this.post.scene, this.post.cam);
    }
  }

  dispose(): void {
    this.level.dispose();
    this.actors.dispose();
    this.points.geometry.dispose();
    this.pointMat.dispose();
    this.rt?.dispose();
    this.renderer.dispose();
  }
}

export { W_CASH, W_CONFETTI, W_GRENADE, W_PISTOL, W_POPPER, W_SOAKER };
