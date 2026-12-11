// Progress — how far a job has come, as a bar; and Meter, a measured amount out of a whole.
//
// Progress (Base UI's progress: a progressbar with its value, range and name):
//   tone   job (a card's, a chapter row's, a task's, the import tracker's and a library folder's job:
//          the second accent on the look's job track, the success colour once `done`) or accent (a
//          dialog's progress: the brand colour on the line);
//   size   thin 3 (the job bars, radius 2) or thick 6 (a dialog's, a pill);
//   layers what lies behind the fill, widest first, each a share of the bar (0–100), at most two: a
//          translation's pages uploaded, then read, behind those finished. Each is a tone between
//          the track and the fill, and eases as the fill does. Not drawn once done, or with no figure.
// The bar draws itself from its shares (`bar-shares`, motion.css): its ground is one picture (the
// fill, what is behind it, then the track), and each of those ends round, its end a small box of
// its own half on its own colour (`bar-end`). So every leading end is round and no colour shows
// around another's edge (the owner, 2026-12-11: a fill over a rounded track let the track through
// at its corners). The shares ease as each bar's width did (.25s, a dialog's .2s). Base UI's
// indicator stays as the share's own element (its width, whether it is done, a page's markers:
// Tasks' .prog-fill) and is drawn only when there is no figure.
// With no figure yet (`value` null) it says so to a screen reader by having no value, and shows the
// one motion of §5.3 F22: a block 35% of the bar's width travelling across it, every 1.2s at an even
// pace (today a job bar shimmered in place, a folder's bar travelled, a dialog's travelled 30% wide
// with an ease). A job's block is soft-edged, a dialog's solid, as each was. With less motion asked
// for, the block rests at the start.
// Name it: `aria-label` or `aria-labelledby`.
//
// Meter (Base UI's meter): a static value, the benchmark chart's bars. Drawn as Chromium drew a
// <meter> on the dark theme (T7): a 10px pill in the middle of a 20px box, the checkbox's grey frame
// and ground, its value in the meter's green. 1.3 asked for the brand colour (accent-color), which
// Chromium's meter never took.
import { Progress as ProgressPrimitive } from '@base-ui/react/progress';
import { Meter as MeterPrimitive } from '@base-ui/react/meter';
import { cn } from '@/lib/utils';

type ProgressProps = Omit<ProgressPrimitive.Root.Props, 'value' | 'className' | 'style'> & {
  value: number | null;
  tone?: 'job' | 'accent';
  size?: 'thin' | 'thick';
  done?: boolean;
  layers?: number[];
  className?: string;
  // Classes the indicator carries (a page's own markers: Tasks' .prog-fill).
  indicatorClassName?: string;
};

const TONE = {
  job: {
    colours: '[--bar-fill:var(--warning-fill)] [--bar-track:var(--job-track)]',
    finished: '[--bar-fill:var(--success)]',
    eases: 'duration-slow ease-standard',
    block: 'bg-[linear-gradient(90deg,transparent,var(--bar-fill),transparent)]',
  },
  accent: {
    colours: '[--bar-fill:var(--primary)] [--bar-track:var(--border)]',
    finished: '',
    eases: 'duration-move ease-standard',
    block: 'bg-(--bar-fill)',
  },
} as const;

// The round ends, the furthest first (the nearer lies over it): where each stretch ends, where the
// one over it does, and its colour.
const ENDS = {
  sent: '[--end:var(--bar-sent)] [--end-past:max(var(--bar-read),var(--bar-done))] bg-(--bar-sent-tone)',
  read: '[--end:var(--bar-read)] [--end-past:var(--bar-done)] bg-(--bar-read-tone)',
  done: '[--end:var(--bar-done)] [--end-past:-1%] bg-(--bar-fill)',
} as const;

function Progress({ value, tone = 'job', size, done, layers, className, indicatorClassName, ...props }: ProgressProps) {
  const s = size ?? (tone === 'job' ? 'thin' : 'thick');
  const unknown = value == null;
  const { min = 0, max = 100 } = props;
  const [sent = 0, read = 0] = unknown || done ? [] : layers ?? [];
  const shares = { '--bar-done': `${unknown ? 0 : ((value - min) / (max - min)) * 100}%`, '--bar-read': `${read}%`, '--bar-sent': `${sent}%` };
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      data-tone={tone}
      value={value}
      // No figure: no value, and no made-up words for one (Base UI would say "indeterminate progress").
      {...(unknown ? { 'aria-valuetext': undefined } : {})}
      className={cn('bar-shares block w-full overflow-hidden', TONE[tone].colours, done && TONE[tone].finished, TONE[tone].eases, s === 'thin' ? '[--bar-h:3px] rounded-2' : '[--bar-h:6px] rounded-pill', className)}
      style={shares as React.CSSProperties}
      {...props}
    >
      {(layers ? ['sent', 'read', 'done'] as const : ['done'] as const).map((end) => (
        <span key={end} aria-hidden="true" data-slot="progress-end" data-end={end} className={cn('bar-end', ENDS[end])} />
      ))}
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        data-done={done ? '' : undefined}
        className={cn(
          'block h-full',
          unknown && cn('w-[35%] animate-[progress-travel_1.2s_linear_infinite]', s === 'thin' ? 'rounded-2' : 'rounded-[inherit]', TONE[tone].block),
          indicatorClassName,
        )}
      />
    </ProgressPrimitive.Root>
  );
}

type MeterProps = Omit<MeterPrimitive.Root.Props, 'className'> & { className?: string };

function Meter({ className, ...props }: MeterProps) {
  return (
    <MeterPrimitive.Root data-slot="meter" className={cn('relative flex h-[20px] w-full items-center', className)} {...props}>
      <MeterPrimitive.Track data-slot="meter-track" className="block h-[10px] w-full overflow-hidden rounded-pill border border-solid border-check-border bg-check-ground">
        {/* (Base UI gives it the track's height, border and all: it fills the inside.) */}
        <MeterPrimitive.Indicator data-slot="meter-indicator" className="block h-full! bg-meter-fill" />
      </MeterPrimitive.Track>
    </MeterPrimitive.Root>
  );
}

export { Progress, Meter };
