// runner.ts — the installed sources in the app's hidden runner page, for every page of the app: app/js/runner.js
// loads it (built into the site as assets/installed-sources.js: build/plugins.ts) where Shiori Desktop gives the
// runner page the sources' surface. One instance (./host.ts) answers every page's calls, in the shapes Browse speaks
// today (./today.ts), and reads and downloads their galleries into the app's library (./reading.ts, ./downloads.ts);
// the main process hands them over (desktop/source-library/asking.ts). serve() gives the runner page the downloads,
// which it runs for a gallery of a source installed here (app/js/submit-job.js); each is stopped as any download is
// (STOP_DOWNLOAD on the jobs channel). The host itself (Installed) and the way a frame's port reaches a page
// (portsOn) are exported beside serve(), for a page that runs sources through this host without the app's library.
import * as api from '../../app/js/api.js';
import * as platform from '../../app/js/platform.js';
import { portsOn, type Surface } from './desktop.ts';
import type { Downloads } from './downloads.ts';
import { Installed } from './host.ts';
import { Reading } from './reading.ts';
import { reply, type Reply } from './today.ts';

export { Installed, portsOn };

export interface RunnerSurface extends Surface {
  /** Answers the calls the main process hands this page. */
  serve(answer: (source: string | null, call: string, args: unknown[]) => Promise<Reply>): void;
  /** Hears each source signed in to or out of in the main process's sign-in window (absent where there is none). */
  signed?(heard: (id: string) => void): void;
  /** Hears the sources installed, updated or removed (absent where none can be). */
  changed?(heard: (ids: string[]) => void): void;
}

export function serve(surface = (globalThis as unknown as { shioriDesktop: { sources: RunnerSurface } }).shioriDesktop.sources): Downloads {
  const installed = new Installed({ surface, port: portsOn(window) });
  const reading = new Reading({ installed, library: api, signal: (event) => platform.jobs.signal(event), publish: (news) => platform.jobs.publish(news) });
  surface.serve((source, call, args) => reply(reading, source, call, Array.isArray(args) ? args : []));
  surface.signed?.((id) => installed.signed(String(id)));
  surface.changed?.((ids) => installed.changed(ids.map(String)));
  platform.jobs.subscribe((event: { type?: string; galleryId?: unknown } | null) => {
    if (event?.type === 'STOP_DOWNLOAD') reading.downloads.stop(String(event.galleryId));
  });
  return reading.downloads;
}
