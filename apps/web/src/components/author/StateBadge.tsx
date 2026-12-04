import type { ChallengeState } from '@flaghub/shared';
import { Badge } from '@/components/ui/badge';
import { STATE_LABEL, STATE_VARIANT } from '@/lib/author';

export function StateBadge({ state }: { state: ChallengeState }) {
  return <Badge variant={STATE_VARIANT[state]}>{STATE_LABEL[state]}</Badge>;
}
