import { useState } from 'react';
import { must, supabase } from '../../lib/supabase';
import { useLoad } from '../../lib/hooks';
import { formatDateTime } from '../../lib/format';
import { pctOn20, type Quiz, type QuizQuestion, type QuizReview as Review } from '../../lib/quiz';
import { Button, ErrorBox, Modal, Progress, Spinner, useAction } from '../ui';
import { QuizReview } from './QuizReview';

interface StudentRow {
  student_id: string; first_name: string; last_name: string; attempts: number;
  first_pct: number | null; best_pct: number | null; last_attempt: string | null; last_at: string | null;
}

/** Résultats d'un quiz pour l'intervenant : par question puis par élève. */
export function QuizResults({ quiz, onClose }: { quiz: Quiz; onClose: () => void }) {
  const { data, error, reload } = useLoad(async () => {
    const [questions, stats, students] = await Promise.all([
      supabase.from('quiz_questions').select('*').eq('quiz_id', quiz.id).order('position').then(must),
      supabase.rpc('quiz_question_stats', { p_quiz: quiz.id }).then(must),
      supabase.rpc('quiz_student_results', { p_quiz: quiz.id }).then(must),
    ]);
    return {
      questions: questions as QuizQuestion[], students: students as StudentRow[],
      stats: new Map((stats as { question_id: string; answered: number; correct: number }[]).map((s) => [s.question_id, s])),
    };
  }, [quiz.id]);
  const [review, setReview] = useState<{ data: Review; name: string } | null>(null);
  const { run } = useAction();

  const open = (s: StudentRow) => run(async () => {
    const r = must(await supabase.rpc('quiz_review', { p_attempt: s.last_attempt })) as Review;
    setReview({ data: r, name: `${s.first_name} ${s.last_name}` });
  });

  return (
    <Modal open onClose={onClose} title={`Résultats — ${quiz.title}`} wide>
      {error ? <ErrorBox error={error} onRetry={reload} /> : !data ? <Spinner /> : review ? (
        <div className="stack">
          <div><Button variant="ghost" onClick={() => setReview(null)}>← Tous les résultats</Button></div>
          <QuizReview review={review.data} name={review.name} />
        </div>
      ) : (
        <div className="stack">
          <h3 className="section-title">Réussite par question</h3>
          <p className="small muted">Calculée sur la première tentative de chaque élève : elle montre ce qui est à reprendre en classe.</p>
          <ol className="quiz-stats">
            {data.questions.map((q) => {
              const s = data.stats.get(q.id);
              const answered = Number(s?.answered ?? 0); const correct = Number(s?.correct ?? 0);
              return (
                <li key={q.id}>
                  <span className="clamp-2">{q.prompt}</span>
                  {answered ? <><Progress value={correct} max={answered} /><span className="small muted">{correct} juste(s) sur {answered}</span></>
                    : <span className="small muted">Pas encore de réponse</span>}
                </li>
              );
            })}
          </ol>
          <h3 className="section-title">Élèves inscrits</h3>
          {data.students.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Élève</th><th>Tentatives</th><th>Première</th><th>Meilleure</th><th /></tr></thead>
                <tbody>
                  {data.students.map((s) => (
                    <tr key={s.student_id}>
                      <td><strong>{s.first_name} {s.last_name}</strong>{s.last_at && <><br /><span className="small muted">{formatDateTime(s.last_at)}</span></>}</td>
                      <td>{s.attempts}</td><td>{pctOn20(s.first_pct)}</td><td>{pctOn20(s.best_pct)}</td>
                      <td>{s.last_attempt && <Button variant="ghost" onClick={() => void open(s)}>Voir les réponses</Button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="muted">Aucun élève inscrit au cours.</p>}
        </div>
      )}
    </Modal>
  );
}
