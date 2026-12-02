// Bachelor Bash server load test.
//
// Runs the real game simulation in real time (20 ticks a second) with N client bots. Each bot plays like
// a person (the bot AI produces its input commands on the "client" side) and sends them as JSON, and the
// "server" side does exactly what a public lobby does every tick: parse and apply everyone's input, step
// the simulation, then build and serialise a snapshot for every player.
//
//   node scripts/bash-loadtest.mjs [--players 20] [--seconds 60] [--mode ffa.suite.0.0]
//
// Prints the server's tick timings, its share of one CPU core, memory and bandwidth.
import os from 'node:os';
import { BashGame, botCmds, newBrain, parseModeId, TICK_HZ } from '../packages/shared/src/bash/index.ts';

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const players = Number(arg('players', 20));
const seconds = Number(arg('seconds', 60));
const mode = arg('mode', 'ffa.suite.0.0');

const cfg = parseModeId(mode);
const ids = Array.from({ length: players }, (_, i) => `client-${i + 1}`);
let game;
let brains;
let rounds = 0;
/** A fresh round, like the lobby starts after each one ends. */
function newRound() {
  game = new BashGame(cfg, 12345 + rounds++, ids.map((id, i) => ({ id, name: `Load Bot ${i + 1}` })));
  brains = new Map(ids.map((id) => [id, newBrain(game.world.rand, 0.6)]));
}
newRound();

const tickMs = [];
let bytes = 0;
let snaps = 0;
let ticks = 0;
const total = seconds * TICK_HZ;
const cpu0 = process.cpuUsage();
const t0 = performance.now();
let peakRss = 0;
let peakHeap = 0;
let maxMobs = 0;

await new Promise((resolve) => {
  // Catch-up scheduling (timers on Windows fire late), like the lobby's tick loop should.
  let next = performance.now();
  const timer = setInterval(() => {
    if (performance.now() < next) return;
    next += 1000 / TICK_HZ;
    // Client side (not timed): each bot decides what to do and sends its commands.
    const inbox = [];
    for (const id of ids) {
      const p = game.world.players.get(game.pidOf(id));
      if (p) inbox.push([id, JSON.stringify({ t: 'cmds', c: botCmds(game.world, p, brains.get(id), 3) })]);
    }
    // Server side (timed).
    const s = performance.now();
    for (const [id, raw] of inbox) game.input(id, JSON.parse(raw));
    game.tick();
    for (const id of ids) {
      bytes += JSON.stringify({ t: 'pg-snap', game: 'bash', room: 'public', tick: game.world.tick, snap: game.snapshot(id) }).length;
      snaps++;
    }
    tickMs.push(performance.now() - s);
    maxMobs = Math.max(maxMobs, game.world.mobs.length);
    if (game.results()) newRound();
    const m = process.memoryUsage();
    peakRss = Math.max(peakRss, m.rss);
    peakHeap = Math.max(peakHeap, m.heapUsed);
    if (++ticks >= total) {
      clearInterval(timer);
      resolve();
    }
  }, 5);
});

const elapsed = (performance.now() - t0) / 1000;
const cpu = process.cpuUsage(cpu0);
const sorted = [...tickMs].sort((a, b) => a - b);
const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
const sum = tickMs.reduce((a, b) => a + b, 0);
const frags = [...game.world.players.values()].reduce((n, p) => n + Math.max(0, p.frags), 0);
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;
console.log(`Bachelor Bash load test: ${players} client bots, ${mode}, ${seconds}s at ${TICK_HZ} Hz`);
console.log(`Machine: ${os.cpus()[0]?.model ?? '?'} (${os.cpus().length} logical cores), Node ${process.version}`);
console.log(`Ticks: ${ticks} in ${elapsed.toFixed(1)}s (${(ticks / elapsed).toFixed(1)}/s)`);
console.log(`Server tick work (input + simulate + ${players} snapshots): avg ${(sum / ticks).toFixed(3)} ms, p50 ${pct(0.5).toFixed(3)}, p95 ${pct(0.95).toFixed(3)}, p99 ${pct(0.99).toFixed(3)}, max ${sorted[sorted.length - 1].toFixed(3)} ms (budget ${(1000 / TICK_HZ).toFixed(0)} ms)`);
console.log(`Server share of one core: ${((sum / 1000 / elapsed) * 100).toFixed(2)}%  (whole process incl. bot AI: ${(((cpu.user + cpu.system) / 1e6 / elapsed) * 100).toFixed(1)}%)`);
console.log(`Memory: peak RSS ${mb(peakRss)}, peak heap ${mb(peakHeap)}`);
console.log(`Snapshots: avg ${(bytes / snaps / 1024).toFixed(2)} KB, ${((bytes / snaps) * TICK_HZ / 1024).toFixed(1)} KB/s per player, ${((bytes / elapsed) / 1024).toFixed(0)} KB/s total out (before WebSocket compression)`);
console.log(`Gameplay: ${rounds} round(s), ${frags} frags in the last${cfg.mode === 'survival' ? `, wave ${game.world.surv.wave}, up to ${maxMobs} mobs at once` : ''}`);
