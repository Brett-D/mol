// Bachelor Bash: a bachelor-party first-person shooter for MOL. Original game, art and sound.
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import {
  BTN_FIRE,
  buzzTier,
  type BuzzTier,
  DEFAULT_CONFIG,
  type Difficulty,
  DRINKS,
  EYE,
  fireCooldown,
  FRAG_LIMITS,
  type FxKey,
  type MapId,
  MAPS,
  type MatchConfig,
  type Mode,
  modeId,
  MODES,
  parseModeId,
  PITCH_MAX,
  POWERUPS,
  type PowerUp,
  type RosterEntry,
  SHOP,
  type ShopItem,
  type Snapshot,
  type SurvivalInfo,
  TEAM_NAMES,
  TIME_LIMITS,
  TIP_RANGE,
  W_CASH,
  W_POPPER,
  WEAPON_COUNT,
  WEAPONS,
} from '@mol/shared/bash';
import { get, put } from '../../../lib/api.ts';
import { me as meSignal } from '../../../state/store.ts';
import { closeWin } from '../../../state/windows.ts';
import { pgSummary, usePublicGame } from '../../../state/publicGames.ts';
import { useMatch } from '../multi.tsx';
import { PublicLeaderboard } from '../leaderboard.tsx';
import { isPhone, ownsKeys, WinCtx } from '../../components/common.tsx';
import { Displaced } from '../displaced.tsx';
import { buildArt, FACE_URL, loadFace } from './art.ts';
import { closeAudio, setSound, unlockAudio } from './audio.ts';
import { BashClient, type Link, type LinkPhase, LocalServer } from './client.ts';
import type { ClientMsg } from '@mol/shared/bash';
import { enableGyro, Input } from './input.ts';
import { Renderer } from './render.ts';
import { type Banner, type FeedItem, Scene } from './scene.ts';
import { buildFrame } from './ents.ts';
import { billboards } from './classic.ts';
import { Renderer3D, webgl2Available } from './three/render3d.ts';
import './bash.css';

// ---------------------------------------------------------------- settings

interface Settings {
  reduceMotion: boolean;
  sensitivity: number;
  gyro: boolean;
  sound: boolean;
  quality: 'low' | 'medium' | 'high';
  /** Real 3D (WebGL) or the Classic 2.5D raycaster. */
  renderer: '3d' | 'classic';
  /** Dithered, scanlined CRT look (3D). */
  crt: boolean;
}
const SETTINGS_KEY = 'mol.bash.settings';
const BEST_KEY = 'mol.bash.best';
const QUALITY_H = { low: 140, medium: 180, high: 240 };

function loadSettings(): Settings {
  const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const base: Settings = { reduceMotion: reduce, sensitivity: 1, gyro: false, sound: true, quality: isTouch() ? 'low' : 'medium', renderer: webgl2Available() ? '3d' : 'classic', crt: false };
  try {
    return { ...base, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<Settings>) };
  } catch {
    return base;
  }
}
function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* private mode */
  }
}
const isTouch = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

function localBest(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(BEST_KEY) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
}

// ---------------------------------------------------------------- the window

interface Session {
  cfg: MatchConfig;
  bots: number;
  skill: number;
  /** Builds the link to the game (the offline loopback, or the public lobby once it's available). */
  connect: (onSnap: (s: Snapshot) => void, onPhase: (p: LinkPhase) => void) => Link;
  label: string;
}

export default function Bash() {
  const win = useContext(WinCtx);
  const [settings, setSettingsState] = useState<Settings>(loadSettings);
  const [session, setSession] = useState<Session | null>(null);
  const chat = win?.props.convId && win.props.session ? { convId: win.props.convId as string, session: win.props.session as string } : null;
  const [lobby, setLobby] = useState<{ room: string; mode: string } | null>(null);
  const setSettings = (s: Settings) => {
    setSettingsState(s);
    saveSettings(s);
    setSound(s.sound);
  };
  useEffect(() => {
    buildArt();
    void loadFace();
    setSound(settings.sound);
    return () => closeAudio();
  }, []);
  const close = () => win && closeWin(win.id);
  const playing = !!session || !!lobby || !!chat;
  return (
    <div class={`bash-root ${isPhone() ? 'bash-phone' : ''} ${playing ? 'bash-playing' : ''}`}>
      {chat ? (
        <ChatMatch chat={chat} settings={settings} setSettings={setSettings} onExit={close} />
      ) : lobby ? (
        <PublicPlay room={lobby.room} mode={lobby.mode} settings={settings} setSettings={setSettings} onExit={() => setLobby(null)} />
      ) : session ? (
        <Game session={session} settings={settings} setSettings={setSettings} onExit={() => setSession(null)} />
      ) : (
        <Menu settings={settings} setSettings={setSettings} onStart={setSession} onPublic={(mode) => setLobby({ room: 'public', mode })} onClose={close} />
      )}
    </div>
  );
}

/** A match started from a chat's Games button: its own server room, named after the invite. */
function ChatMatch({ chat, settings, setSettings, onExit }: { chat: { convId: string; session: string }; settings: Settings; setSettings: (s: Settings) => void; onExit: () => void }) {
  const match = useMatch(chat.convId, chat.session);
  return <PublicPlay room={chat.session} mode={match?.mode ?? modeId(DEFAULT_CONFIG)} settings={settings} setSettings={setSettings} onExit={onExit} chat />;
}

/** Bridges the public-games framework (usePublicGame) to the game's Link. */
class PublicLink implements Link {
  input: ((msg: unknown) => void) | null = null;
  private onSnap: ((s: Snapshot) => void) | null = null;
  private onPhase: ((p: LinkPhase) => void) | null = null;
  attach(onSnap: (s: Snapshot) => void, onPhase: (p: LinkPhase) => void): this {
    this.onSnap = onSnap;
    this.onPhase = onPhase;
    return this;
  }
  snap(s: Snapshot): void {
    this.onSnap?.(s);
  }
  phase(p: LinkPhase): void {
    this.onPhase?.(p);
  }
  send(msg: ClientMsg): void {
    this.input?.(msg);
  }
  close(): void {
    this.onSnap = this.onPhase = null;
  }
}

function PublicPlay({ room, mode, settings, setSettings, onExit, chat }: { room: string; mode: string; settings: Settings; setSettings: (s: Settings) => void; onExit: () => void; chat?: boolean }) {
  const link = useRef(new PublicLink()).current;
  const pg = usePublicGame('bash', room, { mode, onSnap: (_tick, snap) => link.snap(snap as Snapshot) });
  link.input = pg.input;
  const lobby = pg.lobby;
  const myId = meSignal.value?.id ?? '';
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(t);
  }, []);
  const names = new Map((lobby?.members ?? []).map((m) => [m.id, m.name]));
  useEffect(() => {
    if (lobby?.phase === 'results')
      link.phase({ phase: 'results', until: Date.now() + 8000, rows: (lobby.results ?? []).map((r) => ({ id: names.get(r.id) ?? 'Someone', score: r.score })), winner: '' });
  }, [lobby?.phase, lobby?.round]);
  const label = chat ? 'Chat match (runs on the MOL server)' : 'Public game lobby';
  if (pg.displaced || pg.error) return <Displaced pg={pg} name="Bachelor Bash" />;
  if (!lobby) return <div class="bash-menu bash-lobby">Joining the {chat ? 'match' : 'public game lobby'}...</div>;
  const cfg = parseModeId(lobby.mode);
  const inRound = lobby.playing.includes(myId);
  if ((lobby.phase === 'playing' || lobby.phase === 'results') && inRound)
    return (
      <Game
        key={lobby.round}
        session={{ cfg, bots: 0, skill: 0, label, connect: (onSnap, onPhase) => link.attach(onSnap, onPhase) }}
        settings={settings}
        setSettings={setSettings}
        onExit={onExit}
      />
    );
  const left = lobby.countdownEndsAt ? Math.max(0, Math.ceil((lobby.countdownEndsAt - Date.now()) / 1000)) : 0;
  return (
    <div class="bash-menu bash-lobby" data-testid="bash-lobby">
      <div class="bash-title">
        <img src={FACE_URL} alt="" class="bash-title-face" />
        <div>
          <h1>Bachelor Bash</h1>
          <div class="bash-tag">{label}</div>
        </div>
      </div>
      <p class="muted">Public games run on the MOL server, so this lobby and the game are visible to it (they aren't end-to-end encrypted).</p>
      <p>
        <b>{MODES[cfg.mode]}</b> · {MAPS[cfg.map]}
        {cfg.mode === 'survival' ? ` · ${cfg.difficulty}` : ` · ${cfg.timeLimit ? `${cfg.timeLimit} min` : 'no time limit'} · ${cfg.fragLimit ? `${cfg.fragLimit} frags` : 'no frag limit'}`}
      </p>
      <h3 class="bash-status">
        {lobby.phase === 'countdown'
          ? `Starting in ${left}...`
          : lobby.phase === 'playing'
            ? "A round is on. You're in the next one."
            : lobby.phase === 'results'
              ? 'Round over. Next one in a moment...'
              : 'Waiting for players...'}
      </h3>
      <ul class="bash-members">
        {lobby.members.map((m) => (
          <li key={m.id} class={m.id === myId ? 'me' : ''}>
            {m.name}
            {lobby.playing.includes(m.id) ? ' 🎮' : ''}
          </li>
        ))}
      </ul>
      {!chat && <PublicLeaderboard game="bash" mode={lobby.mode} refresh={lobby.round} limit={8} />}
      <div class="row" style={{ justifyContent: 'flex-end' }}>
        <button class="btn" onClick={onExit}>
          Leave
        </button>
      </div>
    </div>
  );
}
// ---------------------------------------------------------------- menu

function Menu({ settings, setSettings, onStart, onPublic, onClose }: { settings: Settings; setSettings: (s: Settings) => void; onStart: (s: Session) => void; onPublic: (mode: string) => void; onClose: () => void }) {
  const [tab, setTab] = useState<'play' | 'how' | 'board' | 'settings'>('play');
  const [cfg, setCfg] = useState<MatchConfig>({ ...DEFAULT_CONFIG });
  const [bots, setBots] = useState(7);
  const [skill, setSkill] = useState(0.5);
  const [serverPerformers, setServerPerformers] = useState<boolean | null>(null);
  const [board, setBoard] = useState<Record<string, Record<string, { wave: number; names: string[]; at: number }>> | null>(null);
  const signedIn = !!meSignal.value;
  const admin = !!meSignal.value?.isAdmin;
  const publicCount = pgSummary.value.find((g) => g.game === 'bash')?.members ?? 0;
  useEffect(() => {
    if (!signedIn) return;
    void get<{ performers: boolean }>('/api/bash/settings')
      .then((r) => {
        setServerPerformers(r.performers);
        if (!r.performers) setCfg((c) => ({ ...c, performers: false }));
      })
      .catch(() => undefined);
  }, [signedIn]);
  useEffect(() => {
    if (tab !== 'board' || !signedIn) return;
    void get<{ board: typeof board }>('/api/bash/leaderboard')
      .then((r) => setBoard(r.board))
      .catch(() => setBoard({}));
  }, [tab, signedIn]);

  const set = <K extends keyof MatchConfig>(k: K, v: MatchConfig[K]) => setCfg((c) => ({ ...c, [k]: v }));
  const startPractice = () => {
    unlockAudio();
    const name = meSignal.value?.displayName ?? 'You';
    const c = { ...cfg };
    onStart({
      cfg: c,
      bots,
      skill,
      label: 'Practice with bots (offline)',
      connect: (onSnap, onPhase) => {
        const s = new LocalServer(c, bots, name, onSnap, onPhase, skill);
        s.start();
        return s;
      },
    });
  };
  const survival = cfg.mode === 'survival';
  return (
    <div class="bash-menu">
      <div class="bash-title">
        <img src={FACE_URL} alt="" class="bash-title-face" />
        <div>
          <h1>Bachelor Bash</h1>
          <div class="bash-tag">The last night of freedom. Bring a towel.</div>
        </div>
      </div>
      <div class="bash-tabs" role="tablist">
        {(
          [
            ['play', 'Play'],
            ['how', 'How to play'],
            ['board', 'Leaderboard'],
            ['settings', 'Settings'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} class={tab === id ? 'on' : ''} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'play' && (
        <div class="bash-play">
          <fieldset>
            <legend>Public game lobby</legend>
            <p class="muted">
              Play live with everyone online (up to 20 players). Public games run on the MOL server, so the lobby and the game are visible to it (they
              aren't end-to-end encrypted). {publicCount ? `${publicCount} playing now.` : 'Nobody is playing yet.'}
            </p>
            <p class="muted">The settings below apply if you start the lobby; otherwise you join whatever's on.</p>
            <button
              class="btn bash-go"
              disabled={!signedIn}
              onClick={() => {
                unlockAudio();
                onPublic(modeId(cfg));
              }}
            >
              {signedIn ? 'Join public game' : 'Sign on to play online'}
            </button>
          </fieldset>
          <fieldset>
            <legend>Practice with bots (offline)</legend>
            <label>
              Mode{' '}
              <select value={cfg.mode} onChange={(e) => set('mode', (e.target as HTMLSelectElement).value as Mode)}>
                {(Object.keys(MODES) as Mode[]).map((m) => (
                  <option key={m} value={m}>
                    {MODES[m]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Map{' '}
              <select value={cfg.map} onChange={(e) => set('map', (e.target as HTMLSelectElement).value as MapId)}>
                {(Object.keys(MAPS) as MapId[]).map((m) => (
                  <option key={m} value={m}>
                    {MAPS[m]}
                  </option>
                ))}
              </select>
            </label>
            {survival ? (
              <label>
                Difficulty{' '}
                <select value={cfg.difficulty} onChange={(e) => set('difficulty', (e.target as HTMLSelectElement).value as Difficulty)}>
                  <option value="easy">Easy</option>
                  <option value="normal">Normal</option>
                  <option value="hard">Hard</option>
                </select>
              </label>
            ) : (
              <>
                <label>
                  Time limit{' '}
                  <select value={cfg.timeLimit} onChange={(e) => set('timeLimit', Number((e.target as HTMLSelectElement).value))}>
                    {TIME_LIMITS.map((t) => (
                      <option key={t} value={t}>
                        {t ? `${t} min` : 'None'}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Frag limit{' '}
                  <select value={cfg.fragLimit} onChange={(e) => set('fragLimit', Number((e.target as HTMLSelectElement).value))}>
                    {FRAG_LIMITS.map((t) => (
                      <option key={t} value={t}>
                        {t || 'None'}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <label>
              {survival ? 'Bot buddies' : 'Bots'}{' '}
              <input type="number" min={0} max={19} value={bots} onInput={(e) => setBots(Math.max(0, Math.min(19, Number((e.target as HTMLInputElement).value) || 0)))} />
            </label>
            <label>
              Bot skill{' '}
              <select value={skill} onChange={(e) => setSkill(Number((e.target as HTMLSelectElement).value))}>
                <option value={0.2}>Tipsy</option>
                <option value={0.5}>Regular</option>
                <option value={0.9}>Designated driver</option>
              </select>
            </label>
            {cfg.map === 'suite' && (
              <label class="check">
                <input type="checkbox" checked={cfg.performers} disabled={serverPerformers === false} onChange={(e) => set('performers', (e.target as HTMLInputElement).checked)} /> Showroom
                performers{serverPerformers === false ? ' (turned off by the admin)' : ''}
              </label>
            )}
            {!survival && (
              <label class="check">
                <input type="checkbox" checked={cfg.powerups} onChange={(e) => set('powerups', (e.target as HTMLInputElement).checked)} /> Rare power-ups
              </label>
            )}
            <button class="btn bash-go" onClick={startPractice}>
              Start practice
            </button>
          </fieldset>
          {admin && serverPerformers !== null && (
            <fieldset>
              <legend>Admin</legend>
              <label class="check">
                <input
                  type="checkbox"
                  checked={serverPerformers}
                  onChange={(e) => {
                    const v = (e.target as HTMLInputElement).checked;
                    void put('/api/bash/settings', { performers: v }).then(() => setServerPerformers(v));
                  }}
                />{' '}
                Showroom performers on this server (turn off for mixed audiences)
              </label>
            </fieldset>
          )}
          <div class="row" style={{ justifyContent: 'flex-end' }}>
            <button class="btn" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      )}
      {tab === 'how' && <HowTo />}
      {tab === 'board' && <Board board={board} signedIn={signedIn} />}
      {tab === 'settings' && <SettingsForm settings={settings} setSettings={setSettings} />}
    </div>
  );
}

function HowTo() {
  return (
    <div class="bash-how scroll">
      <h3>Controls</h3>
      <p>
        <b>PC:</b> click the game to aim with the mouse. WASD to move, Space to jump, Shift to dash (Tequila), E to tip a performer or revive a buddy,
        1–6 or the mouse wheel for weapons, Tab for scores, B for the shop (Survival), Esc for the menu.
      </p>
      <p>
        <b>Phone:</b> turn it sideways. Left thumb moves, right thumb aims (drag, or hold to the side to keep turning). Buttons for fire, jump, tip, weapons
        and dash. Gyro aim is in Settings.
      </p>
      <h3>Weapons</h3>
      <ul>
        {WEAPONS.map((w, i) => (
          <li key={w.name}>
            <b>
              {i + 1}. {w.name}
            </b>
            {i === 0 && ': pops a cork at anyone, endless supply.'}
            {i === 1 && ': a blast of confetti, deadly up close.'}
            {i === 2 && ': throw a can; whoever it splashes gets WASTED (wobbly screen, drifting aim, stumbling, strafe briefly reversed).'}
            {i === 3 && ': quick squirts.'}
            {i === 4 && ': a short-range hose.'}
            {i === 5 && ': tip the showroom performers. They dance for you and you get Crowd Hype (+5% speed).'}
          </li>
        ))}
      </ul>
      <h3>Drinks and the buzz meter</h3>
      <ul>
        {(Object.keys(DRINKS) as (keyof typeof DRINKS)[]).map((d) => (
          <li key={d}>
            <b>{DRINKS[d].name}:</b> {DRINKS[d].blurb}.
          </li>
        ))}
      </ul>
      <p>
        Every drink adds buzz. A moderate buzz (Tipsy) gives +8% speed and +10% damage. Max it out and you're WASTED. Buzz wears off over time; Water sobers
        you up.
      </p>
      <h3>Modes</h3>
      <p>
        <b>Free-for-all</b> and <b>Teams</b> (Groom's Crew vs Best Man's Crew): soak people to score. <b>Survival: Protect the Bachelor</b>: everyone
        defends the Bachelor on his throne from waves of party poopers, noisy neighbours, paparazzi, bouncers and bosses. If his Party Meter runs out, he
        gets dragged home early. Earn party cash, shop between waves, revive downed buddies, and grab power-ups.
      </p>
      <h3>Power-ups</h3>
      <ul>
        {(Object.keys(POWERUPS) as PowerUp[]).map((k) => (
          <li key={k}>
            <b>{POWERUPS[k].name}:</b> {POWERUPS[k].blurb}.
          </li>
        ))}
      </ul>
      <p class="muted">Nobody gets hurt at this party: people get soaked or confetti'd and respawn.</p>
    </div>
  );
}

function Board({ board, signedIn }: { board: Record<string, Record<string, { wave: number; names: string[] }>> | null; signedIn: boolean }) {
  const best = localBest();
  return (
    <div class="bash-how scroll">
      <h3>Survival: best wave</h3>
      {!signedIn && <p class="muted">Sign on to see this server's leaderboard.</p>}
      {signedIn && !board && <p>Loading...</p>}
      {board &&
        (Object.keys(MAPS) as MapId[]).map((m) => {
          const rows = Object.entries(board[m] ?? {}).sort((a, b) => Number(a[0]) - Number(b[0]));
          return (
            <div key={m}>
              <b>{MAPS[m]}</b>
              {rows.length ? (
                <table class="bash-table">
                  <thead>
                    <tr>
                      <th>Players</th>
                      <th>Wave</th>
                      <th>Crew</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(([n, r]) => (
                      <tr key={n}>
                        <td>{n}</td>
                        <td>{r.wave}</td>
                        <td>{r.names.join(', ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p class="muted">No runs yet.</p>
              )}
            </div>
          );
        })}
      <h3>Your offline bests</h3>
      <ul>
        {(Object.keys(MAPS) as MapId[]).map((m) => (
          <li key={m}>
            {MAPS[m]}: wave {best[m] ?? 0}
          </li>
        ))}
      </ul>
    </div>
  );
}

function SettingsForm({ settings, setSettings }: { settings: Settings; setSettings: (s: Settings) => void }) {
  const s = settings;
  return (
    <div class="bash-settings">
      <label class="check">
        <input type="checkbox" checked={s.reduceMotion} onChange={(e) => setSettings({ ...s, reduceMotion: (e.target as HTMLInputElement).checked })} /> Reduce
        motion (no wobble or blur when wasted: a vignette and slower turning instead)
      </label>
      <label class="check">
        <input type="checkbox" checked={s.sound} onChange={(e) => setSettings({ ...s, sound: (e.target as HTMLInputElement).checked })} /> Sound and voices
      </label>
      <label class="check">
        <input
          type="checkbox"
          checked={s.gyro}
          onChange={(e) => {
            const on = (e.target as HTMLInputElement).checked;
            if (!on) return setSettings({ ...s, gyro: false });
            void enableGyro().then((ok) => setSettings({ ...s, gyro: ok }));
          }}
        />{' '}
        Gyro aim (phones: tilt to aim)
      </label>
      <label>
        Look sensitivity{' '}
        <input type="range" min={0.3} max={2.5} step={0.1} value={s.sensitivity} onInput={(e) => setSettings({ ...s, sensitivity: Number((e.target as HTMLInputElement).value) })} />{' '}
        {s.sensitivity.toFixed(1)}
      </label>
      <label>
        Graphics{' '}
        <select value={s.renderer} onChange={(e) => setSettings({ ...s, renderer: (e.target as HTMLSelectElement).value as Settings['renderer'] })}>
          <option value="3d" disabled={!webgl2Available()}>
            3D
          </option>
          <option value="classic">Classic 2.5D</option>
        </select>
      </label>
      <label>
        Quality{' '}
        <select value={s.quality} onChange={(e) => setSettings({ ...s, quality: (e.target as HTMLSelectElement).value as Settings['quality'] })}>
          <option value="low">Low (fastest, chunky pixels)</option>
          <option value="medium">Medium</option>
          <option value="high">High (sharp)</option>
        </select>
      </label>
      <label class="check">
        <input type="checkbox" checked={s.crt} onChange={(e) => setSettings({ ...s, crt: (e.target as HTMLInputElement).checked })} /> CRT look (dither and scanlines)
      </label>
    </div>
  );
}

// ---------------------------------------------------------------- the game

interface Hud {
  hp: number;
  st: string;
  respawn: number;
  weapon: number;
  ammo: number[];
  owned: number;
  buzz: number;
  tier: BuzzTier;
  fx: Record<FxKey, number>;
  cash: number;
  revive: number;
  clock: number;
  over: boolean;
  teams: [number, number];
  myTeam: number;
  frags: number;
  rank: number;
  players: number;
  sv?: SurvivalInfo;
  feed: FeedItem[];
  banners: Banner[];
  target: string;
  hitMarker: number;
  damage: number;
  splash: number;
  nearStage: boolean;
  nearDowned: boolean;
  connected: boolean;
}

const fmtClock = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;

const FX_LABEL: Partial<Record<FxKey, [string, string]>> = {
  regen: ['🍺', 'Beer regen'],
  bomb: ['⚡', 'Bomb Shot'],
  crash: ['😵', 'Crash'],
  armor: ['🥃', 'Liquid courage'],
  tequila: ['🍋', 'Tequila jump + dash'],
  hype: ['🎉', 'Crowd Hype'],
  happy: ['🕐', 'Happy Hour'],
  double: ['💵', 'Double Cash'],
  dance: ['🪩', 'Dancing!'],
  protect: ['✨', 'Spawn shield'],
};

function Game({ session, settings, setSettings, onExit }: { session: Session; settings: Settings; setSettings: (s: Settings) => void; onExit: () => void }) {
  const win = useContext(WinCtx);
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const canvas3dRef = useRef<HTMLCanvasElement>(null);
  const [use3d, setUse3d] = useState(false);
  const [hud, setHud] = useState<Hud | null>(null);
  const [phase, setPhase] = useState<LinkPhase>({ phase: 'playing' });
  const [overlay, setOverlay] = useState<'none' | 'scores' | 'shop' | 'pause' | 'wheel'>('none');
  const [locked, setLocked] = useState(false);
  const [portrait, setPortrait] = useState(false);
  const [dismissRotate, setDismissRotate] = useState(false);
  const touch = isTouch();
  const refs = useRef<{ client: BashClient | null; input: Input | null; scene: Scene | null; weapon: number; settings: Settings; overlay: string }>({
    client: null,
    input: null,
    scene: null,
    weapon: W_POPPER,
    settings,
    overlay: 'none',
  });
  refs.current.settings = settings;
  refs.current.overlay = overlay;
  const setSettingsRef = useRef(setSettings);
  setSettingsRef.current = setSettings;
  // Menus need the mouse back.
  useEffect(() => {
    if ((overlay === 'pause' || overlay === 'shop') && document.pointerLockElement) document.exitPointerLock?.();
  }, [overlay]);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const canvas3d = canvas3dRef.current!;
    const wrap = wrapRef.current!;
    buildArt();
    const renderer = new Renderer();
    let r3d: Renderer3D | null = null;
    let r3dFailed = !webgl2Available();
    let shown3d = false;
    // Watch the frame rate for the first seconds of 3D and step down if the device can't keep up.
    let perf = { frames: 0, since: 0 };
    const input = new Input(wrap);
    if (win) input.owns = () => ownsKeys(win.id);
    input.menuOpen = () => refs.current.overlay === 'pause' || refs.current.overlay === 'shop';
    let client: BashClient | null = null;
    const link = session.connect(
      (s) => client?.onSnap(s),
      (p) => setPhase(p),
    );
    client = new BashClient(session.cfg, link);
    const scene = new Scene(client);
    client.onEvent = (e, s) => {
      scene.event(e, s);
      if (e.e === 'over' && session.cfg.mode === 'survival') {
        const best = localBest();
        if ((best[session.cfg.map] ?? 0) < e.wave) {
          best[session.cfg.map] = e.wave;
          try {
            localStorage.setItem(BEST_KEY, JSON.stringify(best));
          } catch {
            /* private mode */
          }
        }
      }
    };
    refs.current.client = client;
    refs.current.input = input;
    refs.current.scene = scene;
    // For the browser tests and curious players: read-only peeks at the running game.
    const debug = { client, scene, link, fps: 0, frames: 0 };
    (window as unknown as { __bash?: typeof debug }).__bash = debug;
    input.onKey = (k, down) => {
      if (!down) {
        if (k === 'Tab' && refs.current.overlay === 'scores') setOverlay('none');
        return;
      }
      if (k === 'Tab') setOverlay('scores');
      if (k === 'KeyB' && session.cfg.mode === 'survival') setOverlay((o) => (o === 'shop' ? 'none' : 'shop'));
      if (k === 'Escape') setOverlay((o) => (o === 'none' ? 'pause' : 'none'));
    };
    const onLock = () => {
      const l = document.pointerLockElement === wrap;
      setLocked(l);
      if (!l && !touch && refs.current.overlay === 'none') setOverlay('pause');
    };
    document.addEventListener('pointerlockchange', onLock);
    const onResize = () => setPortrait(touch && window.innerHeight > window.innerWidth);
    onResize();
    window.addEventListener('resize', onResize);

    const ctx = canvas.getContext('2d', { alpha: false })!;
    let raf = 0;
    let last = performance.now();
    let lastHud = 0;
    let localCd = 0;
    let bob = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - last) / 1000);
      debug.frames++;
      debug.fps = debug.fps * 0.95 + (1 / Math.max(0.001, (now - last) / 1000)) * 0.05;
      last = now;
      const time = now / 1000;
      const st = refs.current.settings;
      input.sensitivity = st.sensitivity;
      input.gyro = st.gyro;
      const c = client!;
      const me = c.me;
      const wasted = !!me && me.fx.wasted > 0;
      const paused = refs.current.overlay === 'pause' || refs.current.overlay === 'shop';
      const inp = input.read(dt, wasted && st.reduceMotion ? 0.5 : 1);
      if (paused) {
        inp.mx = inp.my = 0;
        inp.buttons = 0;
        inp.dYaw = inp.dPitch = 0;
      }
      // Weapon choice (local, validated against what you own).
      if (me) {
        const has = (w: number) => (me.owned & (1 << w)) !== 0 && (WEAPONS[w].maxAmmo < 0 || me.ammo[w] > 0);
        if (inp.weapon !== null) {
          if (inp.weapon >= 0) {
            if (has(inp.weapon)) refs.current.weapon = inp.weapon;
          } else {
            const dir = inp.weapon === -1 ? 1 : -1;
            for (let i = 1; i <= WEAPON_COUNT; i++) {
              const w = (refs.current.weapon + dir * i + WEAPON_COUNT) % WEAPON_COUNT;
              if (has(w)) {
                refs.current.weapon = w;
                break;
              }
            }
          }
        }
        if (!has(refs.current.weapon)) refs.current.weapon = W_POPPER;
      }
      const weapon = refs.current.weapon;
      c.yaw += inp.dYaw;
      c.pitch = Math.max(-PITCH_MAX, Math.min(PITCH_MAX, c.pitch + inp.dPitch));
      if (wasted) {
        // Drifting aim.
        c.yaw += Math.sin(time * 1.3) * (st.reduceMotion ? 0.15 : 0.35) * dt;
        c.pitch = Math.max(-PITCH_MAX, Math.min(PITCH_MAX, c.pitch + Math.sin(time * 0.9) * 0.12 * dt));
      }
      localCd = Math.max(0, localCd - dt);
      if (me && me.st === 'alive' && inp.buttons & BTN_FIRE && localCd <= 0 && me.fx.dance <= 0 && weapon !== W_CASH && (WEAPONS[weapon].maxAmmo < 0 || me.ammo[weapon] > 0)) {
        scene.localFire(weapon);
        localCd = fireCooldown(me, weapon);
      }
      c.step(dt, inp.mx, inp.my, inp.buttons, weapon);
      scene.update(dt);
      renderer.time = time;

      // Camera.
      const moving = Math.hypot(inp.mx, inp.my) > 0.1 && me?.st === 'alive';
      if (moving) bob += dt * 7;
      const sway = wasted && !st.reduceMotion;
      const down = me?.st === 'downed' || me?.st === 'dead';
      const camX = (me?.x ?? c.map.w / 2) + c.errX;
      const camY = (me?.y ?? c.map.h / 2) + c.errY;
      const camYaw = c.yaw + (sway ? Math.sin(time * 1.7) * 0.05 : 0);
      const frame = buildFrame(c, scene, { x: camX, y: camY, yaw: camYaw }, time);
      scene.targetName = frame.target;
      const view = me && me.st === 'alive' ? { w: weapon, firing: localCd > fireCooldown(me, weapon) * 0.6, bob, kick: scene.kick } : null;
      const want3d = st.renderer === '3d' && !r3dFailed;
      if (want3d && (!r3d || r3d.quality !== st.quality)) {
        r3d?.dispose();
        try {
          r3d = new Renderer3D(canvas3d, c.map, st.quality, st.crt);
          perf = { frames: 0, since: now };
        } catch {
          r3d = null;
          r3dFailed = true;
        }
      }
      if (want3d && r3d) {
        r3d.setCrt(st.crt);
        r3d.render(
          { x: camX, y: camY, eye: (me?.z ?? 0) + (down ? 0.22 : EYE) + (moving && !st.reduceMotion ? Math.abs(Math.sin(bob)) * 0.012 : 0), yaw: camYaw, pitch: c.pitch + (sway ? Math.sin(time * 2.3) * 0.04 : 0), roll: sway ? Math.sin(time * 1.3) * 0.08 : 0 },
          frame.ents,
          scene.parts,
          scene.pops,
          view,
          time,
          dt,
          canvas3d.clientWidth || 640,
          canvas3d.clientHeight || 360,
        );
        canvas3d.style.filter = sway ? `blur(${(0.5 + Math.sin(time * 2) * 0.4).toFixed(2)}px)` : '';
        // Too slow? Drop to Low, then to Classic 2.5D.
        perf.frames++;
        if (now - perf.since > 5000) {
          const fps = (perf.frames * 1000) / (now - perf.since);
          perf = { frames: 0, since: now };
          if (fps < 24 && document.visibilityState === 'visible') {
            if (st.quality !== 'low') {
              setSettingsRef.current({ ...st, quality: 'low' });
              scene.banner('Switched to Low quality', 'for a smoother game (change it in the menu)', 'info', 3000);
            } else {
              setSettingsRef.current({ ...st, renderer: 'classic' });
              scene.banner('Switched to Classic 2.5D', 'This device runs the 3D look slowly', 'info', 3000);
            }
          }
        }
      } else {
        const H = QUALITY_H[st.quality];
        const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight) || 16 / 9;
        renderer.resize(aspect, H);
        if (canvas.width !== renderer.W || canvas.height !== renderer.H) {
          canvas.width = renderer.W;
          canvas.height = renderer.H;
        }
        const cam = {
          x: camX,
          y: camY,
          eye: (me?.z ?? 0) + (down ? 0.22 : EYE),
          yaw: camYaw,
          pitch: c.pitch,
          shift: (moving && !st.reduceMotion ? Math.abs(Math.sin(bob)) * H * 0.012 : 0) + (sway ? Math.sin(time * 2.3) * H * 0.04 : 0),
        };
        renderer.render(c.map, cam, billboards(frame.ents, cam, time), scene.parts, view);
        ctx.imageSmoothingEnabled = false;
        ctx.globalAlpha = 1;
        ctx.drawImage(renderer.canvas, 0, 0);
        if (sway) {
          // Double vision.
          ctx.globalAlpha = 0.35;
          ctx.drawImage(renderer.canvas, Math.sin(time * 1.9) * renderer.W * 0.02 + 3, Math.cos(time * 1.4) * 2);
          ctx.globalAlpha = 1;
        }
        canvas.style.filter = sway ? `blur(${(0.6 + Math.sin(time * 2) * 0.4).toFixed(2)}px)` : '';
      }
      const is3d = want3d && !!r3d;
      if (is3d !== shown3d) {
        shown3d = is3d;
        setUse3d(is3d);
      }
      if (now - lastHud > 90) {
        lastHud = now;
        setHud(makeHud(c, scene));
      }
    };
    raf = requestAnimationFrame(loop);
    if (touch) {
      void wrap.requestFullscreen?.().catch(() => undefined);
      void (screen.orientation as unknown as { lock?: (o: string) => Promise<void> })?.lock?.('landscape').catch(() => undefined);
    }
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('pointerlockchange', onLock);
      window.removeEventListener('resize', onResize);
      input.destroy();
      link.close();
      r3d?.dispose();
      delete (window as unknown as { __bash?: unknown }).__bash;
      if (document.fullscreenElement === wrap) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);

  const c = refs.current.client;
  const input = refs.current.input;
  const sv = hud?.sv;
  const coop = session.cfg.mode === 'survival';
  const leave = () => onExit();
  const startPlay = () => {
    unlockAudio();
    if (!touch) input?.lock();
    setOverlay('none');
  };

  return (
    <div class="bash-game" ref={wrapRef} data-testid="bash-game">
      <canvas ref={canvasRef} class="bash-canvas" style={{ display: use3d ? 'none' : 'block' }} onClick={() => !touch && !locked && overlay === 'none' && startPlay()} />
      <canvas ref={canvas3dRef} class="bash-canvas" style={{ display: use3d ? 'block' : 'none' }} onClick={() => !touch && !locked && overlay === 'none' && startPlay()} />
      {settings.crt && <div class="bash-crt" />}
      {settings.reduceMotion && hud?.tier === 'wasted' && <div class="bash-vignette" />}
      {hud && (
        <>
          <div class="bash-flash" style={{ opacity: Math.max(hud.damage * 0.45, hud.fx.blind > 0 ? Math.min(1, hud.fx.blind) : 0) }} data-kind={hud.fx.blind > 0 ? 'blind' : 'water'} />
          {hud.splash > 0 && <div class="bash-splash" style={{ opacity: hud.splash }} />}
          {hud.fx.dance > 0 && <div class={`bash-disco ${settings.reduceMotion ? 'still' : ''}`} />}
          <div class="bash-cross" data-hit={hud.hitMarker > 0 ? '1' : '0'}>
            +
          </div>
          {hud.target && <div class="bash-target">{hud.target}</div>}
          <div class="bash-top">
            {coop && sv ? (
              <div class="bash-meter">
                <img src={FACE_URL} alt="The Bachelor" class={`bash-portrait ${sv.bachHit ? 'hurt' : ''} ${sv.bachInvuln ? 'gold' : ''}`} />
                <div>
                  <div class="bash-meter-label">
                    Party Meter · Wave {sv.wave || '—'} · {sv.phase === 'break' ? `Break ${Math.ceil(sv.t)}s` : sv.phase === 'over' ? 'Game over' : `${sv.left} to go`}
                  </div>
                  <div class="bash-bar">
                    <div style={{ width: `${sv.meter}%`, background: sv.meter > 50 ? '#3fae5a' : sv.meter > 25 ? '#f5c400' : '#e8261c' }} />
                  </div>
                  <div class="bash-chips">
                    {(Object.keys(sv.team) as PowerUp[]).map((k) => (
                      <span key={k} class="chip">
                        {POWERUPS[k].name} {sv.team[k]}s
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div class="bash-clock">
                <b>{fmtClock(hud.clock)}</b>
                {session.cfg.mode === 'teams' ? (
                  <span>
                    <span class={hud.myTeam === 0 ? 'mine' : ''}>
                      {TEAM_NAMES[0]} {hud.teams[0]}
                    </span>{' '}
                    ·{' '}
                    <span class={hud.myTeam === 1 ? 'mine' : ''}>
                      {TEAM_NAMES[1]} {hud.teams[1]}
                    </span>
                  </span>
                ) : (
                  <span>
                    {hud.frags} frags · #{hud.rank} of {hud.players}
                  </span>
                )}
              </div>
            )}
          </div>
          <div class="bash-feed">
            {hud.feed.map((f) => (
              <div key={f.id} class={f.mine ? 'mine' : ''}>
                {f.text}
              </div>
            ))}
          </div>
          <div class="bash-banners">
            {hud.banners.map((b) => (
              <div key={b.id} class={`bash-banner ${b.kind ?? ''}`}>
                <b>{b.text}</b>
                {b.sub && <small>{b.sub}</small>}
              </div>
            ))}
          </div>
          {hud.st === 'dead' && <div class="bash-center">Soaked! Back in {Math.ceil(hud.respawn)}...</div>}
          {hud.st === 'downed' && <div class="bash-center">You're down! A buddy can revive you.</div>}
          {hud.revive > 0 && (
            <div class="bash-center small">
              Reviving... <div class="bash-bar thin"><div style={{ width: `${Math.min(100, (hud.revive / 2.5) * 100)}%` }} /></div>
            </div>
          )}
          {hud.st === 'alive' && (hud.nearStage || hud.nearDowned) && (
            <div class="bash-hint">{hud.nearDowned ? 'Hold E to revive' : hud.cash >= 5 ? 'Press E to tip $5' : 'No cash to tip: find some party cash'}</div>
          )}
          <div class="bash-bottom-left">
            <div class="bash-hp">
              <span>DRY</span>
              <b>{Math.ceil(hud.hp)}</b>
              <div class="bash-bar">
                <div style={{ width: `${hud.hp}%`, background: hud.fx.armor > 0 ? '#d9b24a' : '#3a9be8' }} />
              </div>
            </div>
            <div class="bash-buzz" data-tier={hud.tier}>
              <span>BUZZ</span>
              <div class="bash-bar">
                <div style={{ width: `${hud.buzz}%` }} />
              </div>
              <em>{hud.tier === 'sober' ? 'Sober' : hud.tier === 'tipsy' ? 'Tipsy (+speed, +damage)' : hud.tier === 'buzzed' ? 'Buzzed (careful!)' : 'WASTED'}</em>
            </div>
            <div class="bash-cash">${hud.cash}</div>
            <div class="bash-chips">
              {(Object.keys(FX_LABEL) as FxKey[])
                .filter((k) => hud.fx[k] > 0)
                .map((k) => (
                  <span key={k} class="chip" title={FX_LABEL[k]![1]}>
                    {FX_LABEL[k]![0]} {Math.ceil(hud.fx[k])}s
                  </span>
                ))}
            </div>
          </div>
          <div class="bash-bottom-right">
            <div class="bash-weapon">
              <b>{WEAPONS[hud.weapon]?.name}</b>
              <span>{WEAPONS[hud.weapon]?.maxAmmo < 0 ? (hud.weapon === W_CASH ? `$${hud.cash}` : '∞') : hud.ammo[hud.weapon]}</span>
            </div>
            <div class="bash-slots">
              {WEAPONS.map((w, i) => (
                <button
                  key={w.name}
                  class={`${hud.weapon === i ? 'on' : ''} ${hud.owned & (1 << i) ? '' : 'off'}`}
                  onClick={() => input?.selectWeapon(i)}
                  title={w.name}
                  tabIndex={-1}
                >
                  {i + 1}
                  <small>{w.short}</small>
                </button>
              ))}
            </div>
          </div>
        </>
      )}
      {touch && hud && overlay === 'none' && <TouchControls input={input} hud={hud} coop={coop} onOverlay={setOverlay} />}
      {!touch && !locked && overlay === 'none' && (
        <button class="bash-click" onClick={startPlay}>
          Click to play
          <small>{session.label}</small>
        </button>
      )}
      {(overlay === 'scores' || phase.phase === 'results') && c && <Scores client={c} phase={phase} onClose={() => setOverlay('none')} />}
      {overlay === 'shop' && c && hud && <Shop client={c} hud={hud} onClose={() => setOverlay('none')} />}
      {overlay === 'wheel' && input && hud && <Wheel input={input} hud={hud} onClose={() => setOverlay('none')} />}
      {overlay === 'pause' && (
        <div class="bash-overlay">
          <div class="bash-panel">
            <h2>Paused</h2>
            <p class="muted">{session.label}</p>
            <SettingsForm settings={settings} setSettings={setSettings} />
            <div class="row" style={{ gap: '6px', justifyContent: 'flex-end' }}>
              <button class="btn" onClick={leave}>
                Leave game
              </button>
              <button class="btn" onClick={startPlay}>
                Resume
              </button>
            </div>
          </div>
        </div>
      )}
      {portrait && !dismissRotate && (
        <div class="bash-overlay bash-rotate">
          <div>
            <div style={{ fontSize: '40px' }}>📱↻</div>
            Turn your phone sideways to play.
            <button class="btn" onClick={() => setDismissRotate(true)}>
              Play anyway
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function makeHud(c: BashClient, scene: Scene): Hud {
  const me = c.me;
  const s = c.latest;
  const players = [...c.scores.values()].sort((a, b) => b.frags - a.frags);
  const rank = Math.max(1, players.findIndex((r) => r.id === c.you) + 1);
  const map = c.map;
  const near = (x: number, y: number, r: number) => !!me && Math.hypot(me.x - x, me.y - y) < r;
  const nearStage = !!s && s.pf.length > 0 && map.performers.some((p) => near(p.x, p.y, TIP_RANGE));
  const nearDowned = !!s && c.cfg.mode === 'survival' && s.ps.some((r) => r[0] !== c.you && r[8] & 128 && near(r[1] / 100, r[2] / 100, 1.3));
  const fx = me?.fx ?? ({} as Record<FxKey, number>);
  return {
    hp: me?.hp ?? 0,
    st: me?.st ?? 'dead',
    respawn: me?.respawn ?? 0,
    weapon: me?.weapon ?? 0,
    ammo: me?.ammo ?? [],
    owned: me?.owned ?? 1,
    buzz: me?.buzz ?? 0,
    tier: me ? buzzTier(me) : 'sober',
    fx,
    cash: me?.cash ?? 0,
    revive: me?.revive ?? 0,
    clock: s?.m.left ?? 0,
    over: !!s?.m.over,
    teams: s?.m.teams ?? [0, 0],
    myTeam: c.roster.get(c.you)?.team ?? 0,
    frags: c.scores.get(c.you)?.frags ?? 0,
    rank,
    players: players.length,
    sv: s?.sv,
    feed: scene.feed,
    banners: scene.banners,
    target: scene.targetName,
    hitMarker: scene.hitMarker,
    damage: scene.damageFlash,
    splash: scene.splash,
    nearStage,
    nearDowned,
    connected: !!s,
  };
}

function TouchControls({ input, hud, coop, onOverlay }: { input: Input | null; hud: Hud; coop: boolean; onOverlay: (o: 'scores' | 'shop' | 'pause' | 'wheel') => void }) {
  const [, tick] = useState(0);
  // Overlays unmount these controls mid-press: never leave a button or stick held down.
  useEffect(() => () => input?.releaseTouch(), [input]);
  if (input && hud.fx.tequila <= 0) input.touchDash = false;
  if (!input) return null;
  const zone = (which: 'move' | 'look') => ({
    onPointerDown: (e: PointerEvent) => {
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      input.stickStart(which, e.pointerId, e.clientX, e.clientY);
      unlockAudio();
      tick((n) => n + 1);
    },
    onPointerMove: (e: PointerEvent) => {
      input.stickMove(e.pointerId, e.clientX, e.clientY);
      if (which === 'move') tick((n) => n + 1);
    },
    onPointerUp: (e: PointerEvent) => {
      input.stickEnd(e.pointerId);
      tick((n) => n + 1);
    },
    onPointerCancel: (e: PointerEvent) => {
      input.stickEnd(e.pointerId);
      tick((n) => n + 1);
    },
  });
  const hold = (set: (v: boolean) => void) => ({
    onPointerDown: (e: PointerEvent) => {
      e.stopPropagation();
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      unlockAudio();
      set(true);
    },
    onPointerUp: () => set(false),
    onPointerCancel: () => set(false),
  });
  const m = input.move;
  return (
    <div class="bash-touch">
      <div class="bash-zone left" {...zone('move')} />
      <div class="bash-zone right" {...zone('look')} />
      {m && (
        <>
          <div class="bash-stick-base" style={{ left: `${m.ox}px`, top: `${m.oy}px` }} />
          <div class="bash-stick-knob" style={{ left: `${m.ox + Math.max(-56, Math.min(56, m.x - m.ox))}px`, top: `${m.oy + Math.max(-56, Math.min(56, m.y - m.oy))}px` }} />
        </>
      )}
      <button class="tb fire" aria-label="Fire" {...hold((v) => (input.touchFire = v))}>
        💦
      </button>
      <button class="tb jump" aria-label="Jump" {...hold((v) => (input.touchJump = v))}>
        ⤒
      </button>
      <button class="tb use" aria-label={hud.nearDowned ? 'Revive' : 'Tip'} {...hold((v) => (input.touchUse = v))} data-hot={hud.nearStage || hud.nearDowned ? '1' : '0'}>
        {hud.nearDowned ? '🤝' : '💵'}
      </button>
      {hud.fx.tequila > 0 && (
        <button class="tb dash" aria-label="Dash" {...hold((v) => (input.touchDash = v))}>
          💨
        </button>
      )}
      <button class="tb wheel" aria-label="Weapons" onClick={() => onOverlay('wheel')}>
        🔫
      </button>
      <div class="bash-menu-btns">
        <button onClick={() => onOverlay('scores')}>Scores</button>
        {coop && hud.sv?.phase === 'break' && <button onClick={() => onOverlay('shop')}>Shop</button>}
        <button onClick={() => onOverlay('pause')} aria-label="Menu">
          ☰
        </button>
      </div>
    </div>
  );
}

function Wheel({ input, hud, onClose }: { input: Input; hud: Hud; onClose: () => void }) {
  return (
    <div class="bash-overlay" onClick={onClose}>
      <div class="bash-wheel">
        {WEAPONS.map((w, i) => {
          const a = (i / WEAPONS.length) * Math.PI * 2 - Math.PI / 2;
          const owned = (hud.owned & (1 << i)) !== 0;
          return (
            <button
              key={w.name}
              disabled={!owned}
              class={hud.weapon === i ? 'on' : ''}
              style={{ left: `${50 + Math.cos(a) * 38}%`, top: `${50 + Math.sin(a) * 38}%` }}
              onClick={(e) => {
                e.stopPropagation();
                input.selectWeapon(i);
                onClose();
              }}
            >
              <b>{i + 1}</b>
              {w.short}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Scores({ client, phase, onClose }: { client: BashClient; phase: LinkPhase; onClose: () => void }) {
  const [, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((n) => n + 1), 500);
    return () => clearInterval(t);
  }, []);
  const rows = [...client.scores.values()].map((r) => ({ ...r, ro: client.roster.get(r.id) }));
  const teams = client.cfg.mode === 'teams';
  const coop = client.cfg.mode === 'survival';
  rows.sort((a, b) => (teams ? (a.ro?.team ?? 0) - (b.ro?.team ?? 0) : 0) || b.frags - a.frags || a.deaths - b.deaths);
  const results = phase.phase === 'results' ? phase : null;
  const line = (r: (typeof rows)[number], ro?: RosterEntry) => (
    <tr key={r.id} class={r.id === client.you ? 'me' : ''}>
      <td>
        {ro?.name ?? '?'}
        {ro?.bot ? ' 🤖' : ''}
      </td>
      <td>{r.frags}</td>
      <td>{r.deaths}</td>
      <td>${r.cash}</td>
    </tr>
  );
  return (
    <div class="bash-overlay" onClick={results ? undefined : onClose}>
      <div class="bash-panel" data-testid="bash-scores">
        {results ? (
          <>
            <h2>{results.winner || 'Round over'}</h2>
            <ol class="bash-results">
              {results.rows.map((r) => (
                <li key={r.id}>
                  {r.id} <b>{r.score}</b>
                </li>
              ))}
            </ol>
            <p class="muted">Next round in {Math.max(0, Math.ceil((results.until - Date.now()) / 1000))}s</p>
          </>
        ) : (
          <>
            <h2>{MODES[client.cfg.mode]}</h2>
            <p class="muted">{MAPS[client.cfg.map]}</p>
            {teams &&
              [0, 1].map((t) => (
                <div key={t}>
                  <b>
                    {TEAM_NAMES[t]}: {client.latest?.m.teams[t] ?? 0}
                  </b>
                  <table class="bash-table">
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Frags</th>
                        <th>Soaked</th>
                        <th>Cash</th>
                      </tr>
                    </thead>
                    <tbody>{rows.filter((r) => (r.ro?.team ?? 0) === t).map((r) => line(r, r.ro))}</tbody>
                  </table>
                </div>
              ))}
            {!teams && (
              <table class="bash-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>{coop ? 'Mobs' : 'Frags'}</th>
                    <th>{coop ? 'Downs' : 'Soaked'}</th>
                    <th>Cash</th>
                  </tr>
                </thead>
                <tbody>{rows.map((r) => line(r, r.ro))}</tbody>
              </table>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Shop({ client, hud, onClose }: { client: BashClient; hud: Hud; onClose: () => void }) {
  const open = hud.sv?.phase === 'break';
  return (
    <div class="bash-overlay">
      <div class="bash-panel" data-testid="bash-shop">
        <h2>Party Shop</h2>
        <p class="muted">{open ? `Open for ${Math.ceil(hud.sv?.t ?? 0)}s more. You have $${hud.cash}.` : 'The shop opens between waves.'}</p>
        <div class="bash-shop">
          {SHOP.map((s) => (
            <button key={s.id} class="btn" disabled={!open || hud.cash < s.price} onClick={() => client.send({ t: 'buy', item: s.id as ShopItem })}>
              {s.name}
              <b>${s.price}</b>
            </button>
          ))}
        </div>
        <div class="row" style={{ justifyContent: 'flex-end' }}>
          <button class="btn" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

