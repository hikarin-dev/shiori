// Slider — a value along a line (reader settings: page gap, dim pages, auto-scroll speed), on Base
// UI's slider: a 4px track in the strong border's colour, filled in the brand colour up to the value,
// and a 14px white knob with the switch's shadow, 16px tall in all; the arrows, Page Up and Down,
// Home and End move it. The knob stays inside the track's ends, as the browser's own range did.
// Its keyboard ring is the document's one ring, on the knob.
// The knob is kept inside the ends by CSS, not by Base UI's edge alignment: that one measures the
// knob after every move and sets its place as state, a second render on every step. Here the control
// is padded by half a knob (Base UI maps a press within its padding), the drawn track reaches back
// over the padding, and the knob and the fill are placed in a box the control's content wide: the
// knob's centre at the value's share of it, the fill from the track's start to that centre.
import { Slider as SliderPrimitive } from '@base-ui/react/slider';
import { cn } from '@/lib/utils';

type Props = Omit<SliderPrimitive.Root.Props<number>, 'children'> & { 'aria-label'?: string; 'aria-labelledby'?: string; 'data-force'?: string };

// (data-force, which /components uses to show a state still, is the knob's: its states are.)
function Slider({ className, 'aria-label': label, 'aria-labelledby': labelledBy, 'data-force': force, ...props }: Props) {
  return (
    <SliderPrimitive.Root data-slot="slider" className={cn('relative w-full touch-none select-none [--knob:14px] data-disabled:opacity-50', typeof className === 'string' ? className : undefined)} {...props}>
      <SliderPrimitive.Control data-slot="slider-control" className="relative flex h-[16px] w-full cursor-pointer items-center px-[calc(var(--knob)/2)] data-disabled:cursor-default">
        <SliderPrimitive.Track data-slot="slider-track" className="relative -mx-[calc(var(--knob)/2)] h-[4px] w-[calc(100%+var(--knob))] shrink-0 rounded-pill bg-input">
          <div className="absolute top-0 h-full inset-x-[calc(var(--knob)/2)]">
            <SliderPrimitive.Indicator data-slot="slider-fill" className="h-full before:absolute before:inset-y-0 before:right-0 before:-left-[calc(var(--knob)/2)] before:rounded-pill before:bg-primary" />
            <SliderPrimitive.Thumb data-slot="slider-thumb" data-force={force} getAriaLabel={label ? () => label : undefined} aria-labelledby={labelledBy} className="size-(--knob) rounded-circle bg-knob-on shadow-knob" />
          </div>
        </SliderPrimitive.Track>
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  );
}

export { Slider };
