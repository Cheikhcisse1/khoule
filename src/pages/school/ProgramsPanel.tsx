import { useState, type FormEvent } from 'react';
import { must, supabase } from '../../lib/supabase';
import type { SchoolProgram, SchoolStaff } from '../../lib/types';
import { Button, Card, ConfirmButton, Empty, Field, useAction } from '../../components/ui';
import type { SchoolStudent } from './shared';

export function ProgramsPanel({ st, programs, students, myClasses, onChange }:
  { st: SchoolStaff; programs: SchoolProgram[]; students: SchoolStudent[]; myClasses: { id: number; code: string; name: string }[]; onChange: () => Promise<void> }) {
  const director = st.scope === 'school';
  const [f, setF] = useState({ name: '', classes: [] as number[] });
  const { busy, run } = useAction();
  const toggle = (id: number) => setF((s) => ({ ...s, classes: s.classes.includes(id) ? s.classes.filter((x) => x !== id) : [...s.classes, id] }));
  const code = (id: number) => myClasses.find((c) => c.id === id)?.code ?? '';

  const add = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (!f.classes.length) throw new Error('Choisissez au moins un niveau (L1, L2…).');
      must(await supabase.from('school_programs').insert({ school_id: st.school_id, name: f.name.trim(), class_ids: f.classes }));
      setF({ name: '', classes: [] });
      await onChange();
    }, 'Filière créée : les étudiants peuvent la choisir à l’inscription.');
  };

  return (
    <div className="split">
      <Card title="Filières de l’établissement">
        {programs.length ? (
          <ul className="list">
            {programs.map((pr) => (
              <li key={pr.id} className="list-row">
                <span><strong>{pr.name}</strong>
                  <span className="small muted"> · {pr.class_ids.map(code).join(', ') || 'tous niveaux'}
                    {' · '}{students.filter((s) => s.program_id === pr.id && s.school_status === 'approved').length} étudiant(s)</span></span>
                {director && (
                  <ConfirmButton variant="ghost" message={`Supprimer la filière « ${pr.name} » ? Les étudiants restent dans l’établissement, sans filière.`}
                    onConfirm={() => void run(async () => {
                      must(await supabase.from('school_programs').delete().eq('id', pr.id)); await onChange();
                    }, 'Filière supprimée.')}>Supprimer</ConfirmButton>
                )}
              </li>
            ))}
          </ul>
        ) : <Empty icon="explore" title="Aucune filière pour l’instant">Ex. : Licence Informatique, Master Droit des affaires.</Empty>}
      </Card>
      {director ? (
        <Card title="Créer une filière">
          <form className="form" onSubmit={add}>
            <Field label="Nom de la filière" required>
              <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} placeholder="Ex. : Licence Informatique" />
            </Field>
            <fieldset className="fieldset">
              <legend>Niveaux ouverts</legend>
              <div className="chips">
                {myClasses.map((c) => (
                  <label key={c.id} className={`chip ${f.classes.includes(c.id) ? 'on' : ''}`}>
                    <input type="checkbox" checked={f.classes.includes(c.id)} onChange={() => toggle(c.id)} />{c.code}
                  </label>
                ))}
              </div>
            </fieldset>
            <Button type="submit" loading={busy}>Créer la filière</Button>
            <p className="small muted">Les cours, TD et TP sont créés par les professeurs, pas par la direction.</p>
          </form>
        </Card>
      ) : <Card><p className="muted">Seule la direction de l’établissement crée et supprime les filières.</p></Card>}
    </div>
  );
}
