import { Navigate, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { fetchAiUsage, groupDays, type Step } from '../../lib/automations';
import { useIsLead } from '../../lib/crm';
import { frNumber, percent, readPeriod } from '../../lib/dashboard';
import { useLoad } from '../../lib/hooks';
import { PeriodFilter } from '../../components/crm/PeriodFilter';
import { TimeChart } from '../../components/crm/TimeChart';
import { Card, Empty, ErrorBox, PageHeader, Spinner, StatCard } from '../../components/ui';

const fmt = (s: string, o: Intl.DateTimeFormatOptions) => new Date(`${s}T00:00:00Z`).toLocaleDateString('fr-FR', { ...o, timeZone: 'UTC' });
const NAME: Record<Step, (start: string, long: boolean) => string> = {
  day: (s, long) => fmt(s, long ? { day: 'numeric', month: 'long' } : { day: 'numeric', month: 'short' }),
  week: (s, long) => (long ? `semaine du ${fmt(s, { day: 'numeric', month: 'long' })}` : fmt(s, { day: 'numeric', month: 'short' })),
  month: (s, long) => fmt(s, long ? { month: 'long', year: 'numeric' } : { month: 'short' }),
};
const STEP_LABEL: Record<Step, string> = { day: 'par jour', week: 'par semaine', month: 'par mois' };
const DOCS: Record<string, string> = { indexed: 'prêts', pending: 'en attente', indexing: 'en cours', skipped: 'non lisibles', error: 'en erreur' };

/** Usage de l'assistant, en totaux : ni nom, ni question. */
export function AiUsagePage() {
  const { profile } = useAuth();
  const admin = profile?.role === 'admin';
  const lead = useIsLead(admin ? undefined : profile?.id);
  if (!admin && lead === null) return <Spinner />;
  if (!admin && !lead) return <Navigate to="/" replace />;
  return <Usage />;
}

function Usage() {
  const [params, setParams] = useSearchParams();
  const today = new Date().toISOString().slice(0, 10);
  const period = readPeriod(params, today);
  const { data, error, loading, reload } = useLoad(() => fetchAiUsage(period), [period.from, period.to]);
  const chart = data && groupDays(data.days);
  return (
    <>
      <PageHeader title="Usage de l’IA" subtitle="Des totaux seulement : aucun nom, aucune question posée." />
      <PeriodFilter key={`${period.from}${period.to}`} period={period} today={today} onChange={(n) => setParams(n, { replace: true })} />
      {error ? <ErrorBox error={error} onRetry={reload} /> : !data || !chart ? <Spinner /> : (
        <div className={loading ? 'crm-loading' : undefined} aria-busy={loading}>
          <div className="stats">
            <StatCard icon="smart_toy" label="Demandes à l’IA" value={frNumber(data.calls)} />
            <StatCard icon="school" label="Par des élèves et étudiants" value={frNumber(data.student_calls)} tone="blue" />
            <StatCard icon="co_present" label="Par les équipes" value={frNumber(data.staff_calls)} tone="gold" />
            <StatCard icon="group" label="Jour le plus fréquenté" value={frNumber(data.peak_users)} tone="clay" hint="personnes différentes" />
          </div>
          <Card title={`Demandes ${STEP_LABEL[chart.step]}`}>
            {data.calls ? <TimeChart key={chart.step} kind="columns" points={chart.points} unit="demandes" label={`Demandes à l’IA ${STEP_LABEL[chart.step]}`} name={NAME[chart.step]} partial={period.to === today} />
              : <Empty icon="smart_toy" title="Aucune demande sur la période" />}
          </Card>
          <div className="grid-dash">
            <Card title="Réponses appuyées sur vos contenus">
              {data.answers.total ? <p style={{ marginTop: 0 }}><strong>{percent(data.answers.with_sources, data.answers.total)}</strong> des {frNumber(data.answers.total)} réponses conservées citent une leçon ou un document de la plateforme.</p>
                : <p className="muted" style={{ marginTop: 0 }}>Aucune réponse conservée sur la période.</p>}
              <p className="small muted" style={{ marginBottom: 0 }}>Les conversations sont effacées après 90 jours, ou plus tôt par leur auteur : ce chiffre ne porte que sur celles qui restent.</p>
            </Card>
            {data.documents.length > 0 && (
              <Card title="Contenus lus par l’assistant">
                <ul className="list">{data.documents.map((d) => (
                  <li key={d.status} className="list-row"><span>{DOCS[d.status] ?? d.status}</span><strong>{frNumber(Number(d.sources))}</strong></li>
                ))}</ul>
              </Card>
            )}
          </div>
          <p className="small muted">Une « demande » est un appel à l’assistant ou à l’aide à la correction ; ceux qui échouent ne sont pas comptés. Seuls des totaux par jour sont gardés : le détail par personne est effacé après 30 jours.</p>
        </div>
      )}
    </>
  );
}
