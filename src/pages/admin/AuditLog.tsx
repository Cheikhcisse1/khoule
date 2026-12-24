import { useState } from 'react';
import { useAuth } from '../../auth/AuthProvider';
import { JOURNAL_GROUPS, usePlatformRights } from '../../lib/crm';
import { JournalList } from '../../components/crm/JournalList';
import { Card, PageHeader } from '../../components/ui';

/** Journal des opérations sensibles. Personne ne peut le modifier depuis l'application. */
export function AuditLog() {
  const { profile } = useAuth();
  const { isSuper } = usePlatformRights(profile?.id);
  const [f, setF] = useState({ group: '', from: '', to: '' });
  return (
    <>
      <PageHeader title="Journal" subtitle={isSuper ? 'Opérations sensibles de toute la plateforme, conservées 24 mois.'
        : 'Vos propres opérations sensibles, conservées 24 mois. Le journal complet est réservé au super administrateur.'} />
      <div className="toolbar">
        <select value={f.group} onChange={(e) => setF({ ...f, group: e.target.value })} aria-label="Type d’opération">
          <option value="">Toutes les opérations</option>
          {Object.entries(JOURNAL_GROUPS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <label className="row small">Du <input type="date" value={f.from} max={f.to || undefined} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
        <label className="row small">au <input type="date" value={f.to} min={f.from || undefined} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
      </div>
      <Card><JournalList filters={f} linkPeople /></Card>
    </>
  );
}
