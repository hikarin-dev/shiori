// runner.ts — the installed sources in the app's hidden runner page, for every page of the app: app/js/runner.js
// loads it (built into the site as assets/installed-sources.js: build/plugins.ts) where Shiori Desktop gives the
// runner page the sources' surface. One instance (./host.ts) answers every page's calls, in the shapes Browse speaks
// today (./today.ts); the main process hands them over (desktop/source-library/asking.ts).
import { portsOn, type Surface } from './desktop.ts';
import { Installed } from './host.ts';
import { reply, type Reply } from './today.ts';

export interface RunnerSurface extends Surface {
  /** Answers the calls the main process hands this page. */
  serve(answer: (source: string | null, call: string, args: unknown[]) => Promise<Reply>): void;
}

export function serve(surface = (globalThis as unknown as { shioriDesktop: { sources: RunnerSurface } }).shioriDesktop.sources): void {
  const installed = new Installed({ surface, port: portsOn(window) });
  surface.serve((source, call, args) => reply(installed, source, call, Array.isArray(args) ? args : []));
}
