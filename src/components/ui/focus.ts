// The one focused look of a box you type or choose in (Input, InputGroup, Textarea, Select's box).
// §5.3 F13 (owner): a 2px ring in the ring colour (the accent) over the box's edge, 1px in and 1px
// out, as Settings' fields had it. One outline, not a border with a shadow round it: an outline's
// width is drawn in whole device pixels from the box's own edge, so the ring is as thick on every
// side and round every corner at any zoom (a shadow's spread is not, and came out a device pixel
// thicker on some sides); the frame it covers is let go meanwhile. Kept, unseen, at rest, so its
// colour fades in with the box's transition. One line to change.
export const FOCUS_BOX = 'outline-2 outline-solid outline-transparent -outline-offset-1 focus-visible:border-transparent focus-visible:outline-ring';
