// reader-icons.js — the drawings of the reader's buttons that change with their state: the header's pin, the
// side controls' mode, and play/pause on both. The engine (reader.js) draws them as it starts and as
// their state changes; the page's first script (src/start.js) draws the same ones in the frame it paints on
// a hard load, before the engine has started (build/start.mjs hands them to it: readerFrame).
export const READER_PIN_SVG   = '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17H19V15L17 13V8L18 7V5H6V7L7 8V13L5 15V17Z"/></svg>';
export const READER_UNPIN_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="2" y1="2" x2="22" y2="22"/><line x1="12" y1="17" x2="12" y2="22"/><path d="M9 9v4l-2 2H19"/><path d="M7 7H6V5h8"/></svg>';

export const snSvg = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
export const SN_MODE_SVG = {
  single: snSvg('<path d="M2 3v18"/><rect width="12" height="18" x="6" y="3" rx="2"/><path d="M22 3v18"/>'),
  double: snSvg('<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M12 3v18"/>'),
  'double-strip': snSvg('<path d="M3 2h18M3 22h18M12 6v12"/><rect width="18" height="12" x="3" y="6" rx="2"/>'),
  strip:  snSvg('<path d="M3 2h18"/><rect width="18" height="12" x="3" y="6" rx="2"/><path d="M3 22h18"/>'),
};
export const SN_PLAY  = snSvg('<polygon points="7 4 20 12 7 20" fill="currentColor" stroke="none"/>');
export const SN_PAUSE = snSvg('<rect x="6.5" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/><rect x="13.5" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/>');
export const TB_PLAY  = SN_PLAY.replace(/width="18" height="18"/, 'width="14" height="14"');
export const TB_PAUSE = SN_PAUSE.replace(/width="18" height="18"/, 'width="14" height="14"');
