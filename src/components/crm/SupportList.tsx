import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useLoad, useRefData } from '../../lib/hooks';
import { fetchSupport, note20, ruleText, type SupportFilters, type SupportRow, type SupportScope } from '../../lib/progress';
import { Button, Card, Empty, ErrorBox, Spinner } from '../ui';
import { LastNotes } from './SubjectProgress';

/** Élèves à accompagner : un signal pour les adultes, recalculé à chaque lecture. La base ne renvoie que les élèves que l'on suit. */
export function SupportList({ scope, value: f, onChange, classIds, schools, action }: {
  scope: SupportScope; value: SupportFilters; onChange: (f: SupportFilters) => void;
  /** Niveaux proposés dans le filtre ; tous, sinon */
  classIds?: number[]; schools?: { id: string; name: string }[]; action: (r: SupportRow) => ReactNode;
}) {
  const { data: ref } = useRefData();
  const { data, error, loading, reload } = useLoad(() => fetchSupport(scope, f), [scope, f.class_id, f.subject_id, f.school_id, f.page]);
  const set = (part: Partial<SupportFilters>) => onChange({ ...f, page: 1, ...part });
  const pages = data ? Math.ceil(data.total / data.size) : 0;
  const filtered = !!(f.class_id || f.subject_id || (schools && f.school_id));
  return (
    <Card title="Élèves à accompagner">
      <div className="toolbar">
        <select value={f.class_id} onChange={(e) => set({ class_id: e.target.value })} aria-label="Niveau">
          <option value="">Tous les niveaux</option>
          {ref?.classes.filter((c) => !classIds || classIds.includes(c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={f.subject_id} onChange={(e) => set({ subject_id: e.target.value })} aria-label="Matière">
          <option value="">Toutes les matières</option>
          {ref?.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        {schools && (
          <select value={f.school_id} onChange={(e) => set({ school_id: e.target.value })} aria-label="Établissement">
            <option value="">Tous les établissements</option>
            {schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
      </div>
      {error ? <ErrorBox error={error} onRetry={reload} /> : !data ? <Spinner /> : (
        <div className={loading ? 'crm-loading' : undefined} aria-busy={loading}>
          {data.rows.length ? (
            <div className="table-wrap">
              <table className="table table-stack">
                <thead><tr><th>Élève</th><th>Matière</th><th>Derniers travaux notés</th><th>Moyenne récente</th><th /></tr></thead>
                <tbody>
                  {data.rows.map((r) => (
                    <tr key={`${r.student_id}-${r.subject_id}`}>
                      <td><strong>{r.first_name} {r.last_name}</strong><div className="small muted">{[r.class, scope === 'all' && r.school].filter(Boolean).join(' · ')}</div></td>
                      <td>{r.subject}{r.courses?.map((c) => <div key={c.id} className="small"><Link to={`/cours/${c.id}`}>{c.title}</Link></div>)}</td>
                      <td data-label="Derniers travaux notés"><LastNotes values={r.last_notes} /></td>
                      <td data-label="Moyenne récente">{note20(r.recent)}</td>
                      <td><div className="row">{action(r)}</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty icon="task_alt" title={filtered ? 'Aucun élève pour ces filtres' : 'Aucun élève à accompagner pour l’instant'}>
            La liste se remplit d’elle-même dès qu’il y a assez de travaux notés.</Empty>}
          {pages > 1 && (
            <nav className="row crm-more" aria-label="Pages">
              <Button variant="secondary" disabled={f.page <= 1} onClick={() => set({ page: f.page - 1 })}>← Précédente</Button>
              <span className="small muted">Page {f.page} sur {pages} · {data.students} élèves</span>
              <Button variant="secondary" disabled={f.page >= pages} onClick={() => set({ page: f.page + 1 })}>Suivante →</Button>
            </nav>
          )}
          <p className="small muted" style={{ marginBottom: 0 }}>{ruleText(data.rule)} C’est un signal pour vous aider, pas un jugement : l’élève ne le voit pas, et il disparaît quand ses résultats remontent.</p>
        </div>
      )}
    </Card>
  );
}
