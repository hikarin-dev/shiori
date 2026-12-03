// header-pin.ts — whether the library's header stays at the window's top as the page scrolls (pinned) or
// scrolls away with it: chosen in Settings → Library → Top bar, followed by the library page. Kept as 1.3
// kept it, under its own key ('0' unpinned; anything else, nothing stored included, pinned: a new user's
// header is pinned), which backups carry (backup-core.js PORTABLE_DASH_SETTINGS). Followed across tabs.
import { useEffect, useState } from 'react';

const KEY = 'shiori-header-pin';

// (Storage may be refused: a private window. Then it is pinned, and a choice lasts while the page shows.)
const read = () => { try { return localStorage.getItem(KEY) !== '0'; } catch { return true; } };

export function useHeaderPinned(): [boolean, (pinned: boolean) => void] {
  const [pinned, setPinned] = useState(read);
  useEffect(() => {
    const changed = (e: StorageEvent) => { if (e.key === KEY || e.key === null) setPinned(read()); };
    addEventListener('storage', changed);
    return () => removeEventListener('storage', changed);
  }, []);
  const set = (next: boolean) => {
    try { localStorage.setItem(KEY, next ? '1' : '0'); } catch { /* not kept */ }
    setPinned(next);
  };
  return [pinned, set];
}
