// frame.tsx — the root layout route: what every page the one page draws stands on.
import { Suspense, lazy, useLayoutEffect, useMemo, useState, type Ref } from 'react';
import { Outlet, useLocation, useMatches, useNavigationType } from 'react-router';
import type { Route } from './routes';
import { HeaderNodesContext, NO_NODES, type HeaderNodes } from './components/header-slot';
import { NoticeHost } from './components/notice-host';
import { AppHeader } from './components/ui/app-header';
import { UsageLine } from './components/usage-line';
// The look chosen in Settings → Appearance: another tab's change of it is followed on every page.
import './lib/appearance';
import { watchFullScreen } from './lib/full-screen';
import { isPhone, usePhone } from './lib/phone';
import { watchStatusBar } from './lib/status-bar';

watchFullScreen();
watchStatusBar();

// <meta name="shiori-app" content="<page>"> while one of the app's own pages shows, by which an
// independent observer recognises the app's pages; one element, its content changed with the page,
// and none on any other route. start.js writes it for the page the document opens on, before the app
// runs (what recognises the app by it may look once, as a page loads); that element is the one kept.
let appMeta: HTMLMetaElement | null = null;
function useAppMeta(page: string | null) {
  useLayoutEffect(() => {
    appMeta ??= document.querySelector<HTMLMetaElement>('meta[name="shiori-app"]');
    if (!page) { appMeta?.remove(); return; }
    if (!appMeta) {
      appMeta = document.createElement('meta');
      appMeta.name = 'shiori-app';
    }
    appMeta.content = page;
    if (!appMeta.isConnected) document.head.append(appMeta);
  }, [page]);
}

// html[data-frame]: which frame the page shows (start.js sets it for the first route, before any
// paint, so the header painted before React and React's are the same markup).
function useFrame(frame: 'header' | null) {
  useLayoutEffect(() => {
    const { dataset } = document.documentElement;
    if (frame) dataset.frame = frame;
    else delete dataset.frame;
  }, [frame]);
}

// A page come to anew (a link, goTo: a push) starts at its top, from its first frame: the window keeps its
// scroll across a change of route, and a page drawn whole in its first frame kept the last page's. One come
// back to (Back, Forward) is where the browser kept it, and an address changed in place (a replace: the
// library's query) stays where it is. Drawn ahead of the page, so a page that places itself (the reader at
// its page) does so after.
function ToTop() {
  const { key, hash } = useLocation();
  const type = useNavigationType();
  useLayoutEffect(() => {
    if (type === 'PUSH' && !hash) window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [key]);   // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

// The parts a route fills (HeaderSlot), as the header, or the phone's bar, draws them.
function useHeaderNodes() {
  const [nodes, setNodes] = useState<HeaderNodes>(NO_NODES);
  const slots = useMemo(() => {
    const slot = (side: keyof HeaderNodes) => (node: HTMLDivElement | null) => setNodes((n) => (n[side] === node ? n : { ...n, [side]: node }));
    return { left: slot('left'), right: slot('right'), search: slot('search'), head: slot('head') };
  }, []);
  return { nodes, slots };
}

// The phone's bar, a chunk of its own, asked for as the app starts where it will be drawn. Until it is in, the bar as
// index.html painted it (a test holds the two equal).
const phoneBar = () => import('./phone-bar');
const PhoneBar = lazy(phoneBar);
if (isPhone()) phoneBar().catch(() => {});
const PAINTED_BAR = <div className="phone-dock"><nav className="phone-bar"><a className="brand-wrap phone-item" href="./" aria-label="Shiori"><div className="brand-icon"><img alt="" src="icons/shiori-logo.svg" /></div></a></nav></div>;

function PhoneFrame({ page, slots }: { page: string; slots: { search: Ref<HTMLDivElement>; head: Ref<HTMLDivElement> } }) {
  return (
    <>
      <Suspense fallback={PAINTED_BAR}><PhoneBar page={page} searchRef={slots.search} /></Suspense>
      <div className="phone-head" ref={slots.head} />
    </>
  );
}

export default function Frame() {
  const route = useMatches().at(-1)?.handle as Route | undefined;
  useAppMeta(route?.app ? route.page : null);
  useFrame(route?.header ? 'header' : null);
  const { nodes, slots } = useHeaderNodes();
  const phone = usePhone();
  return (
    <>
      <ToTop />
      {/* The common header: index.html's frame, the same markup (a test holds the two equal), drawn in
          its place on the same pixels, and kept while the routes change; a route fills its parts
          (HeaderSlot), which leave with it. On a phone, its bar. */}
      {route?.header && (phone ? <PhoneFrame page={route.page} slots={slots} /> : <AppHeader slots={slots} />)}
      <HeaderNodesContext.Provider value={nodes}>
        <Outlet />
      </HeaderNodesContext.Provider>
      {/* (Settings has the figures on the page; the reader has a line of its own.) */}
      {route?.header && route.page !== 'settings' && <UsageLine />}
      <NoticeHost />
    </>
  );
}
