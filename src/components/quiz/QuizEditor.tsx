import { useState, type FormEvent } from 'react';
import { must, supabase } from '../../lib/supabase';
import { useLoad } from '../../lib/hooks';
import { draftQuiz, isReadable } from '../../lib/ai';
import {
  QUIZ_KIND, emptyQuestion, type DraftQuestion, type Quiz, type QuizCorrect, type QuizKind, type QuizQuestion,
} from '../../lib/quiz';
import type { Lesson, Material } from '../../lib/types';
import { Icon } from '../Icon';
import { Button, ErrorBox, Field, Modal, Spinner, useAction } from '../ui';

type Row = DraftQuestion & { key: number };
let nextKey = 1;
const row = (q: DraftQuestion): Row => ({ ...q, key: nextKey++ });

/** Création ou modification d'un quiz. Une question proposée par l'IA n'est enregistrée qu'ici, après relecture. */
export function QuizEditor({ courseId, quiz, onClose, onSaved }:
  { courseId: string; quiz: Quiz | null; onClose: () => void; onSaved: () => void }) {
  const { data, error, reload } = useLoad(async () => {
    const [lessons, materials, questions, attempts] = await Promise.all([
      supabase.from('lessons').select('id, title, content').eq('course_id', courseId).order('position').then(must),
      supabase.from('course_materials').select('id, title, file_path').eq('course_id', courseId).order('created_at', { ascending: false }).then(must),
      quiz ? supabase.from('quiz_questions').select('*, key:quiz_answer_keys(correct, explanation)').eq('quiz_id', quiz.id).order('position').then(must) : [],
      quiz ? supabase.from('quiz_attempts').select('id', { count: 'exact', head: true }).eq('quiz_id', quiz.id).then((r) => { must(r); return r.count ?? 0; }) : 0,
    ]);
    return {
      lessons: lessons as Pick<Lesson, 'id' | 'title' | 'content'>[], attempts,
      materials: (materials as Pick<Material, 'id' | 'title' | 'file_path'>[]).filter((m) => isReadable(m.file_path)),
      questions: (questions as unknown as (QuizQuestion & { key: { correct: QuizCorrect; explanation: string | null } })[]).map((q) => ({
        id: q.id, kind: q.kind, prompt: q.prompt, choices: q.choices, points: Number(q.points), correct: q.key.correct, explanation: q.key.explanation ?? '',
      })) as DraftQuestion[],
    };
  }, [courseId, quiz?.id]);

  return (
    <Modal open onClose={() => window.confirm('Fermer sans enregistrer ?') && onClose()} title={quiz ? 'Modifier le quiz' : 'Nouveau quiz'} wide>
      {error ? <ErrorBox error={error} onRetry={reload} /> : !data ? <Spinner />
        : <EditorForm courseId={courseId} quiz={quiz} loaded={data} onClose={onClose} onSaved={onSaved} />}
    </Modal>
  );
}

function EditorForm({ courseId, quiz, loaded, onClose, onSaved }: {
  courseId: string; quiz: Quiz | null; onClose: () => void; onSaved: () => void;
  loaded: { lessons: Pick<Lesson, 'id' | 'title' | 'content'>[]; materials: Pick<Material, 'id' | 'title'>[]; questions: DraftQuestion[]; attempts: number };
}) {
  const [f, setF] = useState({
    title: quiz?.title ?? '', description: quiz?.description ?? '', lesson_id: quiz?.lesson_id ?? '',
    max_attempts: quiz?.max_attempts ? String(quiz.max_attempts) : '', show_answers: quiz?.show_answers ?? true,
  });
  const [questions, setQuestions] = useState<Row[]>(() => loaded.questions.map(row));
  const [ai, setAi] = useState({ doc: '', count: '5' });
  const [fromAi, setFromAi] = useState(false);
  const save = useAction();
  const draft = useAction();

  const change = (key: number, patch: Partial<DraftQuestion>) => setQuestions((qs) => qs.map((q) => (q.key === key ? { ...q, ...patch } : q)));
  const move = (i: number, by: number) => setQuestions((qs) => {
    const next = [...qs]; const [q] = next.splice(i, 1); next.splice(i + by, 0, q); return next;
  });

  const propose = () => draft.run(async () => {
    const r = await draftQuiz(ai.doc, Number(ai.count));
    setQuestions((qs) => [...qs, ...r.questions.map(row)]);
    setFromAi(true);
    const lesson = ai.doc.startsWith('lesson:') ? ai.doc.slice(7) : '';
    const source = [...loaded.lessons, ...loaded.materials].find((x) => ai.doc.endsWith(x.id));
    setF((x) => ({ ...x, lesson_id: x.lesson_id || lesson, title: x.title || `Quiz : ${source?.title ?? ''}`.slice(0, 200) }));
  }, 'Questions proposées : relisez-les avant d’enregistrer.');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save.run(async () => {
      if (!questions.length) throw new Error('Ajoutez au moins une question.');
      must(await supabase.rpc('save_quiz', {
        p_course: courseId,
        p_quiz: {
          id: quiz?.id, title: f.title, description: f.description, lesson_id: f.lesson_id || null,
          max_attempts: f.max_attempts ? Number(f.max_attempts) : null, show_answers: f.show_answers,
          questions: questions.map(({ key: _key, ...q }) => ({
            ...q, choices: q.choices.map((c) => c.trim()),
            correct: q.kind === 'short' ? (q.correct as string[]).map((c) => c.trim()).filter(Boolean) : q.correct,
          })),
        },
      }));
      onSaved();
      onClose();
    }, quiz ? 'Quiz enregistré.' : 'Quiz enregistré en brouillon. Publiez-le quand il est prêt.');
  };

  return (
    <form className="form" onSubmit={submit}>
      <Field label="Titre" required><input value={f.title} maxLength={200} onChange={(e) => setF({ ...f, title: e.target.value })} required /></Field>
      <Field label="Consigne ou description"><textarea rows={2} maxLength={2000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <div className="grid-2">
        <Field label="Leçon concernée">
          <select value={f.lesson_id} onChange={(e) => setF({ ...f, lesson_id: e.target.value })}>
            <option value="">Tout le cours</option>
            {loaded.lessons.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}
          </select>
        </Field>
        <Field label="Nombre de tentatives">
          <select value={f.max_attempts} onChange={(e) => setF({ ...f, max_attempts: e.target.value })}>
            <option value="">Libre (entraînement)</option>
            {[1, 2, 3, 5, 10].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Field>
      </div>
      <label className="check">
        <input type="checkbox" checked={f.show_answers} onChange={(e) => setF({ ...f, show_answers: e.target.checked })} />
        <span>Montrer les bonnes réponses à l’élève {f.max_attempts ? 'après sa dernière tentative' : 'après chaque essai'}</span>
      </label>

      {(loaded.lessons.length > 0 || loaded.materials.length > 0) && (
        <fieldset className="fieldset">
          <legend><Icon name="smart_toy" /> Proposer des questions</legend>
          <div className="quiz-ai">
            <Field label="À partir de">
              <select value={ai.doc} onChange={(e) => setAi({ ...ai, doc: e.target.value })}>
                <option value="">Choisir un contenu…</option>
                {loaded.lessons.some((l) => l.content) && <optgroup label="Leçons">
                  {loaded.lessons.filter((l) => l.content).map((l) => <option key={l.id} value={`lesson:${l.id}`}>{l.title}</option>)}
                </optgroup>}
                {loaded.materials.length > 0 && <optgroup label="Supports">
                  {loaded.materials.map((m) => <option key={m.id} value={`material:${m.id}`}>{m.title}</option>)}
                </optgroup>}
              </select>
            </Field>
            <Field label="Questions">
              <select value={ai.count} onChange={(e) => setAi({ ...ai, count: e.target.value })}>
                {[3, 5, 8, 10].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </Field>
            <Button type="button" variant="secondary" loading={draft.busy} disabled={!ai.doc} onClick={() => void propose()}>Proposer</Button>
          </div>
          <p className="small muted">L’IA peut se tromper. Ses questions s’ajoutent ci-dessous : vérifiez les bonnes réponses avant d’enregistrer.</p>
        </fieldset>
      )}

      {fromAi && <div className="warn-box">Questions proposées par l’IA : relisez chaque énoncé et chaque bonne réponse.</div>}
      {loaded.attempts > 0 && (
        <div className="warn-box">Des élèves ont déjà répondu : leurs notes ne changent pas. Une question dont vous modifiez les choix ou la bonne réponse repart à zéro dans les statistiques.</div>
      )}

      {questions.map((q, i) => (
        <QuestionEditor key={q.key} q={q} index={i} count={questions.length} onChange={(p) => change(q.key, p)} onMove={(by) => move(i, by)}
          onRemove={() => setQuestions((qs) => qs.filter((x) => x.key !== q.key))} />
      ))}
      <div className="row">
        {(Object.keys(QUIZ_KIND) as QuizKind[]).map((k) => (
          <Button key={k} type="button" variant="secondary" disabled={questions.length >= 50}
            onClick={() => setQuestions((qs) => [...qs, row(emptyQuestion(k))])}>+ {QUIZ_KIND[k]}</Button>
        ))}
      </div>
      <div className="modal-actions">
        <Button type="button" variant="ghost" onClick={() => window.confirm('Fermer sans enregistrer ?') && onClose()}>Annuler</Button>
        <Button type="submit" loading={save.busy}>Enregistrer</Button>
      </div>
    </form>
  );
}

function QuestionEditor({ q, index, count, onChange, onMove, onRemove }: {
  q: Row; index: number; count: number; onChange: (p: Partial<DraftQuestion>) => void; onMove: (by: number) => void; onRemove: () => void;
}) {
  const right = q.kind === 'choice' ? (q.correct as number[]) : [];
  const removeChoice = (i: number) => onChange({
    choices: q.choices.filter((_, x) => x !== i),
    correct: right.filter((x) => x !== i).map((x) => (x > i ? x - 1 : x)),   // les positions suivantes reculent d'un cran
  });
  return (
    <fieldset className="fieldset">
      <legend>Question {index + 1} · {QUIZ_KIND[q.kind]}</legend>
      <Field label="Énoncé" required><textarea rows={2} maxLength={2000} value={q.prompt} onChange={(e) => onChange({ prompt: e.target.value })} required /></Field>

      {q.kind === 'choice' && (
        <div className="stack">
          <span className="field-label">Choix proposés : cochez la ou les bonnes réponses</span>
          {q.choices.map((c, i) => (
            <div key={i} className="quiz-choice-edit">
              <input type="checkbox" checked={right.includes(i)} aria-label={`Le choix ${i + 1} est juste`}
                onChange={(e) => onChange({ correct: e.target.checked ? [...right, i].sort((a, b) => a - b) : right.filter((x) => x !== i) })} />
              <input value={c} maxLength={300} required aria-label={`Choix ${i + 1}`} placeholder={`Choix ${i + 1}`}
                onChange={(e) => onChange({ choices: q.choices.map((x, xi) => (xi === i ? e.target.value : x)) })} />
              <button type="button" className="icon-btn" disabled={q.choices.length <= 2} aria-label={`Retirer le choix ${i + 1}`} onClick={() => removeChoice(i)}><Icon name="close" /></button>
            </div>
          ))}
          {q.choices.length < 8 && <div><button type="button" className="link" onClick={() => onChange({ choices: [...q.choices, ''] })}>+ Ajouter un choix</button></div>}
        </div>
      )}
      {q.kind === 'truefalse' && (
        <div className="row" role="radiogroup" aria-label="Bonne réponse">
          {[true, false].map((v) => (
            <label key={String(v)} className="check"><input type="radio" name={`vf-${q.key}`} checked={q.correct === v} onChange={() => onChange({ correct: v })} />
              <span>{v ? 'Vrai' : 'Faux'}</span></label>
          ))}
        </div>
      )}
      {q.kind === 'short' && (
        <Field label="Réponses acceptées (une par ligne)" required hint="Majuscules, accents et point final sont ignorés ; 3,5 et 3.5 sont équivalents.">
          <textarea rows={2} required value={(q.correct as string[]).join('\n')} onChange={(e) => onChange({ correct: e.target.value.split('\n') })} />
        </Field>
      )}

      <div className="quiz-ai">
        <Field label="Explication montrée avec la correction"><input maxLength={2000} value={q.explanation} onChange={(e) => onChange({ explanation: e.target.value })} /></Field>
        <Field label="Points"><input type="number" min={0.5} max={20} step={0.5} value={q.points} onChange={(e) => onChange({ points: Number(e.target.value) })} /></Field>
      </div>
      <div className="row">
        <Button type="button" variant="ghost" disabled={index === 0} onClick={() => onMove(-1)} aria-label="Monter la question">↑</Button>
        <Button type="button" variant="ghost" disabled={index === count - 1} onClick={() => onMove(1)} aria-label="Descendre la question">↓</Button>
        <Button type="button" variant="ghost" onClick={onRemove}>Retirer la question</Button>
      </div>
    </fieldset>
  );
}
