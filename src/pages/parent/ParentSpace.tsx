import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { useLoad } from '../../lib/hooks';
import { formatDate, formatDateTime, formatTime } from '../../lib/format';
import { RELATIONS, fetchChild, fetchChildren, giveConsent, isCode, redeemCode, redeemMessage, revokeLink, type Child, type ChildOverview } from '../../lib/family';
import { note } from '../../lib/progress';
import { SubjectTable } from '../../components/crm/SubjectProgress';
import { Badge, Button, Card, ConfirmButton, Empty, ErrorBox, Field, PageHeader, Spinner, StatCard, Tabs, useAction, type TabItem } from '../../components/ui';
import { FOLLOW_KINDS } from '../school/FollowupModal';
import { STATUS } from '../school/shared';

type Tab = 'apercu' | 'notes' | 'assiduite' | 'observations' | 'accord';

/** Espace d'un parent : uniquement les enfants auxquels il est relié. */
export function ParentSpace() {
  const { profile } = useAuth();
  const [params, setParams] = useSearchParams();
  const { data, error, loading, reload } = useLoad(fetchChildren, []);
  const [adding, setAdding] = useState(false);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (loading && !data) return <Spinner />;
  if (!data) return null;
  const child = data.find((c) => c.id === params.get('enfant')) ?? data[0];

  return (
    <>
      <PageHeader title={`Bonjour ${profile?.first_name ?? ''}`} pageTitle="Espace parent"
        subtitle={data.length ? 'Les résultats, les devoirs et les présences de votre enfant.' : 'Reliez votre compte à celui de votre enfant pour suivre sa scolarité.'}
        actions={data.length > 0 && !adding ? <Button variant="secondary" onClick={() => setAdding(true)}>Ajouter un enfant</Button> : undefined} />
      {(adding || !data.length) && <CodeCard onDone={async () => { setAdding(false); await reload(); }} onCancel={data.length ? () => setAdding(false) : undefined} />}
      {data.length > 1 && (
        <Tabs value={child.id} onChange={(id) => setParams({ enfant: id }, { replace: true })}
          tabs={data.map((c) => ({ id: c.id, icon: 'school', label: c.first_name }))} />
      )}
      {child && <ChildView key={child.id} child={child} meId={profile!.id} reload={reload} />}
    </>
  );
}

function CodeCard({ onDone, onCancel }: { onDone: () => Promise<void>; onCancel?: () => void }) {
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const { busy, run } = useAction();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setMessage('');
    if (!isCode(code)) return setMessage('Un code compte 10 lettres et chiffres, par exemple ABCDE-FGHJK.');
    void run(async () => {
      const r = await redeemCode(code);
      if (!r.ok) return setMessage(redeemMessage(r));
      await onDone();
    });
  };
  return (
    <Card title="Relier un enfant">
      <p style={{ marginTop: 0 }}>L’établissement de votre enfant, ou l’administration de Khoulé Éducation, vous remet un code après avoir vérifié qui vous êtes.</p>
      <form className="form" onSubmit={submit}>
        {message && <div className="alert alert-error" role="alert">{message}</div>}
        <Field label="Code reçu" hint="Il sert une seule fois et dure 7 jours">
          <input value={code} onChange={(e) => setCode(e.target.value)} required autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={20} placeholder="ABCDE-FGHJK" className="code-input" />
        </Field>
        <div className="row"><Button type="submit" loading={busy}>Relier</Button>{onCancel && <Button type="button" variant="ghost" onClick={onCancel}>Annuler</Button>}</div>
      </form>
    </Card>
  );
}

function ChildView({ child, meId, reload }: { child: Child; meId: string; reload: () => Promise<void> }) {
  const { run } = useAction();
  const unlink = (
    <ConfirmButton variant="ghost" message={`Ne plus suivre ${child.first_name} ? Il faudra un nouveau code pour revenir.`}
      onConfirm={() => void run(async () => { await revokeLink(meId, child.id); await reload(); }, 'Vous ne suivez plus cet enfant.')}>
      {child.status === 'active' ? 'Ne plus suivre' : 'Annuler la demande'}</ConfirmButton>
  );
  if (child.status !== 'active') {
    return (
      <Card title={child.first_name}>
        <Empty icon="hourglass_top" title={`${child.first_name} doit accepter votre demande`}>
          Majeur ou étudiant du supérieur, c’est à lui ou à elle de décider. La demande l’attend dans la page « Mon profil ».
        </Empty>
        <div className="row" style={{ justifyContent: 'center' }}>{unlink}</div>
      </Card>
    );
  }
  return <ActiveChild child={child} reload={reload} unlink={unlink} />;
}

function ActiveChild({ child, reload, unlink }: { child: Child; reload: () => Promise<void>; unlink: React.ReactNode }) {
  const [tab, setTab] = useState<Tab>('apercu');
  const { data, error, loading, reload: again } = useLoad(() => fetchChild(child.id), [child.id]);
  if (error) return <ErrorBox error={error} onRetry={again} />;
  if (loading && !data) return <Spinner />;
  if (!data) return null;
  const tabs: TabItem<Tab>[] = [
    { id: 'apercu', label: 'Aperçu' }, { id: 'notes', label: 'Notes' }, { id: 'assiduite', label: 'Présences' },
    { id: 'observations', label: 'Observations', count: data.followups.length }, { id: 'accord', label: 'Mon accord' },
  ];
  return (
    <>
      <Card>
        <div className="list-row">
          <div><h2 className="qa-title">{child.first_name} {child.last_name}</h2>
            <span className="muted small">{[child.class, child.school, `vous êtes : ${RELATIONS[child.relation].toLowerCase()}`].filter(Boolean).join(' · ')}</span></div>
        </div>
      </Card>
      {!child.consent_at && (
        <div className="alert alert-info"><span>Votre accord pour l’utilisation de la plateforme n’est pas encore enregistré.</span>
          <Button onClick={() => setTab('accord')}>Le donner</Button></div>
      )}
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      <div className="tab-panel">
        {tab === 'apercu' && <Overview data={data} />}
        {tab === 'notes' && <Notes data={data} />}
        {tab === 'assiduite' && <Attendance data={data} />}
        {tab === 'observations' && (
          <Card title="Observations partagées par l’établissement">
            {data.followups.length ? <ul className="list">{data.followups.map((f) => (
              <li key={f.id}><div className="row"><Badge tone={FOLLOW_KINDS[f.kind]?.tone}>{FOLLOW_KINDS[f.kind]?.label ?? f.kind}</Badge><span className="small muted">{formatDate(f.at)} · {f.school}</span></div>
                <p style={{ margin: '.3rem 0 0', whiteSpace: 'pre-wrap' }}>{f.body}</p></li>
            ))}</ul> : <Empty icon="edit_note" title="Aucune observation partagée">L’établissement choisit celles qu’il partage avec vous.</Empty>}
          </Card>
        )}
        {tab === 'accord' && <Consent child={child} reload={reload} unlink={unlink} />}
      </div>
    </>
  );
}

function Overview({ data }: { data: ChildOverview }) {
  const late = data.homework.filter((h) => h.late).length;
  return (
    <>
      <div className="stats">
        <StatCard icon="assignment" label="Devoirs à rendre" value={data.homework.length - late} hint={late ? `${late} en retard` : undefined} />
        <StatCard icon="event_busy" label="Absences" value={data.attendance.absent} tone="clay" hint={data.attendance.excuse ? `${data.attendance.excuse} excusée(s) en plus` : undefined} />
        <StatCard icon="schedule" label="Retards" value={data.attendance.retard} tone="gold" />
      </div>
      <div className="grid-dash">
        <Card title="Devoirs pas encore rendus">
          {data.homework.length ? <ul className="list">{data.homework.map((h) => (
            <li key={h.id} className="list-row"><span><strong>{h.title}</strong> <span className="small muted">{h.course}</span></span>
              {h.late ? <Badge tone="danger">En retard</Badge> : <span className="small">{h.due_at ? `pour le ${formatDateTime(h.due_at)}` : 'sans date limite'}</span>}</li>
          ))}</ul> : <Empty icon="task_alt" title="Tout est rendu" />}
        </Card>
        <Card title="Prochaines séances">
          {data.sessions.length ? <ul className="list">{data.sessions.map((s) => (
            <li key={s.id} className="list-row"><span><strong>{s.course}</strong> <span className="small muted">{s.title}</span></span><span className="small">{formatDateTime(s.starts_at)} – {formatTime(s.ends_at)}</span></li>
          ))}</ul> : <Empty icon="calendar_month" title="Aucune séance prévue" />}
        </Card>
      </div>
      <Card title="Dernières notes"><Grades rows={data.grades.slice(0, 5)} /></Card>
    </>
  );
}

function Grades({ rows }: { rows: ChildOverview['grades'] }) {
  if (!rows.length) return <Empty icon="insights" title="Aucune note pour l’instant" />;
  return <ul className="list">{rows.map((g) => (
    <li key={g.id} className="list-row"><span><strong>{g.title}</strong> <span className="small muted">{g.course} · {formatDate(g.at)}</span></span><strong>{note(g.score)}/{note(g.max_score)}</strong></li>
  ))}</ul>;
}

function Notes({ data }: { data: ChildOverview }) {
  return (
    <>
      <Card title="Par matière">{data.subjects.length ? <SubjectTable rows={data.subjects} own /> : <Empty icon="menu_book" title="Aucun cours en cours" />}</Card>
      <Card title="Notes des devoirs"><Grades rows={data.grades} /></Card>
    </>
  );
}

function Attendance({ data }: { data: ChildOverview }) {
  const a = data.attendance;
  const total = a.present + a.absent + a.retard + a.excuse;
  if (!total) return <Card title="Présences"><Empty icon="how_to_reg" title="Aucun appel enregistré" /></Card>;
  return (
    <>
      <div className="stats">
        <StatCard icon="how_to_reg" label="Présences" value={a.present} hint={`sur ${total} appels`} />
        <StatCard icon="event_busy" label="Absences" value={a.absent} tone="clay" />
        <StatCard icon="schedule" label="Retards" value={a.retard} tone="gold" />
        <StatCard icon="event_note" label="Absences excusées" value={a.excuse} tone="blue" />
      </div>
      <Card title="Détail">
        {data.absences.length ? <ul className="list">{data.absences.map((x) => (
          <li key={x.id} className="list-row"><span>{formatDate(x.day)}{x.course || x.label ? ` · ${x.course ?? x.label}` : ''}</span><Badge tone={STATUS[x.status].tone}>{STATUS[x.status].label}</Badge></li>
        ))}</ul> : <Empty icon="how_to_reg" title="Aucune absence ni retard" />}
        <p className="small muted" style={{ marginBottom: 0 }}>Pour excuser une absence, contactez l’établissement.</p>
      </Card>
    </>
  );
}

function Consent({ child, reload, unlink }: { child: Child; reload: () => Promise<void>; unlink: React.ReactNode }) {
  const [read, setRead] = useState(false);
  const { busy, run } = useAction();
  return (
    <Card title="Mon accord">
      <p style={{ marginTop: 0 }}>J’autorise {child.first_name} à utiliser Khoulé Éducation, et j’accepte que ses données servent uniquement à son accompagnement scolaire, comme expliqué dans la page{' '}
        <Link to="/confidentialite" target="_blank">Confidentialité et protection des mineurs</Link>.</p>
      {child.consent_at ? (
        <>
          <p><Badge tone="success">Accord donné</Badge> <span className="small muted">le {formatDate(child.consent_at)}</span></p>
          <p className="small muted">Si vous le retirez, l’établissement et l’administration sont prévenus et vous contactent. Le compte de {child.first_name} n’est pas fermé automatiquement.</p>
          <div className="row">
            <ConfirmButton variant="secondary" message={`Retirer votre accord pour ${child.first_name} ? L’établissement et l’administration seront prévenus.`}
              onConfirm={() => void run(async () => { await giveConsent(child.id, false); await reload(); }, 'Accord retiré. L’établissement et l’administration sont prévenus.')}>Retirer mon accord</ConfirmButton>
            {unlink}
          </div>
        </>
      ) : (
        <>
          <label className="check"><input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} /><span>J’ai lu cette page et je suis responsable légal de {child.first_name}.</span></label>
          <div className="row" style={{ marginTop: '.75rem' }}>
            <Button disabled={!read} loading={busy} onClick={() => void run(async () => { await giveConsent(child.id, true); await reload(); }, 'Accord enregistré.')}>Donner mon accord</Button>
            {unlink}
          </div>
        </>
      )}
    </Card>
  );
}
