import type { FileRef } from '@mol/shared/content';
import { useEffect, useRef, useState } from 'preact/hooks';
import { errorText } from '../../lib/api.ts';
import { downloadToBlob } from '../../lib/files.ts';
import { type ChatMsg, conversations, convMessages, me, userName } from '../../state/store.ts';
import { convTitle } from '../../state/chat.ts';
import { closeWin } from '../../state/windows.ts';
import { ActionMenu, fmtTime, isPhone, useWin } from '../components/common.tsx';
import { sendFilesTo } from './Conversation.tsx';

type Pic = ChatMsg & { content: { type: 'file'; file: FileRef } };

const isPic = (m: ChatMsg): m is Pic => m.content?.type === 'file' && m.content.file.mime.startsWith('image/');

/** Pictures in a conversation, oldest first (what you can swipe through). */
export function conversationPictures(convId: string): Pic[] {
  return convMessages(convId).value.filter(isPic);
}

/**
 * Picture viewer: full screen on phones, a picture-viewer window on the XP desktop. Pictures are
 * decrypted into blob: URLs on this device only, and the URLs are revoked when the viewer closes.
 */
export function PictureViewer() {
  const win = useWin();
  const pics = conversationPictures(win.props.convId);
  const [idx, setIdx] = useState(() => Math.max(0, pics.findIndex((p) => p.id === win.props.msgId)));
  // Opening another picture reuses this window.
  useEffect(() => {
    const i = pics.findIndex((p) => p.id === win.props.msgId);
    if (i >= 0) setIdx(i);
  }, [win.props.msgId]);
  const pic = pics[idx];
  const urls = useRef(new Map<string, string>());
  const blobs = useRef(new Map<string, Blob>());
  const [, rerender] = useState(0);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState({ s: 1, x: 0, y: 0 });
  const [forward, setForward] = useState<{ x: number; y: number } | null>(null);
  const [msg, setMsg] = useState('');
  const stage = useRef<HTMLDivElement>(null);

  useEffect(
    () => () => {
      for (const u of urls.current.values()) URL.revokeObjectURL(u);
      urls.current.clear();
      blobs.current.clear();
    },
    [],
  );

  useEffect(() => {
    setZoom({ s: 1, x: 0, y: 0 });
    setError('');
    if (!pic || urls.current.has(pic.id)) return;
    let live = true;
    setProgress(0);
    downloadToBlob(pic.content.file, (d, t) => live && setProgress(t ? d / t : 0))
      .then((b) => {
        blobs.current.set(pic.id, b);
        urls.current.set(pic.id, URL.createObjectURL(b));
        if (live) rerender((n) => n + 1);
      })
      .catch((e) => live && setError(errorText(e)))
      .finally(() => live && setProgress(null));
    return () => {
      live = false;
    };
  }, [pic?.id]);

  if (!pic) return <div class="pad">This picture is no longer in the conversation.</div>;
  const file = pic.content.file;
  const src = urls.current.get(pic.id) ?? (file.thumb ? `data:image/jpeg;base64,${file.thumb}` : '');
  const go = (d: number) => setIdx((i) => Math.max(0, Math.min(pics.length - 1, i + d)));
  const close = () => closeWin(win.id);

  const save = async () => {
    const b = blobs.current.get(pic.id);
    if (!b) return;
    const f = new File([b], file.name, { type: file.mime });
    const nav = navigator as Navigator & { canShare?: (d: unknown) => boolean };
    if (isPhone() && nav.canShare?.({ files: [f] })) {
      await navigator.share({ files: [f], title: file.name }).catch(() => undefined);
      return;
    }
    const a = document.createElement('a');
    a.href = urls.current.get(pic.id)!;
    a.download = file.name;
    a.click();
  };

  // Gestures: pinch / wheel / double-tap zoom, drag to pan when zoomed, swipe to change or close.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ x: number; y: number; t: number; dist: number; s: number; ox: number; oy: number } | null>(null);
  const lastTap = useRef(0);
  const dist = () => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const onDown = (e: PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    gesture.current = { x: e.clientX, y: e.clientY, t: Date.now(), dist: dist(), s: zoom.s, ox: zoom.x, oy: zoom.y };
  };
  const onMove = (e: PointerEvent) => {
    if (!pointers.current.has(e.pointerId) || !gesture.current) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (pointers.current.size === 2 && g.dist) {
      setZoom((z) => ({ ...z, s: Math.max(1, Math.min(6, (g.s * dist()) / g.dist)) }));
    } else if (pointers.current.size === 1 && zoom.s > 1) {
      setZoom({ s: zoom.s, x: g.ox + (e.clientX - g.x), y: g.oy + (e.clientY - g.y) });
    }
  };
  const onUp = (e: PointerEvent) => {
    const g = gesture.current;
    const many = pointers.current.size > 1;
    pointers.current.delete(e.pointerId);
    if (!g || many || pointers.current.size) return;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && Date.now() - g.t < 300) {
      if (Date.now() - lastTap.current < 300) {
        setZoom((z) => (z.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2.5, x: 0, y: 0 }));
        lastTap.current = 0;
      } else lastTap.current = Date.now();
      return;
    }
    if (zoom.s > 1) return;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
    else if (dy > 100 && isPhone()) close();
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    setZoom((z) => {
      const s = Math.max(1, Math.min(6, z.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
      return s === 1 ? { s, x: 0, y: 0 } : { ...z, s };
    });
  };
  useEffect(() => {
    const el = stage.current;
    el?.addEventListener('wheel', onWheel, { passive: false });
    return () => el?.removeEventListener('wheel', onWheel);
  });
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') go(-1);
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  const who = pic.senderId === me.value?.id ? 'You' : userName(pic.senderId);
  const others = [...conversations.value.values()].sort((a, b) => b.lastSeq - a.lastSeq).slice(0, 12);

  return (
    <div class="pic-viewer" data-viewer>
      <div class="pic-top">
        <span class="grow pic-who">
          <b>{who}</b> <span class="muted">{fmtTime(pic.createdAt)}</span>
          {pics.length > 1 && (
            <span class="muted">
              {' '}
              · {idx + 1} of {pics.length}
            </span>
          )}
        </span>
        <button class="btn" disabled={!blobs.current.has(pic.id)} onClick={() => void save()}>
          {isPhone() ? 'Save/Share' : 'Save'}
        </button>
        <button class="btn" disabled={!blobs.current.has(pic.id)} onClick={(e) => setForward({ x: e.clientX, y: e.clientY })}>
          Forward
        </button>
        {!isPhone() && (
          <>
            <button class="btn" aria-label="Zoom in" onClick={() => setZoom((z) => ({ ...z, s: Math.min(6, z.s * 1.5) }))}>
              +
            </button>
            <button class="btn" aria-label="Zoom out" onClick={() => setZoom((z) => (z.s / 1.5 <= 1 ? { s: 1, x: 0, y: 0 } : { ...z, s: z.s / 1.5 }))}>
              −
            </button>
          </>
        )}
        {isPhone() && (
          <button class="btn pic-close" aria-label="Close picture" onClick={close}>
            ✕
          </button>
        )}
      </div>
      <div
        class="pic-stage"
        ref={stage}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={(e) => pointers.current.delete(e.pointerId)}
        onDblClick={() => setZoom((z) => (z.s > 1 ? { s: 1, x: 0, y: 0 } : { s: 2.5, x: 0, y: 0 }))}
      >
        {src && (
          <img
            src={src}
            alt={file.name}
            draggable={false}
            onLoad={(e) => {
              const im = e.currentTarget as HTMLImageElement;
              // Little pixel-art GIFs stay crisp when enlarged; photos are smoothed.
              im.classList.toggle('small', Math.max(im.naturalWidth, im.naturalHeight) < 256);
            }}
            style={{ transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})` }}
          />
        )}
        {progress !== null && <div class="pic-progress">Decrypting... {Math.round(progress * 100)}%</div>}
        {error && <div class="pic-progress err">{error}</div>}
        {idx > 0 && (
          <button class="pic-nav prev" aria-label="Previous picture" onClick={() => go(-1)}>
            ‹
          </button>
        )}
        {idx < pics.length - 1 && (
          <button class="pic-nav next" aria-label="Next picture" onClick={() => go(1)}>
            ›
          </button>
        )}
      </div>
      {msg && <div class="pic-msg">{msg}</div>}
      {forward && (
        <ActionMenu
          at={forward}
          title="Forward to..."
          onClose={() => setForward(null)}
          items={others.map((c) => ({
            label: convTitle(c),
            onClick: () => {
              const b = blobs.current.get(pic.id);
              if (!b) return;
              // Re-encrypted for the other conversation, like any picture you send.
              void sendFilesTo(c.id, [new File([b], file.name, { type: file.mime })], true).then(() => setMsg(`Forwarded to ${convTitle(c)}.`));
            },
          }))}
        />
      )}
    </div>
  );
}
