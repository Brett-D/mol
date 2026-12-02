import type { ComponentType } from 'preact';
import { openWin } from '../../state/windows.ts';

/**
 * MOL's games. Each game is its own module, loaded only when it's opened, so the messenger stays small.
 * All art is original (drawn in code or generated), with original names.
 */
export interface GameDef {
  id: string;
  name: string;
  /** One line for the Games folder. */
  blurb: string;
  /** Square icon, 32px or larger (data: URL or /path). */
  icon: string;
  /** Window size on the XP desktop (phones always get the full screen). */
  size: [number, number];
  resizable?: boolean;
  load: () => Promise<{ default: ComponentType }>;
  /** Played with others from a chat (Games button); not listed in the Games folder on its own. */
  multi?: { min: number; max: number; modes?: { id: string; name: string }[] };
  /**
   * Runs on the server (see docs/games-api.md): listed in the Games folder as a public lobby anyone
   * online can join. State is server-visible, so the UI labels it "Public game lobby".
   */
  public?: true;
}

const svg = (body: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" shape-rendering="crispEdges">${body}</svg>`)}`;

/** The Games folder: a joystick. */
export const GAMES_ICON = svg('<rect x="4" y="20" width="24" height="8" rx="2" fill="#333"/><rect x="15" y="8" width="3" height="13" fill="#777"/><circle cx="16.5" cy="8" r="5" fill="#d22"/><circle cx="9" cy="24" r="2" fill="#f5c400"/><rect x="4" y="26" width="24" height="2" fill="#111"/>');

export const GAMES: GameDef[] = [
  {
    id: 'minesweeper',
    name: 'Mine Hunt',
    blurb: 'Clear the field without setting off a mine.',
    icon: svg('<rect x="2" y="2" width="28" height="28" fill="#c0c0c0" stroke="#808080"/><circle cx="16" cy="16" r="7" fill="#000"/><rect x="15" y="5" width="2" height="22" fill="#000"/><rect x="5" y="15" width="22" height="2" fill="#000"/><rect x="13" y="12" width="3" height="3" fill="#fff"/>'),
    size: [300, 380],
    resizable: false,
    load: () => import('./Minesweeper.tsx'),
  },
  {
    id: 'solitaire',
    name: 'Patience',
    blurb: 'Classic one-player card game: build the four suits from Ace to King.',
    icon: svg('<rect x="4" y="3" width="17" height="24" rx="2" fill="#fff" stroke="#000"/><rect x="11" y="6" width="17" height="24" rx="2" fill="#fff" stroke="#000"/><path d="M19.5 12c-2-3-6 0-2.5 4l2.5 3 2.5-3c3.5-4-.5-7-2.5-4z" fill="#d00"/>'),
    size: [640, 500],
    load: () => import('./Solitaire.tsx'),
  },
  {
    id: 'calculator',
    name: 'Calculator',
    blurb: 'Add, subtract, multiply and divide, with memory.',
    icon: svg('<rect x="6" y="2" width="20" height="28" rx="2" fill="#d4d0c8" stroke="#555"/><rect x="9" y="5" width="14" height="6" fill="#cfe8cf" stroke="#555"/><g fill="#555"><rect x="9" y="14" width="4" height="3"/><rect x="14" y="14" width="4" height="3"/><rect x="19" y="14" width="4" height="3"/><rect x="9" y="19" width="4" height="3"/><rect x="14" y="19" width="4" height="3"/><rect x="19" y="19" width="4" height="8"/><rect x="9" y="24" width="9" height="3"/></g>'),
    size: [260, 320],
    resizable: false,
    load: () => import('./Calculator.tsx'),
  },
  {
    id: 'ski',
    name: 'MOL Ski',
    blurb: 'Ski downhill past trees and rocks, hit the jumps, and outrun the snow beast.',
    icon: svg('<rect width="32" height="32" fill="#fff"/><path d="M3 27l8-14 6 9 4-6 8 11z" fill="#e8f1fb"/><rect x="14" y="7" width="4" height="4" fill="#f0c090"/><rect x="13" y="11" width="6" height="7" fill="#d22"/><rect x="11" y="19" width="12" height="2" fill="#333" transform="rotate(-20 17 20)"/><rect x="6" y="20" width="3" height="6" fill="#2a7a2a"/><path d="M4 21l3.5-7 3.5 7z" fill="#1f6b2b"/>'),
    size: [640, 520],
    load: () => import('./Ski.tsx'),
  },
  {
    id: 'ski-race',
    name: 'MOL Ski Race',
    blurb: 'Everyone skis the same course live as ghosts, and the snow beast chases the leader.',
    icon: svg('<rect width="32" height="32" fill="#fff"/><rect x="6" y="6" width="4" height="4" fill="#f0c090"/><rect x="5" y="10" width="6" height="6" fill="#2a5bd7"/><rect x="18" y="12" width="4" height="4" fill="#f0c090"/><rect x="17" y="16" width="6" height="6" fill="#d22"/><rect x="3" y="17" width="10" height="2" fill="#333"/><rect x="15" y="23" width="10" height="2" fill="#333"/><rect x="26" y="2" width="2" height="10" fill="#333"/><rect x="28" y="2" width="4" height="4" fill="#2a5bd7"/>'),
    size: [700, 560],
    load: () => import('./SkiRace.tsx'),
    multi: {
      min: 2,
      max: 20,
      modes: [
        { id: 'race', name: 'Race to the finish' },
        { id: 'slalom', name: 'Slalom (gates)' },
        { id: 'long', name: 'Longest run (beast chases the leader)' },
      ],
    },
  },
  {
    id: 'ski-open',
    name: 'MOL Ski Open',
    blurb: 'An always-on ski race for everyone online, up to 20 skiers on the same course.',
    icon: svg('<rect width="32" height="32" fill="#fff"/><path d="M0 30l10-14 6 8 6-10 10 16z" fill="#e8f1fb"/><rect x="4" y="4" width="3" height="3" fill="#f0c090"/><rect x="3" y="7" width="5" height="5" fill="#2a5bd7"/><rect x="13" y="8" width="3" height="3" fill="#f0c090"/><rect x="12" y="11" width="5" height="5" fill="#d22"/><rect x="22" y="3" width="3" height="3" fill="#f0c090"/><rect x="21" y="6" width="5" height="5" fill="#2a8a3a"/><rect x="1" y="13" width="9" height="2" fill="#333"/><rect x="10" y="17" width="9" height="2" fill="#333"/><rect x="19" y="12" width="9" height="2" fill="#333"/>'),
    size: [700, 560],
    load: () => import('./SkiRace.tsx'),
    public: true,
  },
  {
    id: 'hangman',
    name: 'Hangman',
    blurb: 'One player picks a secret word; everyone else guesses letters before the drawing is done.',
    icon: svg('<rect width="32" height="32" fill="#fff"/><path d="M5 29h14M9 29V4h12v4" stroke="#6b4a2a" stroke-width="2.5" fill="none"/><circle cx="21" cy="11" r="3" fill="none" stroke="#000" stroke-width="1.5"/><path d="M21 14v7m0-5-3 3m3-3 3 3m-3 2-3 4m3-4 3 4" stroke="#000" stroke-width="1.5" fill="none"/>'),
    size: [600, 480],
    load: () => import('./Hangman.tsx'),
    multi: { min: 2, max: 20 },
  },
  {
    id: 'dice',
    name: 'Five Dice',
    blurb: 'Roll five dice up to three times a turn and fill your scorecard. Fair rolls everyone can check.',
    icon: svg('<rect x="3" y="9" width="14" height="14" rx="3" fill="#fff" stroke="#000"/><rect x="15" y="4" width="14" height="14" rx="3" fill="#d22" stroke="#000"/><g fill="#000"><circle cx="7" cy="13" r="1.4"/><circle cx="10" cy="16" r="1.4"/><circle cx="13" cy="19" r="1.4"/></g><g fill="#fff"><circle cx="19" cy="8" r="1.4"/><circle cx="25" cy="8" r="1.4"/><circle cx="19" cy="14" r="1.4"/><circle cx="25" cy="14" r="1.4"/></g>'),
    size: [620, 540],
    load: () => import('./Dice.tsx'),
    multi: { min: 2, max: 6 },
  },
  {
    id: 'bomber',
    name: 'Bomber Arena',
    blurb: 'Drop bombs, blast through blocks and grab power-ups. Last one standing wins.',
    icon: svg('<rect width="32" height="32" fill="#3a7d3a"/><rect x="2" y="2" width="8" height="8" fill="#888"/><rect x="22" y="22" width="8" height="8" fill="#888"/><circle cx="16" cy="18" r="8" fill="#111"/><rect x="18" y="6" width="3" height="6" fill="#777"/><circle cx="20.5" cy="5" r="2.5" fill="#ffb000"/><circle cx="13" cy="15" r="2" fill="#555"/>'),
    size: [640, 580],
    load: () => import('./Bomber.tsx'),
    multi: { min: 2, max: 4 },
  },
  {
    id: 'bomber-royale',
    name: 'Bomber Royale',
    blurb: 'Up to 20 bombers in one big arena that keeps shrinking. Last one standing wins.',
    icon: svg('<rect width="32" height="32" fill="#545a78"/><rect x="3" y="3" width="26" height="26" fill="#3a7d3a"/><rect x="5" y="24" width="3" height="3" fill="#e8483a"/><rect x="24" y="24" width="3" height="3" fill="#3a7ee8"/><rect x="24" y="5" width="3" height="3" fill="#eef0f4"/><rect x="5" y="15" width="3" height="3" fill="#9a52dc"/><circle cx="16" cy="19" r="7" fill="#111"/><circle cx="13.5" cy="16.5" r="1.8" fill="#555"/><rect x="18" y="9" width="2" height="5" fill="#777"/><circle cx="20.5" cy="8" r="2" fill="#ffb000"/><path d="M5 11l1.5-6 2.5 3 2.5-4 2.5 4 2.5-3 1.5 6z" fill="#ffd23f" stroke="#8a6400" stroke-width=".7"/>'),
    size: [760, 620],
    load: () => import('./BomberRoyale.tsx'),
    public: true,
  },
  {
    id: 'bash',
    name: 'Bachelor Bash',
    blurb: 'Bachelor-party 3D shooter: soak your friends, dodge beer grenades, protect the Bachelor. Up to 20 players.',
    icon: svg('<rect width="32" height="32" rx="4" fill="#2a1240"/><rect x="6" y="9" width="12" height="18" fill="#c9a227"/><rect x="6" y="8" width="12" height="2" fill="#ccc"/><rect x="6" y="14" width="12" height="6" fill="#fff"/><rect x="10" y="16" width="4" height="2" fill="#c8102e"/><rect x="20" y="4" width="2" height="2" fill="#ff4fd8"/><rect x="25" y="7" width="2" height="2" fill="#3ff0ff"/><rect x="22" y="11" width="2" height="2" fill="#ffe14f"/><rect x="27" y="14" width="2" height="2" fill="#2fbf71"/><rect x="19" y="17" width="2" height="2" fill="#ff8a2a"/>'),
    size: [820, 560],
    load: () => import('./bash/Bash.tsx'),
    public: true,
    multi: {
      min: 1,
      max: 20,
      modes: [
        { id: 'ffa.suite.10.25', name: 'Free-for-all: Vegas Hotel Suite' },
        { id: 'ffa.rooftop.10.25', name: 'Free-for-all: Rooftop Pool Party' },
        { id: 'teams.suite.10.50', name: "Teams: Groom's Crew vs Best Man's Crew (Suite)" },
        { id: 'teams.rooftop.10.50', name: "Teams: Groom's Crew vs Best Man's Crew (Rooftop)" },
        { id: 'survival.suite.normal', name: 'Survival: Protect the Bachelor (Suite)' },
        { id: 'survival.rooftop.normal', name: 'Survival: Protect the Bachelor (Rooftop)' },
      ],
    },
  },
];

/** Games for the Games folder: one-player games and public lobbies (other multiplayer games start from a chat). */
export const SOLO_GAMES = GAMES.filter((g) => !g.multi && !g.public);
export const PUBLIC_GAMES = GAMES.filter((g) => g.public);
export const MULTI_GAMES = GAMES.filter((g) => g.multi);

export const gameById = (id: string) => GAMES.find((g) => g.id === id);

export function openGame(id: string): void {
  const g = gameById(id);
  if (!g) return;
  openWin('game', { game: id }, { key: `game:${id}`, size: g.size });
}
