import { useState, type FormEvent } from 'react';
import { must, supabase } from '../../lib/supabase';
import { useLoad } from '../../lib/hooks';
import { formatDate } from '../../lib/format';
import type { Announcement, SchoolStaff } from '../../lib/types';
import { Icon } from '../../components/Icon';
import { Button, Card, ConfirmButton, Empty, ErrorBox, Field, RichText, Spinner, useAction } from '../../components/ui';

export function NewsPanel({ st, myClasses, uid }: { st: SchoolStaff; myClasses: { id: number; code: string; name: string }[]; uid: string }) {
  const director = st.scope === 'school';
  const [f, setF] = useState({ title: '', body: '', audience: director ? 'all' : 'class', class_id: String(myClasses[0]?.id ?? ''), pinned: false });
  const { busy, run } = useAction();
  const { data, error, loading, reload } = useLoad(async () =>
    must(await supabase.from('announcements').select('*').eq('school_id', st.school_id)
      .order('published_at', { ascending: false })) as Announcement[], [st.school_id]);

  if (loading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;

  const publish = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      must(await supabase.from('announcements').insert({
        title: f.title, body: f.body, audience: f.audience, class_id: f.audience === 'class' ? Number(f.class_id) : null,
        pinned: f.pinned, author_id: uid, school_id: st.school_id,
      }));
      setF({ ...f, title: '', body: '' });
      await reload();
    }, 'Annonce publiée : les membres de l’établissement sont notifiés.');
  };

  return (
    <div className="split">
      <Card title="Nouvelle annonce de l’établissement">
        <form className="form" onSubmit={publish}>
          <Field label="Titre" required><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required /></Field>
          <Field label="Message" required><textarea rows={5} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required /></Field>
          <div className="grid-2">
            <Field label="Destinataires">
              <select value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })}>
                {director && <option value="all">Tout l’établissement</option>}
                {director && <option value="students">Élèves de l’établissement</option>}
                {director && <option value="parents">Parents des élèves</option>}
                <option value="class">Une classe</option>
              </select>
            </Field>
            {f.audience === 'class' && (
              <Field label="Classe">
                <select value={f.class_id} onChange={(e) => setF({ ...f, class_id: e.target.value })} required>
                  {myClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
            )}
          </div>
          <label className="check"><input type="checkbox" checked={f.pinned} onChange={(e) => setF({ ...f, pinned: e.target.checked })} /><span><Icon name="push_pin" /> Épingler</span></label>
          <Button type="submit" loading={busy}>Publier</Button>
        </form>
      </Card>
      <section className="stack">
        {data.length === 0 && <Card><Empty icon="campaign" title="Aucune annonce de l’établissement" /></Card>}
        {data.map((a) => (
          <Card key={a.id} title={<>{a.pinned && <Icon name="push_pin" />} {a.title}</>} actions={
            <ConfirmButton variant="ghost" message="Supprimer cette annonce ?" onConfirm={() => void run(async () => {
              must(await supabase.from('announcements').delete().eq('id', a.id)); await reload();
            }, 'Annonce supprimée.')} aria-label="Supprimer" title="Supprimer"><Icon name="delete" /></ConfirmButton>
          }>
            <RichText text={a.body} />
            <p className="small muted">{formatDate(a.published_at)}</p>
          </Card>
        ))}
      </section>
    </div>
  );
}
