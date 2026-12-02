import './dice.css';
import { useEffect, useRef, useState } from 'preact/hooks';
import { userName, users } from '../../state/store.ts';
import { activeWin } from '../../state/windows.ts';
import { BuddyIcon, isPhone, useWin } from '../components/common.tsx';
import {
  activeOf,
  addCommit,
  addReveal,
  allCommitted,
  allRevealed,
  CAT_HINTS,
  CAT_NAMES,
  type Cat,
  checkReveal,
  commitOf,
  completeRoll,
  currentPlayer,
  type DiceState,
  DROP_MS,
  diceRanking,
  dropDicePlayer,
  isDiceState,
  LOWER,
  legalCats,
  MAX_ROLLS,
  newDiceGame,
  ROUNDS,
  randomSecret,
  rolling,
  STEP_MS,
  scoreFor,
  scoreTurn,
  skipTurn,
  startRoll,
  toggleHold,
  toReveal,
  totals,
  UPPER,
  UPPER_TARGET,
  verifyRoll,
} from './dice-logic.ts';
import { GONE_MS, Lobby, type MatchRoom, useMatchRoom } from './lobby.tsx';

/*
 * Relay messages (all carry the match session):
 *   sync?   {any?}       a player who (re)opened the game asks for the current state
 *   state   {st}         full public state (the authority sends it after every change)
 *   commit  {rid, h}     sha256 of my secret for roll rid
 *   reveal  {rid, s}     my secret for roll rid, sent once the state shows every commitment
 * The authority is the player whose turn it is (they run the roll), otherwise the first player
 * (host first) who's here. Everyone re-checks every finished roll from the commits and reveals.
 */

const KEY = (session: string) => `mol.dice.${session}`;
function loadSaved(session: string): DiceState | null {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY(session)) ?? 'null');
    return isDiceState(v) ? v : null;
  } catch {
    return null;
  }
}
function save(session: string, st: DiceState | null) {
  try {
    localStorage.setItem(KEY(session), JSON.stringify(st));
  } catch {
    /* storage full or blocked: a reload just resyncs from the others */
  }
}

const nameOf = (id: string, myId: string) => (id === myId ? 'You' : userName(id));
const ANIM_MS = 650;

function authorityOf(st: DiceState, present: (id: string) => boolean): string | null {
  const cp = currentPlayer(st);
  if (present(cp) && !st.dropped.includes(cp)) return cp;
  return activeOf(st).find(present) ?? null;
}

const PIPS: Record<number, [number, number][]> = {
  1: [[50, 50]],
  2: [
    [28, 28],
    [72, 72],
  ],
  3: [
    [26, 26],
    [50, 50],
    [74, 74],
  ],
  4: [
    [28, 28],
    [72, 28],
    [28, 72],
    [72, 72],
  ],
  5: [
    [27, 27],
    [73, 27],
    [50, 50],
    [27, 73],
    [73, 73],
  ],
  6: [
    [29, 24],
    [71, 24],
    [29, 50],
    [71, 50],
    [29, 76],
    [71, 76],
  ],
};

/** Our own die face. */
function Die({ value, held, tumbling, i, canHold, onHold }: { value: number; held: boolean; tumbling: boolean; i: number; canHold: boolean; onHold: () => void }) {
  return (
    <button
      type="button"
      class={`dice-die${held ? ' held' : ''}${tumbling ? ' tumble' : ''}`}
      style={{ animationDelay: `${i * 40}ms` }}
      disabled={!canHold}
      aria-pressed={held}
      aria-label={`Die ${i + 1}: ${value}${held ? ', held' : ''}`}
      onClick={onHold}
    >
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <rect x="4" y="4" width="92" height="92" rx="16" class="dice-face" />
        <rect x="4" y="4" width="92" height="92" rx="16" fill="none" stroke="#fff" stroke-width="3" opacity=".7" transform="translate(-2 -2)" />
        {(PIPS[value] ?? []).map(([x, y], k) => (
          <circle key={k} cx={x} cy={y} r="9.5" class={value === 1 ? 'dice-pip one' : 'dice-pip'} />
        ))}
      </svg>
      <span class="dice-held-tag">{held ? 'HELD' : '\u00a0'}</span>
    </button>
  );
}

export default function Dice() {
  const win = useWin();
  const phone = isPhone();
  const session: string = win.props.session;
  const [st, setSt] = useState<DiceState | null>(() => loadSaved(session));
  const stRef = useRef<DiceState | null>(st);
  const deadline = useRef<number | null>(st?.left != null ? Date.now() + st.left : null);
  const mountedAt = useRef(Date.now());
  const lastHere = useRef(new Map<string, number>());
  const roomRef = useRef<MatchRoom | null>(null);
  const secrets = useRef(new Map<string, string>());
  const sentCommit = useRef(new Set<string>());
  const sentReveal = useRef(new Set<string>());
  const finishing = useRef<string | null>(null);
  const finished = useRef(false);
  const [checked, setChecked] = useState<{ rid: string; ok: boolean; reason?: string } | null>(null);
  const [anim, setAnim] = useState<{ rid: string; until: number } | null>(null);
  const [tumble, setTumble] = useState<number[] | null>(null);
  const [, setNow] = useState(0);

  const withLeft = (s: DiceState): DiceState => ({ ...s, left: deadline.current != null ? Math.max(0, deadline.current - Date.now()) : null });

  function adopt(next: DiceState) {
    stRef.current = next;
    deadline.current = next.left != null ? Date.now() + next.left : null;
    setSt(next);
    save(session, next);
  }

  /** Changes the state (as the authority) and tells everyone. `until` sets the step clock; undefined keeps it. */
  function publish(next: DiceState, until?: number | null) {
    if (until !== undefined) deadline.current = until;
    const out = withLeft({ ...next, v: Math.max(next.v, stRef.current?.v ?? 0) + 1 });
    stRef.current = out;
    setSt(out);
    save(session, out);
    roomRef.current?.send('state', { st: out });
  }

  const present = (id: string) => !!roomRef.current?.here.has(id) || Date.now() - mountedAt.current < GONE_MS;
  const amAuthority = (cur: DiceState) => authorityOf(cur, present) === roomRef.current?.myId;

  function onCommit(from: string, rid: unknown, h: unknown) {
    const cur = stRef.current;
    if (!cur || !amAuthority(cur)) return;
    const next = addCommit(cur, from, rid, h);
    if (!next) return;
    if (allCommitted(next.roll!)) publish(toReveal(next), Date.now() + STEP_MS);
    else publish(next);
  }

  async function onReveal(from: string, rid: unknown, s: unknown) {
    const cur = stRef.current;
    if (!cur?.roll || cur.roll.id !== rid || typeof s !== 'string' || !amAuthority(cur)) return;
    if (!(await checkReveal(s, cur.roll.commits[from]))) return;
    const latest = stRef.current;
    const next = latest && addReveal(latest, from, rid, s);
    if (!next) return;
    if (allRevealed(next.roll!)) await finishRoll(next);
    else publish(next);
  }

  async function finishRoll(cur: DiceState) {
    const rid = cur.roll?.id;
    if (!rid || finishing.current === rid) return;
    finishing.current = rid;
    const done = await completeRoll(cur);
    const latest = stRef.current;
    if (latest?.roll?.id === rid && latest.roll.stage === 'reveal') publish(done, null);
  }

  const room = useMatchRoom((from, p) => {
    const cur = stRef.current;
    const r = roomRef.current;
    if (!r) return;
    if (p.k === 'sync?') {
      if (cur && (p.any || r.isHost || amAuthority(cur))) r.send('state', { st: withLeft(cur) });
    } else if (p.k === 'state') {
      if (isDiceState(p.st) && r.match?.players.includes(from) && (!cur || p.st.v > cur.v)) adopt(p.st);
    } else if (p.k === 'commit') {
      onCommit(from, p.rid, p.h);
    } else if (p.k === 'reveal') {
      void onReveal(from, p.rid, p.s);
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
      if (!stRef.current && r?.isHost && r.match && !r.match.results) publish(newDiceGame(r.match.players), null);
    }, 2500);
    return () => {
      clearInterval(t);
      clearTimeout(start);
    };
  }, [match?.started, match?.cancelled]);

  // Take part in rolls: commit to a fresh secret, then reveal it once everyone has committed.
  useEffect(() => {
    const r = st?.roll;
    if (!st || !r || r.stage === 'done' || !r.parts.includes(myId)) return;
    const auth = amAuthority(st);
    if (r.stage === 'commit' && !r.commits[myId] && !sentCommit.current.has(r.id)) {
      sentCommit.current.add(r.id);
      const s = randomSecret();
      secrets.current.set(r.id, s);
      void commitOf(s).then((h) => (auth ? onCommit(myId, r.id, h) : room.send('commit', { rid: r.id, h })));
    } else if (r.stage === 'reveal' && r.commits[myId] && r.reveals[myId] === undefined && !sentReveal.current.has(r.id)) {
      const s = secrets.current.get(r.id);
      if (!s) return;
      sentReveal.current.add(r.id);
      if (auth) void onReveal(myId, r.id, s);
      else room.send('reveal', { rid: r.id, s });
    }
  }, [st]);

  // Everyone checks every finished roll, and the dice tumble for a moment.
  const doneRid = st?.roll?.stage === 'done' ? st.roll.id : null;
  useEffect(() => {
    const r = stRef.current?.roll;
    if (!doneRid || !r || !stRef.current) return;
    void verifyRoll(r, stRef.current.players).then((v) => setChecked({ rid: doneRid, ...v }));
    if (Date.now() - mountedAt.current > 1000) setAnim({ rid: doneRid, until: Date.now() + ANIM_MS });
  }, [doneRid]);

  const isRolling = !!st && rolling(st);
  const animating = isRolling || (!!anim && anim.until > Date.now());
  useEffect(() => {
    if (!animating) {
      setTumble(null);
      return;
    }
    const t = setInterval(() => {
      setTumble([0, 0, 0, 0, 0].map(() => 1 + Math.floor(Math.random() * 6)));
      if (anim && !isRolling && anim.until <= Date.now()) setAnim(null);
    }, 80);
    return () => clearInterval(t);
  }, [animating, anim]);

  // The clock: the authority's timeouts, skips and drops.
  useEffect(() => {
    const t = setInterval(() => {
      const at = Date.now();
      setNow(at);
      const r = roomRef.current;
      const cur = stRef.current;
      if (!r || !cur) return;
      for (const id of cur.players) if (r.here.has(id) || !lastHere.current.has(id)) lastHere.current.set(id, at);
      if (cur.phase === 'done' || !amAuthority(cur)) return;
      for (const id of activeOf(cur)) {
        if (id !== r.myId && at - (lastHere.current.get(id) ?? at) > DROP_MS) {
          publish(dropDicePlayer(cur, id));
          return;
        }
      }
      if (currentPlayer(cur) !== r.myId) {
        publish(skipTurn(cur), null);
        return;
      }
      const roll = cur.roll;
      if (!roll || roll.stage === 'done') return;
      const late = deadline.current != null && at > deadline.current;
      if (roll.stage === 'commit' && (allCommitted(roll) || late)) publish(toReveal(cur), at + STEP_MS);
      else if (roll.stage === 'reveal' && (allRevealed(roll) || late)) void finishRoll(cur);
    }, 500);
    return () => clearInterval(t);
  }, []);

  // The host posts the results to the chat.
  useEffect(() => {
    if (st?.phase === 'done' && match?.results) {
      try {
        localStorage.removeItem(KEY(session));
      } catch {
        /* ignore */
      }
    }
    if (!st || st.phase !== 'done' || !isHost || !match || match.results || finished.current) return;
    finished.current = true;
    void room.finish(diceRanking(st).map((x) => ({ id: x.id, score: `${x.score} points${st.dropped.includes(x.id) ? ' (left)' : ''}` })));
  }, [st, isHost, match?.results]);

  const myTurn = !!st && st.phase === 'play' && currentPlayer(st) === myId && amAuthority(st);
  const canRoll = myTurn && !isRolling && st.rolls < MAX_ROLLS;
  const canHold = myTurn && !isRolling && st.rolls >= 1 && st.rolls < MAX_ROLLS;
  const canScore = myTurn && !isRolling && st.rolls >= 1;

  function roll() {
    const cur = stRef.current;
    if (!cur || currentPlayer(cur) !== myId || rolling(cur) || cur.rolls >= MAX_ROLLS) return;
    const parts = activeOf(cur).filter(present);
    const next = startRoll(cur, parts, `${cur.turnNo}.${cur.rolls + 1}.${randomSecret().slice(0, 8)}`);
    if (next) publish(next, Date.now() + STEP_MS);
  }
  function hold(i: number) {
    const cur = stRef.current;
    const next = cur && currentPlayer(cur) === myId ? toggleHold(cur, i) : null;
    if (next) publish(next);
  }
  function take(cat: Cat) {
    const cur = stRef.current;
    const next = cur && currentPlayer(cur) === myId ? scoreTurn(cur, cat) : null;
    if (next) publish(next, null);
  }

  // Keyboard: Space/R rolls, 1–5 hold dice (when this window is active; always on phones).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!phone && activeWin.value?.id !== win.id) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === ' ' || e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        roll();
      } else if (e.key >= '1' && e.key <= '5') {
        e.preventDefault();
        hold(Number(e.key) - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!match || !match.started || match.cancelled) {
    return (
      <Lobby room={room}>
        <div class="dice-rules muted">
          {ROUNDS} rounds. Each turn, roll five dice up to {MAX_ROLLS} times, holding the ones you like, then fill one box on your scorecard. Every roll is made from secrets all the
          players add, so nobody can pick the result and everyone can check it.
        </div>
      </Lobby>
    );
  }
  if (!st) {
    return <div class="pad">{match.results ? 'This game is over. The results are in the chat.' : 'Getting the game from the other players...'}</div>;
  }

  const cp = currentPlayer(st);
  const myCard = st.cards[myId] ?? {};
  const legal = canScore ? legalCats(myCard, st.dice) : [];
  const roll0 = st.roll;
  const waitingFor = roll0 && roll0.stage !== 'done' ? roll0.parts.filter((p) => (roll0.stage === 'commit' ? !roll0.commits[p] : roll0.reveals[p] === undefined)) : [];
  const left = deadline.current != null ? Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000)) : null;
  const shown = st.dice.map((d, i) => (tumble && !(roll0?.held[i] ?? st.held[i]) ? tumble[i] : d));
  const board = diceRanking(st);
  const out = st.dropped.includes(myId);

  let status: preact.ComponentChildren;
  if (st.phase === 'done') {
    const top = board[0];
    const tie = !top || board.filter((b) => b.score === top.score).length > 1;
    status = <b>Game over! {tie ? "It's a tie." : `${nameOf(top.id, myId)} ${top.id === myId ? 'win' : 'wins'} with ${top.score}.`}</b>;
  } else if (cp === myId) {
    status = <b class="dice-you">Your turn{st.rolls ? `: roll ${st.rolls} of ${MAX_ROLLS}` : ''}</b>;
  } else {
    status = (
      <span>
        <b>{userName(cp)}</b>'s turn{st.rolls ? `: roll ${st.rolls} of ${MAX_ROLLS}` : ''}
        {!room.here.has(cp) ? ' (away)' : ''}
      </span>
    );
  }

  let fair: preact.ComponentChildren = null;
  if (roll0 && roll0.stage !== 'done') {
    fair = (
      <span class="muted">
        🎲 {roll0.stage === 'commit' ? 'Collecting sealed secrets' : 'Opening secrets'}
        {waitingFor.length ? ` from ${waitingFor.map((p) => nameOf(p, myId)).join(', ')}` : ''}
        {left != null ? ` (${left} s)` : ''}
      </span>
    );
  } else if (roll0?.stage === 'done' && checked?.rid === roll0.id) {
    const n = Object.keys(roll0.reveals).length;
    fair = checked.ok ? (
      <span class="dice-fair ok" title="Every secret matched its sealed commitment, and the dice follow from them.">
        ✔ Fair roll, checked: made from {n} player{n === 1 ? "'s" : "s'"} secrets
        {roll0.skipped.length ? ` (${roll0.skipped.map((p) => nameOf(p, myId)).join(', ')} skipped)` : ''}
      </span>
    ) : (
      <span class="dice-fair bad">⚠ This roll doesn't check out: {checked.reason}</span>
    );
  }

  const cell = (p: string, c: Cat) => {
    const v = st.cards[p]?.[c];
    if (v !== undefined) return <td class={`dice-val${p === myId ? ' mine' : ''}`}>{v}</td>;
    if (p === myId && canScore) {
      if (!legal.includes(c)) return <td class="dice-val mine closed" />;
      const pts = scoreFor(c, st.dice, myCard);
      return (
        <td class="dice-val mine">
          <button type="button" class={`dice-opt${pts ? '' : ' zero'}`} title={`Take ${pts} in ${CAT_NAMES[c]}`} onClick={() => take(c)}>
            {pts}
          </button>
        </td>
      );
    }
    return <td class={`dice-val${p === myId ? ' mine' : ''}`} />;
  };
  const sumRow = (label: string, f: (p: string) => number | string, cls = '') => (
    <tr class={`dice-sum ${cls}`}>
      <th scope="row">{label}</th>
      {st.players.map((p) => (
        <td key={p} class={`dice-val${p === myId ? ' mine' : ''}`}>
          {f(p)}
        </td>
      ))}
    </tr>
  );
  const catRows = (cats: readonly Cat[]) =>
    cats.map((c) => (
      <tr key={c}>
        <th scope="row" title={CAT_HINTS[c]}>
          {CAT_NAMES[c]}
        </th>
        {st.players.map((p) => cell(p, c))}
      </tr>
    ));
  const t = (p: string) => totals(st.cards[p] ?? {}, st.extra[p] ?? 0);

  return (
    <div class={`dice${phone ? ' dice-phone' : ''}`}>
      <div class="dice-top">
        <span class="dice-round">
          Round {Math.min(st.round, ROUNDS)} of {ROUNDS}
        </span>
        <span class="dice-status">{status}</span>
      </div>
      {out && <div class="dice-banner">You were away too long and are out of this game. You can still watch.</div>}
      <div class="dice-body">
        <div class="dice-card-wrap">
          <table class="dice-card">
            <thead>
              <tr>
                <th />
                {st.players.map((p) => (
                  <th key={p} class={`${p === cp && st.phase === 'play' ? 'turn' : ''}${st.dropped.includes(p) ? ' gone' : ''}`} title={userName(p)}>
                    <BuddyIcon user={users.value.get(p)} class="dice-icon" />
                    <span>{nameOf(p, myId)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {catRows(UPPER)}
              {sumRow('Upper total', (p) => `${t(p).upper}/${UPPER_TARGET}`)}
              {sumRow('Bonus', (p) => t(p).bonus || '')}
              {catRows(LOWER)}
              {sumRow('Extra High Fives', (p) => t(p).fiveBonus || '')}
              {sumRow('Total', (p) => t(p).total, 'grand')}
            </tbody>
          </table>
        </div>
        {!phone && (
          <div class="dice-log" aria-live="polite">
            {st.log
              .slice(-12)
              .reverse()
              .map(([who, text], i) => (
                <div key={st.log.length - i}>
                  <b>{nameOf(who, myId)}</b> {text}
                </div>
              ))}
          </div>
        )}
      </div>
      <div class="dice-tray">
        {st.phase === 'play' ? (
          <>
            <div class="dice-row">
              {shown.map((d, i) => (
                <Die key={i} i={i} value={d} held={roll0 && roll0.stage !== 'done' ? roll0.held[i] : st.held[i]} tumbling={!!tumble} canHold={canHold} onHold={() => hold(i)} />
              ))}
            </div>
            <div class="dice-actions">
              <button type="button" class="btn dice-roll" disabled={!canRoll} onClick={roll}>
                {isRolling ? 'Rolling...' : st.rolls === 0 ? 'Roll' : `Roll again (${MAX_ROLLS - st.rolls} left)`}
              </button>
              <span class="dice-hint">
                {myTurn
                  ? st.rolls === 0
                    ? 'Roll the dice to start your turn.'
                    : st.rolls < MAX_ROLLS
                      ? `Tap dice to hold them${phone ? '' : ' (keys 1–5)'}, roll again, or pick a box on your scorecard.`
                      : 'Pick a box on your scorecard.'
                  : phone && st.log.length
                    ? `${nameOf(st.log[st.log.length - 1][0], myId)} ${st.log[st.log.length - 1][1]}`
                    : ''}
              </span>
            </div>
            <div class="dice-fairline">{fair}</div>
          </>
        ) : (
          <div class="dice-final">
            <ol>
              {board.map((b) => (
                <li key={b.id}>
                  {nameOf(b.id, myId)}: <b>{b.score}</b>
                  {st.dropped.includes(b.id) ? ' (left)' : ''}
                </li>
              ))}
            </ol>
            <div class="muted">{match.results ? 'The results are in the chat.' : isHost ? 'Posting the results to the chat...' : `${userName(match.host)} will post the results to the chat.`}</div>
          </div>
        )}
      </div>
    </div>
  );
}
