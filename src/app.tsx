// app.tsx — the app itself: its routes, drawn into the one page.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import './index.css';
import { APP_PAGE, pageFile } from '@lib/pages.js';
import { siteRoot } from './entry';
import Components from './routes/components';
import Reader from './routes/reader';
import NotFound from './routes/not-found';

// Each route is an address of pages.js that index.html answers, by the same name.
const router = createBrowserRouter([
  { path: '/components', element: <Components /> },
  { path: '/reader', element: <Reader /> },
  { path: '*', element: <NotFound /> },
], { basename: siteRoot.replace(/\/$/, '') || '/' });

// SPIKE: a plain link to an address this page draws is followed inside the app, not by a page load
// (the reader's own frame has plain links, and the spike's loop clicks plain links).
document.addEventListener('click', (e) => {
  const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
  if (!a || a.target || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const url = new URL(a.href);
  if (url.origin !== location.origin || !url.pathname.startsWith(siteRoot)) return;
  if (pageFile(url.pathname.slice(siteRoot.length).replace(/\/$/, '')) !== APP_PAGE) return;
  e.preventDefault();
  void router.navigate('/' + url.pathname.slice(siteRoot.length) + url.search + url.hash);
});

export function mount(root: HTMLElement) {
  createRoot(root).render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  );
}
