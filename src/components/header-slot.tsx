// HeaderSlot — how a route fills the common header the frame draws (src/frame.tsx): its parts go into
// the header's left part, after the brand (the page menu after its "/", a search, Browse), or into its
// right part (the page's figures and buttons), and leave with the route. On a phone the frame draws its bar
// in the header's place (src/phone-bar.tsx) and neither part is there: a page's search goes into the bar
// (`search`), its name and figures over the page (`head`). One of the two frames is there at a time, so a
// page hands each what it holds, the same element to both where both have it. The header itself is the
// frame's and stays as the routes change: it is never drawn again for a route, the brand never moves,
// and index.html's painted frame is its markup with nothing in it.
//
// The parts are the route's own elements, drawn where the header is (a portal), so they take the
// route's state and are drawn again with it, nothing passing through the frame.
import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export type HeaderNodes = Record<'left' | 'right' | 'search' | 'head', HTMLElement | null>;
export const NO_NODES: HeaderNodes = { left: null, right: null, search: null, head: null };

export const HeaderNodesContext = createContext<HeaderNodes>(NO_NODES);

export function HeaderSlot({ side, children }: { side: keyof HeaderNodes; children: ReactNode }) {
  const node = useContext(HeaderNodesContext)[side];
  return node ? createPortal(children, node) : null;
}
