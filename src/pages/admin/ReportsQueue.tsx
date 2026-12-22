import { useState } from 'react';
import { Link } from 'react-router';
import { must, supabase } from '../../lib/supabase';
import { useLoad } from '../../lib/hooks';
import { fullName, timeAgo } from '../../lib/format';
import { REPORT_KIND, REPORT_REASONS, type ReportKind } from '../../lib/reports';
import type { PersonName } from '../../lib/types';
import { Badge, Button, Card, ConfirmButton, Empty, ErrorBox, Spinner, useAction } from '../../components/ui';

interface Report {
  id: string; kind: ReportKind; ref_id: string; reason: string; details: string | null; excerpt: string | null;
  status: 'open' | 'resolved' | 'dismissed'; created_at: string; handled_at: string | null;
  course: { id: string; title: string } | null; author: PersonName | null; reporter: PersonName | null;
}

const SELECT = 'id, kind, ref_id, reason, details, excerpt, status, created_at, handled_at, course:courses(id,title), '
  + 'author:profiles!content_reports_author_id_fkey(first_name,last_name,role), reporter:profiles!content_reports_reporter_id_fkey(first_name,last_name,role)';

/** Un message sans cours est un message privé : l'administration le supprime (le masquer n'aurait pas d'effet). */
const isPrivate = (r: Report) => r.kind === 'message' && !r.course;
const canHide = (r: Report) => ['question', 'answer', 'message', 'lesson', 'quiz', 'video'].includes(r.kind) && !isPrivate(r);

export function ReportsQueue() {
  const [handled, setHandled] = useState(false);
  const { busy, run } = useAction();
  const { data, error, loading, reload } = useLoad(async () => {
    const reports = must(await (handled
      ? supabase.from('content_reports').select(SELECT).neq('status', 'open').order('handled_at', { ascending: false })
      : supabase.from('content_reports').select(SELECT).eq('status', 'open').order('created_at')).limit(100)) as unknown as Report[];
    // Une réponse s'ouvre depuis la question à laquelle elle appartient
    const ids = reports.filter((r) => r.kind === 'answer').map((r) => r.ref_id);
    const answers = ids.length ? must(await supabase.from('answers').select('id, question_id').in('id', ids)) as { id: string; question_id: string }[] : [];
    return { reports, questionOf: new Map(answers.map((a) => [a.id, a.question_id])) };
  }, [handled]);

  if (loading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;

  const linkOf = (r: Report): string | null => {
    switch (r.kind) {
      case 'question': return `/questions/${r.ref_id}`;
      case 'answer': return data.questionOf.has(r.ref_id) ? `/questions/${data.questionOf.get(r.ref_id)}` : null;
      case 'quiz': return `/quiz/${r.ref_id}`;
      case 'video': return `/videos/${r.ref_id}`;
      case 'library': return '/documents';
      case 'message': return r.course && `/cours/${r.course.id}?onglet=discussion`;
      default: return r.course && `/cours/${r.course.id}?onglet=${r.kind === 'lesson' ? 'lessons' : 'materials'}`;
    }
  };
  const setStatus = async (r: Report, status: Report['status']) => { must(await supabase.from('content_reports').update({ status }).eq('id', r.id)); };
  const close = (r: Report, status: Report['status'], msg: string) => run(async () => { await setStatus(r, status); await reload(); }, msg);

  const hide = (r: Report) => run(async () => {
    if (r.kind === 'quiz') must(await supabase.rpc('publish_quiz', { p_quiz: r.ref_id, p_published: false }));
    else if (r.kind === 'video') must(await supabase.from('videos').update({ status: 'archived' }).eq('id', r.ref_id));
    else if (r.kind === 'lesson') must(await supabase.from('lessons').update({ published: false }).eq('id', r.ref_id));
    else must(await supabase.from(`${r.kind}s`).update({ is_hidden: true }).eq('id', r.ref_id));
    await setStatus(r, 'resolved'); await reload();
  }, 'Contenu masqué et signalement traité.');
  const removeMessage = (r: Report) => run(async () => {
    must(await supabase.from('messages').delete().eq('id', r.ref_id));
    await setStatus(r, 'resolved'); await reload();
  }, 'Message supprimé et signalement traité.');

  return (
    <>
      <label className="check" style={{ marginBottom: '.75rem' }}>
        <input type="checkbox" checked={handled} onChange={(e) => setHandled(e.target.checked)} /><span>Voir les signalements déjà traités (conservés 12 mois)</span>
      </label>
      <Card>
        {data.reports.length === 0 ? <Empty icon="shield" title={handled ? 'Aucun signalement traité' : 'Aucun signalement à examiner'} /> : (
          <ul className="list">
            {data.reports.map((r) => {
              const to = linkOf(r);
              return (
                <li key={r.id} className="report">
                  <div className="row">
                    <Badge tone={r.reason === 'harcelement' ? 'danger' : 'warning'}>{REPORT_REASONS[r.reason] ?? r.reason}</Badge>
                    <Badge>{isPrivate(r) ? 'Message privé' : REPORT_KIND[r.kind]}</Badge>
                    {r.status !== 'open' && <Badge tone={r.status === 'resolved' ? 'success' : 'neutral'}>{r.status === 'resolved' ? 'Traité' : 'Sans suite'}</Badge>}
                  </div>
                  {r.excerpt && <blockquote>{r.excerpt}</blockquote>}
                  {r.details && <p className="small"><strong>Précision :</strong> {r.details}</p>}
                  <p className="small muted">
                    {r.author && <>Auteur : {fullName(r.author)} · </>}Signalé par {r.reporter ? fullName(r.reporter) : 'un compte supprimé'} {timeAgo(r.created_at)}
                    {r.course && <> · {r.course.title}</>}
                  </p>
                  <div className="row">
                    {to && <Link className="btn btn-secondary" to={to}>Ouvrir</Link>}
                    {r.status === 'open' ? (
                      <>
                        {canHide(r) && <Button disabled={busy} onClick={() => void hide(r)}>Masquer le contenu</Button>}
                        {isPrivate(r) && <ConfirmButton disabled={busy} message="Supprimer définitivement ce message privé ?" onConfirm={() => void removeMessage(r)}>Supprimer le message</ConfirmButton>}
                        <Button variant="ghost" disabled={busy} onClick={() => void close(r, 'resolved', 'Signalement traité.')}>Marquer comme traité</Button>
                        <Button variant="ghost" disabled={busy} onClick={() => void close(r, 'dismissed', 'Signalement classé sans suite.')}>Sans suite</Button>
                      </>
                    ) : <Button variant="ghost" disabled={busy} onClick={() => void close(r, 'open', 'Signalement rouvert.')}>Rouvrir</Button>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
