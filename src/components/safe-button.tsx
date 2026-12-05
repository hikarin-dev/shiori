// The header's Safe Mode button (the library's and Browse's): an eye, crossed out while Safe Mode is on, then in the
// colour of success on its tint (aria-pressed: kept under the pointer, rule 27); no frame, as the header's other
// buttons (§5.3 F60). Its tip says what pressing it does. The choice is the page's (src/lib/safe-mode.ts useSafeMode).
import type { SVGProps } from 'react';
import { Button } from '@/components/ui/button';
import type { Translate } from '@/lib/i18n';
import { cn } from '@/lib/utils';

// 1.3's own drawings (Lucide's of its time; the Lucide this app bundles draws them otherwise).
function Icon({ size, children, ...props }: SVGProps<SVGSVGElement> & { size: number }) {
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>{children}</svg>;
}
const EyeIcon = () => <Icon size={15}><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z" /><circle cx="12" cy="12" r="3" /></Icon>;
const EyeOffIcon = () => <Icon size={15}><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" /><line x1="1" y1="1" x2="23" y2="23" /></Icon>;

export function SafeButton({ t, safe, onSafe }: { t: Translate; safe: boolean; onSafe: () => void }) {
  const tip = t(safe ? 'nav.safe_off' : 'nav.safe_on');
  return (
    <Button id="safeBtn" variant="ghost" pressedTone="success" size="icon" coarse="40" className={cn('btn-safe', safe && 'active')}
      aria-pressed={safe} aria-label={tip} data-tip={tip} onClick={onSafe}>
      {safe ? <EyeOffIcon /> : <EyeIcon />}
    </Button>
  );
}
