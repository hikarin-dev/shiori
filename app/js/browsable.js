// browsable.js — whether there is anything to browse: the one fact the library header's Browse button and
// every page menu (the common header's and the reader's) read. Today that is the built-in sources this window
// can reach (browse.js: none but in Shiori Desktop's windows).
import { sources } from './browse.js';

export const browsable = () => sources().length > 0;
