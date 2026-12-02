// Bachelor Bash maps. Original layouts.
//
// Walls:  # wallpaper  W wood  G skyline glass  C curtain  N neon  R marble  K bar  E elevator
//         H hedge  T tiki  X brick parapet  D DJ booth
// Floors: . carpet (indoor) / deck (outdoor)  , marble  ~ water  _ stage  : wood  - tile
// Marks:  a/b spawns (team A/B; free-for-all uses both)  m mob spawn  B the Bachelor's throne
//         P showroom performer  u power-up spot
// Pickups: r beer  x bomb shot  k whiskey  q tequila  w water  z pizza  $ party cash
//          2 confetti cannon  3 beer grenades  4 water pistol ammo  5 super-soaker
// Decor:  p palm (solid)  f flamingo float  l lounger
import { type GameMap, parseMap } from './map.ts';
import type { MapId } from './defs.ts';

const SUITE = [
  'WWWWWWWWWWWGGGGGGGGGGGGGGGGGGCCCCCCCCCCC',
  'W:::::::::W.r......u......x..C_P_P_P_P_C',
  'W:a:::::q:W..................C_________C',
  'W:::z::::::....p........p....C....$....C',
  'W:::::::::W..................C.........C',
  'W:::::::a:W.......3...........k........C',
  'W:::::::::W........B.........C.........C',
  'W:::::::::W..................C....r....C',
  'W:::::::::W....p........p....C.........C',
  'WWWWW:WWWWW..................CCCCC.CCCCC',
  '#m........w...........................m#',
  '#....KKKKKK.......a...........KKKKK....#',
  '#..........x...........4.............$.#',
  '#####-#########,,,,,,,,,,######.########',
  'R---------R,,,,,,,,,,,,,,,,,,N.........N',
  'R-~~~~~~--R,,,,,,,,,,,,,,,,,,N..2......N',
  'R-~~f~~~--R,,,b,,,,,,,,,,b,,,N.....z...N',
  'R-~~~~~~--R,,,,,,,,,,,,,,,,,,..........N',
  'R--------q-,,,,,,,,u,,,,,,,,,N....5....N',
  'R---------R,,,,,,,,,,,,,,,,,,N.........N',
  'R-a-------R,,p,,,,,,,,,,,,p,,N..b......N',
  'RRRRRRRRRRR,,,,,,,,,,,,,,,,,,NNNNNNNNNNN',
  'E,m,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,m,E',
  'E,,,,,,,,,,,,,,,,,,$,,,,,,,,,,,,,,,,,,,E',
  'EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE',
];

const ROOFTOP = [
  'GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG',
  'Gm.a....l..l..l..l..l..l.......b.m.G',
  'G..................................G',
  'G..TTT....HHHH.....HHHH.....TTT....G',
  'G..T.r.................u....T.k....G',
  'G..T..........................T....G',
  'G.....p....~~~~~~~~~~~~....p.......G',
  'G..........~~~~~~~~~~~~............G',
  'G...3......~~f~~~~~~f~~......2.....G',
  'G..........~~~~~~~~~~~~............G',
  'G.a........~~~~~~~~~~~~........b...G',
  'G.....p....~~~~~f~~~~~~....p.......G',
  'G..........~~~~~~~~~~~~............G',
  'G..................................G',
  'G..KKKKK.......B..........DDDDD....G',
  'G..x..$...................w..q.....G',
  'G..................................G',
  'G..HHH.....5.....z.....4.....HHH...G',
  'G..................................G',
  'G..TTT....l..l..u..l..l.....TTT....G',
  'G..T.......................$..T....G',
  'G..T.z......................r.T....G',
  'G.a..............................b.G',
  'Gm.........m..........m.........m..G',
  'GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG',
];

const cache = new Map<MapId, GameMap>();

export function getMap(id: MapId): GameMap {
  let m = cache.get(id);
  if (!m) {
    m = id === 'rooftop' ? parseMap('rooftop', 'Rooftop Pool Party', ROOFTOP, { outdoor: true }) : parseMap('suite', 'Vegas Hotel Suite', SUITE, { outdoor: false });
    cache.set(id, m);
  }
  return m;
}

export const MAP_ROWS = { suite: SUITE, rooftop: ROOFTOP };
