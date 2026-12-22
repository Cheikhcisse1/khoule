import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { must, supabase } from '../../lib/supabase';
import { useLoad } from '../../lib/hooks';
import { fullName, timeAgo } from '../../lib/format';
import type { Question } from '../../lib/types';
import { Badge, Button, Empty, ErrorBox, Field, Spinner, useAction } from '../ui';
import type { PanelProps } from './ContentPanels';

// ---------------------------------------------------------------------------
// Questions du cours
// ---------------------------------------------------------------------------
export function QuestionsPanel({ course, userId }: PanelProps) {
  const { data, error, loading, reload } = useLoad(async () =>
    must(await supabase.from('questions').select('*, author:profiles(first_name,last_name,role)')
      .eq('course_id', course.id).order('created_at', { ascending: false })) as unknown as Question[], [course.id]);
  const [f, setF] = useState({ title: '', body: '' });
  const { busy, run } = useAction();
  const navigate = useNavigate();

  if (loading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;

  const ask = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const q = must(await supabase.from('questions').insert({ course_id: course.id, author_id: userId, title: f.title, body: f.body })
        .select('id').single()) as { id: string };
      navigate(`/questions/${q.id}`);
    }, 'Question envoyée à l’intervenant.');
  };

  return (
    <div className="split">
      <section>
        <h3 className="section-title">Questions posées</h3>
        {data.length === 0 ? <Empty icon="help" title="Aucune question pour l’instant" /> : <QuestionList questions={data} />}
      </section>
      <section>
        <h3 className="section-title">Poser une question</h3>
        <form className="form card" onSubmit={ask}>
          <Field label="Sujet" required><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required minLength={3} /></Field>
          <Field label="Ma question" required><textarea rows={5} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required /></Field>
          <Button type="submit" loading={busy}>Envoyer</Button>
        </form>
      </section>
    </div>
  );
}

const Q_STATUS: Record<string, { label: string; tone: 'warning' | 'success' | 'neutral' }> = {
  open: { label: 'En attente', tone: 'warning' }, answered: { label: 'Répondue', tone: 'success' }, closed: { label: 'Fermée', tone: 'neutral' },
};

export function QuestionList({ questions, showCourse }: { questions: Question[]; showCourse?: boolean }) {
  return (
    <ul className="list">
      {questions.map((q) => (
        <li key={q.id}>
          <Link to={`/questions/${q.id}`} className="question-row">
            <div>
              <strong>{q.title}</strong>
              <span className="small muted">
                {fullName(q.author)} · {timeAgo(q.created_at)}{showCourse && q.course ? ` · ${q.course.title}` : ''}
              </span>
            </div>
            <div className="row">
              {q.is_hidden && <Badge tone="danger">Masquée</Badge>}
              <Badge tone={Q_STATUS[q.status].tone}>{Q_STATUS[q.status].label}</Badge>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}
