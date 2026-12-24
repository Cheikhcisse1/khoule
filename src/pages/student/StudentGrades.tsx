import { Link } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { must, supabase } from '../../lib/supabase';
import { useLoad } from '../../lib/hooks';
import { fetchStudentWork } from '../../lib/queries';
import { formatDate, score, timeAgo } from '../../lib/format';
import { fr, on20 } from '../../lib/quiz';
import { SubjectProgress } from '../../components/crm/SubjectProgress';
import { Icon } from '../../components/Icon';
import type { IconName } from '../../lib/icons';
import { Badge, Card, Empty, ErrorBox, PageHeader, Progress, Spinner } from '../../components/ui';

interface ProgressRow {
  course_id: string; title: string; subject: string; color: string;
  lessons_done: number; lessons_total: number; submissions: number; assignments_total: number; average_pct: number | null;
}

interface QuizRow { quiz_id: string; score: number; max_score: number; submitted_at: string; quiz: { title: string; course: { title: string } | null } | null }
interface Activity { kind: string; at: string; title: string; context: string | null; link: string; score: number | null; max_score: number | null }

const ACTIVITY: Record<string, { icon: IconName; label: string }> = {
  lesson: { icon: 'menu_book', label: 'Leçon terminée' }, quiz: { icon: 'quiz', label: 'Quiz rendu' }, submission: { icon: 'assignment', label: 'Devoir rendu' },
  grade: { icon: 'star', label: 'Note reçue' }, question: { icon: 'help', label: 'Question posée' }, video: { icon: 'movie', label: 'Vidéo terminée' }, enrollment: { icon: 'menu_book', label: 'Inscription au cours' },
};

/** Un quiz par ligne, avec le meilleur résultat et le nombre de tentatives. */
function byQuiz(rows: QuizRow[]) {
  const map = new Map<string, QuizRow & { n: number }>();
  for (const r of rows) {
    if (!r.quiz) continue;
    const best = map.get(r.quiz_id);
    if (!best) map.set(r.quiz_id, { ...r, n: 1 });
    else map.set(r.quiz_id, { ...(r.score / r.max_score > best.score / best.max_score ? r : best), n: best.n + 1 });
  }
  return [...map.values()];
}

export function StudentGrades() {
  const { profile } = useAuth();
  const uid = profile!.id;
  const { data, error, loading, reload } = useLoad(async () => {
    const [progress, work, history, quizzes, activity] = await Promise.all([
      supabase.rpc('my_progress').then(must),
      fetchStudentWork(uid),
      supabase.from('enrollments').select('enrolled_at, status, course:courses(id,title, subject:subjects(name))')
        .eq('student_id', uid).order('enrolled_at', { ascending: false }).then(must),
      supabase.from('quiz_attempts').select('quiz_id, score, max_score, submitted_at, quiz:quizzes(title, course:courses(title))')
        .eq('student_id', uid).order('submitted_at', { ascending: false }).limit(500).then(must),
      supabase.rpc('my_activity', { p_limit: 30 }).then(must),
    ]);
    return {
      progress: progress as ProgressRow[],
      graded: work.filter((w) => w.grade),
      quizzes: byQuiz(quizzes as unknown as QuizRow[]),
      activity: activity as Activity[],
      history: history as unknown as { enrolled_at: string; status: string; course: { id: string; title: string; subject: { name: string } } }[],
    };
  }, [uid]);

  if (loading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? 'Erreur'} onRetry={reload} />;

  return (
    <>
      <PageHeader title="Notes & progression" subtitle="Suivez vos résultats et votre avancement dans chaque cours." />

      <Card title="Mes progrès par matière"><SubjectProgress studentId={uid} own /></Card>

      <Card title="Progression par cours">
        {data.progress.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Cours</th><th>Leçons</th><th>Devoirs rendus</th><th>Moyenne</th></tr></thead>
              <tbody>
                {data.progress.map((p) => (
                  <tr key={p.course_id}>
                    <td><Link to={`/cours/${p.course_id}`}><strong>{p.title}</strong></Link><br /><span className="small muted">{p.subject}</span></td>
                    <td style={{ minWidth: 140 }}>
                      <span className="small">{p.lessons_done}/{p.lessons_total}</span>
                      <Progress value={Number(p.lessons_done)} max={Number(p.lessons_total)} />
                    </td>
                    <td>{p.submissions}/{p.assignments_total}</td>
                    <td>{p.average_pct !== null ? <Badge tone={Number(p.average_pct) >= 50 ? 'success' : 'warning'}>
                      {(Number(p.average_pct) / 5).toFixed(1)}/20</Badge> : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty title="Aucun cours suivi" />}
      </Card>

      <Card title="Mes notes">
        {data.graded.length ? (
          <ul className="list">
            {data.graded.map((w) => (
              <li key={w.assignment.id} className="list-row">
                <div>
                  <strong>{w.assignment.exercise?.title}</strong>
                  <br /><span className="small muted">{w.assignment.course?.title} · {formatDate(w.grade!.created_at)}</span>
                  {w.correction && <p className="small clamp-2"><Icon name="chat" /> {w.correction.feedback}</p>}
                </div>
                <Badge tone={w.grade!.score / w.grade!.max_score >= 0.5 ? 'success' : 'warning'}>
                  {score(w.grade!.score, w.grade!.max_score)}
                </Badge>
              </li>
            ))}
          </ul>
        ) : <p className="muted">Aucune note pour l’instant.</p>}
      </Card>

      <Card title="Mes quiz">
        {data.quizzes.length ? (
          <ul className="list">
            {data.quizzes.map((q) => (
              <li key={q.quiz_id} className="list-row">
                <div>
                  <Link to={`/quiz/${q.quiz_id}`}><strong>{q.quiz!.title}</strong></Link>
                  <br /><span className="small muted">{q.quiz!.course?.title} · {q.n} tentative(s)</span>
                </div>
                <Badge tone={q.score / q.max_score >= 0.5 ? 'success' : 'warning'}>Meilleur : {on20(q.score, q.max_score)}</Badge>
              </li>
            ))}
          </ul>
        ) : <p className="muted">Aucun quiz fait pour l’instant. Ils se trouvent dans l’onglet « Quiz » de vos cours.</p>}
      </Card>

      <Card title="Mon activité récente">
        {data.activity.length ? (
          <ul className="list">
            {data.activity.map((a, i) => (
              <li key={`${a.kind}-${a.at}-${i}`} className="list-row">
                <div>
                  <Icon name={ACTIVITY[a.kind]?.icon ?? 'schedule'} /> <Link to={a.link}>{a.title}</Link>
                  <br /><span className="small muted">{ACTIVITY[a.kind]?.label}{a.score !== null ? ` : ${fr(a.score)}/${fr(a.max_score!)}` : ''} · {a.context}</span>
                </div>
                <span className="small muted">{timeAgo(a.at)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="muted">Vos leçons terminées, devoirs et quiz apparaîtront ici.</p>}
      </Card>

      <Card title="Historique de mes cours">
        {data.history.length ? (
          <ul className="list">
            {data.history.map((h) => (
              <li key={h.course.id} className="list-row">
                <Link to={`/cours/${h.course.id}`}>{h.course.title}</Link>
                <span className="small muted">{h.course.subject?.name} · inscrit le {formatDate(h.enrolled_at)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="muted">Aucun cours.</p>}
      </Card>
    </>
  );
}
