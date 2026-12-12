// app.tsx — the app itself: its routes, drawn into the one page.
import { StrictMode, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { initTooltips } from '@lib/tooltip.js';
import { siteRoot } from './entry';
import Frame from './frame';
import { followLibrary, queryClient } from './lib/gallery';
import { keepLinksInApp } from './lib/links';
import { ROUTES, type Route } from './routes';
import NotFound from './routes/not-found';

// Each page's module (src/routes/<page>.tsx), a chunk of its own. One may say what its page reads, to be
// asked for before it shows (`warm`, the address it is shown at), and let that go again (`cool`) when the person
// goes to another page instead.
type PageModule = { default: ComponentType; warm?: (url: URL) => unknown; cool?: () => void };
const modules = import.meta.glob<PageModule>(['./routes/*.tsx', '!./routes/not-found.tsx']);

// A route's served stylesheets (its `sheets`, from the site's root), linked in the head once, with its
// chunk asked for at the same time, and there before it draws (on a hard load start.js has asked for
// them already). They stay in the document once linked, as a route's own stylesheet does.
function linkSheets(sheets: readonly string[] = []) {
  return Promise.all(sheets.map((path) => {
    const href = new URL(siteRoot + path, location.href).href;
    let link = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].find((l) => l.href === href);
    if (link?.sheet) return undefined;
    if (!link) {
      link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href });
      document.head.append(link);
    }
    const asked = link;
    return new Promise<void>((loaded, failed) => {
      asked.addEventListener('load', () => loaded(), { once: true });
      asked.addEventListener('error', () => failed(new Error(`${path} did not load`)), { once: true });
    });
  }));
}

const router = createBrowserRouter([{
  element: <Frame />,
  children: [
    ...Object.entries(ROUTES).map(([segment, route]) => ({
      path: `/${segment}`,
      handle: route,
      lazy: async () => {
        const [module] = await Promise.all([modules[`./routes/${route.page}.tsx`](), linkSheets(route.sheets)]);
        return { Component: module.default };
      },
    })),
    { path: '*', element: <NotFound /> },
  ],
}], { basename: siteRoot.replace(/\/$/, '') || '/' });

// The page at `url` warmed: its chunk and stylesheets asked for, and what it reads where it says so. Resolves
// once they are in. A page warmed that the person then doesn't go to is cooled once they are on another.
const warmed = new Map<string, PageModule>();
function warm(url: URL): Promise<unknown> {
  const segment = url.pathname.slice(new URL(siteRoot, location.href).pathname.length).replace(/\/$/, '');
  const route = ROUTES[segment];
  if (!route) return Promise.resolve();
  return Promise.all([modules[`./routes/${route.page}.tsx`](), linkSheets(route.sheets)])
    .then(([module]) => { if (module.cool) warmed.set(route.page, module); return module.warm?.(url); }).catch(() => {});
}
router.subscribe((state) => {
  if (state.navigation.state !== 'idle') return;
  const here = (state.matches.at(-1)?.route.handle as Route | undefined)?.page;
  for (const [page, module] of warmed) if (page !== here) { warmed.delete(page); module.cool?.(); }
});
const inSite = (to: string) => new URL(to.replace(/^\//, ''), new URL(siteRoot, location.href));

// A link pressed (lib/links.ts), the page it goes to is warmed from the moment the press begins, and the move
// is held till that is in, or HOLD_MS whatever comes, the page before it staying meanwhile: never a frame of a
// page waiting, as a rule never a wait. So is a hard load. Back and Forward are never held: the page they come
// to draws from what it read in the frame of the move, at the scroll it was left at.
const HOLD_MS = 150;
const held = (reading: Promise<unknown>) => Promise.race([reading, new Promise((done) => setTimeout(done, HOLD_MS))]);

export async function mount(root: HTMLElement) {
  // Drawn once the address's page is at hand, so the first thing React draws is that page.
  const reading = held(warm(new URL(location.href)));
  if (!router.state.initialized) {
    await new Promise<void>((ready) => {
      const stop = router.subscribe((state) => { if (state.initialized) { stop(); ready(); } });
    });
  }
  await reading;
  keepLinksInApp((to) => held(warm(inSite(to))).then(() => router.navigate(to)), (to) => warm(inSite(to)));
  // The app's modules that work on any markup, started once for the page's life: the one tooltip
  // (T10); and the views' read cache following the library's change feed (T4, lib/gallery.ts). (The
  // page's scrollbars, scrollbar.js, start with the rest of the start-up: boot-core.js.)
  initTooltips();
  followLibrary();
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  );
}
