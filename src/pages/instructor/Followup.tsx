import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { useIsLead } from '../../lib/crm';
import { readPeriod } from '../../lib/dashboard';
import { NO_FILTER } from '../../lib/progress';
import { Icon } from '../../components/Icon';
import { Button, PageHeader } from '../../components/ui';
import { PeriodFilter } from '../../components/crm/PeriodFilter';
import { SubjectProgressModal } from '../../components/crm/SubjectProgress';
import { SupportList } from '../../components/crm/SupportList';
import { TeachingActivity } from '../../components/crm/TeachingActivity';

/** Suivi d'un enseignant : ses élèves, dans ses cours, et sa propre activité. */
export function Followup() {
  const { profile } = useAuth();
  const lead = useIsLead(profile?.id);
  const [params, setParams] = useSearchParams();
  const today = new Date().toISOString().slice(0, 10);
  const period = readPeriod(params, today);
  const [f, setF] = useState(NO_FILTER);
  const [open, setOpen] = useState<{ id: string; name: string } | null>(null);
  return (
    <>
      <PageHeader title="Suivi des élèves" subtitle="Les résultats de vos élèves dans vos cours, et votre activité."
        actions={lead && <Link to="/admin/suivi" className="btn btn-secondary"><Icon name="insights" /> Résultats de la plateforme</Link>} />
      <SupportList scope="teaching" value={f} onChange={setF} action={(r) => (
        <>
          <Button variant="secondary" onClick={() => setOpen({ id: r.student_id, name: `${r.first_name} ${r.last_name}` })}>Résultats</Button>
          <Link className="btn btn-ghost" to={`/messages?avec=${r.student_id}`} aria-label={`Écrire à ${r.first_name} ${r.last_name}`} title="Écrire un message"><Icon name="chat" /></Link>
        </>
      )} />
      <h2 className="section-title" style={{ marginTop: '1.5rem' }}>Mon activité</h2>
      <PeriodFilter key={`${period.from}${period.to}`} period={period} today={today} onChange={(next) => setParams(next, { replace: true })} />
      <TeachingActivity period={period} />
      <p className="small muted">Ces chiffres sont pour vous et pour l’administration, qui peut vous accompagner. Ils ne servent pas à comparer les intervenants.</p>
      {open && <SubjectProgressModal student={open} teaching onClose={() => setOpen(null)} />}
    </>
  );
}
