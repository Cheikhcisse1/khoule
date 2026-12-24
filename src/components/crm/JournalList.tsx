import { useState } from 'react';
import { Link } from 'react-router';
import { JOURNAL_PAGE, describeEntry, fetchJournal, type JournalFilters } from '../../lib/crm';
import { useLoad } from '../../lib/hooks';
import { formatDateTime } from '../../lib/format';
import { Button, Empty, ErrorBox, Spinner, useAction } from '../ui';

/** Lignes du journal, 50 par 50. `linkPeople` : l'administration peut ouvrir la fiche des personnes citées. */
export function JournalList({ filters, linkPeople, hidePerson }: { filters: JournalFilters; linkPeople?: boolean; hidePerson?: boolean }) {
  const [end, setEnd] = useState(false);
  const { data, error, loading, reload, setData } = useLoad(() => { setEnd(false); return fetchJournal(filters); }, [JSON.stringify(filters)]);
  const { busy, run } = useAction();

  if (loading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;
  if (!data.length) return <Empty icon="history_edu" title="Aucune opération">Rien n’a été enregistré pour ces critères.</Empty>;

  const more = () => run(async () => {
    const next = await fetchJournal(filters, data[data.length - 1].id);
    setData([...data, ...next]);
    setEnd(next.length < JOURNAL_PAGE);
  });
  const name = (id: string | null, n: string | null, none: string) => {
    if (!id) return none;
    if (!n) return 'Compte supprimé';
    return linkPeople ? <Link to={`/admin/personnes/${id}`}>{n}</Link> : n;
  };

  return (
    <>
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Date</th><th>Opération</th>{!hidePerson && <th>Personne concernée</th>}<th>Par</th></tr></thead>
          <tbody>
            {data.map((e) => (
              <tr key={e.id}>
                <td className="small">{formatDateTime(e.at)}</td>
                <td>{describeEntry(e)}{e.school && !filters.school_id && <span className="small muted"> · {e.school}</span>}</td>
                {!hidePerson && <td>{name(e.person_id, e.person, '—')}</td>}
                <td>{name(e.actor_id, e.actor, 'Système')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!end && data.length >= JOURNAL_PAGE && (
        <div className="row crm-more"><Button variant="secondary" loading={busy} onClick={() => void more()}>Afficher plus</Button></div>
      )}
    </>
  );
}
