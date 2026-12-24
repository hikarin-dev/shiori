// settings-prefs.js — the preferences Settings' own controls show and save, each kept under its key in
// platform.kv: what a control shows given what is stored (`read`), and what is stored for what it
// shows (`write`). The stored values are what the pages that use them read (the library, the reader),
// so they never change: some are stored inverted or as words, and a value that is not one a control
// offers reads as its default.
//
//   read(value, stored)  the control's value: a switch's on/off, a choice's value; `value` is what is
//                        stored under the key (undefined when nothing is), `stored` every key read
//                        with it (the key and its `also`)
//   write(value)         what is stored under the key for the control's value
//   also                 older keys read with it, for a value saved before the key was named so

const shownUnlessOff = (value) => value !== false;   // a detail shown by default, until turned off
const oneOf = (values, fallback) => (value) => (values.includes(value) ? value : fallback);
const same = (value) => value;

const quickActions = oneOf(['hover', 'always', 'hidden'], 'hover');
const exportFormat = oneOf(['ask', 'zip', 'cbz'], 'ask');
const PER_PAGE = ['25', '50', '75', '100', 'continuous'];
const libPerPage = oneOf(PER_PAGE, '25');
const browsePerPage = oneOf(PER_PAGE, 'continuous');
export const PRELOADS = ['0', '1', '2', '3', '5', '10', '15', '25', 'all'];
const browsePreload = oneOf(PRELOADS, '3');

export const SETTINGS_PREFS = Object.freeze({
  // Library
  libShowNavStats: { read: shownUnlessOff, write: Boolean },
  libMergeSeries: { read: shownUnlessOff, write: Boolean },
  libQuickActionsMode: { read: quickActions, write: quickActions },
  libHideAppLangFlag: { read: shownUnlessOff, write: Boolean },
  libShowCategoryTag: { read: shownUnlessOff, write: Boolean },
  // Galleries a page: a number of them, or as many as scrolling reaches (the library's grid, 25 unless
  // chosen; Browse's lists, Continuous unless chosen).
  libPerPage: { read: libPerPage, write: libPerPage },
  browsePerPage: { read: browsePerPage, write: browsePerPage },
  // Browse searched as it is typed in, not on Enter alone: off unless turned on.
  browseLiveSearch: { read: (value) => value === true, write: Boolean },
  // A series' chapters as every list of them shows them: the last first, unless turned round.
  chapterOrder: { read: (value) => (value === 'asc' ? 'asc' : 'desc'), write: same },
  // Pages kept ready each way of the one being read, where the app fetches them: a number, or the whole gallery.
  browsePreload: { read: browsePreload, write: browsePreload },
  // ZIP, CBZ, or asked at each export (the default); either holds the translations unless turned off.
  libExportFormat: { read: exportFormat, write: exportFormat },
  libExportTranslations: {
    also: ['libExportCbzTranslations'],
    read: (value, stored) => (value ?? stored.libExportCbzTranslations) !== false,
    write: Boolean,
  },
  // Experimental: the drawn scrollbars, off unless turned on (scrollbar.js reads the same).
  customScrollbar: { read: (value) => value === true, write: Boolean },
  // Reader. The chapter overview is stored as whether it is skipped.
  readerSkipOverview: { read: (value) => !value, write: (shown) => !shown },
  readerStripMode: { read: (value) => value !== 'chapter', write: (series) => (series ? 'series' : 'chapter') },
  readerChapterDivider: { read: shownUnlessOff, write: Boolean },
  readerTranslateDisplay: { read: (value) => (value === 'text' ? 'text' : 'image'), write: same },
  // Study mode
  readerStudyOriginal: { read: (value) => (value === 'text' ? 'text' : 'image'), write: same },
  readerStudySrcFont: { read: (value) => (value === 'kiwi' ? 'kiwi' : 'yasashisa'), write: same },
  readerFurigana: { read: (value) => value === 'on', write: (on) => (on ? 'on' : 'off') },
  readerStudyDisplay: { read: (value) => (value === 'text' ? 'text' : 'hardcoded_images'), write: same },
  // The experimental reader engine (src/reader-x), off unless turned on, and its decode threads: 'auto' (stored as
  // nothing: the engine's own default from its budget) or a number of them.
  readerEngineX: { read: (value) => value === true, write: Boolean },
  readerEngineXThreads: { read: (value) => (Number.isInteger(value) && value > 0 ? String(value) : 'auto'), write: (v) => (v === 'auto' ? null : Number(v)) },
  readerEngineXGpu: { read: (value) => (Number.isInteger(value) && value > 0 ? String(value) : 'auto'), write: (v) => (v === 'auto' ? null : Number(v)) },
  readerEngineXRam: { read: (value) => (Number.isInteger(value) && value > 0 ? String(value) : 'auto'), write: (v) => (v === 'auto' ? null : Number(v)) },
});

// The keys a preference is read from: its own, then any older ones.
export const prefKeys = (key) => [key, ...(SETTINGS_PREFS[key].also || [])];
