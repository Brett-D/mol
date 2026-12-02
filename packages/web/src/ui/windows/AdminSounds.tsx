import { useEffect, useRef, useState } from 'preact/hooks';
import type { ServerSounds } from '@mol/shared/protocol';
import { api, del, errorText, put } from '../../lib/api.ts';
import { type LibraryItem, libraryVersion, listLibrary, MAX_SOUND_SECONDS, soundDuration } from '../../lib/library.ts';
import { builtInSrc, hasBuiltIn, playSrc, serverSounds, serverSoundUrl, SOUND_SLOTS, type SoundName } from '../../lib/sounds.ts';
import { me, userName } from '../../state/store.ts';

/** Admin → Sounds: pick the server's default sound for each event. People's own choices still win. */
export function AdminSounds() {
  const [lib, setLib] = useState<LibraryItem[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState<SoundName | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const target = useRef<SoundName>('door-open');
  const defaults = serverSounds.value;

  useEffect(() => {
    void listLibrary('sound')
      .then((l) => setLib(l.filter((s) => s.shared || s.ownerId === me.value?.id)))
      .catch(() => undefined);
  }, [libraryVersion.value]);

  const run = async (slot: SoundName, fn: () => Promise<ServerSounds>, ok: string) => {
    setBusy(slot);
    setMsg('');
    try {
      serverSounds.value = await fn();
      setMsg(ok);
    } catch (e) {
      setMsg(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const upload = async (slot: SoundName, f: File) => {
    try {
      if ((await soundDuration(f)) > MAX_SOUND_SECONDS + 0.5) throw new Error(`Sounds can be up to ${MAX_SOUND_SECONDS} seconds long.`);
    } catch (e) {
      return setMsg(errorText(e));
    }
    const name = f.name.replace(/\.[^.]+$/, '');
    await run(
      slot,
      () => api('PUT', `/api/admin/sounds/${slot}?name=${encodeURIComponent(name)}`, new Blob([f], { type: 'application/octet-stream' })),
      `"${name}" is now the server default.`,
    );
  };

  return (
    <>
      <div>
        Server default sounds play for everyone who hasn't picked their own sound for that event. They replace MOL's built-in
        sound-alikes. Sound files you set here are served to everyone.
      </div>
      <table class="grid admin-sounds">
        <tbody>
          {SOUND_SLOTS.map(({ id, label }) => {
            const d = defaults[id];
            const src = d ? serverSoundUrl(id, d.version) : builtInSrc(id);
            return (
              <tr key={id} data-slot={id}>
                <td>{label}</td>
                <td class="muted">{d ? d.name : hasBuiltIn(id) ? 'Built-in' : '(none)'}</td>
                <td>
                  <select
                    class="input"
                    aria-label={`Server default for ${label}`}
                    value=""
                    disabled={busy === id}
                    onChange={(e) => {
                      const libraryId = (e.target as HTMLSelectElement).value;
                      if (libraryId) void run(id, () => put(`/api/admin/sounds/${id}`, { libraryId }), 'Server default updated.');
                    }}
                  >
                    <option value="">Use a library sound...</option>
                    {lib.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.ownerId === me.value?.id ? 'mine' : userName(s.ownerId)})
                      </option>
                    ))}
                  </select>
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button class="btn" style={{ minWidth: 0 }} disabled={!src} aria-label={`Test ${label}`} onClick={() => playSrc(src)}>
                    ▶
                  </button>
                  <button
                    class="btn"
                    style={{ minWidth: 0 }}
                    disabled={busy === id}
                    onClick={() => {
                      target.current = id;
                      fileRef.current?.click();
                    }}
                  >
                    Upload...
                  </button>
                  <button
                    class="btn"
                    style={{ minWidth: 0 }}
                    disabled={!d || busy === id}
                    onClick={() => void run(id, () => del(`/api/admin/sounds/${id}`), 'Back to the built-in sound.')}
                  >
                    Reset to built-in
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <input
        ref={fileRef}
        type="file"
        accept="audio/*,.wav,.mp3,.ogg"
        hidden
        onChange={(e) => {
          const t = e.target as HTMLInputElement;
          const f = t.files?.[0];
          t.value = '';
          if (f) void upload(target.current, f);
        }}
      />
      {msg && <div role="status">{msg}</div>}
    </>
  );
}
