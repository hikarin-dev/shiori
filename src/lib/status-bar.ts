// status-bar.ts — the installed app keeps the phone's status bar (its clock, wifi and battery: the manifest's
// display: standalone), on the page's own ground: the theme's in the look chosen, the reader's while it shows, so
// that the bar reads as part of the page (<meta name="theme-color">). Only there: a browser's own bars keep their colour.
export function watchStatusBar() {
  if (!matchMedia('(display-mode: standalone)').matches) return;
  const html = document.documentElement;
  const meta = document.createElement('meta');
  meta.name = 'theme-color';
  const show = () => {
    const reader = 'reader' in html.dataset || html.dataset.frame === 'reader';
    meta.content = getComputedStyle(html).getPropertyValue(reader ? '--reader-background' : '--background').trim();
  };
  show();
  document.head.append(meta);
  new MutationObserver(show).observe(html, { attributeFilter: ['data-theme', 'data-mode', 'data-reader', 'data-frame'] });
}
