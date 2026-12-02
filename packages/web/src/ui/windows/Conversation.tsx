import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { FileRef } from '@mol/shared/content';
import type { Conversation } from '@mol/shared/protocol';
import { isEmptyRich, SMILEYS } from '@mol/shared/rich';
import { meterColor, meterLevel, METER_BARS, refill, sendCost, waitMs } from '@mol/shared/rate';
import { errorText } from '../../lib/api.ts';
import { domToRich, runCss } from '../../lib/editor.ts';
import { downloadToBlob, formatBytes, saveFile, uploadEncrypted } from '../../lib/files.ts';
import { isImage, prepareImage } from '../../lib/images.ts';
import { type LibraryItem, libraryUrl, libraryVersion, listLibrary, shareToLibrary, stripPhotoMetadata } from '../../lib/library.ts';
import {
  addSystemLine,
  convTitle,
  leaveRoom,
  loadHistory,
  markRead,
  sendContent,
  sendText,
  sendTyping,
  setBlocked,
  warnUser,
} from '../../state/chat.ts';
import {
  blocks,
  type ChatMsg,
  conversations,
  convMessages,
  keyChanged,
  me,
  sendRate,
  typing,
  userName,
  users,
  vault,
} from '../../state/store.ts';
import { activeWin, openWin } from '../../state/windows.ts';
import { GameLine, GamesButton, gameMenuItems } from '../games/multi.tsx';
import {
  ActionMenu,
  BuddyIcon,
  ColorPicker,
  fmtTime,
  isPhone,
  type MenuItem,
  MenuBar,
  RichView,
  SmileyPicker,
  ui,
  useClose,
  useLongPress,
  useOutsideClose,
  useWin,
  WinCtx,
} from '../components/common.tsx';

// ---------------------------------------------------------------- send-rate meter

/** Spends one message locally right away; the server's 'rate' update corrects it moments later. */
function spendRate(): boolean {
  const now = Date.now();
  const r = sendRate.value;
  const cost = sendCost(me.value?.warning ?? 0);
  const tokens = refill(r, now);
  if (tokens < cost) return false;
  sendRate.value = { tokens: tokens - cost, cost, at: now };
  return true;
}

/** Re-renders a few times a second while the bucket refills. */
function useRateTick() {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(t);
  }, []);
  const cost = sendCost(me.value?.warning ?? 0);
  const r = { ...sendRate.value, cost };
  return { level: meterLevel(refill(r, Date.now()), cost), wait: waitMs(r, Date.now()) };
}

const TOO_FAST = 'You are sending messages too fast. Wait for the bars to refill.';

function RateMeter() {
  const { level } = useRateTick();
  const color = meterColor(level);
  return (
    <div class="meter" title={`Send rate: ${level} of ${METER_BARS}`} data-level={level}>
      {Array.from({ length: METER_BARS }, (_, i) => (
        <i key={i} class={`${i < level ? 'on' : ''} ${color === 'ok' ? '' : color}`} />
      ))}
    </div>
  );
}

/** The Send button: held (not failed) while you're over the send rate. */
function SendButton({ disabled }: { disabled?: boolean }) {
  const { wait } = useRateTick();
  const held = wait > 0;
  return (
    <button
      class={`tool-btn send-btn ${held ? 'held' : ''}`}
      disabled={disabled || held}
      title={held ? TOO_FAST : 'Send'}
      onClick={() => void currentSend?.()}
    >
      <img src={ui('send')} alt="" />
      Send
      <RateMeter />
    </button>
  );
}
// ---------------------------------------------------------------- transcript

function FileCard({ file, convId, msgId }: { file: FileRef; convId: string; msgId: string }) {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const isPic = file.mime.startsWith('image/');
  // Thumbnails are still frames, so small GIFs are decrypted right away and shown animated in the chat.
  const [animated, setAnimated] = useState<string | null>(null);
  useEffect(() => {
    if (file.mime !== 'image/gif' || file.size > 3 * 1024 * 1024) return;
    let url: string | null = null;
    let live = true;
    void downloadToBlob(file)
      .then((b) => {
        url = URL.createObjectURL(b);
        if (live) setAnimated(url);
        else URL.revokeObjectURL(url);
      })
      .catch(() => undefined);
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file.id]);
  const run = async (fn: () => Promise<void>) => {
    setError('');
    setProgress(0);
    try {
      await fn();
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError(errorText(e));
    } finally {
      setProgress(null);
    }
  };
  // Pictures open in MOL's own viewer (full screen on phones), decrypted on this device only.
  const view = () => openWin('picture', { convId, msgId }, { key: 'picture' });
  return (
    <span class="file-card">
      {file.thumb && (
        <img
          class="thumb"
          src={animated ?? `data:image/jpeg;base64,${file.thumb}`}
          alt={file.name}
          onClick={() => view()}
          title="Open full picture"
        />
      )}
      <span>
        <img src={ui(isPic ? 'image' : 'file')} width={16} height={16} alt="" style={{ verticalAlign: '-3px' }} /> <b>{file.name}</b>{' '}
        <span class="muted">({formatBytes(file.size)})</span>
      </span>
      <span class="row">
        {isPic && (
          <button class="btn" style={{ minWidth: 0 }} onClick={() => view()}>
            Open
          </button>
        )}
        <button class="btn" style={{ minWidth: 0 }} disabled={progress !== null} onClick={() => void run(() => saveFile(file, (d, t) => setProgress(t ? d / t : 0)))}>
          Save
        </button>
        {progress !== null && <span class="muted">{Math.round(progress * 100)}%</span>}
      </span>
      {error && <span class="err">{error}</span>}
    </span>
  );
}

function Line({ m, room }: { m: ChatMsg; room: boolean }) {
  if (m.system) return <div class="line sys">{m.system}</div>;
  if (m.content?.type === 'game') return <GameLine m={m} />;
  if (m.content?.type === 'link') {
    return (
      <div class="line sys">
        {m.senderId === me.value?.id ? 'You' : userName(m.senderId)} made an invite link for this room (expires{' '}
        {new Date(m.content.link.expiresAt).toLocaleDateString()}).
      </div>
    );
  }
  const mine = m.senderId === me.value?.id;
  const name = mine ? me.value!.displayName : userName(m.senderId);
  const auto = m.content?.type === 'text' && m.content.auto;
  const ts = vault.value.prefs.timestamps ? <span class="ts">({fmtTime(m.createdAt)})</span> : null;
  const showIcon = room || isPhone();
  return (
    <div class={`line ${m.pending ? 'pending' : ''} ${showIcon ? 'with-icon' : ''}`} data-msg={m.id} data-sender={m.senderId}>
      {showIcon && <BuddyIcon class="msg-icon" user={users.value.get(m.senderId)} />}
      {ts}
      <span class={`who ${mine ? 'me' : 'them'}`}>
        {name}
        {auto ? ' <AUTO-RESPONSE>' : ''}
      </span>
      :{' '}
      {m.error ? (
        <span class="bad">[{m.error}]</span>
      ) : m.content?.type === 'text' ? (
        <RichView rich={m.content.rich} />
      ) : m.content?.type === 'file' ? (
        <>
          {m.content.rich && <RichView rich={m.content.rich} />}
          <FileCard file={m.content.file} convId={m.convId} msgId={m.id} />
        </>
      ) : null}
      {m.failed && <div class="failed">⚠ {m.failed}</div>}
    </div>
  );
}

function Transcript({ convId, room }: { convId: string; room: boolean }) {
  const msgs = convMessages(convId).value;
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [more, setMore] = useState(true);
  const [loading, setLoading] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [msgs.length, msgs[msgs.length - 1]?.id, msgs[msgs.length - 1]?.pending]);

  // When the keyboard opens the transcript gets shorter; keep the newest message in view.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const keep = () => {
      const el = ref.current;
      if (el && stick.current) requestAnimationFrame(() => (el.scrollTop = el.scrollHeight));
    };
    // On a phone, tapping the message box jumps to the newest message (and keeps it there as the keyboard opens).
    const onFocus = (e: FocusEvent) => {
      const el = ref.current;
      const t = e.target as HTMLElement;
      if (!el || !isPhone() || !t.closest?.('.compose')) return;
      if (el.parentElement?.closest('.im, .room') !== t.closest('.im, .room')) return;
      stick.current = true;
      requestAnimationFrame(() => (el.scrollTop = el.scrollHeight));
    };
    vv.addEventListener('resize', keep);
    document.addEventListener('focusin', onFocus);
    return () => {
      vv.removeEventListener('resize', keep);
      document.removeEventListener('focusin', onFocus);
    };
  }, []);

  const onScroll = async () => {
    const el = ref.current!;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (el.scrollTop < 20 && more && !loading && msgs.length >= 50) {
      setLoading(true);
      const h = el.scrollHeight;
      const n = await loadHistory(convId, true).catch(() => 0);
      if (n < 100) setMore(false);
      requestAnimationFrame(() => (el.scrollTop = el.scrollHeight - h));
      setLoading(false);
    }
  };

  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[]; title?: string } | null>(null);
  const openMenu = (x: number, y: number, target: EventTarget | null) => {
    const line = (target as HTMLElement | null)?.closest?.('.line') as HTMLElement | null;
    const myId = me.value?.id;
    let who = line?.dataset.sender;
    if (!who || who === myId) {
      const c = conversations.value.get(convId);
      who = !room && c ? c.members.find((m) => m !== myId) : undefined;
    }
    const selected = window.getSelection()?.toString() ?? '';
    const copyText = selected || line?.innerText || '';
    const blocked = !!who && blocks.value.has(who);
    const warn = async (anonymous: boolean) => {
      if (!who) return;
      try {
        const level = await warnUser(who, anonymous);
        addSystemLine(convId, `You warned ${userName(who)}${anonymous ? ' anonymously' : ''}. Their warning level is now ${level}%.`);
      } catch (e) {
        addSystemLine(convId, errorText(e));
      }
    };
    setMenu({
      x,
      y,
      title: who ? userName(who) : undefined,
      items: [
        { label: 'Copy', disabled: !copyText, onClick: () => void navigator.clipboard?.writeText(copyText).catch(() => undefined) },
        {
          label: 'Select All',
          onClick: () => {
            const r = document.createRange();
            r.selectNodeContents(ref.current!);
            const s = window.getSelection();
            s?.removeAllRanges();
            s?.addRange(r);
          },
        },
        { sep: true, hidden: !who },
        { label: 'Get Info', hidden: !who, onClick: () => who && openWin('info', { userId: who }, { key: `info:${who}` }) },
        { label: 'Warn', hidden: !who, onClick: () => void warn(false) },
        { label: 'Warn anonymously', hidden: !who, onClick: () => void warn(true) },
        {
          label: blocked ? 'Unblock' : 'Block',
          hidden: !who,
          onClick: () => {
            if (!who) return;
            if (!blocked && !confirm(`Block ${userName(who)}? They won't be able to see you online or send you IMs.`)) return;
            void setBlocked(who, !blocked)
              .then(() => addSystemLine(convId, `${userName(who!)} is ${blocked ? 'no longer' : 'now'} blocked.`))
              .catch((e) => addSystemLine(convId, errorText(e)));
          },
        },
      ],
    });
  };
  const lp = useLongPress((x, y) => openMenu(x, y, document.elementFromPoint(x, y)));

  return (
    <>
    <div
      class="transcript"
      ref={ref}
      onScroll={() => void onScroll()}
      role="log"
      aria-live="polite"
      onContextMenu={(e) => {
        if ((e.target as HTMLElement).closest('a')) return;
        e.preventDefault();
        openMenu(e.clientX, e.clientY, e.target);
      }}
      onPointerDown={lp.onPointerDown}
      onPointerUp={lp.onPointerUp}
      onPointerCancel={lp.onPointerCancel}
      onPointerMove={lp.onPointerMove}
    >
      {loading && <div class="sys">Loading older messages...</div>}
      {msgs.map((m) => (
        <Line key={m.id} m={m} room={room} />
      ))}
    </div>
    {menu && <ActionMenu at={menu} title={menu.title} items={menu.items} onClose={() => setMenu(null)} />}
    </>
  );
}

// ---------------------------------------------------------------- composer

type UploadEntry = { name: string; pct: number };

/** Encrypts and sends files into a conversation (used by the composer and the buddy list's Send File). */
export async function sendFilesTo(
  convId: string,
  files: FileList | File[],
  asPicture: boolean,
  hooks: { start?: (e: UploadEntry) => void; progress?: (e: UploadEntry, pct: number) => void; done?: (e: UploadEntry) => void } = {},
): Promise<void> {
  for (const f of Array.from(files)) {
    const entry = { name: f.name, pct: 0 };
    hooks.start?.(entry);
    try {
      const prepared = asPicture || isImage(f) ? await prepareImage(f) : { blob: f, name: f.name, mime: f.type || 'application/octet-stream' };
      const ref = await uploadEncrypted(
        convId,
        prepared.blob,
        { name: prepared.name, mime: prepared.mime, thumb: 'thumb' in prepared ? prepared.thumb : undefined, w: 'w' in prepared ? prepared.w : undefined, h: 'h' in prepared ? prepared.h : undefined },
        (d, t) => hooks.progress?.(entry, t ? d / t : 1),
      );
      await sendContent(convId, { v: 1, type: 'file', file: ref });
    } catch (e) {
      addSystemLine(convId, `Could not send ${f.name}: ${errorText(e)}`);
    } finally {
      hooks.done?.(entry);
    }
  }
}
/** Shared pictures and GIFs that everyone on MOL uploaded. Sending one still goes end-to-end encrypted. */
function LibraryPicker({ onSend, onClose }: { onSend: (file: File) => void; onClose: () => void }) {
  const ref = useOutsideClose(true, onClose);
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [msg, setMsg] = useState('');
  const up = useRef<HTMLInputElement>(null);
  const reload = () => void listLibrary('picture').then(setItems).catch((e) => setMsg(errorText(e)));
  useEffect(reload, [libraryVersion.value]);
  const send = async (it: LibraryItem) => {
    const blob = await (await fetch(libraryUrl(it.id), { credentials: 'same-origin' })).blob();
    const ext = it.mime.split('/')[1].replace('jpeg', 'jpg');
    onSend(new File([blob], `${it.name}.${ext}`, { type: it.mime }));
    onClose();
  };
  const share = async (f: File) => {
    setMsg('');
    try {
      const clean = await stripPhotoMetadata(f);
      await shareToLibrary('picture', clean, f.name.replace(/\.[^.]+$/, ''));
      reload();
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  return (
    <div class="picker library" ref={ref} style={{ bottom: '100%', left: '4px' }}>
      <b>MOL Library: pictures & GIFs</b>
      <div class="lib-grid">
        {items === null && <span class="muted">Loading...</span>}
        {items?.length === 0 && <span class="muted">Nothing shared yet. Be the first!</span>}
        {items?.map((it) => (
          <button key={it.id} title={`${it.name} (from ${userName(it.ownerId)})`} onClick={() => void send(it)}>
            <img src={libraryUrl(it.id)} alt={it.name} loading="lazy" />
          </button>
        ))}
      </div>
      <div class="row">
        <button class="btn" onClick={() => up.current?.click()}>
          Share a picture...
        </button>
        <span class="muted" style={{ fontSize: '11px' }}>
          Everyone on MOL can see and use it.
        </span>
      </div>
      {msg && <div class="err">{msg}</div>}
      <input
        ref={up}
        type="file"
        accept="image/gif,image/png,image/jpeg,image/webp"
        hidden
        onChange={(e) => {
          const t = e.target as HTMLInputElement;
          const f = t.files?.[0];
          t.value = '';
          if (f) void share(f);
        }}
      />
    </div>
  );
}

const SIZE_STEPS = [2, 3, 5];

function Composer({ convId, disabled, onSent }: { convId: string; disabled?: string; onSent?: () => void }) {
  const ed = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const picInput = useRef<HTMLInputElement>(null);
  const [picker, setPicker] = useState<null | 'smiley' | 'fg' | 'bg' | 'library'>(null);
  const [showFmt, setShowFmt] = useState(!isPhone());
  const [attachMenu, setAttachMenu] = useState<{ x: number; y: number } | null>(null);
  const [uploads, setUploads] = useState<{ name: string; pct: number }[]>([]);
  const [fg, setFg] = useState(vault.value.prefs.font.color ?? '#000000');
  const [bgc, setBgc] = useState('#ffff00');
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const base = vault.value.prefs.font;
  const phone = isPhone();
  const win = useContext(WinCtx);

  useEffect(() => {
    try {
      document.execCommand('styleWithCSS', false, 'false');
    } catch {
      /* not supported */
    }
    // Don't pull the keyboard into a window that opened in the background.
    if (!phone && (!win || activeWin.value?.id === win.id)) ed.current?.focus();
  }, []);

  const exec = (cmd: string, val?: string) => {
    ed.current?.focus();
    document.execCommand(cmd, false, val);
  };

  const onInput = () => {
    sendTyping(convId, 'typing');
    if (typingTimer.current) clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => {
      const empty = !ed.current?.textContent?.trim() && !ed.current?.querySelector('img');
      sendTyping(convId, empty ? 'none' : 'entered');
    }, 4000);
  };

  const send = async () => {
    const el = ed.current;
    if (!el || disabled) return;
    const rich = domToRich(el, base);
    if (isEmptyRich(rich)) return;
    // Over the send rate: keep the text and say so, instead of a failed send.
    if (!spendRate()) {
      el.title = TOO_FAST;
      setTimeout(() => (el.title = ''), 3000);
      return;
    }
    el.innerHTML = '';
    sendTyping(convId, 'none');
    if (typingTimer.current) clearTimeout(typingTimer.current);
    onSent?.();
    await sendText(convId, rich).catch(() => undefined);
  };

  const sendFiles = (files: FileList | File[], asPicture: boolean) =>
    sendFilesTo(convId, files, asPicture, {
      start: (entry) => setUploads((u) => [...u, entry]),
      progress: (entry, pct) => setUploads((u) => u.map((x) => (x === entry ? { ...x, pct } : x))),
      done: (entry) => setUploads((u) => u.filter((x) => x !== entry)),
    });

  // Close any menu first and restore focus when the native picker is cancelled.
  const pick = (input: HTMLInputElement | null) => {
    setPicker(null);
    setAttachMenu(null);
    input?.click();
  };
  const onPickerCancel = () => {
    if (!phone) ed.current?.focus();
  };

  const insertSmiley = (id: string) => {
    const s = SMILEYS.find((x) => x.id === id);
    exec('insertHTML', `<img class="smiley" data-smiley="${id}" src="/smileys/${id}.png" alt="${s?.codes[0] ?? ''}">`);
    onInput();
  };

  const addLink = () => {
    const url = prompt('Link address (https://...)', 'https://');
    if (!url || !/^(https?:\/\/|mailto:)/i.test(url)) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) exec('createLink', url);
    else exec('insertHTML', `<a href="${url.replace(/"/g, '%22')}">${url.replace(/[<>&]/g, '')}</a>&nbsp;`);
  };

  const sizeStep = (dir: -1 | 0 | 1) => exec('fontSize', String(dir === 0 ? 3 : SIZE_STEPS[dir + 1]));

  const fmtbar = (
    <div class="fmtbar" onMouseDown={(e) => (e.target as HTMLElement).closest('button') && e.preventDefault()}>
      <button class="fbtn" title="Text color" onClick={() => setPicker(picker === 'fg' ? null : 'fg')} style={{ color: fg, fontWeight: 'bold' }}>
        A<span class="sw" style={{ background: fg }} />
      </button>
      <button class="fbtn" title="Background color" onClick={() => setPicker(picker === 'bg' ? null : 'bg')}>
        <span style={{ background: bgc, padding: '0 3px', fontWeight: 'bold', border: '1px solid #888' }}>A</span>
      </button>
      <span class="sep" />
      <button class="fbtn" title="Smaller text" onClick={() => sizeStep(-1)} style={{ fontSize: '10px' }}>
        A
      </button>
      <button class="fbtn" title="Normal text" onClick={() => sizeStep(0)} style={{ fontSize: '13px' }}>
        A
      </button>
      <button class="fbtn" title="Larger text" onClick={() => sizeStep(1)} style={{ fontSize: '16px' }}>
        A
      </button>
      <span class="sep" />
      <button class="fbtn" title="Bold" onClick={() => exec('bold')}>
        <b>B</b>
      </button>
      <button class="fbtn" title="Italic" onClick={() => exec('italic')}>
        <i style={{ fontFamily: 'Times New Roman' }}>I</i>
      </button>
      <button class="fbtn" title="Underline" onClick={() => exec('underline')}>
        <u>U</u>
      </button>
      <span class="sep" />
      <button class="fbtn" title="Insert link" onClick={addLink} style={{ color: '#0000ee', textDecoration: 'underline', fontWeight: 'bold' }}>
        link
      </button>
      <button class="fbtn" title="Send a picture" onClick={() => pick(picInput.current)}>
        <img src={ui('image')} alt="" />
      </button>
      <button class="fbtn" title="Send a file" onClick={() => pick(fileInput.current)}>
        <img src={ui('file')} alt="" />
      </button>
      <button class="fbtn" title="MOL Library: shared pictures and GIFs" onClick={() => setPicker(picker === 'library' ? null : 'library')}>
        <img src={ui('expressions')} alt="" />
      </button>
      <button class="fbtn" title="Insert smiley" onClick={() => setPicker(picker === 'smiley' ? null : 'smiley')}>
        <img src={ui('smiley')} alt="" />
      </button>
    </div>
  );

  return (
    <div class="compose" style={{ position: 'relative' }}>
      {showFmt && fmtbar}
      {picker === 'library' && <LibraryPicker onSend={(f) => void sendFiles([f], true)} onClose={() => setPicker(null)} />}
      {picker === 'smiley' && <SmileyPicker onPick={insertSmiley} onClose={() => setPicker(null)} style={{ top: '26px', right: '4px' }} />}
      {picker === 'fg' && (
        <ColorPicker
          onPick={(c) => {
            setFg(c);
            exec('foreColor', c);
          }}
          onClose={() => setPicker(null)}
          style={{ top: '26px', left: '4px' }}
        />
      )}
      {picker === 'bg' && (
        <ColorPicker
          onPick={(c) => {
            setBgc(c);
            exec('hiliteColor', c);
          }}
          onClose={() => setPicker(null)}
          style={{ top: '26px', left: '30px' }}
        />
      )}
      {uploads.map((u, i) => (
        <div key={i} class="typing-line">
          Encrypting and sending {u.name}... {Math.round(u.pct * 100)}%
        </div>
      ))}
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: '6px', flex: 1, minHeight: 0 }}>
        {phone && (
          <button class="ph-attach" aria-label="Formatting" onClick={() => setShowFmt(!showFmt)} style={showFmt ? { background: '#c1d2ee' } : undefined}>
            A
          </button>
        )}
        {phone && (
          <button class="ph-attach" aria-label="Attach" onClick={(e) => setAttachMenu({ x: e.clientX, y: e.clientY })}>
            <img src={ui('file')} alt="" />
          </button>
        )}
        <div
          ref={ed}
          class="editor grow"
          contentEditable={!disabled}
          role="textbox"
          aria-multiline="true"
          aria-label="Message"
          data-placeholder={disabled ?? (phone ? 'Message' : '')}
          style={{ ...runCss(base), alignSelf: 'stretch' }}
          onInput={onInput}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !phone) {
              e.preventDefault();
              void send();
            }
          }}
          onPaste={(e) => {
            e.preventDefault();
            const files = e.clipboardData?.files;
            if (files && files.length) return void sendFiles(files, true);
            const text = e.clipboardData?.getData('text/plain') ?? '';
            document.execCommand('insertText', false, text);
          }}
          onDrop={(e) => {
            if (e.dataTransfer?.files.length) {
              e.preventDefault();
              void sendFiles(e.dataTransfer.files, false);
            }
          }}
        />
        {phone && (
          <button class="ph-send" aria-label="Send" onClick={() => void send()} disabled={!!disabled}>
            <img src={ui('send')} alt="" />
          </button>
        )}
      </div>
      <input ref={fileInput} type="file" multiple hidden onCancel={onPickerCancel} onChange={(e) => {
        const t = e.target as HTMLInputElement;
        if (t.files) void sendFiles(t.files, false);
        t.value = '';
      }} />
      <input ref={picInput} type="file" accept="image/*" multiple hidden onCancel={onPickerCancel} onChange={(e) => {
        const t = e.target as HTMLInputElement;
        if (t.files) void sendFiles(t.files, true);
        t.value = '';
      }} />
      {attachMenu && (
        <ActionMenu
          at={attachMenu}
          onClose={() => setAttachMenu(null)}
          items={[
            { label: 'Photo or picture', onClick: () => pick(picInput.current) },
            { label: 'File', onClick: () => pick(fileInput.current) },
            { label: 'Smiley', onClick: () => setPicker('smiley') },
            { label: 'MOL Library (shared pictures & GIFs)', onClick: () => setPicker('library') },
            { label: 'Link', onClick: addLink },
          ]}
        />
      )}
      <ComposerApi send={send} />
    </div>
  );
}

/** Lets the IM window's big Send button reach the composer. */
let currentSend: (() => Promise<void>) | null = null;
function ComposerApi({ send }: { send: () => Promise<void> }) {
  currentSend = send;
  useEffect(() => () => void (currentSend = null), []);
  return null;
}

function TypingLine({ convId, room }: { convId: string; room: boolean }) {
  const t = typing.value.get(convId);
  if (!t || t.size === 0) return <div class="typing-line" />;
  const [uid, state] = [...t.entries()][0];
  return (
    <div class="typing-line">
      <img src={ui('im')} alt="" />
      {state === 'typing' ? `${userName(uid)} is typing...` : `${userName(uid)} has entered text.`}
      {room && t.size > 1 ? ` (+${t.size - 1} more)` : ''}
    </div>
  );
}

function useMarkRead(c: Conversation | undefined) {
  const win = useWin();
  const msgs = c ? convMessages(c.id).value.length : 0;
  const active = activeWin.value?.id === win.id;
  useEffect(() => {
    if (!c || !active) return;
    if (document.visibilityState === 'visible') markRead(c.id);
    const onVis = () => document.visibilityState === 'visible' && markRead(c.id);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [c?.id, c?.lastSeq, active, msgs]);
}

function useSplitter(initial: number) {
  const [h, setH] = useState(initial);
  const drag = useRef<{ y: number; h: number } | null>(null);
  return {
    height: h,
    props: {
      onPointerDown: (e: PointerEvent) => {
        drag.current = { y: e.clientY, h };
        try {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        } catch {
          /* pointer already gone */
        }
      },
      onPointerMove: (e: PointerEvent) => {
        if (!drag.current) return;
        if (e.buttons === 0) return void (drag.current = null);
        setH(Math.max(70, Math.min(320, drag.current.h - (e.clientY - drag.current.y))));
      },
      onPointerUp: () => (drag.current = null),
      onPointerCancel: () => (drag.current = null),
      onLostPointerCapture: () => (drag.current = null),
    },
  };
}

// ---------------------------------------------------------------- IM window

export function imTitle(convId: string): string {
  const c = conversations.value.get(convId);
  if (!c) return 'Instant Message';
  return `${me.value?.displayName ?? ''} : ${convTitle(c)} - Instant Message`;
}

export function IMWindow() {
  const win = useWin();
  const close = useClose();
  const c = conversations.value.get(win.props.convId);
  const otherId = c?.members.find((m) => m !== me.value?.id);
  const other = otherId ? users.value.get(otherId) : undefined;
  const [menu, setMenu] = useState<{ x: number; y: number; kind: 'warn' | 'people' } | null>(null);
  const split = useSplitter(120);
  useMarkRead(c);
  useEffect(() => {
    if (c) void loadHistory(c.id).catch(() => undefined);
  }, [c?.id]);

  if (!c || !otherId) return <div class="pad">This conversation is no longer available.</div>;
  const blocked = blocks.value.has(otherId);
  const changed = keyChanged.value.has(otherId);
  const warning = me.value?.warning ?? 0;

  const doWarn = async (anonymous: boolean) => {
    try {
      const level = await warnUser(otherId, anonymous);
      addSystemLine(c.id, `You warned ${userName(otherId)}${anonymous ? ' anonymously' : ''}. Their warning level is now ${level}%.`);
    } catch (e) {
      addSystemLine(c.id, errorText(e));
    }
  };
  const toggleBlock = async () => {
    if (!blocked && !confirm(`Block ${userName(otherId)}? They won't be able to see you online or send you IMs.`)) return;
    await setBlocked(otherId, !blocked).catch((e) => addSystemLine(c.id, errorText(e)));
    addSystemLine(c.id, `${userName(otherId)} is ${blocked ? 'no longer' : 'now'} blocked.`);
  };
  const info = () => openWin('info', { userId: otherId }, { key: `info:${otherId}` });
  const saveTranscript = () => {
    const lines = convMessages(c.id).value.map((m) => {
      const who = m.system ? '' : `${m.senderId === me.value?.id ? me.value?.displayName : userName(m.senderId)}: `;
      const body = m.system ?? (m.content?.type === 'text' ? m.content.rich.runs.map((r) => r.text ?? `:${r.smiley}:`).join('') : m.content?.type === 'file' ? `[file] ${m.content.file.name}` : m.content?.type === 'game' ? '[game]' : '[unreadable]');
      return `[${new Date(m.createdAt).toLocaleString()}] ${who}${body}`;
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/plain' }));
    a.download = `MOL IM with ${userName(otherId)}.txt`;
    a.click();
  };

  const peopleItems: MenuItem[] = [
    { label: 'Get Info', onClick: info },
    { label: 'My buddy icon (Expressions)...', onClick: () => openWin('profile', { tab: 'icon' }) },
    { label: 'Save conversation...', onClick: saveTranscript },
    { label: 'Sounds...', onClick: () => openWin('prefs', { tab: 'sounds' }) },
    { label: 'Warn...', onClick: () => setMenu({ x: 200, y: 200, kind: 'warn' }) },
    { label: blocked ? 'Unblock' : 'Block', onClick: () => void toggleBlock() },
    { label: 'Invite to Chat...', onClick: () => openWin('newroom', { inviteId: otherId }) },
    { label: 'Play a game', items: gameMenuItems(c.id) },
  ];
  const disabledReason = blocked
    ? 'You blocked this buddy.'
    : changed
      ? `${userName(otherId)}'s security key changed. Check Get Info before sending.`
      : undefined;

  return (
    <div class="im">
      {!isPhone() && (
        <MenuBar
          menus={[
            { label: 'File', items: [{ label: 'Save conversation...', onClick: saveTranscript }, { sep: true }, { label: 'Close', onClick: close }] },
            { label: 'Edit', items: [{ label: 'Clear window', onClick: () => (convMessages(c.id).value = []) }] },
            { label: 'Insert', items: [{ label: 'Smiley, picture or file: use the toolbar', disabled: true }] },
            { label: 'People', items: peopleItems },
          ]}
          right={`${me.value?.displayName}'s Warning Level: ${warning}%`}
        />
      )}
      {changed && (
        <div class="banner-warn">
          <span class="grow">⚠ {userName(otherId)}'s security key changed. This happens after a password reset.</span>
          <button class="btn" onClick={info}>
            Review
          </button>
        </div>
      )}
      <div class="im-top">
        <div class="icon-pane">
          <BuddyIcon user={other} class="pixel" />
        </div>
        <Transcript convId={c.id} room={false} />
      </div>
      <TypingLine convId={c.id} room={false} />
      <div class="split" {...split.props} />
      <div class="im-bottom" style={isPhone() ? undefined : { height: `${split.height}px` }}>
        <div class="icon-pane">
          <BuddyIcon user={me.value ? users.value.get(me.value.id) : undefined} class="pixel" />
        </div>
        <Composer convId={c.id} disabled={disabledReason} />
      </div>
      <div class="im-buttons">
        <button class="link" style={{ fontSize: '11px', alignSelf: 'center' }} onClick={info}>
          Get Info
        </button>
        <div class="box">
          <button class="tool-btn" onClick={(e) => setMenu({ x: e.clientX, y: e.clientY, kind: 'warn' })}>
            <img src={ui('warn')} alt="" />
            <span>
              <u>W</u>arn
            </span>
          </button>
          <button class="tool-btn" onClick={() => void toggleBlock()}>
            <img src={ui('block')} alt="" />
            <span>{blocked ? 'Unblock' : <><u>B</u>lock</>}</span>
          </button>
        </div>
        <div class="spacer" />
        <div class="box">
          <GamesButton convId={c.id} />
          <button class="tool-btn" title="Change your buddy icon" onClick={() => openWin('profile', { tab: 'icon' })}>
            <img src={ui('expressions')} alt="" />
            Expressions
          </button>
        </div>
        <div class="spacer" />
        <div class="box">
          <SendButton disabled={!!disabledReason} />
        </div>
      </div>
      {menu?.kind === 'warn' && (
        <ActionMenu
          at={menu}
          title={`Warn ${userName(otherId)}?`}
          onClose={() => setMenu(null)}
          items={[
            { label: `Warn ${userName(otherId)}`, onClick: () => void doWarn(false) },
            { label: 'Warn anonymously (smaller warning)', onClick: () => void doWarn(true) },
          ]}
        />
      )}
      {menu?.kind === 'people' && <ActionMenu at={menu} title={userName(otherId)} onClose={() => setMenu(null)} items={peopleItems} />}
      <PhonePeopleHook onOpen={(x, y) => setMenu({ x, y, kind: 'people' })} />
    </div>
  );
}

/** Messenger mode shows a "People" button in the title bar; it calls this to open the menu. */
export let openPeopleMenu: ((x: number, y: number) => void) | null = null;
function PhonePeopleHook({ onOpen }: { onOpen: (x: number, y: number) => void }) {
  openPeopleMenu = onOpen;
  useEffect(() => () => void (openPeopleMenu = null), []);
  return null;
}

// ---------------------------------------------------------------- chat room

export function RoomWindow() {
  const win = useWin();
  const c = conversations.value.get(win.props.convId);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  useMarkRead(c);
  useEffect(() => {
    if (c) void loadHistory(c.id).catch(() => undefined);
  }, [c?.id]);
  if (!c) return <div class="pad">You are no longer in this chat room.</div>;

  const leave = async () => {
    if (!confirm(`Leave "${c.name}"? You'll need a new invite to come back.`)) return;
    await leaveRoom(c.id).catch((e) => addSystemLine(c.id, errorText(e)));
  };
  const items: MenuItem[] = [
    { label: 'Invite a buddy...', onClick: () => openWin('invite', { convId: c.id }, { key: `invite:${c.id}` }) },
    { label: 'Invite link...', onClick: () => openWin('roomlink', { convId: c.id }, { key: `roomlink:${c.id}` }) },
    { label: 'My buddy icon (Expressions)...', onClick: () => openWin('profile', { tab: 'icon' }) },
    { label: 'Sounds...', onClick: () => openWin('prefs', { tab: 'sounds' }) },
    { label: 'Play a game', items: gameMenuItems(c.id) },
    { label: 'Leave chat room', onClick: () => void leave() },
  ];
  setRoomMenu(c.id, (x, y) => setMenu({ x, y }));

  return (
    <div class="room">
      <div class="room-main">
        {!isPhone() && (
          <MenuBar
            menus={[
              { label: 'File', items: [{ label: 'Leave chat room', onClick: () => void leave() }] },
              { label: 'People', items },
            ]}
            right={`${c.members.length} in room`}
          />
        )}
        {isPhone() && (
          <div class="room-strip" aria-label="People here">
            {c.members.map((id) => (
              <button key={id} class="room-strip-person" onClick={() => id !== me.value?.id && openWin('info', { userId: id }, { key: `info:${id}` })}>
                <BuddyIcon user={users.value.get(id)} class="pixel" />
                <span>{id === me.value?.id ? 'You' : userName(id)}</span>
              </button>
            ))}
          </div>
        )}
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', paddingTop: isPhone() ? 0 : '4px' }}>
          <Transcript convId={c.id} room />
        </div>
        <TypingLine convId={c.id} room />
        <div class="im-bottom" style={isPhone() ? undefined : { height: '110px' }}>
          <Composer convId={c.id} />
        </div>
        {!isPhone() && (
          <div class="im-buttons">
            <div class="box">
              <GamesButton convId={c.id} />
            </div>
            <div class="spacer" />
            <div class="box">
              <SendButton />
            </div>
          </div>
        )}
      </div>
      <div class="room-side">
        <b>People here ({c.members.length})</b>
        <div class="room-people">
          {c.members.map((id) => (
            <div key={id}>
              <BuddyIcon user={users.value.get(id)} class="pixel" />
              {id === me.value?.id ? <b>{userName(id)}</b> : userName(id)}
            </div>
          ))}
          {c.pending.map((id) => (
            <div key={id} class="muted">
              <BuddyIcon user={users.value.get(id)} class="pixel" />
              {userName(id)} (invited)
            </div>
          ))}
        </div>
        <button class="btn" onClick={() => openWin('invite', { convId: c.id }, { key: `invite:${c.id}` })}>
          Invite...
        </button>
        <button class="btn" onClick={() => openWin('roomlink', { convId: c.id }, { key: `roomlink:${c.id}` })}>
          Invite link...
        </button>
        <button class="btn" onClick={() => void leave()}>
          Leave
        </button>
      </div>
      {menu && <ActionMenu at={menu} title={c.name ?? 'Chat'} onClose={() => setMenu(null)} items={items} />}
    </div>
  );
}

const roomMenus = new Map<string, (x: number, y: number) => void>();
function setRoomMenu(convId: string, fn: (x: number, y: number) => void) {
  roomMenus.set(convId, fn);
}
export function openRoomMenu(convId: string, x: number, y: number) {
  roomMenus.get(convId)?.(x, y);
}
