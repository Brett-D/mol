import * as S from '@mol/shared/bomber';
import type { Pos } from './follow.ts';
import { COLOURS, TILE, blockSprite, bombSprite, flameSprite, floorSprite, itemSprite, playerSprite } from './sprites.ts';

export interface DrawOpts {
  /** Device pixels per sprite pixel. */
  k: number;
  /** Top-left of the view in the world, and the view size, in device pixels. */
  camX: number;
  camY: number;
  vw: number;
  vh: number;
  pos: Pos[];
  deathAt: number[];
  me: number;
  label: (i: number) => string;
  /** Draws a marker over our own player (handy in a crowd). */
  marker?: boolean;
}

/** Draws the visible part of the world (arena, bombs, flames, players and their name tags). */
export function drawWorld(g: CanvasRenderingContext2D, w: S.World, o: DrawOpts, now: number): void {
  const { k } = o;
  const T = TILE * k;
  const camX = Math.round(o.camX);
  const camY = Math.round(o.camY);
  g.imageSmoothingEnabled = false;
  g.setTransform(1, 0, 0, 1, 0, 0);
  if (camX < 0 || camY < 0 || camX + o.vw > w.W * T || camY + o.vh > w.H * T) {
    g.fillStyle = '#1f2d1e';
    g.fillRect(0, 0, o.vw, o.vh);
  }
  g.setTransform(1, 0, 0, 1, -camX, -camY);
  const x0 = Math.max(0, Math.floor(camX / T));
  const y0 = Math.max(0, Math.floor(camY / T));
  const x1 = Math.min(w.W - 1, Math.floor((camX + o.vw) / T));
  const y1 = Math.min(w.H - 1, Math.floor((camY + o.vh) / T));
  const inView = (i: number) => {
    const x = i % w.W;
    const y = Math.floor(i / w.W);
    return x >= x0 && x <= x1 && y >= y0 && y <= y1;
  };

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * w.W + x;
      const t = w.tiles[i];
      if (t === S.T_FLOOR) {
        g.drawImage(floorSprite(y > 0 && w.tiles[i - w.W] !== S.T_FLOOR), x * T, y * T, T, T);
        const item = w.items[i];
        if (item) g.drawImage(itemSprite(item), x * T, y * T - (Math.floor(now / 400) % 2) * k, T, T);
      } else g.drawImage(blockSprite(t), x * T, y * T, T, T);
    }
  }
  // Tiles the shrinking arena is about to take.
  const closing = S.closingTiles(w);
  if (closing.length) {
    g.fillStyle = Math.floor(now / 180) % 2 ? 'rgba(255,40,20,0.45)' : 'rgba(255,200,40,0.3)';
    for (const i of closing) if (inView(i)) g.fillRect((i % w.W) * T, Math.floor(i / w.W) * T, T, T);
  }
  for (const b of w.bombs) {
    if (!inView(b.i)) continue;
    const f = Math.floor(now / (b.fuse < 16 ? 70 : 150)) % 3;
    g.drawImage(bombSprite(f), (b.i % w.W) * T, Math.floor(b.i / w.W) * T, T, T);
  }
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * w.W + x;
      const left = w.flame[i];
      if (left <= 0) continue;
      const frame = left > 6 ? Math.floor(now / 60) % 2 : left > 3 ? 1 : 2;
      g.drawImage(flameSprite(w.fbits[i] || S.F_CENTER, frame), x * T, y * T, T, T);
    }
  }

  const shielded = w.cfg.protT > 0 && (w.phase === S.PH_COUNT || (w.phase === S.PH_PLAY && w.timer < w.cfg.protT));
  const pos = o.pos;
  const shown: { i: number; x: number; y: number }[] = [];
  const order = pos.map((_, i) => i).sort((a, b) => pos[a].y - pos[b].y);
  for (const i of order) {
    const p = w.players[i];
    const q = pos[i];
    if (!p) continue;
    const X = Math.round((q.x / S.SUB) * T - T / 2);
    const Y = Math.round((q.y / S.SUB) * T - T / 2 - 3 * k);
    if (X + T < camX || Y + T < camY || X > camX + o.vw || Y - T > camY + o.vh) continue;
    let flash = false;
    let alpha = p.dc ? 0.55 : 1;
    if (!p.alive) {
      const since = now - (o.deathAt[i] ?? -Infinity);
      if (p.out || since > 900) continue;
      flash = Math.floor(since / 90) % 2 === 0;
      alpha = 1 - since / 900;
    } else if (shielded && Math.floor(now / 110) % 2) alpha = 0.35;
    const frame = p.alive && q.moving ? 1 + (Math.floor(now / 130) % 2) : 0;
    g.globalAlpha = alpha;
    g.drawImage(playerSprite(i, q.face, frame, flash), X, Y, T, T);
    g.globalAlpha = 1;
    if (p.alive) shown.push({ i, x: X + T / 2, y: Y });
  }

  // Name tags above everyone still in the round.
  const fs = Math.max(9, Math.round(4.5 * k));
  g.font = `bold ${fs}px Tahoma, Verdana, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const { i, x, y } of shown) {
    let label = o.label(i);
    if (label.length > 12) label = `${label.slice(0, 11)}…`;
    if (w.players[i].dc) label += ' (away)';
    const tw = Math.ceil(g.measureText(label).width + fs * 0.6);
    const th = Math.round(fs * 1.3);
    const bar = Math.max(1, Math.round(k / 2));
    const tx = Math.round(x - tw / 2);
    const ty = Math.max(0, y - th);
    g.fillStyle = i === o.me && o.marker ? 'rgba(120,80,0,0.85)' : 'rgba(12,12,20,0.72)';
    g.fillRect(tx, ty, tw, th);
    g.fillStyle = COLOURS[i % COLOURS.length].main;
    g.fillRect(tx, ty + th - bar, tw, bar);
    g.fillStyle = '#fff';
    g.fillText(label, x, ty + th / 2);
    if (i === o.me && o.marker) {
      // A bobbing arrow over our own head.
      const ay = ty - 2 * k - (Math.floor(now / 250) % 2) * k;
      g.fillStyle = '#ffd23f';
      g.beginPath();
      g.moveTo(x - 3 * k, ay - 3 * k);
      g.lineTo(x + 3 * k, ay - 3 * k);
      g.lineTo(x, ay);
      g.closePath();
      g.fill();
    }
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
}

/** A tiny overview of the whole arena: blocks, walls, and everyone still in (us in yellow). */
export function drawMinimap(g: CanvasRenderingContext2D, w: S.World, px: number, me: number, pos: Pos[], now: number): void {
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = '#3d7f34';
  g.fillRect(0, 0, w.W * px, w.H * px);
  for (let i = 0; i < w.tiles.length; i++) {
    const t = w.tiles[i];
    if (t === S.T_FLOOR) continue;
    g.fillStyle = t === S.T_PILLAR ? '#8e949c' : t === S.T_SOFT ? '#a8703a' : '#2a2d40';
    g.fillRect((i % w.W) * px, Math.floor(i / w.W) * px, px, px);
  }
  const closing = S.closingTiles(w);
  if (closing.length && Math.floor(now / 250) % 2) {
    g.fillStyle = 'rgba(255,60,30,0.8)';
    for (const i of closing) g.fillRect((i % w.W) * px, Math.floor(i / w.W) * px, px, px);
  }
  w.players.forEach((p, i) => {
    if (!p.alive || !pos[i]) return;
    const x = (pos[i].x / S.SUB) * px;
    const y = (pos[i].y / S.SUB) * px;
    const r = i === me ? px * 1.4 : px;
    g.fillStyle = '#000';
    g.fillRect(Math.round(x - r / 2) - 1, Math.round(y - r / 2) - 1, Math.round(r) + 2, Math.round(r) + 2);
    g.fillStyle = i === me ? '#ffd23f' : COLOURS[i % COLOURS.length].main;
    g.fillRect(Math.round(x - r / 2), Math.round(y - r / 2), Math.round(r), Math.round(r));
  });
}
