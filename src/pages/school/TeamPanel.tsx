import { useState, type FormEvent } from 'react';
import { useAuth } from '../../auth/AuthProvider';
import { must, supabase } from '../../lib/supabase';
import { useLoad, useRefData } from '../../lib/hooks';
import { fullName } from '../../lib/format';
import { KIND_CYCLES, STAFF_TITLES, isHigher, loadMySchools } from '../../lib/schools';
import type { PersonName, SchoolStaff } from '../../lib/types';
import { Button, Card, ConfirmButton, Empty, ErrorBox, Field, Spinner, useAction } from '../../components/ui';

export function TeamPanel({ st }: { st: SchoolStaff }) {
  const { profile } = useAuth();
  const { data: ref } = useRefData();
  const [f, setF] = useState({ email: '', title: 'responsable_filiere', classes: [] as number[] });
  const { busy, run } = useAction();
  const { data, error, loading, reload } = useLoad(async () =>
    must(await supabase.from('school_staff').select('school_id, user_id, title, scope, class_ids, profile:profiles(first_name,last_name)')
      .eq('school_id', st.school_id)) as unknown as SchoolStaff[], [st.school_id]);

  if (loading || !ref) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!f.classes.length) return void run(async () => { throw new Error('Choisissez au moins une classe.'); });
    void run(async () => {
      must(await supabase.rpc('school_add_staff', { p_school: st.school_id, p_email: f.email, p_title: f.title, p_scope: 'classes', p_class_ids: f.classes }));
      setF({ email: '', title: 'responsable_filiere', classes: [] });
      await reload();
      await loadMySchools(profile!.id, true);
    }, 'Responsable de filière nommé.');
  };
  const toggle = (id: number) => setF((s) => ({ ...s, classes: s.classes.includes(id) ? s.classes.filter((x) => x !== id) : [...s.classes, id] }));

  return (
    <>
    <div className="split">
      <Card title="Équipe de direction">
        <ul className="list">
          {data.map((m) => (
            <li key={m.user_id} className="list-row">
              <span><strong>{fullName(m.profile)}</strong> · {STAFF_TITLES[m.title] ?? m.title}
                {m.scope === 'classes' && <span className="small muted"> · {m.class_ids.map((id) => ref.classes.find((c) => c.id === id)?.code).join(', ')}</span>}</span>
              {m.scope === 'classes' && (
                <ConfirmButton variant="ghost" message="Retirer ce responsable ?" onConfirm={() => void run(async () => {
                  must(await supabase.rpc('school_remove_staff', { p_school: st.school_id, p_user: m.user_id })); await reload();
                }, 'Responsable retiré.')}>Retirer</ConfirmButton>
              )}
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Nommer un responsable de filière">
        <form className="form" onSubmit={add}>
          <Field label="E-mail de son compte Khoulé" required><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></Field>
          <Field label="Fonction">
            <select value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })}>
              {['responsable_filiere', 'chef_departement', 'autre'].map((k) => <option key={k} value={k}>{STAFF_TITLES[k]}</option>)}
            </select>
          </Field>
          <fieldset className="fieldset">
            <legend>Classes confiées</legend>
            <div className="chips">
              {ref.classes.filter((c) => { const cy = KIND_CYCLES[st.school?.kind ?? 'autre']; return !cy || cy.includes(c.cycle); }).map((c) => (
                <label key={c.id} className={`chip ${f.classes.includes(c.id) ? 'on' : ''}`}>
                  <input type="checkbox" checked={f.classes.includes(c.id)} onChange={() => toggle(c.id)} />{c.code}
                </label>
              ))}
            </div>
          </fieldset>
          <Button type="submit" loading={busy}>Nommer</Button>
          <p className="small muted">Il ou elle verra uniquement les élèves, cours, notes et annonces de ces classes.</p>
        </form>
      </Card>
    </div>
    {isHigher(st.school?.kind) && <TeachersPanel st={st} />}
    </>
  );
}

/** Professeurs de l'université : ils créent eux-mêmes leurs cours, TD et TP pour l'établissement et ses filières. */
function TeachersPanel({ st }: { st: SchoolStaff }) {
  const [email, setEmail] = useState('');
  const { busy, run } = useAction();
  const { data, error, loading, reload } = useLoad(async () =>
    must(await supabase.from('school_teachers').select('user_id, profile:profiles(first_name,last_name)')
      .eq('school_id', st.school_id)) as unknown as { user_id: string; profile: PersonName }[], [st.school_id]);

  if (loading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;

  const add = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      must(await supabase.rpc('school_add_teacher', { p_school: st.school_id, p_email: email }));
      setEmail('');
      await reload();
    }, 'Professeur ajouté : il peut créer ses cours pour l’établissement.');
  };

  return (
    <div className="split" style={{ marginTop: '1rem' }}>
      <Card title="Professeurs de l’établissement">
        {data.length ? (
          <ul className="list">
            {data.map((t) => (
              <li key={t.user_id} className="list-row">
                <strong>{fullName(t.profile)}</strong>
                <ConfirmButton variant="ghost" message="Retirer ce professeur ? Ses cours déjà créés restent en place." onConfirm={() => void run(async () => {
                  must(await supabase.rpc('school_remove_teacher', { p_school: st.school_id, p_user: t.user_id })); await reload();
                }, 'Professeur retiré.')}>Retirer</ConfirmButton>
              </li>
            ))}
          </ul>
        ) : <Empty icon="co_present" title="Aucun professeur inscrit" />}
      </Card>
      <Card title="Ajouter un professeur">
        <form className="form" onSubmit={add}>
          <Field label="E-mail de son compte Khoulé" required hint="Le professeur doit avoir un compte intervenant validé">
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <Button type="submit" loading={busy}>Ajouter</Button>
          <p className="small muted">Il crée ensuite ses cours, TD et TP pour votre établissement et choisit la filière.</p>
        </form>
      </Card>
    </div>
  );
}
