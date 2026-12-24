import { useState, type FormEvent } from 'react';
import { must, supabase } from '../../lib/supabase';
import { useLoad, useRefData } from '../../lib/hooks';
import { formatDate } from '../../lib/format';
import { fetchYears, nextYear } from '../../lib/classes';
import { KIND_CYCLES, isHigher } from '../../lib/schools';
import type { School, SchoolProgram, SchoolYear } from '../../lib/types';
import { Icon } from '../../components/Icon';
import { Badge, Button, Card, ConfirmButton, ErrorBox, Field, Spinner, useAction } from '../../components/ui';
import { ClassesPanel, type ClassStudent } from '../school/ClassesPanel';

/** Années scolaires : ouvertes par l'administration, communes à tous les établissements. */
export function SchoolYears({ onChange }: { onChange: () => void }) {
  const { data, error, reload } = useLoad(fetchYears, []);
  const { run } = useAction();
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <Card title="Années scolaires"><Spinner /></Card>;
  const refresh = async () => { await reload(); onChange(); };
  return (
    <Card title="Années scolaires">
      <p className="small muted" style={{ marginTop: 0 }}>Communes à tous les établissements. Les classes (6e A, 6e B…) sont créées pour une année.</p>
      {data.length > 0 && (
        <ul className="list">
          {data.map((y) => (
            <li key={y.id} className="list-row">
              <span><strong>{y.label}</strong> {y.is_current && <Badge tone="success">En cours</Badge>}
                <span className="small muted" style={{ display: 'block' }}>du {formatDate(y.starts_on)} au {formatDate(y.ends_on)}</span></span>
              <span className="row">
                {!y.is_current && <Button variant="secondary" onClick={() => void run(async () => { must(await supabase.rpc('set_current_year', { p_year: y.id })); await refresh(); }, `${y.label} est l’année en cours.`)}>Mettre en cours</Button>}
                {!y.is_current && (
                  <ConfirmButton variant="ghost" message={`Supprimer l’année ${y.label} ?`} aria-label={`Supprimer ${y.label}`} title="Supprimer" onConfirm={() => void run(async () => {
                    const { error: e } = await supabase.from('school_years').delete().eq('id', y.id);
                    if (e?.message.includes('foreign key')) throw new Error(`${y.label} contient des classes : elle ne peut pas être supprimée.`);
                    must({ data: true, error: e }); await refresh();
                  }, 'Année supprimée.')}><Icon name="delete" /></ConfirmButton>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <NewYear key={data.length} years={data} onDone={refresh} />
    </Card>
  );
}

function NewYear({ years, onDone }: { years: SchoolYear[]; onDone: () => Promise<void> }) {
  const [f, setF] = useState(() => nextYear(years, new Date()));
  const { busy, run } = useAction();
  const first = !years.some((y) => y.is_current);
  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (f.ends_on <= f.starts_on) throw new Error('La fin de l’année doit suivre son début.');
      const y = must(await supabase.from('school_years').insert({ ...f, label: f.label.trim() }).select('id').single()) as { id: number };
      if (first) must(await supabase.rpc('set_current_year', { p_year: y.id }));
      await onDone();
    }, first ? `${f.label} ouverte, et mise en cours.` : `${f.label} ouverte. Mettez-la en cours à la rentrée.`);
  };
  return (
    <details className="create-account" open={first || undefined}>
      <summary><strong><Icon name="calendar_month" /> Ouvrir une année</strong></summary>
      <form className="form" onSubmit={save}>
        <Field label="Année" required><input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} required pattern="\d{4}-\d{4}" title="Exemple : 2026-2027" /></Field>
        <div className="grid-2">
          <Field label="Rentrée" required><input type="date" value={f.starts_on} onChange={(e) => setF({ ...f, starts_on: e.target.value })} required /></Field>
          <Field label="Fin" required><input type="date" value={f.ends_on} onChange={(e) => setF({ ...f, ends_on: e.target.value })} required /></Field>
        </div>
        <Button type="submit" loading={busy}>Ouvrir l’année</Button>
      </form>
    </details>
  );
}

/** Classes d'un établissement, vues par l'administration. Chargées seulement quand on les ouvre. */
export function SchoolClasses({ school, version }: { school: School; version: number }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="create-account" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><strong><Icon name="group" /> Classes et effectifs</strong></summary>
      {open && <Loaded key={version} school={school} />}
    </details>
  );
}
function Loaded({ school }: { school: School }) {
  const { data: ref } = useRefData();
  const { data, error, reload } = useLoad(async () => {
    const [students, programs] = await Promise.all([
      supabase.from('students').select('profile_id, class_id, program_id, profile:profiles(first_name,last_name)')
        .eq('school_id', school.id).eq('school_status', 'approved').then(must),
      supabase.from('school_programs').select('*').eq('school_id', school.id).order('name').then(must),
    ]);
    return { students: students as unknown as ClassStudent[], programs: programs as SchoolProgram[] };
  }, [school.id]);
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data || !ref) return <Spinner />;
  const cycles = KIND_CYCLES[school.kind];
  return <ClassesPanel schoolId={school.id} higher={isHigher(school.kind)} levels={ref.classes.filter((c) => !cycles || cycles.includes(c.cycle))}
    programs={data.programs} students={data.students} isAdmin />;
}
