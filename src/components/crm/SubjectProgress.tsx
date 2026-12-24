import { useLoad } from '../../lib/hooks';
import { fetchSubjects, note, note20, trend, type SubjectRow } from '../../lib/progress';
import { Badge, Empty, ErrorBox, Modal, Progress, Spinner } from '../ui';
import { SupportContents } from './SupportContents';

/** Dernières notes, de la plus ancienne à la plus récente. */
export function LastNotes({ values }: { values: number[] }) {
  if (!values.length) return <span className="muted">Aucun travail noté</span>;
  return <span className="notes" role="img" aria-label={`Du plus ancien au plus récent, sur 20 : ${values.map(note).join(', ')}`}>
    {values.map((v, i) => <span key={i} className={v < 10 ? 'note low' : 'note'}>{note(v)}</span>)}</span>;
}

/** Résultats d'un élève, matière par matière. La base renvoie toutes ses matières, ou seulement les cours de l'enseignant qui regarde. */
export function SubjectProgress({ studentId, own }: { studentId: string; own?: boolean }) {
  const { data, error, loading, reload } = useLoad(() => fetchSubjects(studentId), [studentId]);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (loading || !data) return <Spinner />;
  if (!data.length) return <Empty icon="insights" title="Aucun cours en cours">{own ? 'Inscrivez-vous à un cours pour suivre vos progrès par matière.' : 'Seuls les cours publiés et suivis sont comptés.'}</Empty>;
  return <SubjectTable rows={data} own={own} studentId={studentId} />;
}

/** `studentId` : propose aussi des contenus de la matière. Absent pour un parent, qui n'ouvre pas les cours. */
export function SubjectTable({ rows, own, studentId }: { rows: SubjectRow[]; own?: boolean; studentId?: string }) {
  return (
    <>
      <div className="table-wrap">
        <table className="table table-stack">
          <thead><tr><th>Matière</th><th>Leçons terminées</th><th>Derniers travaux notés</th><th>Moyenne récente</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const way = trend(r);
              return (
                <tr key={r.subject_id}>
                  <td><strong>{r.subject}</strong>{r.difficulty && <div><Badge tone="warning">À accompagner</Badge></div>}
                    {studentId && (own || r.difficulty) && <SupportContents studentId={studentId} subjectId={r.subject_id} title={own ? 'De quoi réviser' : 'Contenus à lui proposer'} />}</td>
                  <td data-label="Leçons terminées" style={{ minWidth: 120 }}>{r.lessons_total ? <><span className="small">{r.lessons_done}/{r.lessons_total}</span><Progress value={r.lessons_done} max={r.lessons_total} /></> : '—'}</td>
                  <td data-label="Derniers travaux notés"><LastNotes values={r.last_notes} /></td>
                  <td data-label="Moyenne récente">{note20(r.recent)}
                    {way === 'up' && <div className="small muted">En progrès (moyenne de tous : {note(r.average!)})</div>}
                    {way === 'down' && !own && <div className="small muted">En baisse (moyenne de tous : {note(r.average!)})</div>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="small muted" style={{ marginBottom: 0 }}>Sur les 5 derniers travaux : devoirs corrigés et quiz (meilleur essai), ramenés sur 20.</p>
    </>
  );
}

export function SubjectProgressModal({ student, onClose, teaching }: { student: { id: string; name: string }; onClose: () => void; teaching?: boolean }) {
  return (
    <Modal open wide onClose={onClose} title={`Résultats de ${student.name}`}>
      {teaching && <p className="muted" style={{ marginTop: 0 }}>Dans vos cours uniquement.</p>}
      <SubjectProgress studentId={student.id} />
    </Modal>
  );
}
