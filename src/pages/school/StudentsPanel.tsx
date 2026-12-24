import { useState } from 'react';
import { Link } from 'react-router';
import { must, supabase } from '../../lib/supabase';
import { useLoad } from '../../lib/hooks';
import { ReasonModal } from '../../components/crm/ReasonModal';
import { formatDate, fullName } from '../../lib/format';
import { SCHOOL_STATUS } from '../../lib/schools';
import type { SchoolProgram, SchoolStaff } from '../../lib/types';
import { Badge, Button, Card, ConfirmButton, Empty, Tabs, useAction } from '../../components/ui';
import type { SchoolStudent } from './shared';

export function StudentsPanel({ st, students, cls, programs, onChange, onFollow }:
  { st: SchoolStaff; students: SchoolStudent[]; cls: (id: number | null) => { code: string; name: string } | undefined;
    programs: SchoolProgram[]; onChange: () => Promise<void>; onFollow: (s: SchoolStudent) => void }) {
  const { busy, run } = useAction();
  const [refusing, setRefusing] = useState<SchoolStudent | null>(null);
  // Motif des refus déjà prononcés (la base ne montre que ceux de cet établissement)
  const { data: refusals, reload: reloadRefusals } = useLoad(async () => must(await supabase.from('account_reviews').select('user_id, reason, decided_at')
    .eq('school_id', st.school_id).eq('scope', 'school').eq('decision', 'rejected').order('id', { ascending: false }).limit(500)) as
    { user_id: string; reason: string | null; decided_at: string }[], [st.school_id]);
  const [filter, setFilter] = useState<'pending' | 'approved' | 'rejected'>('pending');
  const list = students.filter((s) => s.school_status === filter);

  const review = (s: SchoolStudent, ok: boolean, reason?: string) => run(async () => {
    must(await supabase.rpc('school_review_student', { p_student: s.profile_id, p_approve: ok, p_reason: reason ?? null }));
    if (!ok) void reloadRefusals();
    await onChange();
  }, !ok ? 'Demande refusée. L’élève est prévenu(e).' : s.profile.review_state ? `${fullName(s.profile)} est rattaché(e). Son compte attend encore l’administration.`
    : `${fullName(s.profile)} est validé(e) : il ou elle accède aux cours de l’école.`);

  return (
    <>
      <Tabs value={filter} onChange={setFilter} tabs={[
        { id: 'pending', label: 'À valider', count: students.filter((s) => s.school_status === 'pending').length },
        { id: 'approved', label: 'Validés', count: students.filter((s) => s.school_status === 'approved').length },
        { id: 'rejected', label: 'Refusés' },
      ]} />
      {list.length ? (
        <div className="stack">
          {list.map((s) => (
            <Card key={s.profile_id}>
              <div className="list-row">
                <div>
                  <strong>{fullName(s.profile)}</strong> <Badge>{cls(s.class_id)?.name ?? '—'}</Badge>{' '}
                  {s.program_id && <><Badge tone="info">{programs.find((pr) => pr.id === s.program_id)?.name ?? 'Filière'}</Badge>{' '}</>}
                  <Badge tone={s.school_status === 'approved' ? 'success' : s.school_status === 'pending' ? 'warning' : 'neutral'}>{SCHOOL_STATUS[s.school_status ?? 'pending']}</Badge>
                  {s.profile.status === 'pending' && <span className="small muted"> · {s.profile.review_state ? 'compte retenu par l’administration (votre validation ne l’ouvre pas)' : 'compte en attente (votre validation l’active)'}</span>}
                  {s.school_status === 'rejected' && refusals?.filter((r) => r.user_id === s.profile_id).slice(0, 1).map((r) => (
                    <div key={r.decided_at} className="small muted">Refusé le {formatDate(r.decided_at)}{r.reason ? ` : ${r.reason}` : ''}</div>
                  ))}
                </div>
                <div className="row">
                  {s.school_status !== 'approved' && <Button onClick={() => void review(s, true)}>Valider</Button>}
                  {s.school_status === 'pending' && <Button variant="ghost" onClick={() => setRefusing(s)}>Refuser</Button>}
                  {s.school_status === 'approved' && <Button variant="secondary" onClick={() => onFollow(s)}>Suivi</Button>}
                  {s.school_status === 'approved' && <Link className="btn btn-ghost" to={`/messages?avec=${s.profile_id}`}>Écrire</Link>}
                  {s.school_status === 'approved' && (
                    <ConfirmButton variant="ghost" message={`Retirer ${fullName(s.profile)} de l’établissement ? (son compte reste actif)`}
                      onConfirm={() => void run(async () => {
                        must(await supabase.rpc('school_remove_student', { p_student: s.profile_id })); await onChange();
                      }, 'Élève retiré de l’établissement.')}>Retirer</ConfirmButton>
                  )}
                </div>
              </div>
              <details className="small">
                <summary>Fiche</summary>
                <p>Né(e) en {s.birth_year ?? '—'} · Tél. {s.phone ?? '—'}</p>
                <p>Parent / tuteur : {s.guardian_name ?? '—'} {s.guardian_relation ? `(${s.guardian_relation})` : ''} · {s.guardian_phone ?? '—'} · {s.guardian_email ?? '—'}
                  {s.guardian_consent && ' · accord donné'}</p>
              </details>
            </Card>
          ))}
        </div>
      ) : (
        <Card><Empty icon="group" title={filter === 'pending' ? 'Aucune inscription à valider' : 'Aucun élève'}>
          {filter === 'pending' && 'Les élèves choisissent votre établissement à l’inscription ; ils apparaissent ici.'}
        </Empty></Card>
      )}
      {refusing && <ReasonModal decision="rejected" person={refusing.profile} busy={busy} onClose={() => setRefusing(null)} title="Refuser la demande de"
        after="L’élève n’est pas rattaché à votre établissement. Vous pourrez revenir sur cette décision."
        onConfirm={(r) => void review(refusing, false, r).then((ok) => { if (ok) setRefusing(null); })} />}
      {st.scope === 'classes' && <p className="small muted">Vous voyez uniquement les élèves des classes qui vous sont confiées.</p>}
    </>
  );
}
