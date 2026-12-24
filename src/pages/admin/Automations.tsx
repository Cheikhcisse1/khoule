import { useState } from 'react';
import { Navigate } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { RULES, RULE_KEYS, fetchAutomations, peopleText, previewRule, runRule, saveRule, type AutomationRule } from '../../lib/automations';
import { useIsLead } from '../../lib/crm';
import { formatDateTime } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { Badge, Button, Card, ConfirmButton, Empty, ErrorBox, PageHeader, Spinner, useAction } from '../../components/ui';

/** Rappels envoyés par la plateforme. L'administration les règle ; le responsable pédagogique les consulte. */
export function Automations() {
  const { profile } = useAuth();
  const admin = profile?.role === 'admin';
  const lead = useIsLead(admin ? undefined : profile?.id);
  if (!admin && lead === null) return <Spinner />;
  if (!admin && !lead) return <Navigate to="/" replace />;
  return <Rules />;
}

function Rules() {
  const { data, error, loading, reload } = useLoad(fetchAutomations, []);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (loading && !data) return <Spinner />;
  if (!data) return null;
  return (
    <>
      <PageHeader title="Automatisations" subtitle="Des rappels dans les notifications du site. Aucun e-mail, aucune décision automatique sur un élève." />
      {!data.can_edit && <div className="alert alert-info"><span>Vous consultez les réglages. Seule l’administration peut les changer.</span></div>}
      <div className="stack">
        {RULE_KEYS.map((k) => data.rules.find((r) => r.key === k)).filter((r) => r !== undefined)
          .map((r) => <RuleCard key={`${r.key}${r.updated_at}`} rule={r} canEdit={data.can_edit} reload={reload} />)}
      </div>
      <Card title="Dernières exécutions">
        {data.runs.length ? (
          <div className="table-wrap"><table className="table table-stack">
            <thead><tr><th>Règle</th><th>Date</th><th>Personnes prévenues</th></tr></thead>
            <tbody>{data.runs.map((r) => (
              <tr key={r.id}><td><strong>{RULES[r.rule_key]?.title ?? r.rule_key}</strong></td><td data-label="Date">{formatDateTime(r.started_at)}</td>
                <td data-label="Personnes prévenues">{r.error ? <><Badge tone="danger">Échec</Badge> <span className="small muted">{r.error}</span></> : r.notified}</td></tr>
            ))}</tbody>
          </table></div>
        ) : <Empty icon="schedule" title="Aucune exécution">Les règles activées passent chaque matin à 7 h.</Empty>}
        <p className="small muted" style={{ marginBottom: 0 }}>Une règle en échec est reprise le lendemain. L’historique est gardé 90 jours.</p>
      </Card>
    </>
  );
}

function RuleCard({ rule, canEdit, reload }: { rule: AutomationRule; canEdit: boolean; reload: () => Promise<void> }) {
  const def = RULES[rule.key];
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(def.fields.map((f) => [f.name, String(rule.params[f.name] ?? f.min)])));
  const [count, setCount] = useState<number | null>(null);
  const { busy, run } = useAction();
  const params = Object.fromEntries(def.fields.map((f) => [f.name, Number(values[f.name])]));
  const changed = def.fields.some((f) => params[f.name] !== rule.params[f.name]);
  const wrong = def.fields.find((f) => !Number.isInteger(params[f.name]) || params[f.name] < f.min || params[f.name] > f.max);
  const save = (enabled: boolean, said: string) => void run(async () => { await saveRule(rule.key, enabled, params); await reload(); }, said);

  return (
    <Card title={def.title} actions={<Badge tone={rule.enabled ? 'success' : 'neutral'}>{rule.enabled ? 'Activée' : 'Éteinte'}</Badge>}>
      <p style={{ marginTop: 0 }}>{def.text}</p>
      {def.fields.length > 0 && (
        <div className="rule-fields">
          {def.fields.map((f) => (
            <label key={f.name}><span>{f.label}</span>
              <span className="row"><input type="number" min={f.min} max={f.max} step={1} value={values[f.name]} disabled={!canEdit} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} /> {f.unit}</span></label>
          ))}
        </div>
      )}
      {wrong && <p className="small" role="alert">« {wrong.label} » : entre {wrong.min} et {wrong.max}.</p>}
      <div className="row">
        {canEdit && changed && <Button disabled={!!wrong} loading={busy} onClick={() => save(rule.enabled, 'Réglage enregistré.')}>Enregistrer</Button>}
        {canEdit && (rule.enabled
          ? <Button variant="secondary" disabled={!!wrong} onClick={() => save(false, 'Règle éteinte.')}>Éteindre</Button>
          : <Button variant={changed ? 'secondary' : 'primary'} disabled={!!wrong} onClick={() => save(true, 'Règle activée : elle passe chaque matin à 7 h.')}>Activer</Button>)}
        <Button variant="ghost" loading={busy} disabled={changed} onClick={() => void run(async () => setCount(await previewRule(rule.key)))}>Qui serait prévenu ?</Button>
        {canEdit && rule.enabled && !changed && (
          <ConfirmButton variant="ghost" message={`Envoyer maintenant les notifications de « ${def.title} » ?`}
            onConfirm={() => void run(async () => { const n = await runRule(rule.key); setCount(null); await reload(); return n; }, 'Notifications envoyées.')}>Lancer maintenant</ConfirmButton>
        )}
      </div>
      {count !== null && <p className="small" role="status" style={{ marginBottom: 0 }}>{peopleText(count, 'prévenir')} Rien n’a été envoyé.</p>}
      {rule.updated_by && rule.updated_at && <p className="small muted" style={{ marginBottom: 0 }}>Réglée par {rule.updated_by}, {formatDateTime(rule.updated_at)}</p>}
    </Card>
  );
}
