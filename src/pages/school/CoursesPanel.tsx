import { useState, type FormEvent } from 'react';
import { must, supabase } from '../../lib/supabase';
import { useLoad, useRefData } from '../../lib/hooks';
import { COURSE_FORMAT, fullName } from '../../lib/format';
import { fetchCurrentGroups } from '../../lib/classes';
import { isHigher } from '../../lib/schools';
import type { Course, PersonName, SchoolStaff } from '../../lib/types';
import { CourseCard } from '../../components/CourseBits';
import { Button, Card, Empty, Field, Modal, Spinner, useAction } from '../../components/ui';

export function CoursesPanel({ st, courses, myClasses, onChange }:
  { st: SchoolStaff; courses: Course[]; myClasses: { id: number; code: string; name: string }[]; onChange: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  // Supérieur : les cours sont créés par les professeurs ; le responsable organise les filières
  const higher = isHigher(st.school?.kind);
  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: '1rem' }}>
        <p className="muted" style={{ margin: 0 }}>{higher
          ? 'Les cours, TD et TP sont créés par les professeurs. Vous suivez ici ceux de votre établissement ; organisez vos filières dans l’onglet Filières.'
          : 'Cours réservés aux élèves validés de l’établissement. Vous pouvez les modifier, les publier et suivre les élèves.'}</p>
        {!higher && <Button onClick={() => setOpen(true)}>+ Nouveau cours</Button>}
      </div>
      {courses.length
        ? <div className="course-grid">{courses.map((c) => <CourseCard key={c.id} course={c} />)}</div>
        : <Card><Empty icon="menu_book" title="Aucun cours d’école pour l’instant" /></Card>}
      {open && <SchoolCourseModal st={st} myClasses={myClasses} onClose={() => setOpen(false)} onDone={onChange} />}
    </>
  );
}

function SchoolCourseModal({ st, myClasses, onClose, onDone }:
  { st: SchoolStaff; myClasses: { id: number; code: string; name: string }[]; onClose: () => void; onDone: () => Promise<void> }) {
  const { data: ref } = useRefData();
  const { data: teachers } = useLoad(async () =>
    must(await supabase.from('profiles').select('id, first_name, last_name')
      .eq('role', 'instructor').eq('status', 'active').order('last_name')) as (PersonName & { id: string })[], []);
  const [f, setF] = useState({ class_id: String(myClasses[0]?.id ?? ''), subject_id: '', instructor_id: '', group_id: '', title: '', description: '', format: 'cours', publish: false });
  const { data: groups } = useLoad(() => fetchCurrentGroups(st.school_id), [st.school_id]);
  const { busy, run } = useAction();

  if (!ref || !teachers) return <Modal open onClose={onClose} title="Nouveau cours de l’école"><Spinner /></Modal>;
  const levelGroups = (groups ?? []).filter((g) => String(g.class_id) === f.class_id);
  const subjects = ref.subjects.filter((s) => ref.classSubjects.some((cs) => String(cs.class_id) === f.class_id && cs.subject_id === s.id));

  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      must(await supabase.from('courses').insert({
        title: f.title, description: f.description || null, class_id: Number(f.class_id), subject_id: Number(f.subject_id),
        instructor_id: f.instructor_id, status: f.publish ? 'published' : 'draft', format: f.format, school_id: st.school_id, group_id: f.group_id || null,
      }));
      onClose(); await onDone();
    }, f.publish ? 'Cours publié : les élèves validés de la classe sont notifiés.' : 'Cours créé en brouillon.');
  };

  return (
    <Modal open onClose={onClose} title="Nouveau cours de l’école">
      <form className="form" onSubmit={save}>
        <div className="grid-2">
          <Field label={groups?.length ? 'Niveau' : 'Classe'} required>
            <select value={f.class_id} onChange={(e) => setF({ ...f, class_id: e.target.value, subject_id: '', group_id: '' })} required>
              {myClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Matière" required>
            <select value={f.subject_id} onChange={(e) => setF({ ...f, subject_id: e.target.value })} required>
              <option value="">Choisir…</option>
              {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
          {levelGroups.length > 0 && (
            <Field label="Classe" hint="Pour l’appel. Le cours reste ouvert à tout le niveau.">
              <select value={f.group_id} onChange={(e) => setF({ ...f, group_id: e.target.value })}>
                <option value="">Tout le niveau</option>
                {levelGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </Field>
          )}
          <Field label="Enseignant" required hint="Intervenant ou professeur ayant un compte validé">
            <select value={f.instructor_id} onChange={(e) => setF({ ...f, instructor_id: e.target.value })} required>
              <option value="">Choisir…</option>
              {teachers.map((t) => <option key={t.id} value={t.id}>{fullName(t)}</option>)}
            </select>
          </Field>
          <Field label="Format">
            <select value={f.format} onChange={(e) => setF({ ...f, format: e.target.value })}>
              {Object.entries(COURSE_FORMAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Titre" required><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required minLength={3}
          placeholder="Ex. : Mathématiques 3e — groupe B · Droit des obligations — TD 1" /></Field>
        <Field label="Description"><textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <label className="check"><input type="checkbox" checked={f.publish} onChange={(e) => setF({ ...f, publish: e.target.checked })} />
          <span>Publier tout de suite (visible par les élèves validés de cette classe)</span></label>
        <div className="modal-actions">
          <Button type="button" variant="ghost" onClick={onClose}>Annuler</Button>
          <Button type="submit" loading={busy}>Créer le cours</Button>
        </div>
      </form>
    </Modal>
  );
}
