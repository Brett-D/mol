// Bachelor Bash 3D: first-person weapons, drawn in their own little scene over the world with recoil,
// bob and a muzzle pop.
import * as THREE from 'three';
import { W_CASH, W_CONFETTI, W_GRENADE, W_PISTOL, W_POPPER, W_SOAKER } from '@mol/shared/bash';
import { confettiCannon, glow, lambert, part, popper, soaker, waterPistol } from './props.ts';

const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);

function hand(): THREE.Group {
  const g = new THREE.Group();
  g.add(part(BOX, lambert(0xc8956c), [0, 0, 0], [0.07, 0.06, 0.1]), part(BOX, lambert(0x1c1c22), [0, -0.01, -0.12], [0.08, 0.075, 0.16]), part(BOX, lambert(0xe8e8e8), [0, -0.01, -0.045], [0.082, 0.077, 0.02]));
  return g;
}

function model(w: number): THREE.Group {
  const g = new THREE.Group();
  let gun: THREE.Object3D;
  if (w === W_POPPER) gun = popper();
  else if (w === W_CONFETTI) gun = confettiCannon();
  else if (w === W_GRENADE) {
    gun = new THREE.Group();
    gun.add(part(CYL, lambert(0xb08a2a), [0, 0, 0], [0.07, 0.13, 0.07]), part(CYL, lambert(0xe8e8e0), [0, 0, 0], [0.072, 0.045, 0.072]), part(CYL, lambert(0x9a9a9a), [0, 0.068, 0], [0.06, 0.008, 0.06]));
    gun.position.set(0, 0.05, 0);
  } else if (w === W_PISTOL) gun = waterPistol();
  else if (w === W_SOAKER) gun = soaker();
  else {
    gun = new THREE.Group();
    for (let i = 0; i < 5; i++) gun.add(part(BOX, lambert(i % 2 ? 0x4a8a4a : 0x3a7a3a), [0, 0.06, 0], [0.1, 0.003, 0.05], [0, (i - 2) * 0.22, 0]));
    gun.position.y = 0.02;
  }
  g.add(gun);
  const h = hand();
  h.position.set(0.01, -0.03, w === W_SOAKER ? -0.05 : -0.04);
  g.add(h);
  return g;
}

export class ViewModel {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(55, 1, 0.01, 5);
  private models: THREE.Group[] = [];
  private flash: THREE.Mesh;
  private light: THREE.PointLight;
  private current = -1;

  constructor() {
    this.scene.add(new THREE.AmbientLight(0xffffff, Math.PI * 0.55));
    const key = new THREE.DirectionalLight(0xfff0e0, 2);
    key.position.set(-1, 2, 1);
    this.scene.add(key);
    this.light = new THREE.PointLight(0xffe0a0, 0, 1.5, 2);
    this.scene.add(this.light);
    for (let w = 0; w <= W_CASH; w++) {
      const m = model(w);
      m.visible = false;
      this.models.push(m);
      this.scene.add(m);
    }
    this.flash = new THREE.Mesh(new THREE.IcosahedronGeometry(0.05, 0), glow(0xfff0b0));
    this.scene.add(this.flash);
  }

  /** Tints the weapon with the light where you're standing. */
  setLight(c: [number, number, number]): void {
    (this.scene.children[0] as THREE.AmbientLight).color.setRGB(Math.min(1.4, c[0] * 1.6 + 0.2), Math.min(1.4, c[1] * 1.6 + 0.2), Math.min(1.4, c[2] * 1.6 + 0.2));
  }

  update(w: number, bob: number, kick: number, firing: boolean, aspect: number): void {
    if (w !== this.current) {
      this.models.forEach((m, i) => (m.visible = i === w));
      this.current = w;
    }
    const m = this.models[w];
    if (!m) return;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    // Held low and to the right, pointing forward (-z is forward for the camera).
    m.scale.setScalar(0.52);
    m.position.set(0.15 + Math.sin(bob) * 0.008, -0.135 + Math.abs(Math.cos(bob)) * 0.006 - kick * 0.008, -0.36 + kick * 0.04);
    m.rotation.set(kick * 0.25, Math.PI + 0.06, 0);
    if (w === W_GRENADE && firing) m.position.y -= 0.2;
    const show = firing && w !== W_GRENADE && w !== W_CASH;
    this.flash.visible = show;
    this.flash.position.set(m.position.x - 0.015, m.position.y + 0.02, m.position.z - 0.18);
    this.flash.material = glow(w === W_CONFETTI ? 0xff7ad9 : w === W_POPPER ? 0xfff0b0 : 0x9fe0ff);
    this.light.intensity = show ? 3 : 0;
    this.light.position.copy(this.flash.position);
  }
}
