import './hangman.css';
import { useEffect, useRef, useState } from 'preact/hooks';
import { userName, users } from '../../state/store.ts';
import { activeWin } from '../../state/windows.ts';
import { BuddyIcon, isPhone, useWin } from '../components/common.tsx';
import { GONE_MS, Lobby, type MatchRoom, useMatchRoom } from './lobby.tsx';
import {
  abandonRound,
  activePlayers,
  applyGuess,
  applySolve,
  beginRound,
  canGuess,
  checkWord,
  cleanHint,
  commitWord,
  currentRound,
  DROP_MS,
  dropPlayer,
  guessersOf,
  type HmRound,
  type HmState,
  isFree,
  isHmState,
  MAX_HINT,
  MAX_LEN,
  MAX_WRONG,
  maskOf,
  newGame,
  NEXT_MS,
  nextRound,
  normalizeWord,
  passTurn,
  PICK_MS,
  pickerOf,
  randomSalt,
  ranking,
  roundView,
  scoreBoard,
  TURN_MS,
  type Verify,
  verifyRound,
} from './hangman-logic.ts';

/*
 * Relay messages (all carry the match session):
 *   sync?   {any?}         a player who (re)opened the game asks for the current state
 *   state   {st}           full public state (the authority sends it after every change)
 *   guess   {r, letter}    a guesser's letter for round r
 *   solve   {r, text}      a guesser's attempt at the whole word or phrase
 *   reveal  {st}           the picker's answer to a guess or solve: the state with the new answer
 * The authority is the picker while their round is played, otherwise the first player (host
 * first) who's here. The word itself only appears in the state once the round is over.
 */

interface Secret {
  r: number;
  word: string;
  salt: string;
}
interface Saved {
  st: HmState | null;
  secret: Secret | null;
}

const KEY = (session: string) => `mol.hangman.${session}`;
function loadSaved(session: string): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(KEY(session)) ?? 'null') as Saved | null;
    if (v && (v.st === null || isHmState(v.st))) return { st: v.st, secret: v.secret ?? null };
  } catch {
    /* ignore a broken save */
  }
  return { st: null, secret: null };
}
function saveState(session: string, s: Saved) {
  try {
    localStorage.setItem(KEY(session), JSON.stringify(s));
  } catch {
    /* storage full or blocked: a reload just resyncs from the others */
  }
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const nameOf = (id: string, myId: string) => (id === myId ? 'You' : userName(id));
const secs = (ms: number) => Math.max(0, Math.ceil(ms / 1000));

/** Who runs the game right now: the picker during their round, otherwise the first player who's here. */
function authorityOf(st: HmState, present: (id: string) => boolean): string | null {
  const picker = pickerOf(st);
  if ((st.phase === 'play' || st.phase === 'over') && present(picker) && !st.dropped.includes(picker)) return picker;
  return activePlayers(st).find(present) ?? null;
}

const px = (x: number, y: number, w = 2, h = 2) => <rect x={x} y={y} width={w} height={h} />;

/** Our own pixel gallows in 7 stages (0 = empty gallows, 6 = complete). */
function Gallows({ stage }: { stage: number }) {
  const dead = stage >= MAX_WRONG;
  return (
    <svg class="hm-gallows" viewBox="0 0 48 56" shape-rendering="crispEdges" role="img" aria-label={`${stage} of ${MAX_WRONG} misses`}>
      <rect x="0" y="0" width="48" height="56" fill="#dfeefe" />
      <rect x="0" y="50" width="48" height="6" fill="#7fb35a" />
      <rect x="0" y="50" width="48" height="1" fill="#5d9442" />
      <g fill="#8b5a2b">
        <rect x="3" y="51" width="18" height="3" />
        <rect x="8" y="4" width="3" height="47" />
        <rect x="8" y="4" width="26" height="3" />
        {px(11, 11)}
        {px(13, 9)}
        {px(15, 7)}
      </g>
      <g fill="#5e3b18">
        <rect x="10" y="7" width="1" height="44" />
        <rect x="11" y="6" width="23" height="1" />
      </g>
      <rect x="31" y="7" width="2" height="5" fill="#b59255" />
      <g fill="#111">
        {stage >= 1 && (
          <g>
            <rect x="29" y="13" width="6" height="6" fill="#fde0b0" />
            <rect x="29" y="12" width="6" height="1" />
            <rect x="29" y="19" width="6" height="1" />
            <rect x="28" y="13" width="1" height="6" />
            <rect x="35" y="13" width="1" height="6" />
            {dead ? (
              <g fill="#c00000">
                {[29, 32].map((x) => (
                  <g key={x}>
                    {px(x, 14, 1, 1)}
                    {px(x + 2, 14, 1, 1)}
                    {px(x + 1, 15, 1, 1)}
                    {px(x, 16, 1, 1)}
                    {px(x + 2, 16, 1, 1)}
                  </g>
                ))}
              </g>
            ) : (
              <g>
                {px(30, 15, 1, 1)}
                {px(33, 15, 1, 1)}
                {stage >= 4 ? px(30, 17, 4, 1) : px(31, 17, 2, 1)}
              </g>
            )}
          </g>
        )}
        {stage >= 2 && <rect x="31" y="20" width="2" height="12" />}
        {stage >= 3 && (
          <g>
            {px(29, 22)}
            {px(27, 24)}
            {px(25, 26)}
          </g>
        )}
        {stage >= 4 && (
          <g>
            {px(33, 22)}
            {px(35, 24)}
            {px(37, 26)}
          </g>
        )}
        {stage >= 5 && (
          <g>
            {px(30, 32)}
            {px(29, 34)}
            {px(28, 36)}
            {px(27, 38)}
            {px(26, 40)}
            {px(24, 41, 3, 1)}
          </g>
        )}
        {stage >= 6 && (
          <g>
            {px(32, 32)}
            {px(33, 34)}
            {px(34, 36)}
            {px(35, 38)}
            {px(36, 40)}
            {px(37, 41, 3, 1)}
          </g>
        )}
      </g>
    </svg>
  );
}

/** The word: blanks and found letters; at the end (or for the picker) the hidden ones too, faded. */
function Word({ round, secretWord }: { round: HmRound; secretWord?: string }) {
  const shown = roundView(round).shown;
  const full = round.word ?? secretWord;
  let at = 0;
  return (
    <div class="hm-word" aria-label={shown.replace(/_/g, ' blank ')}>
      {shown.split(' ').map((w, wi) => {
        const start = at;
        at += w.length + 1;
        return (
          <span key={wi} class="hm-wordpart">
            {[...w].map((c, i) => {
              const real = full?.[start + i];
              const hidden = c === '_';
              return (
                <span key={i} class={`hm-tile ${hidden ? (real ? 'missed' : 'blank') : 'found'}`}>
                  {hidden ? (real ?? '') : c}
                </span>
              );
            })}
          </span>
        );
      })}
    </div>
  );
}

export default function Hangman() {
  const win = useWin();
  const phone = isPhone();
  const session: string = win.props.session;
  const saved = useRef<Saved | null>(null);
  saved.current ??= loadSaved(session);
  const [st, setSt] = useState<HmState | null>(saved.current.st);
  const stRef = useRef<HmState | null>(st);
  const secret = useRef<Secret | null>(saved.current.secret);
  const deadline = useRef<number | null>(st?.left != null ? Date.now() + st.left : null);
  const mountedAt = useRef(Date.now());
  const lastHere = useRef(new Map<string, number>());
  const roomRef = useRef<MatchRoom | null>(null);
  const finished = useRef(false);
  const [checks, setChecks] = useState<Record<number, { key: string; v: Verify | null }>>({});
  const [pending, setPending] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [word, setWord] = useState('');
  const [hint, setHint] = useState('');
  const [showWord, setShowWord] = useState(false);
  const [pickErr, setPickErr] = useState('');
  const [solveText, setSolveText] = useState('');

  const persist = () => saveState(session, { st: stRef.current, secret: secret.current });
  const withLeft = (s: HmState): HmState => ({ ...s, left: deadline.current != null ? Math.max(0, deadline.current - Date.now()) : null });

  function adopt(next: HmState) {
    stRef.current = next;
    deadline.current = next.left != null ? Date.now() + next.left : null;
    setSt(next);
    persist();
  }

  /** Changes the state (as the authority) and tells everyone. `until` sets the clock; undefined keeps it. */
  function publish(next: HmState, until?: number | null, k = 'state') {
    if (until !== undefined) deadline.current = until;
    const out = withLeft({ ...next, v: Math.max(next.v, stRef.current?.v ?? 0) + 1 });
    stRef.current = out;
    setSt(out);
    persist();
    roomRef.current?.send(k, { st: out });
  }

  /** Players count as here for the first 15 s after opening the window, until their hellos arrive. */
  const present = (id: string) => !!roomRef.current?.here.has(id) || Date.now() - mountedAt.current < GONE_MS;

  const room = useMatchRoom((from, p) => {
    const cur = stRef.current;
    const r = roomRef.current;
    if (!r) return;
    if (p.k === 'sync?') {
      if (cur && (p.any || r.isHost || authorityOf(cur, present) === r.myId)) r.send('state', { st: withLeft(cur) });
      return;
    }
    if (p.k === 'state' || p.k === 'reveal') {
      if (isHmState(p.st) && r.match?.players.includes(from) && (!cur || p.st.v > cur.v)) adopt(p.st);
      return;
    }
    if ((p.k === 'guess' || p.k === 'solve') && cur?.phase === 'play' && pickerOf(cur) === r.myId) {
      const sec = secret.current;
      if (!sec || sec.r !== cur.round || p.r !== cur.round) return;
      const next = p.k === 'guess' ? applyGuess(cur, from, String(p.letter), sec.word, sec.salt) : applySolve(cur, from, String(p.text ?? ''), sec.word, sec.salt);
      if (!next) return;
      publish(next, next.phase === 'over' ? Date.now() + NEXT_MS : isFree(next) ? null : Date.now() + TURN_MS, 'reveal');
    }
  });
  roomRef.current = room;
  const { match, myId, isHost } = room;

  // Ask for the state until we have it; the host starts the game if nobody has one.
  useEffect(() => {
    if (!match?.started || match.cancelled) return;
    let tries = 0;
    const ask = () => {
      if (!stRef.current) room.send('sync?', tries++ >= 2 ? { any: true } : {});
    };
    ask();
    const t = setInterval(ask, 3000);
    const start = setTimeout(() => {
      const r = roomRef.current;
      if (!stRef.current && r?.isHost && r.match && !r.match.results) publish(newGame(r.match.players), Date.now() + PICK_MS);
    }, 2500);
    return () => {
      clearInterval(t);
      clearTimeout(start);
    };
  }, [match?.started, match?.cancelled]);

  // The clock: countdowns, and the authority's timeouts, skips and drops.
  useEffect(() => {
    const t = setInterval(() => {
      const at = Date.now();
      setNow(at);
      const r = roomRef.current;
      const cur = stRef.current;
      if (!r || !cur) return;
      for (const id of cur.players) if (r.here.has(id) || !lastHere.current.has(id)) lastHere.current.set(id, at);
      if (cur.phase === 'done' || authorityOf(cur, present) !== r.myId) return;
      for (const id of activePlayers(cur)) {
        if (id !== r.myId && at - (lastHere.current.get(id) ?? at) > DROP_MS) {
          const next = dropPlayer(cur, id);
          const clock = next.phase === 'done' ? null : next.phase === 'over' && cur.phase !== 'over' ? at + NEXT_MS : next.turn !== cur.turn && !isFree(next) ? at + TURN_MS : undefined;
          publish(next, clock);
          return;
        }
      }
      const dl = deadline.current;
      const picker = pickerOf(cur);
      if (cur.phase === 'pick') {
        if (!present(picker) || (dl != null && at > dl)) publish(abandonRound(cur), at + NEXT_MS);
      } else if (cur.phase === 'play') {
        if (picker !== r.myId) publish(abandonRound(cur), at + NEXT_MS);
        else if (!isFree(cur) && cur.turn && (!present(cur.turn) || (dl != null && at > dl))) publish(passTurn(cur), at + TURN_MS);
      } else if (cur.phase === 'over' && (dl == null || at > dl)) {
        const next = nextRound(cur);
        publish(next, next.phase === 'pick' ? at + PICK_MS : null);
      }
    }, 500);
    return () => clearInterval(t);
  }, []);

  // Check every finished round's word against its commitment and the answers given.
  useEffect(() => {
    st?.rounds.forEach((r, i) => {
      if (!r.end) return;
      const key = `${r.end}|${r.commit}|${r.word ?? ''}|${r.salt ?? ''}|${r.log.length}`;
      if (checks[i]?.key === key) return;
      void verifyRound(r).then((v) => setChecks((c) => (c[i]?.key === key ? c : { ...c, [i]: { key, v } })));
    });
  }, [st]);

  const checkList = (st?.rounds ?? []).map((r, i) => (r.end ? checks[i]?.v : null));
  const allChecked = !!st && st.rounds.every((r, i) => !r.end || checks[i] !== undefined);
  const scores = st ? scoreBoard(st, checkList) : new Map<string, number>();

  // The host posts the results to the chat.
  useEffect(() => {
    if (st?.phase === 'done' && match?.results) {
      try {
        localStorage.removeItem(KEY(session));
      } catch {
        /* ignore */
      }
    }
    if (!st || st.phase !== 'done' || !isHost || !match || match.results || finished.current || !allChecked) return;
    finished.current = true;
    const pts = (n: number) => `${n} point${n === 1 ? '' : 's'}`;
    void room.finish(ranking(st, scores).map((x) => ({ id: x.id, score: `${pts(x.score)}${st.dropped.includes(x.id) ? ' (left)' : ''}` })));
  }, [st, isHost, allChecked, match?.results]);

  // An answer (or a new round) clears the pending guess; so does a lost one, after a while.
  const logLen = st ? (currentRound(st)?.log.length ?? -1) : -1;
  useEffect(() => setPending(null), [logLen, st?.round, st?.phase]);
  useEffect(() => {
    if (!pending) return;
    const t = setTimeout(() => setPending(null), 5000);
    return () => clearTimeout(t);
  }, [pending]);

  function guess(letter: string) {
    const cur = stRef.current;
    const round = cur && currentRound(cur);
    if (!cur || !round || !canGuess(cur, myId) || pending || roundView(round).used.has(letter)) return;
    setPending(letter);
    room.send('guess', { r: cur.round, letter });
  }

  function solve() {
    const cur = stRef.current;
    const text = normalizeWord(solveText);
    if (!cur || !canGuess(cur, myId) || pending || checkWord(text)) return;
    setPending('solve');
    setSolveText('');
    room.send('solve', { r: cur.round, text });
  }

  async function pick() {
    const cur = stRef.current;
    if (!cur || cur.phase !== 'pick' || pickerOf(cur) !== myId) return;
    const w = normalizeWord(word);
    const err = checkWord(w);
    if (err) return setPickErr(err);
    const salt = randomSalt();
    const commit = await commitWord(w, salt);
    const latest = stRef.current;
    if (!latest || latest.phase !== 'pick' || latest.round !== cur.round) return;
    secret.current = { r: cur.round, word: w, salt };
    setWord('');
    setHint('');
    setPickErr('');
    const next = beginRound(latest, commit, maskOf(w), cleanHint(hint));
    publish(next, isFree(next) ? null : Date.now() + TURN_MS);
  }

  // Physical keyboard: letters guess (when this window is active; always on phones).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!phone && activeWin.value?.id !== win.id) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
      const l = e.key.toUpperCase();
      if (l >= 'A' && l <= 'Z') {
        e.preventDefault();
        guess(l);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!match || !match.started || match.cancelled) {
    return (
      <Lobby room={room}>
        <div class="hm-rules muted">
          Everyone picks a secret word once; the others guess letters{match && match.players.length > 2 ? ' in turn (30 s each)' : ''}. +1 per letter found, +5 for solving, and the
          picker gets +3 if the drawing completes after {MAX_WRONG} misses. The word stays on the picker's device, sealed so everyone can check it afterwards.
        </div>
      </Lobby>
    );
  }
  if (!st) {
    return <div class="pad">{match.results ? 'This game is over. The results are in the chat.' : 'Getting the game from the other players...'}</div>;
  }

  const round = currentRound(st);
  const view = round ? roundView(round) : null;
  const picker = pickerOf(st);
  const amPicker = picker === myId;
  const myTurn = canGuess(st, myId);
  const left = deadline.current != null ? secs(deadline.current - now) : null;
  const check = round?.end ? checks[st.round]?.v : undefined;
  const out = st.dropped.includes(myId);
  const mySecret = amPicker && secret.current?.r === st.round ? secret.current.word : undefined;
  const timed = !isFree(st);

  let status: preact.ComponentChildren;
  if (st.phase === 'pick') {
    status = amPicker ? (
      <b class="hm-you">Your turn to pick a secret word{left != null ? ` (${left} s)` : ''}</b>
    ) : (
      <span>
        <b>{userName(picker)}</b> is picking a word{left != null ? ` (${left} s)` : ''}
      </span>
    );
  } else if (st.phase === 'play') {
    const who = st.turn;
    status = amPicker ? (
      <span>
        Your word. {who ? `${userName(who)} is guessing` : ''}
        {who && timed && left != null ? ` (${left} s)` : ''}
      </span>
    ) : myTurn ? (
      <b class="hm-you">
        {timed ? 'Your turn: guess a letter' : 'Guess a letter'}
        {timed && left != null ? ` (${left} s)` : ''}
      </b>
    ) : (
      <span>
        {who ? `${userName(who)}'s turn` : 'Waiting...'}
        {timed && left != null ? ` (${left} s)` : ''}
      </span>
    );
  } else if (st.phase === 'over' && round) {
    const by = view?.solvedBy;
    const text: Record<string, string> = {
      solved: `${by ? nameOf(by, myId) : 'Someone'} solved it!`,
      revealed: 'Every letter was found!',
      hanged:
        check && !check.ok
          ? "The drawing is complete, but the picker's answers didn't check out."
          : `The drawing is complete: ${amPicker ? 'you win' : `${userName(picker)} wins`} the round.`,
      left: `${userName(picker)} left, so this round is over.`,
      skipped: `${userName(picker)} wasn't here, so their turn to pick was skipped.`,
    };
    status = (
      <span>
        <b>{text[round.end ?? 'left']}</b>
        {left != null && st.round + 1 < st.players.length ? <span class="muted"> Next round in {left} s</span> : null}
      </span>
    );
  } else {
    status = <b>Game over!</b>;
  }

  const board = ranking(st, scores);
  const scoreboard = (
    <div class="hm-score">
      <div class="hm-score-title">Score</div>
      {board.map(({ id, score }) => (
        <div key={id} class={`hm-score-row${id === st.turn ? ' turn' : ''}${st.dropped.includes(id) ? ' gone' : ''}`}>
          <BuddyIcon user={users.value.get(id)} class="hm-score-icon" />
          <span class="hm-score-name">
            {id === picker && st.phase !== 'done' ? '✏ ' : id === st.turn ? '▶ ' : ''}
            {nameOf(id, myId)}
            {st.dropped.includes(id) ? ' (left)' : !room.here.has(id) ? ' (away)' : ''}
          </span>
          <b>{score}</b>
        </div>
      ))}
    </div>
  );

  const wordProps = {
    value: word,
    maxLength: MAX_LEN + 10,
    autoComplete: 'off',
    autoCapitalize: 'characters' as const,
    spellcheck: false,
    autoFocus: true,
    onInput: (e: { currentTarget: HTMLInputElement }) => {
      setWord(e.currentTarget.value);
      setPickErr('');
    },
  };
  let center: preact.ComponentChildren;
  if (st.phase === 'pick' && amPicker) {
    center = (
      <form
        class="hm-pick"
        onSubmit={(e) => {
          e.preventDefault();
          void pick();
        }}
      >
        <label>
          Secret word or phrase (A–Z and spaces, 3–{MAX_LEN}):
          <span class="row hm-pick-row">
            {showWord ? <input type="text" {...wordProps} /> : <input type="password" {...wordProps} />}
            <button type="button" class="btn" onClick={() => setShowWord(!showWord)}>
              {showWord ? 'Hide' : 'Show'}
            </button>
          </span>
        </label>
        <label>
          Category hint (optional):
          <input type="text" value={hint} maxLength={MAX_HINT} placeholder="e.g. Animals" onInput={(e) => setHint(e.currentTarget.value)} />
        </label>
        {pickErr && <div class="hm-err">{pickErr}</div>}
        <button class="btn" type="submit" disabled={!word.trim()}>
          Use this word
        </button>
        <div class="muted">Only a sealed fingerprint of your word is sent. Everyone checks it when the round ends.</div>
      </form>
    );
  } else if (st.phase === 'pick') {
    center = <div class="hm-waiting">✏ {userName(picker)} is thinking of a word...</div>;
  } else if (st.phase === 'done') {
    const top = board[0];
    const tie = !top || board.filter((b) => b.score === top.score).length > 1;
    center = (
      <div class="hm-final">
        <b>{tie ? "It's a tie!" : `${nameOf(top.id, myId)} ${top.id === myId ? 'win' : 'wins'} with ${top.score} points!`}</b>
        <div class="muted">{match.results ? 'The results are in the chat.' : isHost ? 'Posting the results to the chat...' : `${userName(match.host)} will post the results to the chat.`}</div>
      </div>
    );
  } else if (round && round.end === 'skipped') {
    center = <div class="hm-waiting">Skipping {userName(round.picker)}'s round...</div>;
  } else if (round && view) {
    center = (
      <>
        {round.hint && (
          <div class="hm-hint">
            Category: <b>{round.hint}</b>
          </div>
        )}
        <Word round={round} secretWord={mySecret} />
        <div class="hm-misses">
          Misses ({view.wrong}/{MAX_WRONG}): <span class="hm-miss-letters">{view.wrongLetters.join(' ') || '—'}</span>
          {round.log.some((e) => e.t === 'solve' && !e.ok) && <span class="muted"> (wrong solves count too)</span>}
        </div>
        {st.phase === 'over' && round.end !== 'left' && check !== null && (
          <div class={`hm-check${check ? (check.ok ? ' ok' : ' bad') : ''}`}>
            {check === undefined
              ? 'Checking the word...'
              : check.ok
                ? `✔ Checked: the word matches what ${amPicker ? 'you' : userName(round.picker)} committed to, and every answer was right.`
                : `⚠ The picker's answers didn't match their word. ${check.reason ?? ''} This round counts for the guessers.`}
          </div>
        )}
        {st.phase === 'play' && !amPicker && !out && guessersOf(st).includes(myId) && (
          <form
            class="hm-solve row"
            onSubmit={(e) => {
              e.preventDefault();
              solve();
            }}
          >
            <input
              type="text"
              value={solveText}
              placeholder="Know it? Type the whole answer"
              maxLength={MAX_LEN + 10}
              autoComplete="off"
              spellcheck={false}
              disabled={!myTurn}
              onInput={(e) => setSolveText(e.currentTarget.value)}
            />
            <button class="btn" type="submit" disabled={!myTurn || !!pending || !!checkWord(normalizeWord(solveText))}>
              Solve
            </button>
          </form>
        )}
        {pending && <div class="muted">Waiting for {userName(picker)}'s answer...</div>}
      </>
    );
  }

  const showKeys = st.phase === 'play' && !amPicker && !out;
  return (
    <div class={`hm${phone ? ' hm-phone' : ''}`}>
      <div class="hm-top">
        <span class="hm-round">
          Round {Math.min(st.round + 1, st.players.length)} of {st.players.length}
        </span>
        <span class="hm-status">{status}</span>
      </div>
      {out && <div class="hm-banner">You were away too long and are out of this game. You can still watch.</div>}
      <div class="hm-main">
        <div class="hm-draw">
          <Gallows stage={Math.min(view?.wrong ?? 0, MAX_WRONG)} />
        </div>
        <div class="hm-center">{center}</div>
        {scoreboard}
      </div>
      {showKeys && view && (
        <div class="hm-keys" role="group" aria-label="Letters">
          {LETTERS.map((l) => {
            const used = view.used.get(l);
            return (
              <button
                key={l}
                type="button"
                class={`hm-key${used === true ? ' good' : used === false ? ' bad' : ''}${pending === l ? ' pending' : ''}`}
                disabled={used !== undefined || !myTurn || !!pending}
                onClick={() => guess(l)}
              >
                {l}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
