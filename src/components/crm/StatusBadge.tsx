import { statusLabel } from '../../lib/enrollments';
import type { ProfileStatus, ReviewState } from '../../lib/types';
import { Badge } from '../ui';

const TONE = { active: 'success', pending: 'warning', suspended: 'danger' } as const;
export const StatusBadge = ({ status, review }: { status: ProfileStatus; review?: ReviewState | null }) =>
  <Badge tone={status === 'pending' && review === 'rejected' ? 'danger' : TONE[status]}>{statusLabel(status, review)}</Badge>;
