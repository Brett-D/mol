# MOL games API

MOL has two kinds of multiplayer games. This page is the contract for adding one. Change it only
additively; other branches (for example the Bachelor Bash shooter) build against it.

| | Chat games | Public games |
|---|---|---|
| Examples | Hangman, Five Dice, Bomber Arena, MOL Ski Race | MOL Ski Open, Bomber Royale, Bachelor Bash |
| Who plays | Members of one IM or chat room | Anyone online (public lobby), or a room started from a chat |
| Runs on | The players' browsers (a host player decides) | The server, at a fixed tick |
| Privacy | End-to-end encrypted, server-blind | Server-visible; the UI says **Public game lobby** |
| Players | 2–20 | up to `maxPlayers` (20 for the big ones) |

## Public games (server-run)

### Server: a game module

Put the game in `packages/server/src/games/<game>/` and add it to `PUBLIC_GAMES` in
`packages/server/src/games/registry.ts`. The interface is in `packages/server/src/games/types.ts`:

```ts
interface PgModule {
  id: string;             // same id as the web catalog entry
  tickHz: number;         // e.g. 20
  snapEvery: number;      // snapshot every N ticks (1 = every tick)
  minPlayers: number;     // countdown starts once this many are in the lobby
  maxPlayers: number;     // per round; up to 2× this many may wait/spectate
  countdownSec: number;
  joinInProgress: boolean;
  maxRoundSec: number;    // safety net: the round ends with no ranking after this
  modes: string[];        // first is the default
  create(ctx: PgContext, players: PgPlayer[]): PgInstance;
}

interface PgRanking {
  id: string;
  score: string;   // shown as-is: "1:02.4", "12 KOs", "DNF · 300 m"
  value?: number;  // optional, for leaderboards: HIGHER IS BETTER (negate times)
}

interface PgContext {
  seed: number;           // per round
  mode: string;
  room: string;
  emit(event: Record<string, unknown>, toUserId?: string): void; // one-off events (kill feed...)
}

interface PgInstance {
  join(player: PgPlayer): boolean;        // mid-round joins (only if joinInProgress); false = refuse
  leave(userId: string): void;
  input(userId: string, input: unknown): void; // untrusted JSON: validate everything
  tick(): void;                            // advance exactly one tick
  snapshot(forUserId: string): unknown;    // return the same object for everyone to serialize once
  results(): PgRanking[] | null;            // non-null = round over
}
```

Lifecycle (in `packages/server/src/games/lobbies.ts`, owned by the framework):

1. `waiting` until `minPlayers` are in the lobby, then `countdown` for `countdownSec`. The round's
   `seed` is in `PgLobbyState` from the countdown on (and is the `ctx.seed` the round gets).
2. `playing`: `create()` with the first `maxPlayers` members; `tick()` runs on a timer at `tickHz`;
   every `snapEvery` ticks each member (players and spectators) gets `snapshot(theirId)`.
   Inputs are dropped above 60 per second per player.
3. The round ends when `results()` returns a ranking, when every player has left, after
   `maxRoundSec`, or if `tick()` throws.
4. `results` shows for 8 s, then back to `waiting` (and straight into the next countdown if enough
   players are still there).

A player is in one lobby at a time. Closing their last connection leaves the lobby. An empty lobby is
deleted.

### Protocol (`packages/shared/src/protocol.ts`)

Client → server:

```ts
{ t: 'pg-join',  game, room = 'public', mode? }   // mode only applies when this creates the lobby
{ t: 'pg-leave', game, room = 'public' }
{ t: 'pg-in',    game, room = 'public', input }    // keep it small
```

Server → client:

```ts
{ t: 'pg-lobby',   lobby: PgLobbyState }   // on every lobby change
{ t: 'pg-snap',    game, room, tick, snap }
{ t: 'pg-event',   game, room, event }
{ t: 'pg-summary', games: PgSummary[] }    // to everyone, when a public lobby's head count changes
{ t: 'pg-error',   game, room, code: 'no_such_game' | 'full' }   // join failed
{ t: 'pg-left',    game, room }   // another tab/device of this account joined a different lobby
```

`GET /api/games/public` returns the current `PgSummary[]`.

Rankings of rounds in the public lobby are saved for leaderboards (chat-room rounds aren't).
`GET /api/games/<game>/leaderboard?mode=<mode>&period=day|week|all` returns
`{ userId, best, value, wins, rounds }[]`: best result (highest `value`), wins (1st place with 2+
players) and rounds played; "day" and "week" are the last 24 hours and 7 days. On the web side,
`<PublicLeaderboard game mode />` from `packages/web/src/ui/games/leaderboard.tsx` shows it.

`room` is `'public'` for the always-on lobby. For a match started from a chat, use the chat invite's
`session` id as the room, so only the people with the (end-to-end encrypted) invite know it.

### Web: catalog entry and client

Add one entry to `GAMES` in `packages/web/src/ui/games/catalog.ts` with `public: true`. Put the code in
`packages/web/src/ui/games/<game>/` and point `load` at its default export. Public games are listed in
the Games folder (Start → Games, the desktop Games icon, phone Me → Games) with their head count.
Add `multi: { min, max, modes }` as well if it can also be started from a chat's Games button.

In the component, use the hook from `packages/web/src/state/publicGames.ts`:

```ts
const { lobby, input, leave } = usePublicGame('my-game', room /* 'public' */, {
  onSnap: (tick, snap) => { /* buffer for interpolation */ },
  onEvent: (e) => { /* kill feed, banners */ },
  mode,
});
```

It joins on mount, leaves on unmount, and rejoins after a reconnect. Show "Public game lobby" in the
window and render your own lobby/countdown/results screens from `lobby`.

## Chat games (end-to-end encrypted)

Invites, joins, start, results and rematches are `game` messages in the conversation (see
`GameMsgSchema` in `packages/shared/src/content.ts`); the match state is derived from them by
`matchFrom` in `packages/web/src/ui/games/match.ts`. Live moves go over the encrypted relay
(`sendRelay`/`onRelay` in `packages/web/src/state/`), which the server forwards without storing.
`useMatchRoom` and `Lobby` in `packages/web/src/ui/games/lobby.tsx` give a game its players, a
heartbeat and a ready lobby; the host calls `finish(ranking)` to post the results card.

An invite card for a chat game is a `game` message:

```ts
{ v: 1, type: 'game', game: { kind: 'invite', game: '<catalog id>', session: '<random id>', seed?, mode?, data? } }
```

## Who owns what

- Framework (changes go through the MOL messenger branch): `packages/server/src/games/{types,lobbies,registry}.ts`,
  `packages/web/src/state/{publicGames,relay}.ts`, `packages/web/src/ui/games/{catalog.ts,Host.tsx,multi.tsx,match.ts,lobby.tsx,games.css}`
  and the game sections of `packages/shared/src/{protocol,content}.ts`.
- A game owns its own folders: `packages/server/src/games/<game>/`, `packages/shared/src/<game>/`,
  `packages/web/src/ui/games/<game>/`, its tests, plus one line in `registry.ts` and one entry in `catalog.ts`.

`usePublicGame` also returns `displaced` and `rejoin()`: a device is in one public lobby at a time, so opening a
second public game takes over and the older window should show a "play here instead" button (`Displaced` in
`packages/web/src/ui/games/displaced.tsx`). Set `place` on ranking entries for ties (draws); equal first places
count as nobody's win.

