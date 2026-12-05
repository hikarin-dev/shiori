// Injects the UI font faces before first paint, from the app's own files (app/fonts/) — the
// app makes no third-party requests. Weights match the previous hosted set: 400/600/700.
// URLs are resolved from this file's own address, so they are right whatever base the page has.
//
// The themes' typefaces (Settings → Appearance; src/styles/themes.css names them) are declared here
// too; a face is fetched only once text is drawn in it. Each stands a step heavier than the weight it
// answers, as the themes are drawn: the app's regular, semibold and bold (400, 600, 700) come out as
// Nunito's 600, 700 and 800, and as M PLUS Rounded 1c's 500 and 700. The heaviest (the app's name
// alone) is Nunito's 900, and M PLUS Rounded 1c's 800 cut down to Latin letters: anything else asked
// for at that weight is drawn in its bold.
// M PLUS Rounded 1c's signs (arrows, marks, shapes: U+2000-2BFF) are files of their own, 33 KB each,
// cut from its two megabyte-sized ones, which answer for everything else: Nunito has none of those
// signs, so one arrow or mark on a Marshmallow page fetched both big files (and laid the page out
// again as each came). The same drawings, from a file a thirtieth the size.
(function () {
  try { localStorage.removeItem('shiori-font'); } catch {}   // legacy remote-CSS cache
  const fonts = new URL('fonts/', document.currentScript.src);
  const face = (family, file, weight, range) =>
    `@font-face{font-family:'${family}';font-style:normal;font-weight:${weight};font-display:swap;` +
    `src:url('${new URL(`${file}.woff2`, fonts)}') format('woff2');${range ? `unicode-range:${range};` : ''}}`;
  const SIGNS = 'U+2000-2BFF', REST = 'U+0-1FFF,U+2C00-10FFFF';
  const style = document.createElement('style');
  style.id = 'jb-mono-local';
  style.textContent = [
    ...[['Regular', 400], ['SemiBold', 600], ['Bold', 700]].map(([file, weight]) => face('JetBrains Mono', `JetBrainsMono-${file}`, weight)),
    face('Nunito', 'Nunito-SemiBold', 400),
    face('Nunito', 'Nunito-Bold', 600),
    face('Nunito', 'Nunito-ExtraBold', 700),
    face('Nunito', 'Nunito-Black', '800 900'),
    face('M PLUS Rounded 1c', 'MPLUSRounded1c-Medium', 400, REST),
    face('M PLUS Rounded 1c', 'MPLUSRounded1c-Bold', '600 700', REST),
    face('M PLUS Rounded 1c', 'MPLUSRounded1c-Medium-Symbols', 400, SIGNS),
    face('M PLUS Rounded 1c', 'MPLUSRounded1c-Bold-Symbols', '600 700', SIGNS),
    face('M PLUS Rounded 1c', 'MPLUSRounded1c-ExtraBold-Latin', '800 900', 'U+0020-007E'),
  ].join('\n');
  document.head.appendChild(style);
})();
