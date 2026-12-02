import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';

/** The game loads only when its window opens, so the messenger stays small. */
export function BashLauncher() {
  const [C, setC] = useState<ComponentType | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    import('./Bash.tsx')
      .then((m) => setC(() => m.default))
      .catch(() => setErr("Couldn't load Bachelor Bash. Check your connection and try again."));
  }, []);
  if (C) return <C />;
  return <div class="pad">{err || 'Loading Bachelor Bash...'}</div>;
}

export const BASH_ICON = `data:image/svg+xml;utf8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" shape-rendering="crispEdges"><rect width="32" height="32" rx="4" fill="#2a1240"/><rect x="6" y="9" width="12" height="18" fill="#c9a227"/><rect x="6" y="8" width="12" height="2" fill="#ccc"/><rect x="6" y="14" width="12" height="6" fill="#fff"/><rect x="10" y="16" width="4" height="2" fill="#c8102e"/><rect x="20" y="4" width="2" height="2" fill="#ff4fd8"/><rect x="25" y="7" width="2" height="2" fill="#3ff0ff"/><rect x="22" y="11" width="2" height="2" fill="#ffe14f"/><rect x="27" y="14" width="2" height="2" fill="#2fbf71"/><rect x="19" y="17" width="2" height="2" fill="#ff8a2a"/></svg>',
)}`;
