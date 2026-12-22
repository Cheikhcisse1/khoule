import { answerText, fr, on20, type QuizReview as Review } from '../../lib/quiz';
import { Badge, RichText } from '../ui';

/** Résultat d'une tentative, question par question. Les bonnes réponses ne sont présentes que si la base les a envoyées. */
export function QuizReview({ review, name }: { review: Review; name?: string }) {
  return (
    <div className="stack">
      <div className="quiz-score" role="status">
        <strong>{fr(review.score)} / {fr(review.max_score)}</strong>
        <span className="muted">{name ? `${name} · ` : ''}tentative {review.attempt_no} · soit {on20(review.score, review.max_score)}</span>
      </div>
      {!review.revealed && <p className="small muted">Les bonnes réponses ne sont pas affichées pour ce quiz, ou le seront après la dernière tentative.</p>}
      {review.questions.length === 0 && <p className="muted">Les questions de ce quiz ont changé depuis cette tentative ; la note est conservée.</p>}
      <ol className="quiz-list">
        {review.questions.map((q, i) => (
          <li key={q.id} className={`quiz-q ${q.ok ? 'right' : 'wrong'}`}>
            <div className="quiz-q-head">
              <strong>Question {i + 1}</strong>
              <Badge tone={q.ok ? 'success' : 'danger'}>{q.ok ? '✓ Juste' : '✗ Faux'}</Badge>
            </div>
            <RichText text={q.prompt} />
            <p><span className="muted">{name ? 'Réponse de l’élève' : 'Votre réponse'} : </span>{answerText(q, q.given)}</p>
            {!q.ok && q.correct !== undefined && <p><span className="muted">Bonne réponse : </span><strong>{answerText(q, q.correct)}</strong></p>}
            {q.explanation && <div className="work-block correction"><RichText text={q.explanation} /></div>}
          </li>
        ))}
      </ol>
    </div>
  );
}
