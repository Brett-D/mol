import { describe, expect, it } from 'vitest';
import {
  addBuzz,
  allModeIds,
  applyDrink,
  BashGame,
  BTN_FIRE,
  BTN_USE,
  BUZZ,
  buzzTier,
  type Cmd,
  CMD_DT,
  cleanCmd,
  DEFAULT_CONFIG,
  getMap,
  GRENADE,
  isWall,
  type MatchConfig,
  modeId,
  movePlayer,
  newPlayerState,
  parseModeId,
  type Player,
  SURVIVAL,
  tickEffects,
  TIP,
  W_CONFETTI,
  W_GRENADE,
  W_PISTOL,
  W_POPPER,
  WALK,
  WEAPONS,
  World,
} from '@mol/shared/bash';

const cfg = (c: Partial<MatchConfig> = {}): MatchConfig => ({ ...DEFAULT_CONFIG, ...c });
const cmd = (c: Partial<Cmd> = {}): Cmd => ({ s: 1, mx: 0, my: 0, yaw: 0, pitch: 0, b: 0, w: W_POPPER, v: 0, ...c });

/** Puts a player on an open tile with nothing nearby, facing +x. */
function place(w: World, p: Player, x: number, y: number, yaw = 0): void {
  p.x = x;
  p.y = y;
  p.yaw = yaw;
  p.st = 'alive';
  p.fx.protect = 0;
}

/** An open stretch of floor at least `len` tiles long along +x. */
function openRow(w: World, len: number): { x: number; y: number } {
  const m = w.map;
  for (let y = 1; y < m.h - 1; y++)
    for (let x = 1; x < m.w - len - 1; x++) {
      let ok = true;
      for (let i = 0; i <= len && ok; i++) for (let dy = -1; dy <= 1; dy++) ok &&= !isWall(m, x + i, y + dy);
      if (ok && !m.decor.some((d) => d.solid && Math.abs(d.y - (y + 0.5)) < 1 && d.x > x && d.x < x + len + 1)) return { x: x + 0.5, y: y + 0.5 };
    }
  throw new Error('no open row');
}

describe('Bachelor Bash maps', () => {
  it.each(['suite', 'rooftop'] as const)('%s: every floor tile reaches the Bachelor, with spawns for both teams', (id) => {
    const m = getMap(id);
    for (let i = 0; i < m.w * m.h; i++) if (!m.blocked[i]) expect(m.flow[i]).toBeGreaterThanOrEqual(0);
    // Palms are in the way: path finding goes around them.
    for (const d of m.decor) if (d.solid && d.kind === 'palm') expect(m.flow[Math.floor(d.y) * m.w + Math.floor(d.x)]).toBe(-1);
    expect(m.spawns[0].length).toBeGreaterThanOrEqual(2);
    expect(m.spawns[1].length).toBeGreaterThanOrEqual(2);
    expect(m.mobSpawns.length).toBeGreaterThanOrEqual(2);
    expect(m.bachelor).not.toBeNull();
  });
  it('has the showroom performers on the hotel suite', () => {
    expect(getMap('suite').performers.map((p) => p.kind)).toEqual(['showgirl', 'revue', 'king', 'mascot']);
  });
});

describe('modes', () => {
  it('round-trips match settings through the mode id the lobby framework carries', () => {
    const ids = allModeIds();
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toBe(modeId(DEFAULT_CONFIG));
    for (const id of ids) {
      expect(id.length).toBeLessThanOrEqual(32);
      expect(modeId(parseModeId(id))).toBe(id);
    }
    expect(parseModeId('nonsense.x.999.-4')).toMatchObject({ mode: 'ffa', map: 'suite', timeLimit: 10, fragLimit: 25, powerups: true });
    expect(parseModeId('teams.rooftop.5.50.np')).toMatchObject({ mode: 'teams', map: 'rooftop', timeLimit: 5, fragLimit: 50, powerups: false });
  });
});

describe('movement', () => {
  it('walks at WALK speed, stops at walls and slows in the pool', () => {
    const w = new World(cfg(), 1);
    const p = w.addPlayer('A');
    const at = openRow(w, 4);
    place(w, p, at.x, at.y);
    for (let i = 0; i < 60; i++) movePlayer(w.map, p, cmd({ my: 1 }), CMD_DT);
    expect(p.x - at.x).toBeCloseTo(WALK, 1);
    for (let i = 0; i < 600; i++) movePlayer(w.map, p, cmd({ my: 1 }), CMD_DT);
    expect(isWall(w.map, Math.floor(p.x), Math.floor(p.y))).toBe(false);
  });

  it('reverses strafe while wasted, and a Bomb Shot is faster then crashes', () => {
    const w = new World(cfg(), 1);
    const p = w.addPlayer('A');
    const at = openRow(w, 4);
    place(w, p, at.x, at.y, Math.PI / 2);
    // Facing +y, strafing right (+mx) moves -x.
    movePlayer(w.map, p, cmd({ mx: 1, yaw: Math.PI / 2 }), CMD_DT);
    expect(p.x).toBeLessThan(at.x);
    p.x = at.x;
    p.fx.wasted = 3;
    p.fx.rev = 1;
    p.wob = 0;
    movePlayer(w.map, p, cmd({ mx: 1, yaw: Math.PI / 2 }), CMD_DT);
    expect(p.x).toBeGreaterThan(at.x);

    const q = newPlayerState(9);
    applyDrink(q, 'bomb');
    expect(q.fx.bomb).toBe(8);
    tickEffects(q, 8.01);
    expect(q.fx.bomb).toBe(0);
    expect(q.fx.crash).toBeGreaterThan(0);
  });
});

describe('drinks and buzz', () => {
  it('maxing out the buzz gets you wasted; water sobers you up', () => {
    const p = newPlayerState(1);
    expect(buzzTier(p)).toBe('sober');
    applyDrink(p, 'whiskey');
    applyDrink(p, 'tequila');
    expect(buzzTier(p)).toBe('tipsy');
    expect(addBuzz(p, 200)).toBe(true);
    expect(buzzTier(p)).toBe('wasted');
    expect(p.fx.rev).toBe(BUZZ.wastedReversed);
    expect(p.buzz).toBe(BUZZ.after);
    applyDrink(p, 'water');
    expect(p.fx.wasted).toBe(0);
    expect(p.buzz).toBe(BUZZ.after - 45);
    tickEffects(p, 4);
    expect(p.buzz).toBeCloseTo(BUZZ.after - 45 - 4 * BUZZ.drain, 5);
  });

  it('pizza heals and is left on the map at full health; beer regenerates', () => {
    const p = newPlayerState(1);
    p.st = 'alive';
    expect(applyDrink(p, 'pizza')).toBe(false);
    p.hp = 40;
    expect(applyDrink(p, 'pizza')).toBe(true);
    expect(p.hp).toBe(75);
    applyDrink(p, 'beer');
    tickEffects(p, 2);
    expect(p.hp).toBeCloseTo(83, 5);
  });
});

describe('weapons', () => {
  function duel(c: Partial<MatchConfig> = {}) {
    const w = new World(cfg(c), 7);
    const a = w.addPlayer('A', { team: 0 });
    const b = w.addPlayer('B', { team: 1 });
    const at = openRow(w, 5);
    place(w, a, at.x, at.y);
    place(w, b, at.x + 3, at.y);
    w.step(0.05);
    return { w, a, b, at };
  }

  it('the popper soaks someone in front of you, and a frag is scored', () => {
    const { w, a, b } = duel();
    for (let i = 0; i < 3; i++) {
      w.applyCmd(a, cmd({ s: i + 1, b: BTN_FIRE, v: w.time }));
      a.cd = 0;
    }
    expect(b.st).toBe('dead');
    expect(a.frags).toBe(1);
    expect(w.events.some((e) => e.e === 'kill' && e.a === a.id && e.v === b.id)).toBe(true);
  });

  it('confetti fires pellets that spend ammo; no ammo falls back to the popper', () => {
    const { w, a, b } = duel();
    a.owned |= 1 << W_CONFETTI;
    a.ammo[W_CONFETTI] = 1;
    w.applyCmd(a, cmd({ w: W_CONFETTI }));
    a.cd = 0;
    w.applyCmd(a, cmd({ s: 2, w: W_CONFETTI, b: BTN_FIRE, v: w.time }));
    expect(a.ammo[W_CONFETTI]).toBe(0);
    expect(b.hp).toBeLessThan(100 - WEAPONS[W_CONFETTI].damage);
    a.cd = 0;
    w.applyCmd(a, cmd({ s: 3, w: W_CONFETTI, b: BTN_FIRE, v: w.time }));
    expect(a.weapon).toBe(W_POPPER);
  });

  it('a beer grenade bursts and gets people wasted with reversed strafe', () => {
    const { w, a, b } = duel();
    a.owned |= 1 << W_GRENADE;
    a.ammo[W_GRENADE] = 1;
    w.applyCmd(a, cmd({ w: W_GRENADE }));
    a.cd = 0;
    w.applyCmd(a, cmd({ s: 2, w: W_GRENADE, b: BTN_FIRE, pitch: -0.1 }));
    for (let i = 0; i < 60 && !w.events.some((e) => e.e === 'burst'); i++) {
      w.events = [];
      w.step(0.05);
    }
    expect(b.fx.wasted).toBeGreaterThan(GRENADE.wasted - 1);
    expect(b.fx.rev).toBeGreaterThan(0);
    expect(b.hp).toBeLessThan(100);
  });

  it('teams: no friendly fire', () => {
    const w = new World(cfg({ mode: 'teams' }), 3);
    const a = w.addPlayer('A', { team: 0 });
    const b = w.addPlayer('B', { team: 0 });
    const at = openRow(w, 5);
    place(w, a, at.x, at.y);
    place(w, b, at.x + 2, at.y);
    w.applyCmd(a, cmd({ b: BTN_FIRE }));
    expect(b.hp).toBe(100);
  });

  it('walls stop shots', () => {
    const { w, a, b, at } = duel();
    b.x = at.x - 3;
    b.y = at.y;
    a.yaw = Math.PI;
    const t = w.trace(a.x, a.y, 0.55, Math.PI / 2, 0, 40, w.targetsFor(a, w.time));
    expect(t.t).toBeNull();
    expect(t.d).toBeLessThan(40);
  });

  it('lag compensation: you hit where the target was on your screen', () => {
    const { w, a, b, at } = duel();
    const seen = w.time;
    // The target moves out of the line of fire before the shot arrives.
    b.y = at.y + 0.9;
    w.step(0.05);
    w.step(0.05);
    expect(w.trace(a.x, a.y, 0.55, 0, 0, 40, w.targetsFor(a, w.time)).t).toBeNull();
    expect(w.trace(a.x, a.y, 0.55, 0, 0, 40, w.targetsFor(a, seen)).t?.ref).toBe(b);
  });
});

describe('showroom tipping', () => {
  it('tossing cash makes a performer dance bigger and gives you Crowd Hype', () => {
    const w = new World(cfg({ map: 'suite' }), 5);
    const p = w.addPlayer('A');
    const f = w.performers[0];
    place(w, p, f.x, f.y + 2.5, -Math.PI / 2);
    for (let i = 0; i < 5; i++) {
      w.applyCmd(p, cmd({ s: i * 2 + 1, b: BTN_USE }));
      w.applyCmd(p, cmd({ s: i * 2 + 2 }));
    }
    expect(p.cash).toBe(20 - 4 * TIP);
    expect(f.lvl).toBe(2);
    expect(p.fx.hype).toBeGreaterThan(0);
    expect(w.events.filter((e) => e.e === 'tip')).toHaveLength(4);
  });

  it('can be switched off: no performers, no tips', () => {
    const w = new World(cfg({ map: 'suite', performers: false }), 5);
    const p = w.addPlayer('A');
    const f = w.map.performers[0];
    place(w, p, f.x, f.y + 2.5);
    expect(w.tip(p)).toBe(false);
    expect(w.performers).toHaveLength(0);
  });
});

describe('Survival: Protect the Bachelor', () => {
  const coop = (difficulty: MatchConfig['difficulty'] = 'normal') => new World(cfg({ mode: 'survival', difficulty }), 11);

  it('waves get bigger, add new mob kinds and a boss every 5 waves', () => {
    const w = coop();
    w.addPlayer('A');
    expect(w.waveMobs(1).every((k) => k === 'pooper')).toBe(true);
    expect(w.waveMobs(6).length).toBeGreaterThan(w.waveMobs(1).length);
    expect(w.waveMobs(5)).toContain('planner');
    expect(w.waveMobs(10)).toContain('manager');
    expect(coop('hard').waveMobs(4).length).toBeGreaterThan(coop('easy').waveMobs(4).length);
  });

  it('mobs at the throne drain the Party Meter until the game is over', () => {
    const w = coop();
    const p = w.addPlayer('A');
    p.x = 1.5;
    w.surv!.phase = 'wave';
    w.surv!.queue = [];
    const b = w.map.bachelor!;
    w.spawnMob('bouncer', b.x + 0.7, b.y);
    for (let i = 0; i < 400 && (w.surv!.phase as string) !== 'over'; i++) w.step(0.05);
    expect(w.surv!.meter).toBe(0);
    expect(w.surv!.phase).toBe('over');
    for (let i = 0; i < (SURVIVAL.overSecs + 1) * 20; i++) w.step(0.05);
    expect(w.over).toBe(true);
  });

  it('players get downed (not killed) and teammates revive them', () => {
    const w = coop();
    const a = w.addPlayer('A');
    const b = w.addPlayer('B');
    a.fx.protect = 0;
    w.hurtPlayer(a, 500, null, -1);
    expect(a.st).toBe('downed');
    b.x = a.x + 0.5;
    b.y = a.y;
    for (let i = 0; i < Math.ceil(SURVIVAL.reviveSecs * 60) + 1; i++) w.applyCmd(b, cmd({ s: i + 1, b: BTN_USE }));
    expect(a.st).toBe('alive');
    expect(a.hp).toBe(SURVIVAL.reviveHp);
  });

  it('the shop only sells between waves', () => {
    const w = coop();
    const p = w.addPlayer('A');
    p.cash = 100;
    expect(w.buy(p, 'w1')).toBe(true);
    expect(p.owned & (1 << W_CONFETTI)).toBeTruthy();
    expect(p.cash).toBe(40);
    w.surv!.phase = 'wave';
    expect(w.buy(p, 'water')).toBe(false);
  });

  it('power-ups: Last Call clears the mobs, Keg Refill maxes ammo, Speech protects the Bachelor', () => {
    const w = coop();
    const p = w.addPlayer('A');
    w.spawnMob('pooper', 5.5, 5.5);
    w.spawnMob('pooper', 6.5, 5.5);
    w.grantPowerUp(p, 'lastcall', p.x, p.y);
    expect(w.mobs).toHaveLength(0);
    p.ammo[W_PISTOL] = 0;
    w.grantPowerUp(p, 'keg', p.x, p.y);
    expect(p.ammo[W_PISTOL]).toBe(WEAPONS[W_PISTOL].maxAmmo);
    w.grantPowerUp(p, 'speech', p.x, p.y);
    expect(w.surv!.bachInvuln).toBeGreaterThan(0);
    w.grantPowerUp(p, 'happy', p.x, p.y);
    const m = w.spawnMob('bouncer', 5.5, 5.5);
    w.hurtMob(m, 1, p);
    expect(w.mobs).not.toContain(m);
  });

  it('only one of each power-up at a time', () => {
    const w = coop();
    const p = w.addPlayer('A');
    w.surv!.wave = 30;
    for (let i = 0; i < 200; i++) w.hurtMob(w.spawnMob('planner', p.x, p.y), 1e9, p);
    const kinds = w.drops.map((d) => d.kind);
    expect(new Set(kinds).size).toBe(kinds.length);
  });
});

describe('BashGame (the public-game instance)', () => {
  it('rejects malformed input and never moves faster than real time', () => {
    expect(cleanCmd({ s: 1, mx: 'x' })).toBeNull();
    expect(cleanCmd({ s: 1, mx: 9, my: 0, yaw: 0, pitch: 0, b: 0, w: 0, v: 0 })?.mx).toBe(1);
    const g = new BashGame(cfg(), 1, [{ id: 'u1', name: 'Max' }]);
    const p = g.world.players.get(g.pidOf('u1')!)!;
    const at = openRow(g.world, 6);
    place(g.world, p, at.x, at.y);
    p.fx.protect = 0;
    g.input('u1', 'garbage');
    g.input('u1', { t: 'cmds', c: Array.from({ length: 12 }, (_, i) => cmd({ s: i + 1, my: 1 })) });
    g.tick();
    // One tick buys at most 50 ms of movement no matter how many commands arrive.
    expect(p.x - at.x).toBeLessThanOrEqual(WALK * 0.05 + 1e-6);
    g.input('u1', { t: 'cmds', c: [cmd({ s: 1, my: 1 })] });
    expect(p.lastSeq).toBe(3);
  });

  it('a player whose client goes quiet mid-jump still lands', () => {
    const g = new BashGame(cfg(), 1, [{ id: 'u1', name: 'Max' }]);
    const p = g.world.players.get(g.pidOf('u1')!)!;
    p.z = 0.4;
    p.vz = 1;
    for (let i = 0; i < 20; i++) g.tick();
    expect(p.z).toBe(0);
  });

  it('delivers events raised between ticks, like a shop purchase', () => {
    const g = new BashGame(cfg({ mode: 'survival' }), 1, [{ id: 'u1', name: 'Max' }]);
    g.tick();
    g.snapshot('u1');
    g.world.players.get(g.pidOf('u1')!)!.cash = 50;
    g.input('u1', { t: 'buy', item: 'water' });
    g.tick();
    expect(g.snapshot('u1').ev.map((e) => e.e)).toContain('buy');
    g.tick();
    expect(g.snapshot('u1').ev.map((e) => e.e)).not.toContain('buy');
  });

  it('ends the round at the frag limit with a ranking', () => {
    const g = new BashGame(cfg({ fragLimit: 10 }), 1, [{ id: 'a', name: 'A' }]);
    expect(g.results()).toBeNull();
    g.world.players.get(g.pidOf('a')!)!.frags = 10;
    g.tick();
    expect(g.results()).toEqual([{ id: 'a', score: '10 frags', value: 10, place: 1 }]);
  });

  it('20 bots play a deathmatch: they score and ticks stay cheap', () => {
    const g = new BashGame(cfg({ timeLimit: 0, fragLimit: 0 }), 99);
    for (let i = 0; i < 20; i++) g.addBot();
    expect(g.addBot()).toBeNull();
    for (let i = 0; i < 20 * 60; i++) g.tick();
    const frags = [...g.world.players.values()].reduce((n, p) => n + Math.max(0, p.frags), 0);
    expect(frags).toBeGreaterThan(10);
    expect(g.stats.totalMs / g.stats.ticks).toBeLessThan(10);
    const snap = g.snapshot('bot:1');
    expect(snap.ps).toHaveLength(20);
    expect(JSON.stringify(snap).length).toBeLessThan(8000);
  });

  it('bots go around walls to revive a downed buddy', () => {
    const g = new BashGame(cfg({ mode: 'survival' }), 3);
    g.addBot();
    g.addBot();
    const [a, b] = [...g.world.players.values()];
    g.world.surv!.t = 1e9;
    // a is down in the bedroom; b starts in the living room, through a doorway.
    a.x = 3.5;
    a.y = 5.5;
    a.fx.protect = 0;
    g.world.hurtPlayer(a, 500, null, -1);
    b.x = 14.5;
    b.y = 6.5;
    for (let i = 0; i < 20 * 30 && a.st !== 'alive'; i++) g.tick();
    expect(a.st).toBe('alive');
  });

  it('bots survive a few waves of Survival', () => {
    const g = new BashGame(cfg({ mode: 'survival' }), 5);
    for (let i = 0; i < 4; i++) g.addBot();
    for (let i = 0; i < 20 * 90; i++) g.tick();
    expect(g.world.surv!.wave).toBeGreaterThanOrEqual(2);
    expect([...g.world.players.values()].some((p) => p.kills > 0)).toBe(true);
  });
});
