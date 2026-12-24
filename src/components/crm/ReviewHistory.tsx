import { useLoad } from '../../lib/hooks';
import { formatDateTime, fullName } from '../../lib/format';
import { describeReview, fetchReviews, type Decision } from '../../lib/enrollments';
import { Badge, ErrorBox, Spinner } from '../ui';

const TONE: Record<Decision, 'success' | 'warning' | 'danger'> = {
  approved: 'success', reactivated: 'success', to_check: 'warning', rejected: 'danger', suspended: 'danger',
};

/** Décisions prises sur un compte : qui, quand, pourquoi. */
export function ReviewHistory({ userId, version }: { userId: string; version?: string }) {
  const { data, error, reload } = useLoad(() => fetchReviews(userId), [userId, version]);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <Spinner />;
  if (!data.length) return <p className="small muted" style={{ margin: 0 }}>Aucune décision enregistrée. L’historique commence avec cette fonctionnalité : les décisions plus anciennes n’y figurent pas.</p>;
  return (
    <ul className="list">
      {data.map((r) => (
        <li key={r.id}>
          <div className="row">
            <Badge tone={TONE[r.decision]}>{describeReview(r)}</Badge>
            <span className="small muted">{formatDateTime(r.decided_at)}{r.author ? ` · ${fullName(r.author)}` : ''}{r.school ? ` · ${r.school.name}` : ''}</span>
          </div>
          {r.reason ? <p style={{ margin: '.3rem 0 0', whiteSpace: 'pre-wrap' }}>{r.reason}</p>
            : (r.decision === 'suspended' || r.decision === 'rejected') && <p className="small muted" style={{ margin: '.3rem 0 0' }}>Sans motif</p>}
        </li>
      ))}
    </ul>
  );
}
