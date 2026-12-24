// host.ts — the installed sources, run once for every window of the app: one instance in the app's hidden runner page
// (./runner.ts), so two windows asking one source share its frame and its pace. One budget for all of them
// (Budgets); each source opened on its first call over a port to a frame of its own (the main process's, ./desktop.ts),
// closed once no call has used it for IDLE or once its frame is taken for hung, and opened again by the next call.
//
// What this host gives a source: requests, through the main process's sender; its site pages, in the main process's
// hidden windows (a page that asks for it, or earns it a token; not one that earns a pass by a check, which no source
// that needs it is run for); pictures put back together, drawn in a worker and encoded without loss (./arrange.ts);
// the real clock; and the key a person entered for a source's sign-in, kept by the main process (where it keeps one).
// And what the person chose of a source's settings, asked of the host each time the source reads one.
import { Budgets, PictureCap, type Budget } from '../sources/budget.ts';
import { realClock, type Clock } from '../sources/clock.ts';
import { SourceError } from '../sources/errors.ts';
import { paceOf, signedInOf } from '../sources/manifest.ts';
import { KEEP, Source, type SourceHost } from '../sources/source.ts';
import type { Manifest } from '../sources/types.ts';
import type { Port } from '../sources/frame/wire.ts';
import { arranger, type Draw } from './arrange.ts';
import { pageFor, passFor, senderFor, type Listed, type Surface } from './desktop.ts';

/** A source no call has used for this long is closed: as long as its lists are kept. */
export const IDLE = KEEP;
/** Pictures transferring at once over every source. */
const PICTURES = 6;

interface Opened { ready: Promise<Source>; source: Source | null; frame: number | null; busy: number; idle: { cancel(): void } | null }

export class Installed {
  private readonly surface: Surface;
  private readonly port: (frame: number) => Promise<Port>;
  readonly clock: Clock;
  private readonly budgets: Budgets;
  private readonly budget = new Map<string, Budget>();
  private readonly opened = new Map<string, Opened>();
  private readonly arrange: SourceHost['arrange'];
  private known: Listed[] = [];

  /** `draw`: where a picture is drawn again (the app's worker; a test's stand-in). */
  constructor(o: { surface: Surface; port(frame: number): Promise<Port>; clock?: Clock; draw?: Draw }) {
    this.surface = o.surface;
    this.port = o.port;
    this.clock = o.clock ?? realClock;
    this.arrange = arranger(o.draw);
    this.budgets = new Budgets({ clock: this.clock, cap: new PictureCap(PICTURES) });
  }

  /** The installed sources, read afresh. */
  async listed(): Promise<Listed[]> { return (this.known = await this.surface.list()); }
  /** Installed source `id`, where it runs here. */
  async find(id: string): Promise<Listed & { manifest: Manifest }> {
    const runs = () => this.known.find((p) => p.id === id && p.manifest && !p.unavailable.length) as (Listed & { manifest: Manifest }) | undefined;
    const found = runs() ?? (await this.listed(), runs());
    if (!found) throw new SourceError('not-found', `no installed source "${id}" runs here`);
    return found;
  }

  /** What the person chose of setting `setting` of source `id`, or what it stands at. */
  chosen(id: string, setting: string) { return this.surface.setting(id, setting).catch(() => null); }

  /** Keeps `value` as what the person chose of setting `setting` of source `id`. */
  async choose(id: string, setting: string, value: string): Promise<void> {
    if (!await this.surface.choose(id, setting, value)) throw new SourceError('unavailable', `"${setting}" can't stand at "${value}"`);
  }

  /**
   * Source `id` was signed in to or out of, or its settings changed: its open instance lets go of what it had before,
   * and it keeps to the limits it declares for the person as they are now.
   */
  signed(id: string): void {
    const source = this.opened.get(id)?.source;
    source?.forget();
    if (source) void this.limits(source.manifest);
  }
  // The limits a source declares for a person signed in are kept to while a sign-in is known to be kept (L2.2).
  private async limits(m: Manifest) { if (signedInOf(m.auth)) this.budgetOf(m).signed(m.id, !!await this.holds(m)); }
  // Whether the person is signed in to source `m`; null where this host can't tell.
  private holds({ id, auth }: Manifest): Promise<boolean | null> {
    return auth?.key ? this.surface.secret(id, auth.key.setting).then((key) => !!key, () => false) : this.surface.signedIn(id).catch(() => false);
  }
  /**
   * Sources `ids` were installed, updated or removed: the list is read afresh, and the open ones are closed (what they
   * were asked fails), the next call opening the version installed now, at its own pace.
   */
  changed(ids: string[]): void {
    this.known = [];
    for (const id of ids) {
      const open = this.opened.get(id);
      if (open) this.drop(id, open);
      this.budget.delete(id);
    }
  }
  /** Whether a sign-in to source `id` is kept, whether or not its site names the account. */
  async signedIn(id: string): Promise<boolean> { return (await this.surface.signedIn(id).catch(() => false)) ?? false; }
  /** Whether `source` gives a work as one file now: always, or once the person has signed in where a sign-in unlocks it.
   * Where the host can't tell, the site is asked who is signed in. */
  async givesArchive(source: Source): Promise<boolean> {
    const { auth } = source.manifest;
    if (!auth || !(auth.unlocks.includes('archive') || auth.unlocks.includes('all'))) return true;
    return await this.holds(source.manifest) ?? !!await source.account().catch(() => null);
  }

  /** `run` with source `id`, open. */
  async use<T>(id: string, run: (source: Source) => Promise<T>): Promise<T> {
    const open = this.openOf(id);
    open.busy++;
    open.idle?.cancel();
    open.idle = null;
    try { return await run(await open.ready); } finally {
      open.busy--;
      this.settle(id, open);
    }
  }

  private openOf(id: string): Opened {
    const had = this.opened.get(id);
    if (had && !had.source?.closed) return had;
    if (had) this.drop(id, had);
    const open: Opened = { ready: null!, source: null, frame: null, busy: 0, idle: null };
    open.ready = (async () => {
      const { manifest } = await this.find(id);
      open.frame = await this.surface.open(id);
      await this.limits(manifest);
      open.source = await Source.open(manifest, await this.port(open.frame), this.budgetOf(manifest), this.hostOf(id));
      return open.source;
    })();
    this.opened.set(id, open);
    return open;
  }
  // After a call: a source that didn't open, or whose frame was taken for hung, is let go (the next call opens it
  // again); one no call is using is closed after IDLE.
  private settle(id: string, open: Opened) {
    if (this.opened.get(id) !== open) return;
    open.ready.then((source) => {
      if (source.closed) this.drop(id, open);
      else if (!open.busy && !open.idle) {
        const wait = this.clock.wait(IDLE);
        open.idle = wait;
        void wait.done.then(() => this.drop(id, open));
      }
    }, () => this.drop(id, open));
  }
  private drop(id: string, open: Opened) {
    if (this.opened.get(id) === open) this.opened.delete(id);
    open.idle?.cancel();
    open.source?.close();
    if (open.frame !== null) void this.surface.close(open.frame);
  }

  // One budget per source for as long as the page runs, kept across its frame's openings.
  private budgetOf(m: Manifest): Budget {
    let budget = this.budget.get(m.id);
    if (!budget) this.budget.set(m.id, budget = this.budgets.for(m, paceOf(m.pace), m.buckets ?? [], signedInOf(m.auth)));
    return budget;
  }
  private hostOf(id: string): SourceHost {
    return {
      sender: senderFor(this.surface, id), clock: this.clock,
      // The key the main process keeps for the source's sign-in, asked afresh for each request the gate attaches it to.
      secret: async (source, setting) => (await this.surface.secret(source, setting).catch(() => null)) ?? undefined,
      setting: async (source, setting) => (await this.surface.setting(source, setting).catch(() => null)) ?? undefined,
      arrange: this.arrange,
      page: pageFor(this.surface),
      pass: passFor(this.surface),
    };
  }
}
