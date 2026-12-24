import type { Period } from '../../lib/dashboard';
import { frNumber } from '../../lib/dashboard';
import { useLoad } from '../../lib/hooks';
import { fetchActivity, note } from '../../lib/progress';
import { ErrorBox, Spinner, StatCard } from '../ui';

/** Activité d'un enseignant sur une période : pour lui-même, ou pour l'administration qui l'accompagne. */
export function TeachingActivity({ period, instructorId }: { period: Period; instructorId?: string }) {
  const { data: a, error, loading, reload } = useLoad(() => fetchActivity(period, instructorId), [period.from, period.to, instructorId]);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!a) return <Spinner />;
  const d = a.correction_days;
  return (
    <div className={`stats${loading ? ' crm-loading' : ''}`} aria-busy={loading}>
      <StatCard icon="event_available" label="Séances tenues" value={frNumber(a.sessions)} tone="blue" hint="Sur la période, sans les séances annulées" />
      <StatCard icon="menu_book" label="Leçons ajoutées" value={frNumber(a.lessons)} hint={`Aujourd’hui : ${frNumber(a.courses)} cours publié(s), ${frNumber(a.learners)} élève(s)`} />
      <StatCard icon="task_alt" label="Copies corrigées" value={frNumber(a.corrected)} tone="gold"
        hint={d == null ? 'Aucune sur la période' : Number(d) < 1 ? 'En moins d’un jour en moyenne' : `En ${note(d)} jour(s) en moyenne`} />
      <StatCard icon="hourglass_top" label="Copies à corriger" value={frNumber(a.to_correct)} tone="clay"
        hint={a.oldest_days == null ? 'Aucune en attente' : a.oldest_days < 1 ? 'La plus ancienne date d’aujourd’hui' : `La plus ancienne attend depuis ${a.oldest_days} jour(s)`} />
    </div>
  );
}
