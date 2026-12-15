// reader-x/render-worker.ts — engine X's render thread in a worker of its own (render-thread.ts): the reading area's
// canvas handed to it (transferControlToOffscreen), drawn in a frame loop of its own, so a busy main thread never
// costs a frame of the pages.
import { renderThread, type Scope } from './render-thread';

renderThread(self as unknown as Scope);
