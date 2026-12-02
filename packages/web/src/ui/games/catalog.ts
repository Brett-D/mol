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
];

/** Games for the Games folder (multiplayer-only games start from a chat). */
export const SOLO_GAMES = GAMES.filter((g) => !g.multi);
export const MULTI_GAMES = GAMES.filter((g) => g.multi);

export const gameById = (id: string) => GAMES.find((g) => g.id === id);

export function openGame(id: string): void {
  const g = gameById(id);
  if (!g) return;
  openWin('game', { game: id }, { key: `game:${id}`, size: g.size });
}
