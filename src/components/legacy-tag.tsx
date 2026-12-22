// LegacyTag — beside the name of a source that isn't an installed one (the engine's `legacy`: app/js/browse.js all()),
// wherever sources are listed: Settings → Browse, the Browse page's rows and its source menu's.
import { Badge } from '@/components/ui/badge';
import { useT } from '@/lib/i18n';

export function LegacyTag() {
  return <Badge variant="quiet" size="xs" data-slot="legacy" className="align-middle">{useT()('browse.legacy')}</Badge>;
}
