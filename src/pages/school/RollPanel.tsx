import { useState, type FormEvent } from 'react';
import { must, supabase } from '../../lib/supabase';
import { useLoad } from '../../lib/hooks';
import { formatDate, fullName } from '../../lib/format';
import { isHigher } from '../../lib/schools';
import { fetchCurrentGroups } from '../../lib/classes';
import type { Course, SchoolProgram, SchoolStaff } from '../../lib/types';
import { Icon } from '../../components/Icon';
import { Badge, Button, Card, ConfirmButton, Empty, ErrorBox, Field, Modal, Spinner, useAction } from '../../components/ui';
import { type SchoolStudent, type ClassRef, type Status, type Sheet, STATUS, iso } from './shared';

// Liste d'appel
export function RollPanel({ st, students, myClasses, programs, courses }:
  { st: SchoolStaff; students: SchoolStudent[]; myClasses: ClassRef[]; programs: SchoolProgram[]; courses: Course[] }) {
  const higher = isHigher(st.school?.kind);
  const { data, error, loading, reload } = useLoad(async () =>
    must(await supabase.from('attendance_sheets').select('id, class_id, program_id, group_id, course_id, day, label, group:class_groups(name), marks:attendance_marks(student_id, status, note)')
      .eq('school_id', st.school_id).order('day', { ascending: false }).order('created_at', { ascending: false }).limit(60)) as unknown as Sheet[], [st.school_id]);
  const [editing, setEditing] = useState<Sheet | 'new' | null>(null);
  const { run } = useAction();

  if (loading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;
  const code = (id: number) => myClasses.find((c) => c.id === id)?.name ?? '';
  const count = (s: Sheet, k: Status) => s.marks.filter((m) => m.status === k).length;

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: '1rem' }}>
        <p className="muted" style={{ margin: 0 }}>Faites l’appel en quelques clics : tout le monde est « présent » par défaut, touchez seulement les absents et les retards.</p>
        <Button onClick={() => setEditing('new')} disabled={!myClasses.length}>+ Faire l’appel</Button>
      </div>
      {data.length ? (
        <div className="table-wrap card">
          <table className="table">
            <thead><tr><th>Date</th><th>{higher ? 'Niveau' : 'Classe'}</th><th>Créneau</th><th>Présents</th><th>Absents</th><th>Retards</th><th /></tr></thead>
            <tbody>
              {data.map((s) => (
                <tr key={s.id}>
                  <td>{formatDate(s.day)}</td>
                  <td>{s.group?.name ?? code(s.class_id)}{s.program_id ? <span className="small muted"> · {programs.find((p) => p.id === s.program_id)?.name}</span> : ''}</td>
                  <td>{s.label || '—'}</td>
                  <td>{count(s, 'present')}</td>
                  <td>{count(s, 'absent') ? <Badge tone="danger">{count(s, 'absent')}</Badge> : 0}</td>
                  <td>{count(s, 'retard')}</td>
                  <td className="row">
                    <Button variant="secondary" onClick={() => setEditing(s)}>Modifier</Button>
                    <ConfirmButton variant="ghost" message="Supprimer cette feuille d’appel ?" onConfirm={() => void run(async () => {
                      must(await supabase.from('attendance_sheets').delete().eq('id', s.id)); await reload();
                    }, 'Feuille supprimée.')} aria-label="Supprimer" title="Supprimer"><Icon name="delete" /></ConfirmButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <Card><Empty icon="how_to_reg" title="Aucun appel pour l’instant" /></Card>}
      {editing && (
        <RollModal st={st} sheet={editing === 'new' ? null : editing} students={students} myClasses={myClasses}
          programs={programs} courses={courses} onClose={() => setEditing(null)} onSaved={reload} />
      )}
    </>
  );
}

function RollModal({ st, sheet, students, myClasses, programs, courses, onClose, onSaved }: {
  st: SchoolStaff; sheet: Sheet | null; students: SchoolStudent[]; myClasses: ClassRef[]; programs: SchoolProgram[];
  courses: Course[]; onClose: () => void; onSaved: () => Promise<void>;
}) {
  const higher = isHigher(st.school?.kind);
  const firstClass = myClasses.find((c) => students.some((s) => s.class_id === c.id)) ?? myClasses[0];
  const [f, setF] = useState({
    class_id: String(sheet?.class_id ?? firstClass?.id ?? ''), program_id: sheet?.program_id ?? '',
    group_id: sheet?.group_id ?? '', course_id: sheet?.course_id ?? '', day: sheet?.day ?? iso(new Date()), label: sheet?.label ?? '',
  });
  const [marks, setMarks] = useState<Record<string, Status>>(() => Object.fromEntries((sheet?.marks ?? []).map((m) => [m.student_id, m.status])));
  const { busy, run } = useAction();
  // Classes de l'établissement (6e A, 6e B…) : facultatives, l'appel par niveau reste possible
  const { data: groups } = useLoad(() => fetchCurrentGroups(st.school_id), [st.school_id]);
  const { data: members, error: membersError } = useLoad(async () => (f.group_id
    ? { group: f.group_id, ids: (must(await supabase.from('class_group_members').select('student_id').eq('group_id', f.group_id).is('left_at', null)) as { student_id: string }[]).map((m) => m.student_id) }
    : null), [f.group_id]);
  const waiting = !!f.group_id && members?.group !== f.group_id;
  // Feuille déjà faite : on garde aussi les élèves qui ont quitté la classe depuis
  const inGroup = (id: string) => !f.group_id || (!waiting && members!.ids.includes(id)) || !!sheet?.marks.some((m) => m.student_id === id);
  const levelGroups = (groups ?? []).filter((g) => String(g.class_id) === f.class_id);

  const roster = students.filter((s) => String(s.class_id) === f.class_id && (!f.program_id || s.program_id === f.program_id) && inGroup(s.profile_id))
    .sort((a, b) => a.profile.last_name.localeCompare(b.profile.last_name));
  const classCourses = courses.filter((c) => String(c.class_id) === f.class_id);
  const statusOf = (id: string): Status => marks[id] ?? 'present';
  const absents = roster.filter((s) => statusOf(s.profile_id) === 'absent').length;

  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (!roster.length) throw new Error('Aucun élève validé dans cette classe.');
      const fields = { class_id: Number(f.class_id), program_id: f.program_id || null, group_id: f.group_id || null, course_id: f.course_id || null, day: f.day, label: f.label.trim() };
      const id = sheet
        ? (must(await supabase.from('attendance_sheets').update(fields).eq('id', sheet.id)), sheet.id)
        : (must(await supabase.from('attendance_sheets').insert({ school_id: st.school_id, ...fields }).select('id').single()) as { id: string }).id;
      must(await supabase.from('attendance_marks').upsert(
        roster.map((s) => ({ sheet_id: id, student_id: s.profile_id, status: statusOf(s.profile_id) })),
      ));
      onClose(); await onSaved();
    }, `Appel enregistré : ${roster.length - absents} présent(s), ${absents} absent(s).`);
  };

  return (
    <Modal open onClose={onClose} title={sheet ? 'Modifier l’appel' : 'Faire l’appel'} wide>
      <form className="form" onSubmit={save}>
        <div className="grid-2">
          <Field label={higher || groups?.length ? 'Niveau' : 'Classe'} required>
            <select value={f.class_id} onChange={(e) => setF({ ...f, class_id: e.target.value, program_id: '', group_id: '', course_id: '' })} disabled={!!sheet}>
              {myClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          {(levelGroups.length > 0 || sheet?.group_id) && (
            <Field label="Classe">
              <select value={f.group_id} onChange={(e) => setF({ ...f, group_id: e.target.value })} disabled={!!sheet}>
                <option value="">Tout le niveau</option>
                {sheet?.group_id && !levelGroups.some((g) => g.id === sheet.group_id) && <option value={sheet.group_id}>{sheet.group?.name}</option>}
                {levelGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </Field>
          )}
          <Field label="Date" required><input type="date" value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} required /></Field>
          {higher && programs.length > 0 && (
            <Field label="Filière">
              <select value={f.program_id} onChange={(e) => setF({ ...f, program_id: e.target.value })} disabled={!!sheet}>
                <option value="">Toutes les filières</option>
                {programs.filter((p) => !p.class_ids.length || p.class_ids.includes(Number(f.class_id))).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Field>
          )}
          <Field label="Cours (facultatif)">
            <select value={f.course_id} onChange={(e) => setF({ ...f, course_id: e.target.value })}>
              <option value="">—</option>
              {classCourses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          </Field>
          <Field label="Créneau" hint="Ex. : 8h–10h Mathématiques"><input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} maxLength={120} /></Field>
        </div>
        {membersError ? <ErrorBox error={membersError} /> : waiting ? <Spinner /> : roster.length ? (
          <ul className="roll">
            {roster.map((s) => (
              <li key={s.profile_id}>
                <span><strong>{s.profile.last_name.toUpperCase()}</strong> {s.profile.first_name}</span>
                <span className="roll-choices" role="radiogroup" aria-label={`Présence de ${fullName(s.profile)}`}>
                  {(Object.keys(STATUS) as Status[]).map((k) => (
                    <button key={k} type="button" role="radio" aria-checked={statusOf(s.profile_id) === k} aria-label={STATUS[k].label} title={STATUS[k].label}
                      className={`roll-btn roll-${k} ${statusOf(s.profile_id) === k ? 'on' : ''}`}
                      onClick={() => setMarks((m) => ({ ...m, [s.profile_id]: k }))}>{STATUS[k].short}</button>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        ) : <Empty icon="group" title={f.group_id ? 'Aucun élève dans cette classe : ajoutez-les dans l’onglet Classes' : 'Aucun élève validé dans cette classe'} />}
        <p className="small muted">P = présent · A = absent · R = en retard · E = excusé</p>
        <div className="modal-actions">
          <Button type="button" variant="ghost" onClick={onClose}>Annuler</Button>
          <Button type="submit" loading={busy} disabled={waiting || !roster.length}>Enregistrer l’appel ({roster.length})</Button>
        </div>
      </form>
    </Modal>
  );
}
