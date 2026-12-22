import { useState } from 'react';
import { Link } from 'react-router';
import { must, supabase } from '../../lib/supabase';
import { useLoad } from '../../lib/hooks';
import { on20, pctOn20, type Quiz, type QuizAttempt } from '../../lib/quiz';
import { Icon } from '../Icon';
import { Badge, Button, ConfirmButton, Empty, ErrorBox, Spinner, useAction } from '../ui';
import { FavoriteButton } from '../Favorite';
import { QuizEditor } from '../quiz/QuizEditor';
import { QuizResults } from '../quiz/QuizResults';
import type { PanelProps } from './ContentPanels';

interface Stat { quiz_id: string; students: number; attempts: number; first_pct: number | null; best_pct: number | null }
type Listed = Quiz & { lesson: { title: string } | null; questions: { count: number }[] };

const LIST = '*, lesson:lessons(title), questions:quiz_questions(count)';
const fetchQuizzes = async (courseId: string) =>
  must(await supabase.from('quizzes').select(LIST).eq('course_id', courseId).order('created_at')) as unknown as Listed[];

const meta = (q: Listed) => [
  `${q.questions[0]?.count ?? 0} question(s)`,
  q.max_attempts ? `${q.max_attempts} tentative(s)` : 'entraînement libre',
  ...(q.lesson ? [`leçon « ${q.lesson.title} »`] : []),
].join(' · ');

export function QuizPanel(props: PanelProps) {
  return props.manage ? <QuizManage {...props} /> : <QuizStudent {...props} />;
}

function QuizStudent({ course, userId }: PanelProps) {
  const { data, error, loading, reload } = useLoad(async () => {
    const quizzes = await fetchQuizzes(course.id);
    const attempts = quizzes.length ? must(await supabase.from('quiz_attempts').select('id, quiz_id, attempt_no, score, max_score, submitted_at')
      .eq('student_id', userId).in('quiz_id', quizzes.map((q) => q.id))) as QuizAttempt[] : [];
    return { quizzes, attempts };
  }, [course.id]);
  if (loading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;
  if (!data.quizzes.length) return <Empty icon="quiz" title="Pas encore de quiz">Votre intervenant en publiera pour vous entraîner.</Empty>;

  return (
    <div className="stack">
      {data.quizzes.map((q) => {
        const mine = data.attempts.filter((a) => a.quiz_id === q.id);
        const best = mine.reduce<QuizAttempt | null>((b, a) => (!b || a.score / a.max_score > b.score / b.max_score ? a : b), null);
        const over = q.max_attempts !== null && mine.length >= q.max_attempts;
        return (
          <article key={q.id} className="work">
            <div className="work-head">
              <div><h3>{q.title}</h3><span className="small muted">{meta(q)}</span></div>
              <div className="row">
                {best && <Badge tone={best.score / best.max_score >= 0.5 ? 'success' : 'warning'}>Meilleur : {on20(best.score, best.max_score)}</Badge>}
                <FavoriteButton kind="quiz" id={q.id} title={q.title} />
                <Link className={`btn ${mine.length ? 'btn-secondary' : 'btn-primary'}`} to={`/quiz/${q.id}`}>
                  {over ? 'Voir mes réponses' : mine.length ? 'Refaire' : 'Commencer'}</Link>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}

function QuizManage({ course }: PanelProps) {
  const { data, error, loading, reload } = useLoad(async () => {
    const [quizzes, stats] = await Promise.all([
      fetchQuizzes(course.id), supabase.rpc('quiz_stats', { p_course: course.id }).then(must),
    ]);
    return { quizzes, stats: new Map((stats as Stat[]).map((s) => [s.quiz_id, s])) };
  }, [course.id]);
  const [editing, setEditing] = useState<Quiz | 'new' | null>(null);
  const [results, setResults] = useState<Quiz | null>(null);
  const { busy, run } = useAction();

  if (loading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;

  const publish = (q: Quiz) => run(async () => {
    must(await supabase.rpc('publish_quiz', { p_quiz: q.id, p_published: !q.published })); await reload();
  }, q.published ? 'Quiz masqué aux élèves.' : 'Quiz publié : les élèves inscrits peuvent le faire.');

  return (
    <div className="stack">
      <div className="panel-actions"><Button onClick={() => setEditing('new')}>+ Nouveau quiz</Button></div>
      {data.quizzes.length === 0 && <Empty icon="quiz" title="Aucun quiz">Écrivez vos questions, ou faites-en proposer à partir d’une leçon. La correction est automatique.</Empty>}
      {data.quizzes.map((q) => {
        const s = data.stats.get(q.id);
        return (
          <article key={q.id} className="work">
            <div className="work-head">
              <div>
                <h3>{q.title} {!q.published && <Badge tone="warning">Brouillon</Badge>}</h3>
                <span className="small muted">{meta(q)}</span>
              </div>
              <div className="row">
                <Button variant={q.published ? 'ghost' : 'primary'} disabled={busy} onClick={() => void publish(q)}>{q.published ? 'Masquer' : 'Publier'}</Button>
                <Button variant="secondary" onClick={() => setEditing(q)}>Modifier</Button>
                <Link className="btn btn-ghost" to={`/quiz/${q.id}`}>Aperçu</Link>
                <ConfirmButton variant="ghost" aria-label="Supprimer le quiz"
                  message={s ? `Supprimer ce quiz et les ${s.attempts} tentative(s) des élèves ?` : 'Supprimer ce quiz ?'}
                  onConfirm={() => void run(async () => { must(await supabase.from('quizzes').delete().eq('id', q.id)); await reload(); }, 'Quiz supprimé.')}><Icon name="delete" /></ConfirmButton>
              </div>
            </div>
            <div className="assignment-line">
              {s ? <span className="small">{s.students} élève(s) · {s.attempts} tentative(s) · première tentative : <strong>{pctOn20(s.first_pct)}</strong> · meilleure : <strong>{pctOn20(s.best_pct)}</strong></span>
                : <span className="small muted">Aucune réponse pour le moment</span>}
              <Button variant="ghost" onClick={() => setResults(q)}>Résultats</Button>
            </div>
          </article>
        );
      })}
      {editing && <QuizEditor courseId={course.id} quiz={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => void reload()} />}
      {results && <QuizResults quiz={results} onClose={() => setResults(null)} />}
    </div>
  );
}
