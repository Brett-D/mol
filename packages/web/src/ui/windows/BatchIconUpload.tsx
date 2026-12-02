import { useRef, useState } from 'preact/hooks';
import { errorText } from '../../lib/api.ts';
import { prepareBuddyIcon } from '../../lib/images.ts';
import { LIBRARY_LIMITS, shareToLibrary } from '../../lib/library.ts';

export const MAX_BATCH = 200;
const IMAGE_RE = /\.(gif|png|jpe?g|webp)$/i;

interface Pending {
  key: string;
  file: File;
  url: string;
  caption: string;
  status?: 'ok' | 'dup' | 'error';
  error?: string;
}

/** Turns "Surf Buddy.gif" into "Surf Buddy". */
export function captionFromFile(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim().slice(0, 60) || 'Buddy Icon';
}

async function hashOf(f: Blob): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', await f.arrayBuffer());
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Reads every file from dropped items, walking into folders. */
async function filesFromDrop(dt: DataTransfer): Promise<File[]> {
  const entries = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e);
  if (!entries.length) return [...dt.files];
  const out: File[] = [];
  const walk = async (e: FileSystemEntry): Promise<void> => {
    if (e.isFile) {
      out.push(await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej)));
    } else if (e.isDirectory) {
      const reader = (e as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const c of batch) await walk(c);
      }
    }
  };
  for (const e of entries) await walk(e);
  return out;
}

export function BatchIconUpload({ categories, onDone, onClose }: { categories: string[]; onDone: () => void; onClose: () => void }) {
  const [items, setItems] = useState<Pending[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [category, setCategory] = useState('');
  const [custom, setCustom] = useState('');
  const [share, setShare] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [over, setOver] = useState(false);
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const hashes = useRef(new Map<string, string>());

  const add = async (files: File[]) => {
    const skip: string[] = [];
    const next = [...items];
    for (const f of files) {
      if (!IMAGE_RE.test(f.name) && !/^image\/(gif|png|jpeg|webp)$/.test(f.type)) {
        if (!f.name.startsWith('.')) skip.push(`${f.name}: not a GIF, PNG or JPEG`);
        continue;
      }
      if (f.type === 'image/gif' || /\.gif$/i.test(f.name)) {
        if (f.size > LIBRARY_LIMITS.icon) {
          skip.push(`${f.name}: too big (${Math.round(f.size / 1024)} KB; GIFs can be up to 256 KB)`);
          continue;
        }
      } else if (f.size > 20 * 1024 * 1024) {
        skip.push(`${f.name}: too big`);
        continue;
      }
      if (next.length >= MAX_BATCH) {
        skip.push(`${f.name}: over the ${MAX_BATCH}-file limit for one batch`);
        continue;
      }
      const h = await hashOf(f);
      const dupOf = hashes.current.get(h);
      if (dupOf) {
        skip.push(`${f.name}: same picture as ${dupOf}`);
        continue;
      }
      hashes.current.set(h, f.name);
      next.push({ key: `${h}`, file: f, url: URL.createObjectURL(f), caption: captionFromFile(f.name) });
    }
    setItems(next);
    setSkipped((s) => [...s, ...skip]);
  };

  const upload = async () => {
    const cat = (category === '__custom' ? custom.trim() : category) || undefined;
    setProgress({ done: 0, total: items.length });
    const result = [...items];
    for (let i = 0; i < result.length; i++) {
      const it = result[i];
      if (it.status === 'ok' || it.status === 'dup') continue;
      try {
        const isGif = it.file.type === 'image/gif' || /\.gif$/i.test(it.file.name);
        const blob = isGif ? it.file : await prepareBuddyIcon(it.file);
        const r = await shareToLibrary('icon', blob, it.caption, { shared: share, category: cat });
        result[i] = { ...it, status: r.duplicate ? 'dup' : 'ok' };
      } catch (e) {
        result[i] = { ...it, status: 'error', error: errorText(e) };
      }
      setItems([...result]);
      setProgress({ done: i + 1, total: result.length });
    }
    onDone();
  };

  const finished = progress && progress.done === progress.total;
  const counts = {
    ok: items.filter((i) => i.status === 'ok').length,
    dup: items.filter((i) => i.status === 'dup').length,
    err: items.filter((i) => i.status === 'error').length,
  };

  return (
    <fieldset class="group batch">
      <legend>Batch upload buddy icons</legend>
      <div
        class={`drop-zone ${over ? 'over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (e.dataTransfer) void filesFromDrop(e.dataTransfer).then(add);
        }}
      >
        Drop GIFs or a whole folder here, or
        <button class="btn" onClick={() => filesRef.current?.click()}>
          Choose files...
        </button>
        <button class="btn" onClick={() => folderRef.current?.click()}>
          Choose a folder...
        </button>
      </div>
      <input
        ref={filesRef}
        type="file"
        multiple
        accept="image/gif,image/png,image/jpeg,image/webp"
        hidden
        data-batch="files"
        onChange={(e) => {
          const t = e.target as HTMLInputElement;
          if (t.files) void add([...t.files]);
          t.value = '';
        }}
      />
      <input
        ref={folderRef}
        type="file"
        multiple
        hidden
        {...({ webkitdirectory: '' } as Record<string, string>)}
        onChange={(e) => {
          const t = e.target as HTMLInputElement;
          if (t.files) void add([...t.files]);
          t.value = '';
        }}
      />
      {items.length > 0 && (
        <>
          <div class="row" style={{ flexWrap: 'wrap', margin: '6px 0' }}>
            <span>Category</span>
            <select class="input" style={{ width: 'auto' }} value={category} onChange={(e) => setCategory((e.target as HTMLSelectElement).value)}>
              <option value="">All Buddy Icons</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
              <option value="__custom">New category...</option>
            </select>
            {category === '__custom' && (
              <input class="input" style={{ width: '140px' }} placeholder="Category name" value={custom} maxLength={32} onInput={(e) => setCustom((e.target as HTMLInputElement).value)} />
            )}
            <label class="check">
              <input type="radio" name="batch-vis" checked={!share} onChange={() => setShare(false)} />
              Only me
            </label>
            <label class="check">
              <input type="radio" name="batch-vis" checked={share} onChange={() => setShare(true)} />
              Share with everyone on MOL
            </label>
          </div>
          <div class="batch-grid">
            {items.map((it, i) => (
              <div class={`batch-item ${it.status ?? ''}`} key={it.key} title={it.error ?? it.file.name}>
                <img src={it.url} alt="" />
                <input
                  class="input"
                  value={it.caption}
                  maxLength={60}
                  aria-label={`Caption for ${it.file.name}`}
                  disabled={!!progress}
                  onInput={(e) => {
                    const n = [...items];
                    n[i] = { ...it, caption: (e.target as HTMLInputElement).value };
                    setItems(n);
                  }}
                />
                {!progress && (
                  <button class="bi-del" title="Leave this one out" onClick={() => setItems(items.filter((x) => x !== it))}>
                    ✕
                  </button>
                )}
                {it.status === 'ok' && <span class="batch-badge ok">✓</span>}
                {it.status === 'dup' && <span class="batch-badge">already yours</span>}
                {it.status === 'error' && <span class="batch-badge err">!</span>}
              </div>
            ))}
          </div>
        </>
      )}
      {skipped.length > 0 && (
        <details class="batch-skipped">
          <summary>
            {skipped.length} file{skipped.length === 1 ? '' : 's'} skipped
          </summary>
          <ul>
            {skipped.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </details>
      )}
      {progress && (
        <div class="batch-progress" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
          <div style={{ width: `${(100 * progress.done) / Math.max(1, progress.total)}%` }} />
        </div>
      )}
      {finished && (
        <div class="ok" data-batch-result>
          Uploaded {counts.ok}
          {counts.dup ? `, ${counts.dup} you already had` : ''}
          {counts.err ? `, ${counts.err} failed` : ''}.
        </div>
      )}
      <div class="row end" style={{ marginTop: '6px' }}>
        <button class="btn" onClick={onClose}>
          {finished ? 'Done' : 'Cancel'}
        </button>
        {!finished && (
          <button class="btn primary" disabled={!items.length || !!progress} onClick={() => void upload()}>
            Upload {items.length || ''} icon{items.length === 1 ? '' : 's'}
          </button>
        )}
      </div>
      {share && !progress && <div class="muted" style={{ fontSize: '11px' }}>Everyone on MOL will be able to see and use these.</div>}
    </fieldset>
  );
}
