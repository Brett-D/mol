import { useEffect, useState } from 'preact/hooks';
import { errorText } from '../../lib/api.ts';
import {
  deleteLibraryItem,
  type LibraryItem,
  type LibraryKind,
  libraryUrl,
  libraryVersion,
  listLibrary,
  setLibraryShared,
  SHARE_WARNING,
} from '../../lib/library.ts';
import { playSrc } from '../../lib/sounds.ts';
import { me } from '../../state/store.ts';
import { fmtAgo, useWin } from '../components/common.tsx';

const KIND_NAMES: Record<LibraryKind, string> = { icon: 'Buddy icon', picture: 'Picture', sound: 'Sound' };

/** Ask first: sharing shows it to everyone, and making it private takes it away from people using it. */
export function confirmVisibility(names: string[], shared: boolean): boolean {
  const what = names.length === 1 ? `"${names[0]}"` : `${names.length} items`;
  return confirm(
    shared
      ? `Share ${what} with everyone on MOL?\n\n${SHARE_WARNING}`
      : `Make ${what} private?\n\nOnly you will be able to use it. Anyone using it now goes back to the default sound, icon or wallpaper.`,
  );
}

/** Everything you uploaded to the MOL library, with who can see it and Share / Make private. */
export function MyUploads() {
  const win = useWin();
  const [kind, setKind] = useState<LibraryKind | 'all'>(win.props.kind ?? 'all');
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState('');
  const myId = me.value?.id;

  useEffect(() => {
    void listLibrary()
      .then((l) => setItems(l.filter((i) => i.ownerId === myId)))
      .catch((e) => setMsg(errorText(e)));
  }, [libraryVersion.value, myId]);

  const shown = (items ?? []).filter((i) => kind === 'all' || i.kind === kind);
  const picked = shown.filter((i) => sel.has(i.id));
  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const setShared = async (list: LibraryItem[], shared: boolean) => {
    const todo = list.filter((i) => i.shared !== shared);
    if (!todo.length || !confirmVisibility(todo.map((i) => i.name), shared)) return;
    try {
      await setLibraryShared(
        todo.map((i) => i.id),
        shared,
      );
      setMsg(shared ? `Shared ${todo.length} with everyone.` : `${todo.length} made private.`);
      setSel(new Set());
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const remove = async (list: LibraryItem[]) => {
    if (!list.length || !confirm(`Delete ${list.length === 1 ? `"${list[0].name}"` : `${list.length} items`}? This can't be undone.`)) return;
    try {
      for (const i of list) await deleteLibraryItem(i.id);
      setSel(new Set());
      setMsg('Deleted.');
    } catch (e) {
      setMsg(errorText(e));
    }
  };

  return (
    <div class="my-uploads" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div class="tabs">
        {(['all', 'icon', 'picture', 'sound'] as const).map((k) => (
          <button key={k} class={kind === k ? 'active' : ''} onClick={() => (setKind(k), setSel(new Set()))}>
            {{ all: 'All', icon: 'Buddy Icons', picture: 'Pictures', sound: 'Sounds' }[k]}
          </button>
        ))}
      </div>
      <div class="tab-panel pad" style={{ overflow: 'auto', gap: '4px' }}>
        <div class="row" style={{ gap: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
          <label class="check">
            <input
              type="checkbox"
              aria-label="Select all"
              checked={shown.length > 0 && picked.length === shown.length}
              onChange={(e) => setSel((e.target as HTMLInputElement).checked ? new Set(shown.map((i) => i.id)) : new Set())}
            />
            All
          </label>
          <button class="btn" disabled={!picked.length} onClick={() => void setShared(picked, true)}>
            Share with everyone
          </button>
          <button class="btn" disabled={!picked.length} onClick={() => void setShared(picked, false)}>
            Make private
          </button>
          <button class="btn" disabled={!picked.length} onClick={() => void remove(picked)}>
            Delete
          </button>
        </div>
        {items === null && <div class="muted">Loading...</div>}
        {items && !shown.length && <div class="muted">You haven't uploaded anything here yet.</div>}
        <table class="grid uploads-grid">
          <tbody>
            {shown.map((i) => (
              <tr key={i.id} data-upload={i.name}>
                <td>
                  <input type="checkbox" aria-label={`Select ${i.name}`} checked={sel.has(i.id)} onChange={() => toggle(i.id)} />
                </td>
                <td class="up-preview">
                  {i.kind === 'sound' ? (
                    <button class="btn" style={{ minWidth: 0 }} aria-label={`Play ${i.name}`} onClick={() => playSrc(libraryUrl(i.id))}>
                      ▶
                    </button>
                  ) : (
                    <img class="pixel" src={libraryUrl(i.id)} alt="" loading="lazy" />
                  )}
                </td>
                <td>
                  <b>{i.name}</b>
                  <div class="muted">
                    {KIND_NAMES[i.kind]}
                    {i.category ? `, ${i.category}` : ''} · {fmtAgo(i.createdAt)}
                  </div>
                </td>
                <td>
                  <span class={`vis ${i.shared ? 'shared' : 'private'}`}>{i.shared ? 'Everyone' : 'Only me'}</span>
                </td>
                <td>
                  <button class="btn" style={{ minWidth: 0 }} onClick={() => void setShared([i], !i.shared)}>
                    {i.shared ? 'Make private' : 'Share'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {msg && <div role="status">{msg}</div>}
      </div>
      <div class="pad muted" style={{ fontSize: '11px' }}>
        Shared items show up for everyone in the icon picker, Sounds and pictures. Private ones only for you.
      </div>
    </div>
  );
}
