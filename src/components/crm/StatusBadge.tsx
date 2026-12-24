import { STATUS_LABEL } from '../../lib/crm';
import type { ProfileStatus } from '../../lib/types';
import { Badge } from '../ui';

const TONE = { active: 'success', pending: 'warning', suspended: 'danger' } as const;
export const StatusBadge = ({ status }: { status: ProfileStatus }) => <Badge tone={TONE[status]}>{STATUS_LABEL[status]}</Badge>;
