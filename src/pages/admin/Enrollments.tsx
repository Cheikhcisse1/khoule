import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { must, supabase } from '../../lib/supabase';
import { useLoad, useRefData } from '../../lib/hooks';
import { INSTRUCTOR_TYPES, formatDate, fullName } from '../../lib/format';
import {
  ENROLLMENT_KINDS, ENROLLMENT_STATES, describeReview, fetchEnrollments, missingText, readEnrollmentFilters, writeEnrollmentFilters,
  type EnrollmentFilters, type EnrollmentRow, type EnrollmentState,
} from '../../lib/enrollments';
import { useAccountActions } from '../../components/crm/accountActions';
import { ReasonModal, type MotivatedDecision } from '../../components/crm/ReasonModal';
import { ReviewHistory } from '../../components/crm/ReviewHistory';
import { Icon } from '../../components/Icon';
import { Badge, Button, Card, ConfirmButton, Empty, ErrorBox, PageHeader, Spinner, Tabs } from '../../components/ui';

const EMPTY: Record<EnrollmentState, string> = {
  pending: 'Aucune inscription à traiter', to_check: 'Aucune précision attendue', rejected: 'Aucune inscription refusée',
  suspended: 'Aucun compte suspendu', active: 'Aucune inscription validée',
};

/** File des inscriptions : élèves, étudiants et intervenants, avec le motif et l'historique de chaque décision. */
export function Enrollments() {
  const { data: ref } = useRefData();
  const [params, setParams] = useSearchParams();
  const f = readEnrollmentFilters(params);
  const [q, setQ] = useState(f.q);
  const [asking, setAsking] = useState<{ row: EnrollmentRow; decision: MotivatedDecision } | null>(null);
  const { data: schools } = useLoad(async () => must(await supabase.from('schools').select('id, name').order('name')) as { id: string; name: string }[], []);
  const { data, error, loading, reload } = useLoad(() => fetchEnrollments(f), [JSON.stringify(f)]);
  const { busy, decide } = useAccountActions(reload);

  const set = (patch: Partial<EnrollmentFilters>, replace = true) => setParams(writeEnrollmentFilters({ ...f, page: 1, ...patch }), { replace });
  useEffect(() => {
    if (q.trim() === f.q) return;
    const t = setTimeout(() => set({ q }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  useEffect(() => { setQ((old) => (old.trim() === f.q ? old : f.q)); }, [f.q]);

  if (error) return <><PageHeader title="Inscriptions" /><ErrorBox error={error} onRetry={reload} /></>;
  if (!data || !ref) return <Spinner />;
  const pages = Math.max(1, Math.ceil(data.total / data.size));
  const filtered = Boolean(f.kind || f.class_id || f.school_id || f.incomplete || f.q);
  const learners = f.kind !== 'intervenants';

  return (
    <>
      <PageHeader title="Inscriptions" subtitle="Chaque décision est gardée dans l’historique du compte, et la personne est prévenue." />
      <Tabs value={f.state} onChange={(state) => set({ state }, false)}
        tabs={(Object.keys(ENROLLMENT_STATES) as EnrollmentState[]).map((id) => ({ id, label: ENROLLMENT_STATES[id], count: data.counts[id] ?? 0 }))} />
      <div className="toolbar">
        <input type="search" placeholder="Rechercher un nom…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" />
        <select value={f.kind} aria-label="Filtrer par profil"
          onChange={(e) => set({ kind: e.target.value as EnrollmentFilters['kind'], class_id: '', ...(e.target.value === 'intervenants' ? { school_id: '', incomplete: false } : {}) })}>
          <option value="">Tous les profils</option>
          {Object.entries(ENROLLMENT_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        {learners && (
          <select value={f.class_id} onChange={(e) => set({ class_id: e.target.value })} aria-label="Filtrer par classe">
            <option value="">Toutes les classes</option>
            {ref.classes.filter((c) => !f.kind || (c.cycle === 'superieur') === (f.kind === 'etudiants')).map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}
          </select>
        )}
        {learners && !!schools?.length && (
          <select value={f.school_id} onChange={(e) => set({ school_id: e.target.value })} aria-label="Filtrer par établissement">
            <option value="">Tous les établissements</option>
            {schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
        {learners && (
          <label className="check row"><input type="checkbox" checked={f.incomplete} onChange={(e) => set({ incomplete: e.target.checked })} /> <span>Dossiers incomplets</span></label>
        )}
      </div>

      <div className={`stack ${loading ? 'crm-loading' : ''}`} aria-busy={loading}>
        {data.rows.length === 0 ? (
          <Card><Empty icon="how_to_reg" title={filtered ? 'Aucune inscription ne correspond à ces critères' : EMPTY[f.state]}>
            {data.total > 0 && <Button variant="secondary" onClick={() => set({ page: 1 })}>Revenir à la première page</Button>}
          </Empty></Card>
        ) : data.rows.map((u) => (
          <EnrollmentCard key={u.id} u={u} state={f.state} busy={busy} className={ref.classes.find((c) => c.id === u.class_id)?.name}
            onDecide={(d) => void decide(u, d)} onAsk={(decision) => setAsking({ row: u, decision })} />
        ))}
        {pages > 1 && (
          <nav className="row crm-more" aria-label="Pages">
            <Button variant="secondary" disabled={f.page <= 1} onClick={() => set({ page: f.page - 1 }, false)}>← Précédente</Button>
            <span className="small muted">Page {f.page} sur {pages} · {data.total} inscriptions</span>
            <Button variant="secondary" disabled={f.page >= pages} onClick={() => set({ page: f.page + 1 }, false)}>Suivante →</Button>
          </nav>
        )}
      </div>

      {asking && (
        <ReasonModal decision={asking.decision} person={asking.row} busy={busy} onClose={() => setAsking(null)}
          initial={asking.decision === 'to_check' && asking.row.missing.length ? `Il manque ${missingText(asking.row.missing)}. Merci de compléter votre dossier.` : ''}
          onConfirm={(r) => void decide(asking.row, asking.decision, r).then((ok) => { if (ok) setAsking(null); })} />
      )}
    </>
  );
}

function EnrollmentCard({ u, state, className, busy, onDecide, onAsk }: {
  u: EnrollmentRow; state: EnrollmentState; className?: string; busy: boolean; onDecide: (d: 'approved' | 'reactivated') => void; onAsk: (d: MotivatedDecision) => void;
}) {
  const [open, setOpen] = useState(false);
  const instructor = u.role === 'instructor';
  const waiting = state === 'pending' || state === 'to_check' || state === 'rejected';
  return (
    <Card>
      <div className="work-head">
        <div>
          <h3><Link to={`/admin/personnes/${u.id}`}>{fullName(u)}</Link></h3>
          <span className="small muted">
            {[instructor ? INSTRUCTOR_TYPES[u.instructor_type ?? 'autre'] : className, u.school, `inscription du ${formatDate(u.created_at)}`].filter(Boolean).join(' · ')}
          </span>
        </div>
        <div className="row">
          {waiting && (u.missing.length
            ? <ConfirmButton variant="primary" disabled={busy} message={`Il manque ${missingText(u.missing)}. Valider ${fullName(u)} quand même ?`} onConfirm={() => onDecide('approved')}>✓ Valider</ConfirmButton>
            : <Button disabled={busy} onClick={() => onDecide('approved')}>✓ Valider</Button>)}
          {waiting && <Button variant="secondary" disabled={busy} onClick={() => onAsk('to_check')}>{state === 'to_check' ? 'Relancer' : 'Demander une précision'}</Button>}
          {waiting && state !== 'rejected' && <Button variant="ghost" disabled={busy} onClick={() => onAsk('rejected')}>Refuser</Button>}
          {state === 'suspended' && <Button variant="secondary" disabled={busy} onClick={() => onDecide('reactivated')}>Réactiver</Button>}
          {state === 'active' && <Button variant="ghost" disabled={busy} onClick={() => onAsk('suspended')}>Suspendre</Button>}
        </div>
      </div>

      {instructor && waiting && (
        <dl className="dl">
          <dt>Niveau d’études</dt><dd>{u.education_level || '—'}</dd>
          <dt>Spécialité</dt><dd>{u.specialty || '—'}</dd>
          <dt>Expérience</dt><dd>{u.experience || '—'}</dd>
        </dl>
      )}
      {(u.missing.length > 0 || (waiting && u.school_status === 'pending')) && (
        <p className="row small" style={{ margin: '.7rem 0 0' }}>
          {u.missing.length > 0 && <Badge tone="warning"><Icon name="warning" /> Il manque {missingText(u.missing)}</Badge>}
          {waiting && u.school_status === 'pending' && <span className="muted">Attend aussi la réponse de son établissement</span>}
        </p>
      )}
      {u.decision && (
        <div className="crm-decision">
          <span className="small muted">{describeReview({ decision: u.decision, scope: u.scope ?? 'platform' })} · {formatDate(u.decided_at!)}{u.decided_by ? ` · ${u.decided_by}` : ''}</span>
          {u.reason && <p>{u.reason}</p>}
          <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Masquer l’historique' : 'Voir tout l’historique'}</button>
        </div>
      )}
      {open && <ReviewHistory userId={u.id} version={u.decided_at ?? ''} />}
    </Card>
  );
}
