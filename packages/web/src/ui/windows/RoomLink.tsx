import { useEffect, useState } from 'preact/hooks';
import type { RoomLink } from '@mol/shared/protocol';
import { del, errorText, get } from '../../lib/api.ts';
import { createRoomLink, linkUrl } from '../../state/chat.ts';
import { conversations, userName } from '../../state/store.ts';
import { useClose, useWin } from '../components/common.tsx';

const copy = (s: string) => void navigator.clipboard?.writeText(s).catch(() => undefined);

/** Create and manage shareable links for a chat room. */
export function RoomLinkWindow() {
  const win = useWin();
  const close = useClose();
  const c = conversations.value.get(win.props.convId);
  const [links, setLinks] = useState<RoomLink[]>([]);
  const [fresh, setFresh] = useState<string | null>(null);
  const [days, setDays] = useState(7);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => c && void get<RoomLink[]>(`/api/conversations/${c.id}/links`).then(setLinks).catch(() => undefined);
  useEffect(load, [c?.id]);
  if (!c) return <div class="pad">That room is gone.</div>;

  const make = async () => {
    setBusy(true);
    setMsg('');
    try {
      const r = await createRoomLink(c.id, days);
      setFresh(r.url);
      copy(r.url);
      setMsg('Link copied. Anyone with it can join, so share it only with friends.');
      load();
    } catch (e) {
      setMsg(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const share = (url: string) => {
    if (navigator.share) void navigator.share({ title: `Join ${c.name} on MOL`, url }).catch(() => undefined);
    else {
      copy(url);
      setMsg('Link copied.');
    }
  };

  return (
    <div class="pad" style={{ display: 'flex', flexDirection: 'column', gap: '8px', height: '100%', overflow: 'auto' }}>
      <div>
        Share a link to <b>{c.name}</b>. Friends who open it join the room and can read its history. New people can use it to sign up for
        MOL too.
      </div>
      <div class="row">
        <span>Expires after</span>
        <select class="input" style={{ width: 'auto' }} value={days} onChange={(e) => setDays(Number((e.target as HTMLSelectElement).value))}>
          {[1, 7, 14, 30].map((d) => (
            <option key={d} value={d}>
              {d} day{d > 1 ? 's' : ''}
            </option>
          ))}
        </select>
        <button class="btn primary" disabled={busy} onClick={() => void make()}>
          Create link
        </button>
      </div>
      {fresh && (
        <div class="sunken pad" style={{ wordBreak: 'break-all', userSelect: 'all' }} data-link={fresh}>
          {fresh}
        </div>
      )}
      {fresh && (
        <div class="row">
          <button class="btn" onClick={() => copy(fresh)}>
            Copy
          </button>
          <button class="btn" onClick={() => share(fresh)}>
            Share...
          </button>
        </div>
      )}
      <div class="ok">{msg}</div>
      <fieldset class="group">
        <legend>Active links</legend>
        {!links.length && <div class="muted">No active links.</div>}
        {links.map((l) => {
          const url = linkUrl(l.id);
          return (
            <div class="row" key={l.id} style={{ marginBottom: '4px' }}>
              <span class="grow">
                By {userName(l.createdBy)}, expires {new Date(l.expiresAt).toLocaleDateString()}
              </span>
              {url && (
                <button class="btn" style={{ minWidth: 0 }} onClick={() => share(url)}>
                  Share
                </button>
              )}
              <button
                class="btn"
                style={{ minWidth: 0 }}
                onClick={() => void del(`/api/conversations/${c.id}/links/${l.id}`).then(load)}
              >
                Turn off
              </button>
            </div>
          );
        })}
      </fieldset>
      <div class="row end" style={{ marginTop: 'auto' }}>
        <button class="btn" onClick={close}>
          Close
        </button>
      </div>
    </div>
  );
}
