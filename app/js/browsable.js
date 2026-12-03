// browsable.js — whether there is anything to browse: the one fact the library header's Browse button and
// every page menu (the common header's and the reader's) read. That is any source the page lists (browse.js listed, none turned off):
// the built-in sources this window can reach (none but where Shiori Desktop fetches for it), and a helper's, wherever
// one answers. null while a helper's first word, or the desktop app's word on fetching, is still awaited and nothing
// is known yet (the page shows nothing then);
// `watchBrowsable(cb)` tells of every change, until the stop it returns.
import { listed, pending, watch } from './browse.js';

export const browsable = () => (listed().length > 0 ? true : pending() ? null : false);
export const watchBrowsable = watch;
