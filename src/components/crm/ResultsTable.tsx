import { useState } from 'react';
import { frNumber, percent } from '../../lib/dashboard';
import { useLoad } from '../../lib/hooks';
import { fetchOverview, note20 } from '../../lib/progress';
import { Card, Empty, ErrorBox, Spinner } from '../ui';

/** Résultats par niveau et par matière, sans aucun nom. */
export function ResultsTable({ schoolId, onOpen }: { schoolId?: string; onOpen?: (classId: number, subjectId: number) => void }) {
  const { data, error, loading, reload } = useLoad(() => fetchOverview(schoolId), [schoolId]);
  const [f, setF] = useState({ class_id: '', subject_id: '' });
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (loading || !data) return <Card title="Résultats par niveau et par matière"><Spinner /></Card>;
  const uniq = (id: 'class_id' | 'subject_id', name: 'class' | 'subject') => [...new Map(data.rows.map((r) => [r[id], r[name]]))];
  const subjects = uniq('subject_id', 'subject').sort((a, b) => a[1].localeCompare(b[1], 'fr'));
  const rows = data.rows.filter((r) => (!f.class_id || r.class_id === Number(f.class_id)) && (!f.subject_id || r.subject_id === Number(f.subject_id)));
  return (
    <Card title="Résultats par niveau et par matière">
      {data.rows.length ? (
        <>
          <div className="toolbar">
            <select value={f.class_id} onChange={(e) => setF({ ...f, class_id: e.target.value })} aria-label="Niveau">
              <option value="">Tous les niveaux</option>{uniq('class_id', 'class').map(([id, n]) => <option key={id} value={id}>{n}</option>)}
            </select>
            <select value={f.subject_id} onChange={(e) => setF({ ...f, subject_id: e.target.value })} aria-label="Matière">
              <option value="">Toutes les matières</option>{subjects.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
            </select>
          </div>
          {rows.length ? (
            <div className="table-wrap">
              <table className="table table-stack table-duo">
                <thead><tr><th>Niveau</th><th>Matière</th><th>Élèves</th><th>Travaux notés</th><th>Moyenne</th><th>Leçons terminées</th><th>À accompagner</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={`${r.class_id}-${r.subject_id}`}>
                      <td data-label="Niveau">{r.class}</td><td data-label="Matière"><strong>{r.subject}</strong></td><td data-label="Élèves">{frNumber(r.learners)}</td>
                      <td data-label="Travaux notés">{frNumber(r.works)}{r.works > 0 && <div className="small muted">pour {frNumber(r.marked)} élève(s)</div>}</td>
                      <td data-label="Moyenne" style={{ minWidth: 110 }}>{r.average != null ? <>{note20(r.average)}<span className="barlist-track mark-bar" aria-hidden><span className="barlist-bar" style={{ width: `${r.average * 5}%` }} /></span></>
                        : <span className="small muted">{r.masked && r.marked > 0 ? 'Groupe trop petit' : 'Aucune note'}</span>}</td>
                      <td data-label="Leçons terminées">{r.lessons_done == null ? '—' : percent(r.lessons_done, r.lessons_total) ?? '—'}</td>
                      <td data-label="À accompagner">{r.difficulties && onOpen
                        ? <button className="link" onClick={() => onOpen(r.class_id, r.subject_id)} aria-label={`${r.difficulties} élève(s) à accompagner en ${r.subject}, ${r.class}`}>{r.difficulties}</button>
                        : r.difficulties ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty icon="insights" title="Aucun résultat pour ces filtres" />}
          <p className="small muted" style={{ marginBottom: 0 }}>Cours publiés suivis en ce moment. La moyenne est celle des élèves notés : chacun compte autant, quel que soit son nombre de travaux.
            {data.min_group > 0 && ` Les groupes de moins de ${data.min_group} élèves notés sont masqués pour qu’on ne puisse pas deviner les notes d’un élève.`}</p>
        </>
      ) : <Empty icon="insights" title="Aucun résultat pour l’instant">Les résultats apparaissent quand des élèves suivent des cours publiés.</Empty>}
    </Card>
  );
}
