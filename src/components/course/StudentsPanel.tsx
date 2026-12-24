import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { must, supabase } from '../../lib/supabase';
import { useLoad } from '../../lib/hooks';
import { fullName, timeAgo } from '../../lib/format';
import type { Course } from '../../lib/types';
import { fetchCourseMarks, note20 } from '../../lib/progress';
import { LastNotes } from '../crm/SubjectProgress';
import { Icon } from '../Icon';
import { Badge, Button, ConfirmButton, Empty, ErrorBox, Progress, Spinner, useAction } from '../ui';
import type { PanelProps } from './ContentPanels';
import { pctOn20 } from '../../lib/quiz';

// ---------------------------------------------------------------------------
// Élèves inscrits et progression (intervenant / admin)
// ---------------------------------------------------------------------------
interface ProgressRow {
  student_id: string; first_name: string; last_name: string; enrolled_at: string;
  lessons_done: number; lessons_total: number; submissions: number; assignments_total: number; average_pct: number | null;
}

interface QuizRow { student_id: string; quizzes_done: number; quizzes_total: number; best_pct: number | null }

export function StudentsPanel({ course, isAdmin }: PanelProps & { isAdmin?: boolean }) {
  const { data, error, loading, reload } = useLoad(async () => {
    const [rows, quiz, marks] = await Promise.all([
      supabase.rpc('course_progress', { p_course: course.id }).then(must),
      supabase.rpc('course_quiz_progress', { p_course: course.id }).then(must),
      fetchCourseMarks(course.id),
    ]);
    const byStudent = new Map((quiz as QuizRow[]).map((q) => [q.student_id, q]));
    return (rows as ProgressRow[]).map((r) => ({ ...r, quiz: byStudent.get(r.student_id), marks: marks.find((m) => m.student_id === r.student_id) }));
  }, [course.id]);
  const { run } = useAction();
  if (loading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;
  const enrollForm = isAdmin && <AdminEnroll course={course} enrolled={data.map((s) => s.student_id)} onDone={reload} />;
  if (!data.length) return <>{enrollForm}<Empty icon="group" title="Aucun élève inscrit">Les élèves de la classe peuvent s’inscrire dès que le cours est publié.</Empty></>;
  return (
    <div className="table-wrap">
      {enrollForm}
      <table className="table">
        <thead><tr><th>Élève</th><th>Leçons</th><th>Devoirs rendus</th><th>Moyenne</th><th>Quiz</th><th>Derniers travaux notés</th><th /></tr></thead>
        <tbody>
          {data.map((s) => (
            <tr key={s.student_id}>
              <td><strong>{s.first_name} {s.last_name}</strong><br /><span className="small muted">inscrit {timeAgo(s.enrolled_at)}</span></td>
              <td style={{ minWidth: 130 }}><span className="small">{s.lessons_done}/{s.lessons_total}</span><Progress value={Number(s.lessons_done)} max={Number(s.lessons_total)} /></td>
              <td>{s.submissions}/{s.assignments_total}</td>
              <td>{s.average_pct !== null ? `${(Number(s.average_pct) / 5).toFixed(1)}/20` : '—'}</td>
              <td>{s.quiz?.quizzes_total ? <>{s.quiz.quizzes_done}/{s.quiz.quizzes_total}{s.quiz.best_pct !== null && <><br /><span className="small muted">{pctOn20(s.quiz.best_pct)}</span></>}</> : '—'}</td>
              <td>{s.marks?.last_notes.length ? <><LastNotes values={s.marks.last_notes} /><br /><span className="small muted">Moyenne récente {note20(s.marks.recent)}</span>
                {s.marks.difficulty && <> <Badge tone="warning">À accompagner</Badge></>}</> : '—'}</td>
              <td><div className="row">
                <Link className="btn btn-ghost" to={`/messages?avec=${s.student_id}`} aria-label="Écrire un message" title="Écrire un message"><Icon name="chat" /></Link>
                <ConfirmButton variant="ghost" message={`Désinscrire ${s.first_name} de ce cours ?`} onConfirm={() => void run(async () => {
                  must(await supabase.from('enrollments').delete().eq('course_id', course.id).eq('student_id', s.student_id)); await reload();
                }, 'Élève désinscrit.')}>Retirer</ConfirmButton>
              </div></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** L'administrateur inscrit directement un élève à un cours. */
function AdminEnroll({ course, enrolled, onDone }: { course: Course; enrolled: string[]; onDone: () => void }) {
  const [allClasses, setAllClasses] = useState(false);
  const [studentId, setStudentId] = useState('');
  const { busy, run } = useAction();
  const { data: students } = useLoad(async () => {
    let q = supabase.from('profiles').select('id, first_name, last_name, student:students!inner(class_id)')
      .eq('role', 'student').eq('status', 'active').order('last_name');
    if (!allClasses) q = q.eq('student.class_id', course.class_id);
    return must(await q) as unknown as { id: string; first_name: string; last_name: string }[];
  }, [course.class_id, allClasses]);
  const options = (students ?? []).filter((s) => !enrolled.includes(s.id));

  const enroll = (e: FormEvent) => {
    e.preventDefault();
    if (!studentId) return;
    void run(async () => {
      must(await supabase.from('enrollments').upsert(
        { course_id: course.id, student_id: studentId, status: 'active' }, { onConflict: 'course_id,student_id' }));
      setStudentId('');
      onDone();
    }, 'Élève inscrit au cours.');
  };

  return (
    <form className="admin-enroll" onSubmit={enroll}>
      <select value={studentId} onChange={(e) => setStudentId(e.target.value)} aria-label="Élève à inscrire">
        <option value="">{options.length ? 'Inscrire un élève…' : 'Aucun élève disponible'}</option>
        {options.map((s) => <option key={s.id} value={s.id}>{fullName(s)}</option>)}
      </select>
      <label className="check"><input type="checkbox" checked={allClasses} onChange={(e) => setAllClasses(e.target.checked)} />
        <span>Toutes les classes</span></label>
      <Button type="submit" loading={busy} disabled={!studentId}>Inscrire</Button>
    </form>
  );
}
