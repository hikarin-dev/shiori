// frame.tsx — the root layout route: what every page the one page draws stands on.
import { useLayoutEffect, useMemo, useState } from 'react';
import { Outlet, useLocation, useMatches, useNavigationType } from 'react-router';
import type { Route } from './routes';
import { HeaderNodesContext, type HeaderNodes } from './components/header-slot';
import { NoticeHost } from './components/notice-host';
import { AppHeader } from './components/ui/app-header';
// The look chosen in Settings → Appearance: another tab's change of it is followed on every page.
import './lib/appearance';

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

// The header's two parts a route fills (HeaderSlot), as the header draws them.
function useHeaderNodes() {
  const [nodes, setNodes] = useState<HeaderNodes>({ left: null, right: null });
  const slots = useMemo(() => ({
    left: (left: HTMLDivElement | null) => setNodes((n) => (n.left === left ? n : { ...n, left })),
    right: (right: HTMLDivElement | null) => setNodes((n) => (n.right === right ? n : { ...n, right })),
  }), []);
  return { nodes, slots };
}

export default function Frame() {
  const route = useMatches().at(-1)?.handle as Route | undefined;
  useAppMeta(route?.app ? route.page : null);
  useFrame(route?.header ? 'header' : null);
  const { nodes, slots } = useHeaderNodes();
  return (
    <>
      <ToTop />
      {/* The common header: index.html's frame, the same markup (a test holds the two equal), drawn in
          its place on the same pixels, and kept while the routes change; a route fills its parts
          (HeaderSlot), which leave with it. */}
      {route?.header && <AppHeader slots={slots} />}
      <HeaderNodesContext.Provider value={nodes}>
        <Outlet />
      </HeaderNodesContext.Provider>
      <NoticeHost />
    </>
  );
}
