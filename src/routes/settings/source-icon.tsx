// A source's icon in Settings' lists of them, as the Browse page shows it (one store while the app runs, its kept icons
// read once): 16px, in a box held from the first frame (a quiet ground until one is kept).
import { useEffect, useSyncExternalStore } from 'react';
import { appIconStore } from '@/lib/app-icons';
import type { IconStore } from '@/lib/source-icons';

let icons: IconStore | null = null;
const iconStore = () => {
  if (!icons) { icons = appIconStore(); icons.hydrate(); }
  return icons;
};

export function SourceIcon({ source }: { source: string }) {
  const store = iconStore();
  const src = useSyncExternalStore(store.subscribe, () => store.get(source));
  useEffect(() => { if (!src) store.want(source); }, [source, src, store]);
  return (
    <span data-slot="source-icon" className="size-[16px] flex-none rounded-4 empty:bg-muted" aria-hidden="true">
      {src && <img alt="" draggable={false} src={src} className="block size-full object-contain" />}
    </span>
  );
}
