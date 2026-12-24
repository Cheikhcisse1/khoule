import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { must, supabase } from '../../lib/supabase';
import { useLoad, useRefData } from '../../lib/hooks';
import { INSTRUCTOR_TYPES, ROLE_LABEL, formatDate, fullName } from '../../lib/format';
import type { Instructor, PersonName, Profile, ProfileStatus, Role, Student } from '../../lib/types';
import { Icon } from '../Icon';
import { Button, ErrorBox, Field, Modal, Spinner, useAction } from '../ui';

interface FullUser extends Profile { student: Student | null; instructor: Instructor | null }
interface EditProps { isSelf: boolean; canManageAdmins: boolean; onClose: () => void; onSaved: () => void }

/** Modification d'un compte par l'administration. Les données sont lues à l'ouverture, pas avec toute la liste. */
export function UserEditModal({ userId, ...props }: { userId: string } & EditProps) {
  const { data, error, reload } = useLoad(async () => must(await supabase.from('profiles')
    .select('*, student:students(*), instructor:instructors!instructors_profile_id_fkey(*)').eq('id', userId).single()) as unknown as FullUser, [userId]);
  if (data) return <UserEditForm user={data} {...props} />;
  return <Modal open onClose={props.onClose} title="Fiche" wide>{error ? <ErrorBox error={error} onRetry={reload} /> : <Spinner />}</Modal>;
}

function UserEditForm({ user, isSelf, canManageAdmins, onClose, onSaved }: { user: FullUser } & EditProps) {
  const { data: ref } = useRefData();
  const [p, setP] = useState({ first_name: user.first_name, last_name: user.last_name, role: user.role, status: user.status });
  const [s, setS] = useState<Partial<Student>>(user.student ?? { guardian_consent: false });
  const [i, setI] = useState<Partial<Instructor>>(user.instructor ?? { instructor_type: 'enseignant', application_status: 'approved' });
  const { busy, run } = useAction();
  if (!ref) return null;
  // Compte administrateur : seul le super administrateur change son rôle ou son statut (la base le vérifie)
  const locked = isSelf || (user.role === 'admin' && !canManageAdmins);

  const setStudent = (k: keyof Student) => (e: { target: { value: string } }) => setS({ ...s, [k]: e.target.value || null });
  const setInst = (k: keyof Instructor) => (e: { target: { value: string } }) => setI({ ...i, [k]: e.target.value || null });

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!isSelf && p.role === 'admin' && user.role !== 'admin'
      && !window.confirm(`Donner tous les droits d’administration à ${p.first_name} ${p.last_name} ?`)) return;
    void run(async () => {
      must(await supabase.from('profiles').update(p).eq('id', user.id));
      if (p.role === 'student') {
        must(await supabase.from('students').upsert({
          profile_id: user.id, class_id: s.class_id ? Number(s.class_id) : null, school: s.school ?? null,
          birth_year: s.birth_year ? Number(s.birth_year) : null, phone: s.phone ?? null,
          guardian_name: s.guardian_name ?? null, guardian_relation: s.guardian_relation ?? null,
          guardian_phone: s.guardian_phone ?? null, guardian_email: s.guardian_email ?? null,
          guardian_consent: Boolean(s.guardian_consent),
        }));
      }
      if (p.role === 'instructor') {
        must(await supabase.from('instructors').upsert({
          profile_id: user.id, instructor_type: i.instructor_type ?? 'enseignant', education_level: i.education_level ?? null,
          specialty: i.specialty ?? null, experience: i.experience ?? null, bio: i.bio ?? null,
          application_status: p.status === 'active' ? 'approved' : (i.application_status ?? 'pending'),
        }));
      }
      onSaved();
    }, 'Fiche enregistrée.');
  };

  return (
    <Modal open onClose={onClose} title={`Fiche de ${fullName(user)}`} wide>
      <form className="form" onSubmit={save}>
        <div className="grid-2">
          <Field label="Prénom" required><input value={p.first_name} onChange={(e) => setP({ ...p, first_name: e.target.value })} required /></Field>
          <Field label="Nom" required><input value={p.last_name} onChange={(e) => setP({ ...p, last_name: e.target.value })} required /></Field>
          <Field label="Rôle" hint={isSelf ? 'Vous ne pouvez pas modifier votre propre rôle.'
            : !canManageAdmins ? 'Seul le super administrateur peut nommer ou retirer un administrateur.' : undefined}>
            <select value={p.role} disabled={locked} onChange={(e) => setP({ ...p, role: e.target.value as Role })}>
              {Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k} disabled={k === 'admin' && !canManageAdmins}>{v}</option>)}
            </select>
          </Field>
          <Field label="Statut du compte">
            <select value={p.status} disabled={locked} onChange={(e) => setP({ ...p, status: e.target.value as ProfileStatus })}>
              <option value="active">Actif</option><option value="pending">En attente</option><option value="suspended">Suspendu</option>
            </select>
          </Field>
        </div>

        {p.role === 'student' && (
          <fieldset className="fieldset">
            <legend>Scolarité et parent / tuteur</legend>
            <div className="grid-2">
              <Field label="Classe">
                <select value={s.class_id ?? ''} onChange={setStudent('class_id')}>
                  <option value="">—</option>
                  {ref.classes.map((c) => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}
                </select>
              </Field>
              <Field label="Établissement"><input value={s.school ?? ''} onChange={setStudent('school')} /></Field>
              <Field label="Année de naissance"><input type="number" value={s.birth_year ?? ''} onChange={setStudent('birth_year')} /></Field>
              <Field label="Téléphone de l’élève"><input type="tel" value={s.phone ?? ''} onChange={setStudent('phone')} /></Field>
              <Field label="Parent / tuteur"><input value={s.guardian_name ?? ''} onChange={setStudent('guardian_name')} /></Field>
              <Field label="Lien de parenté"><input value={s.guardian_relation ?? ''} onChange={setStudent('guardian_relation')} /></Field>
              <Field label="Téléphone du tuteur"><input type="tel" value={s.guardian_phone ?? ''} onChange={setStudent('guardian_phone')} /></Field>
              <Field label="E-mail du tuteur"><input type="email" value={s.guardian_email ?? ''} onChange={setStudent('guardian_email')} /></Field>
            </div>
            <label className="check">
              <input type="checkbox" checked={Boolean(s.guardian_consent)} onChange={(e) => setS({ ...s, guardian_consent: e.target.checked })} />
              <span>Accord du parent / tuteur{user.student?.consent_at ? ` (donné le ${formatDate(user.student.consent_at)})` : ''}</span>
            </label>
          </fieldset>
        )}

        {p.role === 'instructor' && (
          <fieldset className="fieldset">
            <legend>Profil d’intervenant</legend>
            <div className="grid-2">
              <Field label="Type">
                <select value={i.instructor_type ?? 'enseignant'} onChange={setInst('instructor_type')}>
                  {Object.entries(INSTRUCTOR_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              <Field label="Niveau d’études"><input value={i.education_level ?? ''} onChange={setInst('education_level')} /></Field>
              <Field label="Spécialité"><input value={i.specialty ?? ''} onChange={setInst('specialty')} /></Field>
            </div>
            <Field label="Expérience"><textarea rows={2} value={i.experience ?? ''} onChange={setInst('experience')} /></Field>
            <Field label="Présentation"><textarea rows={2} value={i.bio ?? ''} onChange={setInst('bio')} /></Field>
            <p className="small muted">Un intervenant au statut « Actif » est automatiquement considéré comme validé.
              Affectez-lui ensuite des classes dans <Link to={`/admin/affectations?intervenant=${user.id}`}>Affectations</Link>.</p>
          </fieldset>
        )}

        <div className="modal-actions">
          <Link className="btn btn-ghost" to={`/messages?avec=${user.id}`}><Icon name="chat" /> Écrire</Link>
          <Button type="button" variant="ghost" onClick={onClose}>Annuler</Button>
          <Button type="submit" loading={busy}>Enregistrer</Button>
        </div>
      </form>
    </Modal>
  );
}

export function RejectModal({ user, onClose, onConfirm }: { user: PersonName; onClose: () => void; onConfirm: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <Modal open onClose={onClose} title={`Refuser la candidature de ${fullName(user)}`}>
      <Field label="Motif (communiqué à l’intervenant)"><textarea rows={4} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <div className="modal-actions">
        <Button variant="ghost" onClick={onClose}>Annuler</Button>
        <Button variant="danger" onClick={() => onConfirm(reason)}>Refuser</Button>
      </div>
    </Modal>
  );
}
