import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { must, supabase } from '../../lib/supabase';
import { useLoad, useRefData } from '../../lib/hooks';
import { COURSE_FORMAT, COURSE_STATUS, formatDateTime, fullName } from '../../lib/format';
import type { Course } from '../../lib/types';
import { Button, ConfirmButton, Field, Spinner, useAction } from '../ui';
import type { PanelProps } from './ContentPanels';

// ---------------------------------------------------------------------------
// Paramètres du cours
// ---------------------------------------------------------------------------
export function CourseSettingsPanel({ course, userId, onSaved, isAdmin }: PanelProps & { onSaved: () => void; isAdmin: boolean }) {
  const { data: ref } = useRefData();
  const navigate = useNavigate();
  const { data: allowed } = useLoad(async () =>
    must(await supabase.from('teaching_assignments').select('class_id, subject_id').eq('instructor_id', course.instructor_id)) as
      { class_id: number; subject_id: number }[], [course.instructor_id]);
  const [f, setF] = useState({ title: course.title, description: course.description ?? '', status: course.status,
    pair: `${course.class_id}:${course.subject_id}`, format: course.format ?? 'cours' });
  const { busy, run } = useAction();

  if (!ref || !allowed) return <Spinner />;
  const pairs = isAdmin
    ? ref.classSubjects
    : allowed;
  const label = (p: { class_id: number; subject_id: number }) =>
    `${ref.classes.find((c) => c.id === p.class_id)?.code} · ${ref.subjects.find((s) => s.id === p.subject_id)?.name}`;

  const save = (e: FormEvent) => {
    e.preventDefault();
    const [class_id, subject_id] = f.pair.split(':').map(Number);
    void run(async () => {
      must(await supabase.from('courses').update({ title: f.title, description: f.description, status: f.status, format: f.format, class_id, subject_id }).eq('id', course.id));
      onSaved();
    }, 'Cours mis à jour.');
  };

  return (
    <form className="form narrow" onSubmit={save}>
      <Field label="Titre" required><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required /></Field>
      <Field label="Description"><textarea rows={4} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <div className="grid-2">
        <Field label="Classe et matière">
          <select value={f.pair} onChange={(e) => setF({ ...f, pair: e.target.value })}>
            {pairs.map((p) => <option key={`${p.class_id}:${p.subject_id}`} value={`${p.class_id}:${p.subject_id}`}>{label(p)}</option>)}
          </select>
        </Field>
        <Field label="Statut">
          <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Course['status'] })}>
            {Object.entries(COURSE_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="Format">
          <select value={f.format} onChange={(e) => setF({ ...f, format: e.target.value as Course['format'] })}>
            {Object.entries(COURSE_FORMAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
      </div>
      <p className="small muted">Publier le cours le rend visible à tous les élèves de la classe (ils sont notifiés).</p>
      <div className="row">
        <Button type="submit" loading={busy}>Enregistrer</Button>
        <ConfirmButton variant="ghost" message="Supprimer définitivement ce cours et tout son contenu ?" onConfirm={() => void run(async () => {
          must(await supabase.from('courses').delete().eq('id', course.id));
          navigate(isAdmin ? '/admin/cours' : '/intervenant/cours');
        }, 'Cours supprimé.')}>Supprimer le cours</ConfirmButton>
      </div>
      <p className="small muted">Créé le {formatDateTime(course.created_at)} · {userId === course.instructor_id ? 'Vous êtes l’intervenant responsable.' : `Intervenant : ${fullName(course.instructor)}`}</p>
    </form>
  );
}
