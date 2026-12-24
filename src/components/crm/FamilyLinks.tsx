import { useState } from 'react';
import { Link } from 'react-router';
import { useLoad } from '../../lib/hooks';
import { formatDate, fullName } from '../../lib/format';
import { LINK_STATUS, RELATIONS, answerParent, cancelInvites, fetchFamily, inviteParent, revokeLink, type Relation } from '../../lib/family';
import { Icon } from '../Icon';
import { Badge, Button, ConfirmButton, Empty, ErrorBox, Spinner, useAction } from '../ui';

/** Comptes de parents reliés à un élève. `manage` : l'établissement ou l'administration ; sinon, l'élève lui-même. */
export function FamilyLinks({ studentId, manage, linkPeople }: { studentId: string; manage?: boolean; linkPeople?: boolean }) {
  const { data, error, loading, reload } = useLoad(() => fetchFamily(studentId), [studentId]);
  const [relation, setRelation] = useState<Relation | ''>('');
  const [code, setCode] = useState<{ code: string; expires_at: string } | null>(null);
  const { busy, run } = useAction();
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (loading && !data) return <Spinner />;
  if (!data) return null;
  const canRevoke = manage || data.own_consent;
  const signUp = `${window.location.host}/inscription?profil=parent`;

  return (
    <>
      {data.links.length ? (
        <ul className="list">{data.links.map((l) => (
          <li key={l.parent_id} className="list-row">
            <div>
              <strong>{linkPeople ? <Link to={`/admin/personnes/${l.parent_id}`}>{fullName(l)}</Link> : fullName(l)}</strong> <span className="muted">· {RELATIONS[l.relation]}</span>{' '}
              <Badge tone={LINK_STATUS[l.status].tone}>{manage ? LINK_STATUS[l.status].label : l.status === 'active' ? 'Vous suit' : 'Attend votre accord'}</Badge>
              <div className="small muted">Depuis le {formatDate(l.at)}{manage && (l.consent_at ? ` · accord donné le ${formatDate(l.consent_at)}` : ' · accord pas encore donné dans son espace')}</div>
            </div>
            <div className="row">
              {!manage && l.status === 'awaiting_student' && (
                <>
                  <Button loading={busy} onClick={() => void run(async () => { await answerParent(l.parent_id, true); await reload(); }, 'Demande acceptée.')}>Accepter</Button>
                  <Button variant="ghost" onClick={() => void run(async () => { await answerParent(l.parent_id, false); await reload(); }, 'Demande refusée.')}>Refuser</Button>
                </>
              )}
              {canRevoke && (manage || l.status === 'active') && (
                <ConfirmButton variant="ghost" message={`Retirer l’accès de ${fullName(l)} ? Cette personne ne verra plus rien de la scolarité.`}
                  onConfirm={() => void run(async () => { await revokeLink(l.parent_id, studentId); await reload(); }, 'Accès retiré.')}>Retirer l’accès</ConfirmButton>
              )}
            </div>
          </li>
        ))}</ul>
      ) : <Empty icon="group" title="Aucun parent relié">{manage ? 'Créez un code et remettez-le au parent.' : 'Votre établissement ou l’administration peut inviter vos parents.'}</Empty>}

      {manage ? (
        <>
          {code && (
            <div className="invite-code" role="status">
              <span className="small">Code à remettre au parent, affiché une seule fois :</span>
              <strong>{code.code}</strong>
              <span className="small">Il crée un compte « Parent » sur {signUp}, puis saisit ce code. Valable jusqu’au {formatDate(code.expires_at)}, pour une seule personne.</span>
              <Button onClick={() => void run(async () => { await navigator.clipboard.writeText(code.code); }, 'Code copié.')}>Copier le code</Button>
            </div>
          )}
          <form className="inline-form" onSubmit={(e) => {
            e.preventDefault();
            if (relation) void run(async () => { setCode(await inviteParent(studentId, relation)); setRelation(''); await reload(); });
          }}>
            <select value={relation} onChange={(e) => setRelation(e.target.value as Relation | '')} required aria-label="Lien avec l’élève">
              <option value="">Lien avec l’élève…</option>
              {Object.entries(RELATIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <Button type="submit" loading={busy}><Icon name="person_add" /> Créer un code parent</Button>
          </form>
          {data.invites.length > 0 && (
            <p className="small muted">
              {data.invites.length === 1 ? 'Un code attend' : `${data.invites.length} codes attendent`} d’être utilisé{data.invites.length > 1 ? 's' : ''} ({data.invites.map((i) => RELATIONS[i.relation]).join(', ')}).{' '}
              <button type="button" className="link" onClick={() => void run(async () => { await cancelInvites(studentId); setCode(null); await reload(); }, 'Codes annulés.')}>Annuler</button>
            </p>
          )}
          <p className="small muted" style={{ marginBottom: 0 }}>Vérifiez l’identité du parent avant de lui remettre le code. Il verra les notes, les devoirs, les présences et les observations partagées, jamais les messages ni l’assistant.</p>
        </>
      ) : (
        <p className="small muted" style={{ marginBottom: 0 }}>Un parent relié voit vos notes, vos devoirs, vos présences et les observations que l’établissement partage. Il ne voit ni vos messages, ni vos questions, ni vos échanges avec l’assistant.
          {!data.own_consent && data.links.length > 0 && ' Pour modifier ces liens, adressez-vous à votre établissement ou à l’administration.'}</p>
      )}
    </>
  );
}
