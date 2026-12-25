// start.js — the one page's first script, run in its head before anything is drawn: a classic script
// served as the file it is (the page's policy allows no inline script; built as dist/start.js, with
// the data the build writes on the START line: build/start.mjs).
//
// It reads the address as the entry (src/entry.ts) will, and does what has to be done before the
// first paint:
//   - the common header's frame, which index.html holds, shows on the routes that have that header
//     (html[data-frame="header"]); never where it says "Not found."; on the reader's, which has a frame
//     of its own and no header, the reader's ground (html[data-frame="reader"]), and the reader's frame
//     painted from the first paint after its stylesheet is in (below);
//   - the shiori-app meta, on the app's own pages, so the page says which it is from its first parse,
//     as 1.3's pages did in their markup (what recognises the app by it may look once, as a page
//     loads); src/frame.tsx keeps that element and changes it with the page;
//   - every module the page will run to draw the address is asked for at once (<link rel=modulepreload>),
//     so they arrive together instead of in waves, the words of the person's language among them
//     (picked as app/js/languages.js picks it; English is in the list already); and the UI font's
//     faces (app/font-init.js declares them) right after the first frame, so they are there when the app draws its text, which
//     otherwise would ask for them only once drawn, and move when they came (by the font API: preload
//     links for them let Chromium hold the first paint until they arrive);
//   - the bundle's entry is started, first;
//   - the look the person chose (Settings → Appearance: src/lib/appearance.ts keeps it the same way):
//     html[data-theme], [data-mode], [data-accent], [data-nav], [data-border], [data-cover] and [data-dock], which the stylesheet
//     answers (src/styles/themes.css); with nothing chosen, the first of each.
(function () {
  const START = null;   // written by the build (build/start.mjs)
  const html = document.documentElement;
  const root = new URL('.', location.href).pathname;
  let segment = location.pathname.slice(root.length), search = location.search;
  // Opened by its own file name: 404.html may have kept the address it was asked for (src/entry.ts
  // puts it back, and takes it away).
  if (segment === START.appPage) {
    let kept = null;
    try { kept = sessionStorage.getItem('shiori-route'); } catch {}
    const asked = kept == null ? null : kept.split(/[?#]/)[0];
    segment = asked != null && Object.hasOwn(START.pages, asked) ? asked : '';
    search = asked != null && Object.hasOwn(START.pages, asked) ? (kept.match(/\?[^#]*/) || [''])[0] : search;
  }
  const route = Object.hasOwn(START.routes, segment) ? START.routes[segment] : undefined;   // (/constructor is no route)
  if (route && route.header) html.dataset.frame = 'header';
  else if (route && route.meta === 'reader') html.dataset.frame = 'reader';

  // Each choice: its key and its values, the first shown while nothing the app has is kept; a theme's
  // values are its typeface's family (the one asked for after the first frame, below).
  const FACE = { classic: 'Nunito', marshmallow: 'Nunito', mochi: 'Nunito' };
  const LOOK = {
    theme: ['shiori-theme', Object.keys(FACE)],
    mode: ['shiori-mode', ['dark', 'light']],
    accent: ['shiori-accent', ['default', 'pink', 'crimson']],
    nav: ['shiori-nav', ['full', 'floating']],
    border: ['shiori-border', ['solid', 'shadow']],
    cover: ['shiori-cover', ['full', 'inset']],
    dock: ['shiori-dock', ['bottom', 'top']],
  };
  for (const name in LOOK) {
    const key = LOOK[name][0], values = LOOK[name][1];
    let kept = null;
    try { kept = localStorage.getItem(key); } catch {}
    html.dataset[name] = values.indexOf(kept) >= 0 ? kept : values[0];
  }

  const add = (tag, attributes) => {
    const el = document.createElement(tag);
    for (const name in attributes) el.setAttribute(name, attributes[name]);
    document.head.append(el);
    return el;
  };
  if (route && route.meta) add('meta', { name: 'shiori-app', content: route.meta });
  // Installed on iOS, which keeps its status bar: its white words over the page, or, where the page is light, a bar of its own.
  add('meta', { name: 'apple-mobile-web-app-status-bar-style', content: html.dataset.mode === 'light' ? 'default' : 'black-translucent' });
  // The entry first: asked for after the list, it waited behind every module of it (a browser opens a
  // few connections to a host at a time), and nothing runs before it.
  if (START.entry) add('script', { type: 'module', src: root + START.entry });
  // The language i18n.js will show (app/js/languages.js pickLanguage: a test holds this copy to it).
  let lang = null;
  try { lang = localStorage.getItem('shiori-lang'); } catch {}
  if (!lang) {
    const asked = typeof navigator === 'undefined' ? [] : navigator.languages || [navigator.language || 'en'];
    lang = 'en';
    for (let i = 0; i < asked.length; i++) {
      const l = String(asked[i]), base = l.slice(0, 2).toLowerCase();
      if (START.languages.indexOf(l) >= 0) { lang = l; break; }
      if (/^zh\b/i.test(l)) { lang = 'zh-CN'; break; }
      if (START.languages.indexOf(base) >= 0) { lang = base; break; }
    }
  }
  if (START.languages.indexOf(lang) < 0) lang = 'en';
  // The reader's frame on a hard load of the reader, painted from the page itself as 1.3's reader page painted
  // its markup: the top bar or the side controls and the loading screen, in the person's language, as the
  // engine shows them as it starts (the gallery's number, the library being opened). React draws the same
  // markup in its place (src/routes/reader.tsx; it clears what is in #root as it first draws), and the engine
  // starts in it. Painted once the page's markup and the frame's stylesheets are in (linked first, before any
  // module), never without them. Before it, the names the route sets on <html> before its frame: its mark
  // (data-reader) and the navigation it opens with (src/routes/reader/names.ts setReaderNames, of which
  // readerNames is the copy a classic script can run: app/tests/reader-names.test.mjs holds the two to the
  // same answers); the route sets them again, and takes them away as the reader goes. And the scale its
  // progress bar is drawn at (one screen pixel at any zoom), which the engine sets the same way as it starts
  // and keeps (app/js/reader.js; its stop puts back this, as the page had it).
  const frame = route && route.meta === 'reader' ? START.reader : null;
  const linked = [];
  if (frame) {
    html.dataset.reader = '';
    readerNames(html, localStorage);
    html.style.setProperty('--zoom-inv', String(1 / devicePixelRatio));
    // Its words are drawn in the look's typeface, and its first paint waits for those faces: asked for
    // now, ahead of every module, rather than as it is laid out, behind them all.
    loadFaces();
    const said = frame.words[lang] || frame.words.en;
    let waiting = frame.sheets.length + 1;
    const draw = () => {
      if (--waiting) return;
      const at = document.getElementById('root');
      if (!at || at.querySelector('.reader-frame')) return;
      const el = document.createElement('div');
      el.className = 'reader-frame';
      el.innerHTML = frame.markup;
      const words = el.querySelectorAll('[data-i18n]');
      for (let i = 0; i < words.length; i++) if (said[words[i].dataset.i18n] != null) words[i].textContent = said[words[i].dataset.i18n];
      el.querySelector('#autoBtn').innerHTML = frame.icons.autoBtn;
      el.querySelector('#snAuto').innerHTML = frame.icons.snAuto;
      el.querySelector('#snMode').innerHTML = frame.icons.snMode;
      let pinned = false;
      try { pinned = localStorage.getItem('shiori-reader-pin') === '1'; } catch (e) {}
      el.querySelector('#readerPinBtn').innerHTML = pinned ? frame.icons.pin : frame.icons.unpin;
      const g = new URLSearchParams(search).get('g');
      if (g) {
        el.querySelector('#tbGallery').textContent = '#' + g;
        el.querySelector('#loadingText').textContent = said['rd.opening_db'];
      }
      at.replaceChildren(el);   // (in place of the common header's frame, which the reader has not)
    };
    for (let i = 0; i < frame.sheets.length; i++) {
      add('link', { rel: 'stylesheet', href: root + frame.sheets[i] }).addEventListener('load', draw);
      linked.push(frame.sheets[i]);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', draw, { once: true });
    else draw();
  }
  // Its words first: the start-up's first module waits for them.
  const words = START.entry && lang !== 'en' ? [START.words.replace('*', lang)] : [];
  for (const path of words.concat(START.start, route ? route.preload : [])) {
    if (linked.indexOf(path) >= 0) continue;
    if (!path.endsWith('.css')) { add('link', { rel: 'modulepreload', href: root + path }); continue; }
    // A preload is used only by a request made the same way: the bundle links its stylesheets as CORS
    // requests (crossorigin), the app its own served ones (app/) plainly. (Asked for another way, the
    // stylesheet was fetched twice.)
    const style = { rel: 'preload', as: 'style', href: root + path };
    if (path.indexOf('assets/') === 0) style.crossorigin = '';
    add('link', style);
  }
  // Once the first frame is out: Chromium holds a first paint while a face is on its way, even one
  // the paint has no text in (measured: 40 ms against 84 ms, and they still come long before the
  // app draws).
  requestAnimationFrame(() => setTimeout(loadFaces));
  function loadFaces() {
    const family = FACE[html.dataset.theme];
    for (const face of document.fonts) if (face.family.replace(/["']/g, '') === family) face.load().catch(() => {});
  }

  function readerNames(html, storage) {
    try {
      let nav = storage.getItem('shiori-reader-nav');
      if (nav !== 'top' && nav !== 'side') {
        nav = storage.getItem('shiori:readerMode') ? 'top' : 'side';
        storage.setItem('shiori-reader-nav', nav);
      }
      if (nav === 'side') html.classList.add('reader-side-nav');
      const shown = nav === 'side' ? storage.getItem('shiori-reader-side-pin') !== '0' : storage.getItem('shiori-reader-pin') === '1';
      if (!shown) html.classList.add('reader-controls-hidden');
      const place = (storage.getItem('shiori-reader-nav-place') || '').split('-');
      html.dataset.snPos = ['top', 'bottom', 'left', 'right'].indexOf(place[0]) >= 0 ? place[0] : 'right';
      html.dataset.snAlign = ['start', 'center', 'end'].indexOf(place[1]) >= 0 ? place[1] : 'start';
    } catch (e) {}
  }
})();
