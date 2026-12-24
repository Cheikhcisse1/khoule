import { Link, Navigate, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { useIsLead } from '../../lib/crm';
import { frNumber, readPeriod } from '../../lib/dashboard';
import { useLoad } from '../../lib/hooks';
import { fetchRanking, type Ranked, type SupportFilters } from '../../lib/progress';
import { must, supabase } from '../../lib/supabase';
import { Card, ErrorBox, PageHeader, Spinner, Tabs, type TabItem } from '../../components/ui';
import { PeriodFilter } from '../../components/crm/PeriodFilter';
import { ResultsTable } from '../../components/crm/ResultsTable';
import { SupportList } from '../../components/crm/SupportList';

type Tab = 'resultats' | 'eleves' | 'contenus';

/** Suivi pédagogique de la plateforme. L'administration voit tout ; le responsable pédagogique, des totaux sans nom. */
export function Pedagogy() {
  const { profile } = useAuth();
  const admin = profile?.role === 'admin';
  const lead = useIsLead(admin ? undefined : profile?.id);
  const [params, setParams] = useSearchParams();
  if (!admin && lead === null) return <Spinner />;
  if (!admin && !lead) return <Navigate to="/intervenant/suivi" replace />;

  const tabs: TabItem<Tab>[] = [
    { id: 'resultats', icon: 'insights', label: 'Résultats' },
    ...(admin ? [{ id: 'eleves', icon: 'group', label: 'Élèves à accompagner' }] satisfies TabItem<Tab>[] : []),
    { id: 'contenus', icon: 'star', label: 'Contenus les plus suivis' },
  ];
  const tab = tabs.find((t) => t.id === params.get('onglet'))?.id ?? 'resultats';
  const go = (next: Record<string, string>) => setParams(Object.fromEntries(Object.entries(next).filter(([, v]) => v)), { replace: true });
  return (
    <>
      <PageHeader title="Suivi pédagogique" subtitle={admin ? 'Résultats, élèves à accompagner et contenus les plus suivis.' : 'Résultats et contenus les plus suivis, en totaux.'}
        actions={admin ? undefined : <><Link to="/admin/automatisations" className="btn btn-secondary">Automatisations</Link><Link to="/admin/ia" className="btn btn-secondary">Usage de l’IA</Link></>} />
      <Tabs value={tab} onChange={(t) => go({ onglet: t === 'resultats' ? '' : t })} tabs={tabs} />
      <div className="tab-panel">
        {tab === 'resultats' && <ResultsTable onOpen={admin ? (c, s) => go({ onglet: 'eleves', classe: String(c), matiere: String(s) }) : undefined} />}
        {tab === 'eleves' && <Support params={params} go={go} />}
        {tab === 'contenus' && <Contents params={params} go={go} />}
      </div>
    </>
  );
}

interface PanelProps { params: URLSearchParams; go: (next: Record<string, string>) => void }

/** Filtres gardés dans l'adresse : on retrouve la liste en revenant d'une fiche. */
function Support({ params, go }: PanelProps) {
  const { data: schools } = useLoad(async () => must(await supabase.from('schools').select('id, name').order('name')) as { id: string; name: string }[], []);
  const digits = (k: string) => (/^\d+$/.test(params.get(k) ?? '') ? params.get(k)! : '');
  const uuid = /^[0-9a-f-]{36}$/i.test(params.get('ecole') ?? '') ? params.get('ecole')! : '';
  const f: SupportFilters = { class_id: digits('classe'), subject_id: digits('matiere'), school_id: uuid, page: Math.max(1, Number(digits('page')) || 1) };
  return <SupportList scope="all" value={f} schools={schools ?? []}
    onChange={(n) => go({ onglet: 'eleves', classe: n.class_id, matiere: n.subject_id, ecole: n.school_id, page: n.page > 1 ? String(n.page) : '' })}
    action={(r) => <Link className="btn btn-secondary" to={`/admin/personnes/${r.student_id}`}>Ouvrir la fiche</Link>} />;
}

function Contents({ params, go }: PanelProps) {
  const today = new Date().toISOString().slice(0, 10);
  const period = readPeriod(params, today);
  const { data, error, loading, reload } = useLoad(() => fetchRanking(period), [period.from, period.to]);
  return (
    <>
      <PeriodFilter key={`${period.from}${period.to}`} period={period} today={today} onChange={(n) => go({ onglet: 'contenus', ...n })} />
      {error ? <ErrorBox error={error} onRetry={reload} /> : !data ? <Spinner /> : (
        <div className={loading ? 'crm-loading' : undefined} aria-busy={loading}>
          <div className="grid-dash">
            <Card title="Cours : nouvelles inscriptions"><RankList rows={data.courses} to={(r) => `/cours/${r.id}`} none="Aucune inscription à un cours sur la période." /></Card>
            <Card title="Leçons terminées"><RankList rows={data.lessons} to={(r) => `/cours/${r.course_id}`} none="Aucune leçon terminée sur la période." /></Card>
            <Card title="Vidéos terminées"><RankList rows={data.videos} to={(r) => `/videos/${r.id}`} none="Aucune vidéo terminée sur la période." /></Card>
          </div>
          <p className="small muted">Dix contenus au plus par liste, en totaux : le nom des élèves n’est jamais associé aux vidéos regardées. Une vidéo est comptée à la date de sa dernière lecture.</p>
        </div>
      )}
    </>
  );
}

function RankList({ rows, to, none }: { rows: Ranked[]; to: (r: Ranked) => string; none: string }) {
  if (!rows.length) return <p className="muted">{none}</p>;
  const max = rows[0].value;
  return (
    <ol className="rank">
      {rows.map((r) => (
        <li key={r.id}>
          <div className="rank-head"><Link to={to(r)}>{r.title}</Link><strong>{frNumber(r.value)}</strong></div>
          <div className="small muted">{[r.class, r.course ?? r.subject].filter(Boolean).join(' · ')}</div>
          <span className="barlist-track mark-bar" aria-hidden><span className="barlist-bar" style={{ width: `${(r.value / max) * 100}%` }} /></span>
        </li>
      ))}
    </ol>
  );
}
