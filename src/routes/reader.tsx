// SPIKE (spike/reader-mount): the reader drawn by the one page. The frame is reader.html's body as
// it is; the engine (app/js/reader.js) is started in an effect and stopped on leaving. Not for keeping.
import { useEffect } from 'react';
import page from '../../app/reader.html?raw';
import { siteRoot } from '../entry';

// The frame: the body of reader.html without its script, its links (written for <base href="app/">)
// resolved from the site's root.
const FRAME = page
  .slice(page.indexOf('<body>') + '<body>'.length, page.lastIndexOf('</body>'))
  .replace(/<script\b[^>]*><\/script>/g, '')
  .replaceAll('"../', `"${siteRoot}`);

// What reader.html links besides the bundle's own styles.
const STYLES = ['app/base.css', 'app/reader.css', 'app/dropdown.css', 'app/notice.css'];

// reader-init.js as the route runs it: the navigation the reader opens with, on <html>, before the
// frame shows. Returns what puts <html> back.
function readerInit(): () => void {
  const root = document.documentElement;
  const added: string[] = [];
  try {
    let nav = localStorage.getItem('shiori-reader-nav');
    if (nav !== 'top' && nav !== 'side') {
      nav = localStorage.getItem('shiori:readerMode') ? 'top' : 'side';
      localStorage.setItem('shiori-reader-nav', nav);
    }
    const add = (c: string) => { if (!root.classList.contains(c)) { root.classList.add(c); added.push(c); } };
    if (nav === 'side') add('reader-side-nav');
    const shown = nav === 'side' ? localStorage.getItem('shiori-reader-side-pin') !== '0' : localStorage.getItem('shiori-reader-pin') === '1';
    if (!shown) add('reader-controls-hidden');
    const [pos, align] = (localStorage.getItem('shiori-reader-nav-place') || '').split('-');
    root.dataset.snPos = ['top', 'bottom', 'left', 'right'].includes(pos) ? pos : 'right';
    root.dataset.snAlign = ['start', 'center', 'end'].includes(align) ? align : 'start';
  } catch {}
  return () => {
    for (const c of added) root.classList.remove(c);
    // reader.js keeps these classes in step while it runs; stop puts back what it found, which is this.
    root.classList.remove('reader-side-nav', 'reader-controls-hidden');
    delete root.dataset.snPos;
    delete root.dataset.snAlign;
  };
}

function loadStyles(): { ready: Promise<unknown>; remove: () => void } {
  const links = STYLES.map((href) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = siteRoot + href;
    link.dataset.route = 'reader';
    return link;
  });
  const ready = Promise.all(links.map((l) => new Promise((done) => { l.onload = done; l.onerror = done; })));
  document.head.append(...links);
  return { ready, remove: () => links.forEach((l) => l.remove()) };
}

type Instance = { stop: () => unknown };

export default function Reader() {
  useEffect(() => {
    let left = false;
    let instance: Instance | null = null;
    const undoInit = readerInit();
    const styles = loadStyles();
    const meta = document.createElement('meta');
    meta.name = 'shiori-app';
    meta.content = 'reader';
    document.head.append(meta);
    (async () => {
      const [{ startReader }, { applyTranslations }] = await Promise.all([
        import('@lib/reader.js'), import('@lib/i18n.js'), styles.ready,
      ]);
      if (left) return;
      const frame = document.getElementById('readerFrame');
      if (frame) applyTranslations(frame as unknown as Document);   // it reads a root of any kind
      // Not initPageNav(): it adds a window listener it never removes, which holds this frame for good
      // (the header's page menu keeps its one option here).
      instance = startReader() as Instance;
    })();
    return () => {
      left = true;
      (globalThis as Record<string, unknown>).__spikeLastStop = instance?.stop() ?? null;
      styles.remove();
      meta.remove();
      undoInit();
    };
  }, []);
  // display: contents, so the frame's elements lay out as reader.html's body children do.
  return <div id="readerFrame" style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: FRAME }} />;
}
