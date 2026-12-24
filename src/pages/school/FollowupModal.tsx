import { useState, type FormEvent } from 'react';
import { must, supabase } from '../../lib/supabase';
import { useLoad } from '../../lib/hooks';
import { formatDate, fullName } from '../../lib/format';
import type { PersonName, SchoolStaff } from '../../lib/types';
import { shareFollowup } from '../../lib/family';
import { FamilyLinks } from '../../components/crm/FamilyLinks';
import { SubjectProgress } from '../../components/crm/SubjectProgress';
import { Badge, Button, Card, ErrorBox, Modal, Spinner, StatCard, useAction } from '../../components/ui';
import { type SchoolStudent, type StudentGrade, type Status, STATUS, on20, fmt20 } from './shared';

// Suivi de l'élève : notes, assiduité, observations de l'équipe
export const FOLLOW_KINDS: Record<string, { label: string; tone: 'info' | 'success' | 'danger' | 'warning' }> = {
  observation: { label: 'Observation', tone: 'info' },
  encouragement: { label: 'Encouragement', tone: 'success' },
  avertissement: { label: 'Avertissement', tone: 'danger' },
  convocation: { label: 'Convocation des parents', tone: 'warning' },
};

export function FollowupModal({ st, student, grades, className, onClose }:
  { st: SchoolStaff; student: SchoolStudent; grades: StudentGrade[]; className: string; onClose: () => void }) {
  const sid = student.profile_id;
  const { data, error, loading, reload } = useLoad(async () => {
    const [marks, notes] = await Promise.all([
      supabase.from('attendance_marks').select('status, note, sheet:attendance_sheets(day, label)').eq('student_id', sid).then(must),
      supabase.from('student_followups').select('id, kind, body, created_at, shared_with_parent, author:profiles!student_followups_author_id_fkey(first_name,last_name)')
        .eq('student_id', sid).order('created_at', { ascending: false }).then(must),
    ]);
    return {
      marks: marks as unknown as { status: Status; note: string | null; sheet: { day: string; label: string } | null }[],
      notes: notes as unknown as { id: string; kind: string; body: string; created_at: string; shared_with_parent: boolean; author: PersonName | null }[],
    };
  }, [sid]);
  const [f, setF] = useState({ kind: 'observation', body: '', shared: false });
  const { busy, run } = useAction();

  const mine = grades.filter((g) => g.student_id === sid);
  const bySubject = new Map<string, number[]>();
  for (const g of mine) {
    const k = g.course?.subject?.name ?? g.course?.title ?? 'Autre';
    bySubject.set(k, [...(bySubject.get(k) ?? []), on20(g)]);
  }
  const subjects = [...bySubject.entries()].map(([name, xs]) => ({ name, n: xs.length, avg: xs.reduce((a, b) => a + b, 0) / xs.length }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const general = subjects.length ? subjects.reduce((t, x) => t + x.avg, 0) / subjects.length : null;

  const add = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      must(await supabase.from('student_followups').insert({ school_id: st.school_id, student_id: sid, kind: f.kind, body: f.body.trim(), shared_with_parent: f.shared }));
      setF({ kind: 'observation', body: '', shared: false });
      await reload();
    }, 'Note de suivi ajoutée.');
  };

  return (
    <Modal open onClose={onClose} title={`Suivi de ${fullName(student.profile)}`} wide>
      <p className="muted">{className}{student.birth_year ? ` · né(e) en ${student.birth_year}` : ''}
        {student.guardian_name ? ` · tuteur : ${student.guardian_name}${student.guardian_phone ? ` (${student.guardian_phone})` : ''}` : ''}</p>
      {loading && !data ? <Spinner /> : error || !data ? <ErrorBox error={error ?? ''} onRetry={reload} /> : (() => {
        const n = (k: Status) => data.marks.filter((m) => m.status === k).length;
        const rate = data.marks.length ? Math.round(((n('present') + n('retard')) / data.marks.length) * 100) : null;
        return (
          <div className="stack">
            <div className="stats">
              <StatCard icon="insights" label="Moyenne générale" value={fmt20(general)} />
              <StatCard icon="task_alt" label="Assiduité" value={rate == null ? '—' : `${rate} %`} tone="blue" hint={`${data.marks.length} appel(s)`} />
              <StatCard icon="event_busy" label="Absences" value={n('absent')} tone="clay" hint={`${n('excuse')} excusée(s)`} />
              <StatCard icon="alarm" label="Retards" value={n('retard')} tone="gold" />
            </div>
            <Card title="Progression par matière"><SubjectProgress studentId={sid} /></Card>
            <div className="split">
              <Card title="Moyenne des devoirs par matière">
                {subjects.length ? (
                  <ul className="list">{subjects.map((x) => (
                    <li key={x.name} className="list-row"><span><strong>{x.name}</strong> <span className="small muted">· {x.n} note(s)</span></span><strong>{fmt20(x.avg)}</strong></li>
                  ))}</ul>
                ) : <p className="muted">Aucune note.</p>}
              </Card>
              <Card title="Absences et retards">
                {data.marks.filter((m) => m.status !== 'present').length ? (
                  <ul className="list">{data.marks.filter((m) => m.status !== 'present')
                    .sort((a, b) => (b.sheet?.day ?? '').localeCompare(a.sheet?.day ?? '')).slice(0, 12).map((m, i) => (
                      <li key={i} className="list-row"><span>{m.sheet ? formatDate(m.sheet.day) : ''} {m.sheet?.label ? <span className="small muted">· {m.sheet.label}</span> : ''}</span>
                        <Badge tone={STATUS[m.status].tone}>{STATUS[m.status].label}</Badge></li>
                    ))}</ul>
                ) : <p className="muted">Aucune absence ni retard. 👏</p>}
              </Card>
            </div>
            <Card title="Parents"><FamilyLinks studentId={sid} manage /></Card>
            <Card title="Observations de l’équipe" actions={<span className="small muted">Privées, sauf si vous les partagez</span>}>
              <form className="inline-form" onSubmit={add}>
                <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} aria-label="Type">
                  {Object.entries(FOLLOW_KINDS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </select>
                <input value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required minLength={2} maxLength={2000}
                  placeholder="Ex. : progrès nets en mathématiques, à encourager" aria-label="Observation" />
                <Button type="submit" loading={busy}>Ajouter</Button>
              </form>
              <label className="check"><input type="checkbox" checked={f.shared} onChange={(e) => setF({ ...f, shared: e.target.checked })} /><span>Partager avec les parents reliés</span></label>
              {data.notes.length ? (
                <ul className="list" style={{ marginTop: '.75rem' }}>{data.notes.map((x) => (
                  <li key={x.id}>
                    <Badge tone={FOLLOW_KINDS[x.kind]?.tone ?? 'info'}>{FOLLOW_KINDS[x.kind]?.label ?? x.kind}</Badge>{' '}
                    <span className="small muted">{formatDate(x.created_at)} · {fullName(x.author)}</span>
                    <p style={{ margin: '.25rem 0 0' }}>{x.body}</p>
                    <label className="check small"><input type="checkbox" checked={x.shared_with_parent} disabled={busy} onChange={(e) => void run(async () => { await shareFollowup(x.id, !x.shared_with_parent); await reload(); }, e.target.checked ? 'Partagée : les parents reliés sont prévenus.' : 'Cette observation n’est plus partagée.')} /><span>Partagée avec les parents</span></label>
                  </li>
                ))}</ul>
              ) : <p className="muted small">Aucune observation.</p>}
            </Card>
          </div>
        );
      })()}
    </Modal>
  );
}
