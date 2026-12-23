// capture/serve.ts — a source's code on its site's page (spec/capture.md): the script a host puts there before the
// source's `capture.js`, in a world of that source's own. It opens what that left (`capture` its `capture.ts`, `source`
// its `source.ts`, for `reads` alone) and answers what the host's own script asks (./ask.ts).
import { SourceError } from '../errors.ts';
import { readAddress } from '../templates.ts';
import type { Capture, Handles, Manifest, Open, OpenCapture } from '../types.ts';
import { answered, asked, ready, type Question, type Reply } from './wire.ts';

export interface CaptureInit { event: string; manifest: Pick<Manifest, 'home' | 'refs' | 'site'> }
export interface CaptureModule { capture: OpenCapture; source: Open }

export function serveCapture(module: CaptureModule, { event, manifest }: CaptureInit, doc: Document = document): void {
  // (Opened with handles that refuse: `reads` asks for nothing.)
  const refuse = () => Promise.reject(new SourceError('changed', 'nothing is asked from a page'));
  const none = { fetch: refuse, picture: refuse, arrange: refuse, page: refuse, cache: { get: refuse, set: refuse, drop: refuse }, setting: refuse, tell: () => {} } as unknown as Handles;
  const own = module.source(none, manifest.site ?? {}).reads;
  const reads = (address: string) => (own ? own(address) : readAddress(manifest, address));
  const capture: Capture = module.capture({ reads });

  const answer = (call: Question['call'], on: EventTarget | null): unknown => {
    switch (call) {
      case 'pictures': return capture.pictures;
      case 'open': return capture.open ? capture.open() : reads(doc.location.href);
      case 'page': return capture.page(on as HTMLImageElement);
      case 'listed': return capture.listed?.() ?? null;
    }
  };
  doc.addEventListener(asked(event), (e) => {
    const { id, call } = JSON.parse((e as CustomEvent<string>).detail) as Question;
    let reply: Reply;
    try { reply = { id, value: answer(call, e.target) }; } catch (thrown) { reply = { id, error: String(thrown) }; }
    doc.dispatchEvent(new CustomEvent(answered(event), { detail: JSON.stringify(reply) }));
  }, true);
  doc.dispatchEvent(new CustomEvent(ready(event)));
}
