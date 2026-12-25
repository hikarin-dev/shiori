// TriStateToggle — a filter option with three states: any (it doesn't filter), show only, hide. A
// press moves it on: any → show only → hide → any. The library's filter dialog's .fopt: a 14px mark
// (a tick on success, a cross on danger) before the name, which is struck through while hidden. The
// tick and the cross are drawn (as Checkbox's tick is), not written: a letter sits where its typeface
// puts it, off the box's middle in some. It keeps
// data-state (off | include | exclude), which the page and its tests read. §5.3 S10: 36 tall (34
// before), a dialog's field and button height.
import { Button as ButtonPrimitive } from '@base-ui/react/button';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export type TriState = 'off' | 'include' | 'exclude';
const NEXT: Record<TriState, TriState> = { off: 'include', include: 'exclude', exclude: 'off' };
const SAYS: Record<TriState, string> = { off: 'filter.any', include: 'filter.include', exclude: 'filter.exclude' };

type Props = Omit<ButtonPrimitive.Props, 'value' | 'onChange'> & {
  value: TriState;
  onValueChange?: (next: TriState) => void;
  // The option's name, shown and read out with its state.
  label: string;
  // quiet: a source's filters' (the owner, 2026-12-25): the frame of what is set is the muted one, its mark alone in a
  // colour (a tick as a Checkbox's, a cross), as the options to tick beside it are.
  tone?: 'quiet';
};

const TONED = cn(
  'data-[state=include]:border-success data-[state=include]:bg-success-tint data-[state=include]:text-foreground hover:data-[state=include]:border-success',
  'data-[state=exclude]:border-destructive data-[state=exclude]:bg-destructive-tint hover:data-[state=exclude]:border-destructive',
);
const QUIET = 'data-[state=include]:border-muted-foreground data-[state=include]:text-foreground data-[state=exclude]:border-muted-foreground';

function TriStateToggle({ value, onValueChange, label, tone, className, onClick, ...props }: Props) {
  const t = useT();
  return (
    <ButtonPrimitive
      data-slot="tri-state-toggle"
      data-state={value}
      aria-label={`${label}: ${t(SAYS[value])}`}
      onClick={(e) => { onClick?.(e); if (!e.defaultPrevented) onValueChange?.(NEXT[value]); }}
      className={cn(
        'group/tri flex min-h-[36px] min-w-0 cursor-pointer items-center gap-[8px] rounded-6 border border-solid border-border bg-background px-[10px] py-[8px] text-left text-12 text-muted-foreground',
        'transition-[color,background-color,border-color] duration-fast ease-standard',
        'hover:border-muted-foreground hover:text-foreground',  // a set option keeps its tone's frame under the pointer (below)
        tone === 'quiet' ? QUIET : TONED,
        'disabled:cursor-default disabled:opacity-50',
        typeof className === 'string' ? className : undefined,
      )}
      {...props}
    >
      <TriStateMark state={value} tone={tone} />
      <span className="truncate group-data-[state=exclude]/tri:line-through">{label}</span>
    </ButtonPrimitive>
  );
}

// The option's mark alone: what a state looks like (the filter dialog's legend shows two of them).
function TriStateMark({ state, tone, className }: { state: TriState; tone?: 'quiet'; className?: string }) {
  return (
    <span
      aria-hidden
      data-slot="tri-state-mark"
      data-state={state}
      className={cn(
        'inline-flex size-[14px] shrink-0 items-center justify-center rounded-3 border border-solid border-border',
        'data-[state=include]:border-success data-[state=include]:bg-success data-[state=include]:text-background',
        'data-[state=exclude]:border-destructive data-[state=exclude]:bg-destructive-fill data-[state=exclude]:text-destructive',
        tone === 'quiet' && 'size-[13px] rounded-2 border-check-border bg-check-ground data-[state=include]:border-primary data-[state=include]:bg-primary data-[state=include]:text-primary-foreground data-[state=exclude]:bg-check-ground',
        className,
      )}
    >
      {state !== 'off' && (
        // On the 12px inside the mark's line, about its middle.
        <svg viewBox="0 0 12 12" className="size-[12px]" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          {state === 'include' ? <polyline points="3.1,6.3 5.1,8.3 8.9,3.9" /> : <path d="M3.7 3.7l4.6 4.6M8.3 3.7l-4.6 4.6" />}
        </svg>
      )}
    </span>
  );
}

export { TriStateToggle, TriStateMark };
