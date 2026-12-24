import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useLoad, useRefData } from '../../lib/hooks';
import { COURSE_STATUS, INSTRUCTOR_TYPES, formatDate, fullName } from '../../lib/format';
import { STAFF_TITLES, SCHOOL_STATUS, roleLabel } from '../../lib/schools';
import { LEVEL_LABEL, fetchPerson, usePlatformRights, type PersonSheet } from '../../lib/crm';
import { LINK_STATUS, RELATIONS } from '../../lib/family';
import { readPeriod } from '../../lib/dashboard';
import { useAuth } from '../../auth/AuthProvider';
import { AvailabilityList } from '../../components/Availability';
import { useAccountActions } from '../../components/crm/accountActions';
import { FamilyLinks } from '../../components/crm/FamilyLinks';
import { JournalList } from '../../components/crm/JournalList';
import { StatusBadge } from '../../components/crm/StatusBadge';
import { ReasonModal, type MotivatedDecision } from '../../components/crm/ReasonModal';
import { ReviewHistory } from '../../components/crm/ReviewHistory';
import { PeriodFilter } from '../../components/crm/PeriodFilter';
import { SubjectProgress } from '../../components/crm/SubjectProgress';
import { TeachingActivity } from '../../components/crm/TeachingActivity';
import { UserEditModal } from '../../components/crm/UserModals';
import { Icon } from '../../components/Icon';
import { Avatar, Badge, Button, Card, ConfirmButton, Empty, ErrorBox, PageHeader, Progress, Spinner, StatCard, Tabs, type TabItem } from '../../components/ui';
import { FOLLOW_KINDS } from '../school/FollowupModal';
import { STATUS } from '../school/shared';

type Tab = 'apercu' | 'scolarite' | 'tuteur' | 'progression' | 'assiduite' | 'suivi' | 'matieres' | 'disponibilites' | 'cours' | 'activite' | 'historique';

const note20 = (v: number | null | undefined) => (v == null ? '—' : `${String(Number(v)).replace('.', ',')}/20`);
const num = (v: number) => String(Number(v)).replace('.', ',');

/** Liste « libellé : valeur » ; une information absente se voit, elle n'est pas masquée. */
function Info({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="dl">{rows.map(([k, v]) => [<dt key={k}>{k}</dt>, <dd key={`${k}-v`}>{v || <span className="muted">Non renseigné</span>}</dd>])}</dl>;
}

export function PersonPage() {
  const { id = '' } = useParams();
  const { profile: me } = useAuth();
  const { data: ref } = useRefData();
  const { data, error, loading, reload } = useLoad(() => fetchPerson(id), [id]);
  if (error) return <><PageHeader title="Fiche" /><ErrorBox error={error} onRetry={reload} /></>;
  if (!ref || (loading && data?.profile.id !== id)) return <Spinner />;
  if (!data) {
    return <><PageHeader title="Fiche" /><Card><Empty icon="group" title="Personne introuvable">
      Ce compte n’existe pas ou a été supprimé. <Link to="/admin/personnes">Retour à la liste</Link>
    </Empty></Card></>;
  }
  const cls = ref.classes.find((c) => c.id === data.student?.class_id);
  return <Sheet key={id} data={data} isSelf={id === me?.id} meId={me?.id} reload={reload} className={cls?.name} higher={cls?.cycle === 'superieur'} />;
}

function Sheet({ data, isSelf, meId, reload, className, higher }:
  { data: PersonSheet; isSelf: boolean; meId?: string; reload: () => Promise<void>; className?: string; higher: boolean }) {
  const p = data.profile;
  const [tab, setTab] = useState<Tab>('apercu');
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState<MotivatedDecision | null>(null);
  const navigate = useNavigate();
  const { isSuper, supers, canManageAdmins } = usePlatformRights(meId);
  const { busy, decide, remove, setLevel } = useAccountActions(reload);

  const student = data.student;
  const inst = data.instructor;
  const isTopAdmin = data.level === 'super_admin';
  const locked = isTopAdmin || (p.role === 'admin' && !canManageAdmins);
  const candidate = p.role === 'instructor' && inst && inst.application_status !== 'approved';
  // Un compte administrateur ne se supprime pas directement : la base demande de retirer d'abord son rôle
  const deletable = !isSelf && !locked && !(p.role === 'admin' && supers.length > 0);

  const tabs: TabItem<Tab>[] = [
    { id: 'apercu', label: 'Aperçu' },
    ...(p.role === 'student' ? [
      { id: 'scolarite', label: 'Scolarité' }, { id: 'tuteur', label: 'Responsable légal' }, { id: 'progression', label: 'Progression' },
      { id: 'assiduite', label: 'Assiduité' }, { id: 'suivi', label: 'Suivi', count: data.followups?.length },
    ] satisfies TabItem<Tab>[] : []),
    ...(p.role === 'instructor' ? [
      { id: 'matieres', label: 'Matières et niveaux' }, { id: 'disponibilites', label: 'Disponibilités' },
      { id: 'cours', label: 'Cours', count: data.courses?.length }, { id: 'activite', label: 'Activité' },
    ] satisfies TabItem<Tab>[] : []),
    { id: 'historique', label: 'Historique' },
  ];

  return (
    <>
      <PageHeader title={fullName(p)} actions={<Link to="/admin/personnes" className="btn btn-ghost">← Personnes</Link>} />
      <Card>
        <div className="qa-head">
          <Avatar person={p} size={56} />
          <div>
            <div className="row">
              <Badge tone="info">{data.staff.length ? STAFF_TITLES[data.staff[0].title] ?? 'Responsable' : roleLabel(p.role, { higherEd: higher })}</Badge>
              <StatusBadge status={p.status} review={p.review_state} />
              {data.level && <Badge tone="success">{LEVEL_LABEL[data.level]}</Badge>}
              {inst?.application_status === 'rejected' && <Badge tone="danger">Candidature refusée</Badge>}
              {isSelf && <Badge>Vous</Badge>}
            </div>
            <span className="muted small">{[className, student?.school_name ?? student?.school, ...data.staff.map((s) => s.school), `inscrit le ${formatDate(p.created_at)}`].filter(Boolean).join(' · ')}</span>
          </div>
        </div>
        <div className="row">
          {p.role === 'student' && p.status === 'pending' && <Button loading={busy} onClick={() => void decide(p, 'approved')}>✓ Valider</Button>}
          {candidate && <Button loading={busy} onClick={() => void decide(p, 'approved')}>✓ Valider la candidature</Button>}
          {(p.role === 'student' || candidate) && p.status === 'pending' && <Button variant="ghost" onClick={() => setAsking('to_check')}>Demander une précision</Button>}
          {(p.role === 'student' ? p.status === 'pending' && p.review_state !== 'rejected' : candidate && inst.application_status !== 'rejected')
            && <Button variant="ghost" onClick={() => setAsking('rejected')}>Refuser</Button>}
          <Button variant="secondary" onClick={() => setEditing(true)}><Icon name="edit" /> Modifier</Button>
          {!isSelf && p.role !== 'parent' && <Link className="btn btn-ghost" to={`/messages?avec=${p.id}`}><Icon name="chat" /> Écrire</Link>}
          {p.role === 'instructor' && !candidate && <Link className="btn btn-ghost" to={`/admin/affectations?intervenant=${p.id}`}>Affecter</Link>}
          {isSuper && p.role === 'admin' && p.status === 'active' && !isTopAdmin && (
            <ConfirmButton variant="ghost" message={`Nommer ${fullName(p)} super administrateur ? Cette personne pourra nommer et retirer les administrateurs, et lire tout le journal.`}
              onConfirm={() => void setLevel(p, 'super_admin')}><Icon name="shield" /> Nommer super administrateur</ConfirmButton>
          )}
          {isSuper && isTopAdmin && supers.length > 1 && (
            <ConfirmButton variant="ghost" message={`Retirer le titre de super administrateur à ${fullName(p)} ?`} onConfirm={() => void setLevel(p, null)}>Retirer le titre</ConfirmButton>
          )}
          {isSuper && p.role === 'instructor' && p.status === 'active' && !candidate && !data.level && (
            <ConfirmButton variant="ghost" message={`Nommer ${fullName(p)} responsable pédagogique ? Cette personne verra le suivi pédagogique de toute la plateforme (en totaux, sans nom d’élève), les réglages des rappels et l’usage de l’IA.`}
              onConfirm={() => void setLevel(p, 'pedagogical_lead')}><Icon name="insights" /> Nommer responsable pédagogique</ConfirmButton>
          )}
          {isSuper && data.level === 'pedagogical_lead' && (
            <ConfirmButton variant="ghost" message={`Retirer le titre de responsable pédagogique à ${fullName(p)} ?`} onConfirm={() => void setLevel(p, null)}>Retirer le titre</ConfirmButton>
          )}
          {!isSelf && !locked && (p.status === 'suspended'
            ? <Button variant="secondary" loading={busy} onClick={() => void decide(p, 'reactivated')}>Réactiver</Button>
            : <Button variant="ghost" onClick={() => setAsking('suspended')}>Suspendre</Button>)}
          {deletable && (
            <ConfirmButton variant="ghost" message={`Supprimer DÉFINITIVEMENT ${fullName(p)} et toutes ses données ?`}
              onConfirm={() => void remove(p, () => navigate('/admin/personnes', { replace: true }))}><Icon name="delete" /> Supprimer</ConfirmButton>
          )}
        </div>
        {locked && !isSelf && <p className="small muted" style={{ marginBottom: 0 }}>
          {isTopAdmin ? 'Un super administrateur ne peut être ni suspendu ni supprimé tant qu’il garde ce titre.' : 'Seul le super administrateur peut suspendre ou retirer un administrateur.'}</p>}
      </Card>

      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      <div className="tab-panel">
        {tab === 'apercu' && <Overview data={data} className={className} higher={higher} openTab={setTab} />}
        {tab === 'scolarite' && student && (
          <Card title="Scolarité"><Info rows={[
            ['Classe', className], ['Établissement', student.school_name ?? student.school],
            ['Validation par l’établissement', student.school_status ? SCHOOL_STATUS[student.school_status] : 'Sans objet'],
            ...(student.program ? [['Filière', student.program] as [string, ReactNode]] : []),
            ['Année de naissance', student.birth_year], ['Téléphone', student.phone],
          ]} /></Card>
        )}
        {tab === 'tuteur' && student && (<>
          <Card title="Comptes de parents"><FamilyLinks studentId={p.id} manage linkPeople /></Card>
          <Card title="Responsable légal déclaré"><Info rows={[
            ['Nom', student.guardian_name], ['Lien', student.guardian_relation], ['Téléphone', student.guardian_phone], ['E-mail', student.guardian_email],
            ['Accord', student.guardian_consent ? `Donné${student.consent_at ? ` le ${formatDate(student.consent_at)}` : ''}` : <Badge tone="warning">Non donné</Badge>],
          ]} /></Card>
        </>)}
        {tab === 'progression' && <Progression data={data} />}
        {tab === 'assiduite' && <Attendance data={data} />}
        {tab === 'suivi' && (
          <Card title="Observations de l’établissement">
            {data.followups?.length ? (
              <ul className="list">{data.followups.map((f) => (
                <li key={f.id}>
                  <div className="row"><Badge tone={FOLLOW_KINDS[f.kind]?.tone}>{FOLLOW_KINDS[f.kind]?.label ?? f.kind}</Badge>
                    <span className="small muted">{formatDate(f.at)} · {f.author ?? 'Compte supprimé'} · {f.school}</span>{f.shared_with_parent && <Badge>Partagée avec les parents</Badge>}</div>
                  <p style={{ margin: '.3rem 0 0', whiteSpace: 'pre-wrap' }}>{f.body}</p>
                </li>
              ))}</ul>
            ) : <Empty icon="edit_note" title="Aucune observation">Elles sont rédigées par l’établissement de l’élève.</Empty>}
          </Card>
        )}
        {tab === 'matieres' && (
          <>
            <Card title="Affectations"
              actions={<Link className="btn btn-ghost" to={`/admin/affectations?intervenant=${p.id}`}>Modifier</Link>}>
              {data.assignments?.length ? <ul className="list">{data.assignments.map((a) => <li key={`${a.class}-${a.subject}`}><strong>{a.subject}</strong> · {a.class}</li>)}</ul>
                : <Empty icon="assignment_ind" title="Aucune affectation" />}
            </Card>
            <Card title="Souhaits déclarés"><Info rows={[['Matières', data.wish_subjects?.join(', ')], ['Classes', data.wish_classes?.join(', ')]]} /></Card>
          </>
        )}
        {tab === 'disponibilites' && <Card title="Disponibilités"><AvailabilityList slots={data.availabilities ?? []} /></Card>}
        {tab === 'cours' && (
          <Card title="Cours donnés">
            {data.courses?.length ? (
              <div className="table-wrap"><table className="table">
                <thead><tr><th>Cours</th><th>Classe</th><th>État</th><th>Élèves</th><th>Leçons publiées</th></tr></thead>
                <tbody>{data.courses.map((c) => (
                  <tr key={c.id}><td><Link to={`/cours/${c.id}`}><strong>{c.title}</strong></Link><div className="small muted">{c.subject}</div></td>
                    <td>{c.class}</td><td>{COURSE_STATUS[c.status]}</td><td>{c.students}</td><td>{c.lessons}</td></tr>
                ))}</tbody>
              </table></div>
            ) : <Empty icon="menu_book" title="Aucun cours" />}
          </Card>
        )}
        {tab === 'activite' && data.activity && <TeacherActivity data={data} />}
        {tab === 'historique' && (
          <>
          <Card title="Décisions sur le compte"><ReviewHistory userId={p.id} version={`${p.status}-${p.review_state}-${inst?.application_status}-${student?.school_status}`} /></Card>
          <Card title="Journal">
            {!isSuper && <p className="small muted" style={{ marginTop: 0 }}>Vos propres actions sur ce compte. L’historique complet est réservé au super administrateur.</p>}
            <JournalList filters={{ person_id: p.id }} linkPeople hidePerson />
          </Card>
          </>
        )}
      </div>

      {editing && <UserEditModal userId={p.id} isSelf={isSelf} canManageAdmins={canManageAdmins} onClose={() => setEditing(false)}
        onSaved={() => { setEditing(false); void reload(); }} />}
      {asking && <ReasonModal decision={asking} person={p} busy={busy} onClose={() => setAsking(null)}
        onConfirm={(r) => void decide(p, asking, r).then((ok) => { if (ok) setAsking(null); })} />}
    </>
  );
}

function Overview({ data, className, higher, openTab }: { data: PersonSheet; className?: string; higher: boolean; openTab: (t: Tab) => void }) {
  const { profile: p, student, instructor: inst, attendance: att } = data;
  if (p.role === 'student') {
    // Le responsable légal n'est pas réclamé pour un étudiant, le plus souvent majeur
    const missing = [!className && 'la classe', !higher && !(student?.guardian_name && (student.guardian_phone || student.guardian_email)) && 'le contact du responsable légal',
      !higher && !student?.guardian_consent && 'l’accord du responsable légal'].filter(Boolean);
    const averages = (data.courses ?? []).flatMap((c) => (c.average == null ? [] : [Number(c.average)]));
    return (
      <>
        {missing.length > 0 && (
          <div className="alert alert-info"><span>Il manque {missing.join(', ')}.</span></div>
        )}
        <div className="stats">
          <StatCard icon="menu_book" label="Cours suivis" value={data.courses?.length ?? 0} />
          <StatCard icon="insights" label="Moyenne des cours notés" value={averages.length ? note20(Math.round((averages.reduce((a, b) => a + b, 0) / averages.length) * 10) / 10) : '—'} tone="blue" />
          <StatCard icon="event_busy" label="Absences et retards" value={(att?.absent ?? 0) + (att?.retard ?? 0)} tone="clay" />
          <StatCard icon="edit_note" label="Observations" value={data.followups?.length ?? 0} tone="gold" />
        </div>
        <Card title="Dernières notes" actions={data.grades?.length ? <button className="link" onClick={() => openTab('progression')}>Tout voir</button> : undefined}>
          <Grades rows={(data.grades ?? []).slice(0, 5)} />
        </Card>
      </>
    );
  }
  if (p.role === 'parent') {
    return (
      <Card title="Enfants">
        {data.children?.length ? (
          <ul className="list">{data.children.map((c) => (
            <li key={c.id} className="list-row"><span><Link to={`/admin/personnes/${c.id}`}><strong>{fullName(c)}</strong></Link> <span className="small muted">{[c.class, RELATIONS[c.relation], `depuis le ${formatDate(c.at)}`].filter(Boolean).join(' · ')}</span></span>
              <Badge tone={LINK_STATUS[c.status].tone}>{LINK_STATUS[c.status].label}</Badge></li>
          ))}</ul>
        ) : <Empty icon="group" title="Aucun enfant relié">Créez un code depuis la fiche de l’élève, onglet « Responsable légal ».</Empty>}
      </Card>
    );
  }
  return (
    <Card title="Informations">
      <Info rows={[
        ...(inst ? [
          ['Profil', INSTRUCTOR_TYPES[inst.instructor_type]], ['Spécialité', inst.specialty], ['Niveau d’études', inst.education_level],
          ['Expérience', inst.experience], ['Présentation', inst.bio], ['Téléphone', inst.phone], ['WhatsApp', inst.whatsapp],
          ...(inst.application_status === 'rejected' ? [['Motif du refus', inst.rejection_reason] as [string, ReactNode]] : []),
        ] as [string, ReactNode][] : []),
        ...data.staff.map((s) => [s.school, `${STAFF_TITLES[s.title] ?? 'Responsable'}${s.scope === 'classes' ? ' (certaines classes)' : ''}`] as [string, ReactNode]),
        ['Compte créé le', formatDate(p.created_at)],
      ]} />
    </Card>
  );
}

function Grades({ rows }: { rows: NonNullable<PersonSheet['grades']> }) {
  if (!rows.length) return <Empty icon="insights" title="Aucune note pour l’instant" />;
  return (
    <ul className="list">{rows.map((g) => (
      <li key={g.id} className="list-row"><span><strong>{g.title}</strong> <span className="small muted">{g.course} · {formatDate(g.at)}</span></span>
        <strong>{num(g.score)}/{num(g.max_score)}</strong></li>
    ))}</ul>
  );
}

function Progression({ data }: { data: PersonSheet }) {
  return (
    <>
      <Card title="Par matière"><SubjectProgress studentId={data.profile.id} /></Card>
      <Card title="Cours suivis">
        {data.courses?.length ? (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Cours</th><th>Leçons terminées</th><th>Devoirs rendus</th><th>Moyenne</th></tr></thead>
            <tbody>{data.courses.map((c) => (
              <tr key={c.id}><td><Link to={`/cours/${c.id}`}><strong>{c.title}</strong></Link><div className="small muted">{c.subject}</div></td>
                <td>{c.lessons_done}/{c.lessons_total}<Progress value={c.lessons_done ?? 0} max={c.lessons_total ?? 0} /></td>
                <td>{c.submissions}/{c.assignments_total}</td><td>{note20(c.average)}</td></tr>
            ))}</tbody>
          </table></div>
        ) : <Empty icon="menu_book" title="Aucun cours suivi" />}
      </Card>
      <Card title="Notes des devoirs"><Grades rows={data.grades ?? []} /></Card>
      <Card title="Quiz">
        {data.quizzes?.length ? (
          <ul className="list">{data.quizzes.map((q) => (
            <li key={q.id} className="list-row"><span><strong>{q.title}</strong> <span className="small muted">{q.course} · {q.attempts} essai(s)</span></span><strong>{note20(q.best)}</strong></li>
          ))}</ul>
        ) : <Empty icon="quiz" title="Aucun quiz fait" />}
      </Card>
    </>
  );
}

/** Activité d'un enseignant : depuis le début, puis sur une période au choix. */
function TeacherActivity({ data }: { data: PersonSheet }) {
  const today = new Date().toISOString().slice(0, 10);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const period = readPeriod(new URLSearchParams(chosen), today);
  const a = data.activity!;
  return (
    <>
      <h2 className="section-title">Sur une période</h2>
      <PeriodFilter key={`${period.from}${period.to}`} period={period} today={today} onChange={setChosen} />
      <TeachingActivity period={period} instructorId={data.profile.id} />
      <h2 className="section-title">Depuis le début</h2>
      <div className="stats">
        <StatCard icon="menu_book" label="Cours publiés" value={data.courses?.filter((c) => c.status === 'published').length ?? 0} />
        <StatCard icon="event_available" label="Séances tenues" value={a.sessions_done} tone="blue" />
        <StatCard icon="task_alt" label="Copies corrigées" value={a.corrected} tone="gold" hint={`${a.to_correct} à corriger`} />
        <StatCard icon="schedule" label="Délai moyen de correction" tone="clay" value={a.correction_days == null ? '—' : `${num(a.correction_days)} j`} />
      </div>
      <p className="small muted">Séances passées et non annulées. Ces chiffres servent à accompagner l’enseignant, pas à le classer.</p>
    </>
  );
}

function Attendance({ data }: { data: PersonSheet }) {
  const a = data.attendance;
  const total = a ? a.present + a.absent + a.retard + a.excuse : 0;
  if (!a || !total) return <Card title="Assiduité"><Empty icon="how_to_reg" title="Aucun appel enregistré" /></Card>;
  return (
    <>
      <div className="stats">
        <StatCard icon="how_to_reg" label="Présences" value={a.present} hint={`sur ${total} appels`} />
        <StatCard icon="event_busy" label="Absences" value={a.absent} tone="clay" />
        <StatCard icon="schedule" label="Retards" value={a.retard} tone="gold" />
        <StatCard icon="event_note" label="Absences excusées" value={a.excuse} tone="blue" />
      </div>
      <Card title="Détail">
        {data.absences?.length ? (
          <ul className="list">{data.absences.map((x) => (
            <li key={x.id} className="list-row"><span>{formatDate(x.day)}{x.course || x.label ? ` · ${x.course ?? x.label}` : ''}{x.note && <span className="small muted"> · {x.note}</span>}</span>
              <Badge tone={STATUS[x.status].tone}>{STATUS[x.status].label}</Badge></li>
          ))}</ul>
        ) : <Empty icon="how_to_reg" title="Aucune absence ni retard" />}
      </Card>
    </>
  );
}
