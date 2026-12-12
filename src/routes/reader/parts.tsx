// reader/parts.tsx — what the reader asks the one page to draw for it, beside its frame (never inside
// it): reader settings and the keys list (whose hosts the engine is handed: ./settings-store.ts,
// ./keys-store.ts), the page's right-click menu, page properties and the feedback dialog. Each part has
// a store its module hands its requests to (the notices' way: app/js/notice.js and
// src/lib/notice-store.ts), registered as that module's host by the route before it starts the reader
// and taken away after the reader has stopped, whose stop closes each part. A part's code is fetched
// once the reader has been idle a moment, or the first time it is asked for if that comes first; the
// keys list's only when it is first asked for.
import { useEffect, useState, useSyncExternalStore, type ComponentType } from 'react';
import * as menu from './page-menu-store';
import * as properties from './properties-store';
import * as feedback from './feedback-store';
import * as settings from './settings-store';
import * as keys from './keys-store';

type Load = () => Promise<{ default: ComponentType }>;
// Each part's component once its code has come: a part asked for after that is drawn in the commit
// that asks for it.
const came = new Map<Load, ComponentType>();
const fetchPart = (load: Load) => load().then((m) => { came.set(load, m.default); });

// A part's component, fetched if it has not come when it is first asked for and drawn as soon as it
// has. (Not React.lazy: a component that suspends is revealed no sooner than 300 ms after (React's
// throttling of Suspense), which made a first right-click's menu wait about a third of a second.)
function usePart(asked: boolean, load: Load) {
  const [, setCame] = useState(false);
  const Part = asked ? came.get(load) ?? null : null;
  useEffect(() => {
    if (!asked || Part) return;
    let live = true;
    void fetchPart(load).then(() => { if (live) setCame(true); });
    return () => { live = false; };
  }, [asked, Part, load]);
  return Part;
}
const loadMenu = () => import('./page-menu');
const loadProperties = () => import('./properties');
const loadFeedback = () => import('./feedback');
const loadSettings = () => import('./settings');
const loadKeys = () => import('./keys');

// The parts' code, asked for one at a time while the reader is idle: reader settings first (the gear
// is pressed in most visits; fetched on the press its dialog came 98 ms after it, 24 once fetched; 1.3's,
// markup in its page, 27 and 5), then the page menu, page properties and the feedback dialog (fetched on
// first use their first opening came 46, 63 and 37 ms after the press, a later one 15, 33 and 8; 1.3's
// 10, 9 and 17). The keys list, seldom opened, still comes when it is.
const AHEAD: Load[] = [loadSettings, loadMenu, loadProperties, loadFeedback];
function usePartsAhead() {
  useEffect(() => {
    let next = 0, id = 0, stopped = false;
    const idle = typeof requestIdleCallback === 'function';
    const fetchNext = () => {
      const load = AHEAD[next++];
      if (stopped || !load) return;
      void fetchPart(load).catch(() => {}).then(later);
    };
    const later = () => { if (!stopped) id = idle ? requestIdleCallback(fetchNext, { timeout: 5000 }) : window.setTimeout(fetchNext, 1500); };
    later();
    return () => { stopped = true; if (idle) cancelIdleCallback(id); else clearTimeout(id); };
  }, []);
}

export function ReaderParts() {
  usePartsAhead();
  const PageMenu = usePart(useSyncExternalStore(menu.subscribe, menu.asked), loadMenu);
  const PageProperties = usePart(useSyncExternalStore(properties.subscribe, properties.asked), loadProperties);
  const Feedback = usePart(useSyncExternalStore(feedback.subscribe, feedback.asked), loadFeedback);
  const Settings = usePart(useSyncExternalStore(settings.subscribe, settings.wasAsked), loadSettings);
  const Keys = usePart(useSyncExternalStore(keys.subscribe, keys.wasAsked), loadKeys);
  return (
    <>
      {Settings && <Settings />}
      {Keys && <Keys />}
      {PageMenu && <PageMenu />}
      {PageProperties && <PageProperties />}
      {Feedback && <Feedback />}
    </>
  );
}

// The hosts, registered for one start of the reader; what it returns takes them away.
export function hostReaderParts(): () => void {
  const off = [menu.hostPageMenu(), properties.hostProperties(), feedback.hostFeedback()];
  return () => { for (const f of off) f(); };
}
