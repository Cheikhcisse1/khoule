import { useState } from 'react';
import { PRESETS, type Period } from '../../lib/dashboard';
import { formatDate } from '../../lib/format';
import { Button } from '../ui';

/** Durées toutes prêtes d'abord ; deux dates pour le reste. */
export function PeriodFilter({ period, today, onChange }: { period: Period & { preset: string }; today: string; onChange: (p: Record<string, string>) => void }) {
  const [custom, setCustom] = useState(!period.preset);
  const [f, setF] = useState<Period>({ from: period.from, to: period.to });
  return (
    <form className="toolbar" onSubmit={(e) => { e.preventDefault(); onChange({ du: f.from, au: f.to }); }}>
      <select value={custom ? 'dates' : period.preset} aria-label="Période" onChange={(e) => {
        if (e.target.value === 'dates') return setCustom(true);
        setCustom(false); onChange(e.target.value === '30' ? {} : { periode: e.target.value });
      }}>
        {Object.entries(PRESETS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        <option value="dates">Choisir les dates…</option>
      </select>
      {custom && (
        <>
          <input type="date" value={f.from} max={f.to || today} onChange={(e) => setF({ ...f, from: e.target.value })} aria-label="Du" required />
          <input type="date" value={f.to} min={f.from} max={today} onChange={(e) => setF({ ...f, to: e.target.value })} aria-label="Au" required />
          <Button type="submit" variant="secondary">Afficher</Button>
        </>
      )}
      <span className="small muted crm-period">du {formatDate(period.from)} au {formatDate(period.to)}</span>
    </form>
  );
}
