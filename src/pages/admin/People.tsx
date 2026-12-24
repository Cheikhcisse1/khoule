import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { must, supabase } from '../../lib/supabase';
import { useLoad, useRefData } from '../../lib/hooks';
import { INSTRUCTOR_TYPES, ROLE_LABEL, formatDate, fullName } from '../../lib/format';
import { STAFF_TITLES } from '../../lib/schools';
import {
  LEVEL_LABEL, PEOPLE_KINDS, PEOPLE_SORTS, STATUS_LABEL, fetchPeople, isInstructorKind, isLearnerKind, readFilters, usePlatformRights, writeFilters,
  type PeopleFilters, type PeopleKind, type PeopleSort, type PersonRow,
} from '../../lib/crm';
import type { Instructor, PersonName, ProfileStatus } from '../../lib/types';
import { useAuth } from '../../auth/AuthProvider';
import { availabilitySummary, type Availability } from '../../components/Availability';
import { useAccountActions, type Account } from '../../components/crm/accountActions';
import { StatusBadge } from '../../components/crm/StatusBadge';
import { ReasonModal, type MotivatedDecision } from '../../components/crm/ReasonModal';
import { UserEditModal } from '../../components/crm/UserModals';
import { Icon } from '../../components/Icon';
import { Badge, Button, Card, ConfirmButton, Empty, ErrorBox, PageHeader, Spinner, Tabs } from '../../components/ui';

/** Candidatures à examiner : la liste vient de crm_people, le dossier est lu pour ces seules personnes. */
async function fetchApplications(f: PeopleFilters) {
  if (!isInstructorKind(f.kind)) return { rows: [] as PersonRow[], total: 0, files: [], subjects: [], classes: [], phones: [], slots: [] };
  const { rows, total } = await fetchPeople(f, 'todo');
  const ids = rows.map((r) => r.id);
  if (!ids.length) return { rows, total, files: [], subjects: [], classes: [], phones: [], slots: [] };
  const [files, subjects, classes, phones, slots] = await Promise.all([
    supabase.from('instructors').select('*').in('profile_id', ids).then(must),
    supabase.from('instructor_subjects').select('instructor_id, subject_id').in('instructor_id', ids).then(must),
    supabase.from('instructor_classes').select('instructor_id, class_id').in('instructor_id', ids).then(must),
    supabase.from('instructor_contacts').select('profile_id, phone').in('profile_id', ids).then(must),
    supabase.from('instructor_availabilities').select('*').in('instructor_id', ids).order('day_of_week').order('start_time').then(must),
  ]);
  return { rows, total, files: files as Instructor[], subjects, classes, phones, slots: slots as Availability[] };
}

export function People() {
  const { profile: me } = useAuth();
  const { data: ref } = useRefData();
  const { canManageAdmins } = usePlatformRights(me?.id);
  const [params, setParams] = useSearchParams();
  const f = readFilters(params);
  const key = JSON.stringify(f);
  const [q, setQ] = useState(f.q);
  const [asking, setAsking] = useState<{ user: Account & PersonName; decision: MotivatedDecision } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  const { data: schools } = useLoad(async () => must(await supabase.from('schools').select('id, name').order('name')) as { id: string; name: string }[], []);
  const { data, error, loading, reload } = useLoad(async () => {
    const [list, applications] = await Promise.all([fetchPeople(f, isInstructorKind(f.kind) ? 'approved' : undefined), fetchApplications(f)]);
    return { list, applications };
  }, [key]);
  const { busy, decide, remove } = useAccountActions(reload);

  // Changer un filtre ramène à la première page ; la frappe ne remplit pas l'historique du navigateur
  const set = (patch: Partial<PeopleFilters>, replace = true) => setParams(writeFilters({ ...f, page: 1, ...patch }), { replace });
  useEffect(() => {
    if (q.trim() === f.q) return;
    const t = setTimeout(() => set({ q }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  useEffect(() => { setQ((old) => (old.trim() === f.q ? old : f.q)); }, [f.q]);

  if (error) return <><PageHeader title="Personnes" /><ErrorBox error={error} onRetry={reload} /></>;
  if (!data || !ref) return <Spinner />;

  const { list, applications } = data;
  const learners = isLearnerKind(f.kind);
  const instructors = isInstructorKind(f.kind);
  const classCode = (id?: number | null) => ref.classes.find((c) => c.id === id)?.code ?? '—';
  const count = (k: PeopleKind) => list.counts[k] ?? { total: 0, pending: 0 };
  const pages = Math.max(1, Math.ceil(list.total / list.size));
  const filtered = Boolean(f.q || f.status || f.class_id || f.school_id);

  return (
    <>
      <PageHeader title="Personnes" subtitle="Gérez les comptes et protégez les données des élèves."
        actions={<Link to="/admin/inscriptions" className="btn btn-secondary"><Icon name="how_to_reg" /> Traiter les inscriptions</Link>} />
      <Tabs value={f.kind} onChange={(kind) => { setQ(''); setParams(writeFilters({ ...f, kind, q: '', status: '', class_id: '', school_id: '', page: 1 })); }}
        tabs={(Object.keys(PEOPLE_KINDS) as PeopleKind[]).map((id) => ({
          id, count: count(id).total, label: count(id).pending ? `${PEOPLE_KINDS[id]} · ${count(id).pending} à valider` : PEOPLE_KINDS[id],
        }))} />
      <div className="toolbar">
        <input type="search" placeholder="Rechercher un nom…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" />
        {learners && (
          <select value={f.class_id} onChange={(e) => set({ class_id: e.target.value })} aria-label="Filtrer par classe">
            <option value="">{f.kind === 'etudiants' ? 'Tous les niveaux' : 'Toutes les classes'}</option>
            {ref.classes.filter((c) => (c.cycle === 'superieur') === (f.kind === 'etudiants')).map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}
          </select>
        )}
        {(learners || f.kind === 'staff') && !!schools?.length && (
          <select value={f.school_id} onChange={(e) => set({ school_id: e.target.value })} aria-label="Filtrer par établissement">
            <option value="">Tous les établissements</option>
            {schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
        <select value={f.status} onChange={(e) => set({ status: e.target.value as ProfileStatus | '' })} aria-label="Filtrer par statut">
          <option value="">Tous les statuts</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={f.sort} onChange={(e) => set({ sort: e.target.value as PeopleSort })} aria-label="Trier">
          {Object.entries(PEOPLE_SORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>

      <div className={loading ? 'crm-loading' : undefined} aria-busy={loading}>
        {applications.rows.length > 0 && (
          <div className="stack" style={{ marginBottom: '1.25rem' }}>
            <h2 className="section-title">Candidatures à examiner{applications.total > applications.rows.length ? ` (${applications.rows.length} sur ${applications.total})` : ''}</h2>
            {applications.rows.map((u) => {
              const file = applications.files.find((x) => x.profile_id === u.id);
              const phone = applications.phones.find((x) => x.profile_id === u.id)?.phone;
              const subjects = applications.subjects.filter((x) => x.instructor_id === u.id).map((x) => ref.subjects.find((s) => s.id === x.subject_id)?.name);
              const classes = applications.classes.filter((x) => x.instructor_id === u.id).map((x) => classCode(x.class_id));
              return (
                <Card key={u.id}>
                  <div className="work-head">
                    <div>
                      <h3><Link to={`/admin/personnes/${u.id}`}>{fullName(u)}</Link> {u.application_status === 'rejected' ? <Badge tone="danger">Refusée</Badge> : u.review_state === 'to_check' && <Badge tone="warning">À vérifier</Badge>}</h3>
                      <span className="small muted">{INSTRUCTOR_TYPES[u.instructor_type ?? 'autre']} · candidature du {formatDate(u.created_at)}{phone ? ` · Tél. ${phone}` : ''}</span>
                    </div>
                    <div className="row">
                      <Button onClick={() => void decide(u, 'approved')}>✓ Valider</Button>
                      {u.application_status !== 'rejected' && <Button variant="ghost" onClick={() => setAsking({ user: u, decision: 'rejected' })}>Refuser</Button>}
                    </div>
                  </div>
                  <dl className="dl">
                    <dt>Niveau d’études</dt><dd>{file?.education_level || '—'}</dd>
                    <dt>Spécialité</dt><dd>{file?.specialty || '—'}</dd>
                    <dt>Expérience</dt><dd>{file?.experience || '—'}</dd>
                    <dt>Matières souhaitées</dt><dd>{subjects.join(', ') || '—'}</dd>
                    <dt>Classes souhaitées</dt><dd>{classes.join(', ') || '—'}</dd>
                    <dt>Disponibilités</dt><dd>{availabilitySummary(applications.slots.filter((a) => a.instructor_id === u.id))}</dd>
                  </dl>
                </Card>
              );
            })}
          </div>
        )}

        {list.rows.length === 0 ? (applications.rows.length ? null : (
          <Card><Empty icon="group" title={filtered ? 'Personne ne correspond à ces critères' : 'Aucun compte pour l’instant'}>
            {list.total > 0 && <Button variant="secondary" onClick={() => set({ page: 1 })}>Revenir à la première page</Button>}
          </Empty></Card>
        )) : (
          <div className="card">
            {instructors && applications.rows.length > 0 && <h2 className="section-title">Intervenants validés</h2>}
            <div className="table-wrap">
              <table className="table">
                <thead><tr>
                  <th>Nom</th><th>{learners ? (f.kind === 'etudiants' ? 'Niveau' : 'Classe') : f.kind === 'staff' ? 'Fonction' : f.kind === 'parents' ? 'Enfants' : 'Profil'}</th>
                  {learners && <th>Établissement</th>}<th>Statut</th><th>Inscrit le</th><th><span className="sr-only">Actions</span></th>
                </tr></thead>
                <tbody>
                  {list.rows.map((u) => {
                    const mine = u.id === me?.id;
                    const locked = u.role === 'admin' && !canManageAdmins;   // réservé au super administrateur
                    return (
                      <tr key={u.id}>
                        <td><Link to={`/admin/personnes/${u.id}`}><strong>{fullName(u)}</strong></Link>{mine && <> <Badge tone="info">Vous</Badge></>}</td>
                        <td>{learners ? classCode(u.class_id)
                          : instructors ? `${INSTRUCTOR_TYPES[u.instructor_type ?? 'autre']} · ${u.specialty ?? ''}`
                          : f.kind === 'staff' ? u.titles?.map((s) => `${STAFF_TITLES[s.title] ?? 'Responsable'} · ${s.school}`).join(' ; ')
                          : f.kind === 'parents' ? u.children || <span className="muted">Aucun enfant relié</span>
                          : u.level ? LEVEL_LABEL[u.level] : ROLE_LABEL[u.role]}</td>
                        {learners && <td className="small">{u.school ?? '—'}</td>}
                        <td><StatusBadge status={u.status} review={u.review_state} /></td>
                        <td className="small">{formatDate(u.created_at)}</td>
                        <td className="row">
                          {instructors && <Link className="btn btn-ghost" to={`/admin/affectations?intervenant=${u.id}`}>Affecter</Link>}
                          {u.role === 'student' && u.status === 'pending' && <Button onClick={() => void decide(u, 'approved')}>✓ Valider</Button>}
                          <Button variant="secondary" onClick={() => setEditing(u.id)}><Icon name="edit" /> Modifier</Button>
                          {!mine && u.role !== 'parent' && <Link className="btn btn-ghost" to={`/messages?avec=${u.id}`} aria-label={`Écrire à ${fullName(u)}`} title="Écrire un message"><Icon name="chat" /></Link>}
                          {!mine && !locked && u.level !== 'super_admin' && <>
                            {u.status === 'suspended'
                              ? <Button variant="secondary" onClick={() => void decide(u, 'reactivated')}>Réactiver</Button>
                              : <Button variant="ghost" onClick={() => setAsking({ user: u, decision: 'suspended' })}>Suspendre</Button>}
                            <ConfirmButton variant="ghost" message={`Supprimer DÉFINITIVEMENT ${fullName(u)} et toutes ses données ?`} onConfirm={() => void remove(u)}
                              aria-label={`Supprimer ${fullName(u)}`} title="Supprimer"><Icon name="delete" /></ConfirmButton>
                          </>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {pages > 1 && (
              <nav className="row crm-more" aria-label="Pages">
                <Button variant="secondary" disabled={f.page <= 1} onClick={() => set({ page: f.page - 1 }, false)}>← Précédente</Button>
                <span className="small muted">Page {f.page} sur {pages} · {list.total} personnes</span>
                <Button variant="secondary" disabled={f.page >= pages} onClick={() => set({ page: f.page + 1 }, false)}>Suivante →</Button>
              </nav>
            )}
          </div>
        )}
      </div>

      {asking && <ReasonModal decision={asking.decision} person={asking.user} busy={busy} onClose={() => setAsking(null)}
        onConfirm={(r) => void decide(asking.user, asking.decision, r).then((ok) => { if (ok) setAsking(null); })} />}
      {editing && (
        <UserEditModal userId={editing} isSelf={editing === me?.id} canManageAdmins={canManageAdmins} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); void reload(); }} />
      )}
    </>
  );
}
