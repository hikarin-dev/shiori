// capture/wire.ts — how a source's code on its site's page is asked (./serve.ts) and asks (./ask.ts): two scripts of a
// host's in one page, in worlds that share nothing but its document. A question is an event dispatched on the document,
// or on the picture asked about; its answer another, dispatched on the document before the first dispatch returns, so an
// answer is had at once, before the browser asks for the picture. Both carry text (JSON), the one thing every browser
// hands across worlds as it is. The events' name is the host's secret, made anew each time the scripts are registered.

export type Call = 'pictures' | 'open' | 'page' | 'listed';
export interface Question { id: number; call: Call }
export interface Reply { id: number; value?: unknown; error?: string }

export const asked = (name: string) => `${name}:asked`;
export const answered = (name: string) => `${name}:answered`;
/** Dispatched once by the source's side, for a host's side that was there first. */
export const ready = (name: string) => `${name}:ready`;
