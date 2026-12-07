// translator-status.ts — whether the translation server answers (TRANSLATOR_PING), as the pages that show its
// buttons ask it (the library's cards, the overview's rows: their runners.ts). Its last answer is kept for the page's
// life, so a page shown again starts from it, not from "not answering": the library's cards drew their translate
// button a moment late, and the number beside it was cut shorter then. Before any answer: not answering, so a
// button never shows and then goes as the app loads.
import * as platform from '@lib/platform.js';

let online = false;
export const translatorAnswered = () => online;
// Asked once: its answer, kept (a failed ask rejects, and keeps nothing).
export const pingTranslator = () => Promise.resolve(platform.rpc({ type: 'TRANSLATOR_PING' }))
  .then((resp: { online?: boolean } | null) => (online = !!(resp && resp.online)));
