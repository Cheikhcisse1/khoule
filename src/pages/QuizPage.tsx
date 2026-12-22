import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { must, supabase } from '../lib/supabase';
import { useLoad } from '../lib/hooks';
import { formatDateTime } from '../lib/format';
import { fr, on20, type Quiz, type QuizAttempt, type QuizGiven, type QuizQuestion, type QuizReview as Review } from '../lib/quiz';
import { Badge, Button, Card, Empty, ErrorBox, PageHeader, RichText, Spinner, useAction } from '../components/ui';
import { FavoriteButton } from '../components/Favorite';
import { ReportButton } from '../components/Report';
import { QuizReview } from '../components/quiz/QuizReview';

type Answers = Record<string, QuizGiven>;
const given = (a: QuizGiven | undefined) => a !== undefined && a !== '' && !(Array.isArray(a) && !a.length) && !(typeof a === 'string' && !a.trim());

function readDraft(key: string): Answers {
  try { return JSON.parse(sessionStorage.getItem(key) ?? '{}') as Answers; } catch { return {}; }
}

export function QuizPage() {
  const { id } = useParams();
  const { profile } = useAuth();
  const uid = profile!.id;
  const student = profile!.role === 'student';
  const [review, setReview] = useState<Review | null>(null);
  const [doing, setDoing] = useState(false);
  const { run } = useAction();

  const { data, error, loading, reload } = useLoad(async () => {
    const [quiz, questions, attempts] = await Promise.all([
      supabase.from('quizzes').select('*, course:courses(id, title)').eq('id', id!).maybeSingle().then(must),
      supabase.from('quiz_questions').select('*').eq('quiz_id', id!).order('position').then(must),
      supabase.from('quiz_attempts').select('id, quiz_id, attempt_no, score, max_score, submitted_at')
        .eq('quiz_id', id!).eq('student_id', uid).order('attempt_no', { ascending: false }).then(must),
    ]);
    return { quiz: quiz as unknown as (Quiz & { course: { id: string; title: string } }) | null, questions: questions as QuizQuestion[], attempts: attempts as QuizAttempt[] };
  }, [id, uid]);

  useEffect(() => { setReview(null); setDoing(false); }, [id]);

  if (loading && !data) return <Spinner />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data?.quiz) return <Card><Empty icon="lock" title="Quiz introuvable ou non accessible"><Link to="/">Retour à l’accueil</Link></Empty></Card>;
  const { quiz, questions, attempts } = data;
  const left = quiz.max_attempts === null ? null : Math.max(0, quiz.max_attempts - attempts.length);

  const show = (attempt: string) => run(async () => {
    setReview(must(await supabase.rpc('quiz_review', { p_attempt: attempt })) as Review);
    setDoing(false);
    window.scrollTo({ top: 0 });
  });

  return (
    <div className="narrow-page">
      <p><Link to={`/cours/${quiz.course.id}?onglet=quiz`}>← {quiz.course.title}</Link></p>
      <PageHeader title={quiz.title} subtitle={`${questions.length} question(s) · ${quiz.max_attempts ? `${quiz.max_attempts} tentative(s)` : 'entraînement libre'}`}
        actions={<><FavoriteButton kind="quiz" id={quiz.id} title={quiz.title} withLabel /><ReportButton kind="quiz" id={quiz.id} /></>} />
      {quiz.description && <Card><RichText text={quiz.description} /></Card>}

      {!student ? (
        <>
          <div className="alert alert-info">Aperçu de ce que voit l’élève. Vos réponses ne sont pas enregistrées.</div>
          <QuizForm quiz={quiz} questions={questions} preview onDone={() => undefined} />
        </>
      ) : doing ? (
        <QuizForm key={attempts.length} quiz={quiz} questions={questions} onDone={async (attempt) => { await reload(); await show(attempt); }} />
      ) : (
        <>
          {review && <Card title="Votre résultat"><QuizReview review={review} /></Card>}
          {left !== 0
            ? <div className="row"><Button onClick={() => { setReview(null); setDoing(true); }}>{attempts.length ? 'Refaire le quiz' : 'Commencer'}</Button>
              {left !== null && <span className="small muted">{left} tentative(s) restante(s)</span>}</div>
            : !review && <p className="muted">Vous avez utilisé toutes vos tentatives.</p>}
          {attempts.length > 0 && (
            <Card title="Mes tentatives">
              <ul className="list">
                {attempts.map((a) => (
                  <li key={a.id} className="list-row">
                    <span>Tentative {a.attempt_no}<br /><span className="small muted">{formatDateTime(a.submitted_at)}</span></span>
                    <span className="row">
                      <Badge tone={a.score / a.max_score >= 0.5 ? 'success' : 'warning'}>{on20(a.score, a.max_score)}</Badge>
                      <Button variant="ghost" onClick={() => void show(a.id)}>Voir</Button>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function QuizForm({ quiz, questions, preview, onDone }:
  { quiz: Quiz; questions: QuizQuestion[]; preview?: boolean; onDone: (attempt: string) => void | Promise<void> }) {
  // Réponses gardées dans l'onglet : une coupure de réseau ou un rechargement ne fait rien perdre
  const store = `quiz-${quiz.id}`;
  const [answers, setAnswers] = useState<Answers>(() => (preview ? {} : readDraft(store)));
  const { busy, run } = useAction();
  const missing = useMemo(() => questions.filter((q) => !given(answers[q.id])).length, [questions, answers]);

  const answer = (q: string, value: QuizGiven) => {
    const next = { ...answers, [q]: value };
    setAnswers(next);
    if (!preview) try { sessionStorage.setItem(store, JSON.stringify(next)); } catch { /* stockage plein ou bloqué */ }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (preview) return;
    if (missing && !window.confirm(`${missing} question(s) sans réponse. Rendre quand même ?`)) return;
    void run(async () => {
      const attempt = must(await supabase.rpc('submit_quiz', { p_quiz: quiz.id, p_answers: answers })) as string;
      try { sessionStorage.removeItem(store); } catch { /* sans effet */ }
      await onDone(attempt);
    });
  };

  return (
    <form className="stack" onSubmit={submit}>
      <ol className="quiz-list">
        {questions.map((q, i) => {
          const a = answers[q.id];
          const ticked = Array.isArray(a) ? a : [];
          return (
            <li key={q.id} className="quiz-q">
              <fieldset>
                <legend><span className="muted small">Question {i + 1} · {fr(q.points)} point(s){q.multiple ? ' · plusieurs réponses justes' : ''}</span><RichText text={q.prompt} /></legend>
                {q.kind === 'choice' && q.choices.map((c, ci) => (
                  <label key={ci} className={`quiz-option ${ticked.includes(ci) ? 'on' : ''}`}>
                    <input type={q.multiple ? 'checkbox' : 'radio'} name={q.id} checked={ticked.includes(ci)}
                      onChange={(e) => answer(q.id, q.multiple ? (e.target.checked ? [...ticked, ci] : ticked.filter((x) => x !== ci)) : [ci])} />
                    <span>{c}</span>
                  </label>
                ))}
                {q.kind === 'truefalse' && [true, false].map((v) => (
                  <label key={String(v)} className={`quiz-option ${a === v ? 'on' : ''}`}>
                    <input type="radio" name={q.id} checked={a === v} onChange={() => answer(q.id, v)} /><span>{v ? 'Vrai' : 'Faux'}</span>
                  </label>
                ))}
                {q.kind === 'short' && <input value={typeof a === 'string' ? a : ''} maxLength={200} autoComplete="off" aria-label={`Réponse à la question ${i + 1}`}
                  placeholder="Votre réponse" onChange={(e) => answer(q.id, e.target.value)} />}
              </fieldset>
            </li>
          );
        })}
      </ol>
      {!preview && (
        <div className="row">
          <Button type="submit" loading={busy}>Rendre mes réponses</Button>
          <span className="small muted">{questions.length - missing}/{questions.length} répondue(s)</span>
        </div>
      )}
    </form>
  );
}
