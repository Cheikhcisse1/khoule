import { useState, type FormEvent } from 'react';
import { must, supabase } from '../../lib/supabase';
import { useLoad } from '../../lib/hooks';
import { fullName } from '../../lib/format';
import { fetchMembers, fetchYears, isPastYear, membersOf, type Member } from '../../lib/classes';
import type { ClassGroup, PersonName, SchoolProgram, SchoolYear } from '../../lib/types';
import { Icon } from '../../components/Icon';
import { Badge, Button, Card, ConfirmButton, Empty, ErrorBox, Field, Modal, Spinner, useAction } from '../../components/ui';
import { iso, type ClassRef } from './shared';

export interface ClassStudent { profile_id: string; class_id: number | null; program_id: string | null; profile: PersonName }

/** Classes d'un établissement, année par année. Utilisé par la direction et par l'administration. */
export function ClassesPanel({ schoolId, higher, levels, programs, students, isAdmin }: {
  schoolId: string; higher: boolean; levels: ClassRef[]; programs: SchoolProgram[]; students: ClassStudent[]; isAdmin?: boolean;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const [editing, setEditing] = useState<ClassGroup | null>(null);
  const [opened, setOpened] = useState<ClassGroup | null>(null);
  const { run } = useAction();
  const { data: years, error: yearsError, reload: reloadYears } = useLoad(fetchYears, []);
  const year = years?.find((y) => y.id === picked) ?? years?.find((y) => y.is_current) ?? years?.[0];
  const { data, error, reload } = useLoad(async () => {
    if (!year) return null;
    const [groups, members] = await Promise.all([
      supabase.from('class_groups').select('*').eq('school_id', schoolId).eq('year_id', year.id).order('name').then(must) as Promise<ClassGroup[]>,
      fetchMembers(schoolId, year.id),
    ]);
    return { yearId: year.id, groups, members };
  }, [schoolId, year?.id]);

  if (yearsError || error) return <ErrorBox error={yearsError ?? error ?? ''} onRetry={() => { void reloadYears(); void reload(); }} />;
  if (!years) return <Spinner />;
  if (!year) {
    return (
      <Card><Empty icon="calendar_month" title="Aucune année scolaire ouverte">
        {isAdmin ? 'Ouvrez une année scolaire avant de créer des classes.' : 'L’administration de Khoulé Éducation ouvre l’année scolaire. Vous pourrez ensuite créer vos classes (6e A, 6e B…).'}
      </Empty></Card>
    );
  }
  if (!data || data.yearId !== year.id) return <Spinner />;

  const past = isPastYear(year, iso(new Date()));
  const learner = higher ? 'étudiant' : 'élève';
  const count = (g: ClassGroup) => membersOf(data.members, g.id, year, past).length;
  const placed = new Set(data.members.filter((m) => !m.left_at).map((m) => m.student_id));
  const shown = levels.map((l) => ({ level: l, groups: data.groups.filter((g) => g.class_id === l.id) })).filter((l) => l.groups.length);

  return (
    <>
      <div className="toolbar">
        <select value={year.id} onChange={(e) => setPicked(Number(e.target.value))} aria-label="Année scolaire">
          {years.map((y) => <option key={y.id} value={y.id}>{y.label}{y.is_current ? ' (en cours)' : ''}</option>)}
        </select>
      </div>
      {past
        ? <p className="muted">Année terminée : les classes restent consultables, telles qu’elles étaient à la fin de l’année.</p>
        : <NewGroupForm key={year.id} schoolId={schoolId} year={year} higher={higher} levels={levels} programs={programs} onDone={reload} />}

      {shown.length ? (
        <div className="stack">
          {shown.map(({ level, groups }) => {
            const left = students.filter((s) => s.class_id === level.id && !placed.has(s.profile_id)).length;
            return (
              <Card key={level.id} title={level.name}>
                <ul className="list">
                  {groups.map((g) => (
                    <li key={g.id} className="list-row crm-grouprow">
                      <span><strong>{g.name}</strong>{g.program_id && <> <Badge tone="info">{programs.find((p) => p.id === g.program_id)?.name ?? 'Filière'}</Badge></>}
                        <span className="muted"> · {count(g)} {learner}{count(g) > 1 ? 's' : ''}</span></span>
                      <span className="row">
                        <Button variant="secondary" onClick={() => setOpened(g)}>{higher ? 'Étudiants' : 'Élèves'}</Button>
                        {!past && <Button variant="ghost" onClick={() => setEditing(g)}>Renommer</Button>}
                        {!past && (
                          <ConfirmButton variant="ghost" message={`Supprimer la classe « ${g.name} » ? Son historique disparaît aussi. Les appels et les cours sont conservés.`} aria-label={`Supprimer ${g.name}`} title="Supprimer"
                            onConfirm={() => void run(async () => { must(await supabase.from('class_groups').delete().eq('id', g.id)); await reload(); }, 'Classe supprimée.')}><Icon name="delete" /></ConfirmButton>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
                {!past && left > 0 && <p className="small muted" style={{ marginBottom: 0 }}>{left} {learner}{left > 1 ? 's' : ''} de ce niveau sans classe.</p>}
              </Card>
            );
          })}
        </div>
      ) : <Card><Empty icon="group" title={`Aucune classe en ${year.label}`}>
        {past ? null : 'Les classes sont facultatives : sans elles, l’appel et les cours se font par niveau, comme aujourd’hui.'}
      </Empty></Card>}

      {editing && <RenameModal group={editing} onClose={() => setEditing(null)} onDone={reload} />}
      {opened && (
        <MembersModal key={opened.id} group={opened} groups={data.groups} members={data.members} year={year} past={past} learner={learner}
          students={students.filter((s) => s.class_id === opened.class_id && (!opened.program_id || s.program_id === opened.program_id))}
          onClose={() => setOpened(null)} onDone={reload} />
      )}
    </>
  );
}

function NewGroupForm({ schoolId, year, higher, levels, programs, onDone }:
  { schoolId: string; year: SchoolYear; higher: boolean; levels: ClassRef[]; programs: SchoolProgram[]; onDone: () => Promise<void> }) {
  const [f, setF] = useState({ class_id: String(levels[0]?.id ?? ''), program_id: '', name: '' });
  const { busy, run } = useAction();
  const options = programs.filter((p) => !p.class_ids.length || p.class_ids.includes(Number(f.class_id)));
  const add = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const { error } = await supabase.from('class_groups').insert({
        school_id: schoolId, year_id: year.id, class_id: Number(f.class_id), program_id: f.program_id || null, name: f.name.trim(),
      });
      if (error?.message.includes('duplicate key')) throw new Error(`Une classe « ${f.name.trim()} » existe déjà en ${year.label}.`);
      must({ data: true, error });
      setF({ ...f, name: '' });
      await onDone();
    }, 'Classe créée. Ajoutez maintenant ses élèves.');
  };
  return (
    <Card title={`Nouvelle classe ${year.label}`} className="crm-newclass">
      <form className="inline-form" onSubmit={add}>
        <select value={f.class_id} onChange={(e) => setF({ ...f, class_id: e.target.value, program_id: '' })} aria-label="Niveau" required>
          {levels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {higher && options.length > 0 && (
          <select value={f.program_id} onChange={(e) => setF({ ...f, program_id: e.target.value })} aria-label="Filière">
            <option value="">Toutes les filières</option>
            {options.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} aria-label="Nom de la classe" required maxLength={60}
          placeholder={higher ? 'Ex. : L1 Droit, groupe 2' : 'Ex. : 6e A'} />
        <Button type="submit" loading={busy} disabled={!f.class_id || !f.name.trim()}>Créer</Button>
      </form>
    </Card>
  );
}

function RenameModal({ group, onClose, onDone }: { group: ClassGroup; onClose: () => void; onDone: () => Promise<void> }) {
  const [name, setName] = useState(group.name);
  const { busy, run } = useAction();
  return (
    <Modal open onClose={onClose} title={`Renommer ${group.name}`}>
      <form className="form" onSubmit={(e) => {
        e.preventDefault();
        void run(async () => { must(await supabase.from('class_groups').update({ name: name.trim() }).eq('id', group.id)); await onDone(); onClose(); }, 'Classe renommée.');
      }}>
        <Field label="Nom de la classe" required><input value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} autoFocus /></Field>
        <div className="modal-actions">
          <Button type="button" variant="ghost" onClick={onClose}>Annuler</Button>
          <Button type="submit" loading={busy} disabled={!name.trim()}>Enregistrer</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Élèves d'une classe : on coche, on enregistre. Un élève n'a qu'une classe par année, le cocher ici le retire de l'autre. */
function MembersModal({ group, groups, members, year, past, learner, students, onClose, onDone }: {
  group: ClassGroup; groups: ClassGroup[]; members: Member[]; year: SchoolYear; past: boolean; learner: string; students: ClassStudent[];
  onClose: () => void; onDone: () => Promise<void>;
}) {
  const before = new Set(membersOf(members, group.id, year, past).map((m) => m.student_id));
  const [on, setOn] = useState(before);
  const [q, setQ] = useState('');
  const { busy, run } = useAction();
  const other = (id: string) => {
    const m = members.find((x) => x.student_id === id && !x.left_at && x.group_id !== group.id);
    return m && groups.find((g) => g.id === m.group_id)?.name;
  };
  const { data: names, error } = useLoad(async () => {
    const missing = [...before].filter((id) => !students.some((s) => s.profile_id === id));
    return missing.length ? must(await supabase.from('profiles').select('id, first_name, last_name').in('id', missing)) as (PersonName & { id: string })[] : [];
  }, [group.id]);
  const byName = (a: { profile: PersonName }, b: { profile: PersonName }) => a.profile.last_name.localeCompare(b.profile.last_name) || a.profile.first_name.localeCompare(b.profile.first_name);

  if (past) {
    const list = [...students.filter((s) => before.has(s.profile_id)), ...(names ?? []).map((n) => ({ profile_id: n.id, profile: n }))].sort(byName);
    return (
      <Modal open onClose={onClose} title={`${group.name} · ${year.label}`}>
        {error ? <ErrorBox error={error} /> : !names ? <Spinner /> : list.length
          ? <ul className="list">{list.map((s) => <li key={s.profile_id}>{fullName(s.profile)}</li>)}</ul>
          : <Empty icon="group" title={`Aucun ${learner} dans cette classe`} />}
        {names && before.size > list.length && <p className="small muted">{before.size - list.length} {learner}(s) ne sont plus rattachés à votre établissement.</p>}
      </Modal>
    );
  }

  const list = students.filter((s) => fullName(s.profile).toLowerCase().includes(q.trim().toLowerCase())).sort(byName);
  const added = [...on].filter((id) => !before.has(id));
  const removed = [...before].filter((id) => !on.has(id));
  const toggle = (id: string) => setOn((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (added.length) must(await supabase.rpc('class_group_assign', { p_group: group.id, p_students: added }));
      for (const id of removed) must(await supabase.rpc('class_group_remove', { p_group: group.id, p_student: id }));
      await onDone(); onClose();
    }, `${group.name} : ${on.size} ${learner}${on.size > 1 ? 's' : ''}.`);
  };
  return (
    <Modal open onClose={onClose} title={`${group.name} · ${year.label}`}>
      {students.length === 0 ? <Empty icon="group" title={`Aucun ${learner} validé à ce niveau`} /> : (
        <form className="form" onSubmit={save}>
          {students.length > 10 && <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher un nom…" aria-label="Rechercher un nom" />}
          <ul className="crm-picklist">
            {list.map((s) => (
              <li key={s.profile_id}><label className="check"><input type="checkbox" checked={on.has(s.profile_id)} onChange={() => toggle(s.profile_id)} />
                <span>{fullName(s.profile)}{other(s.profile_id) && <span className="small muted"> · {on.has(s.profile_id) ? 'quittera' : 'en'} {other(s.profile_id)}</span>}</span></label></li>
            ))}
          </ul>
          <div className="row"><button type="button" className="link" onClick={() => setOn((s) => new Set([...s, ...list.filter((x) => !other(x.profile_id)).map((x) => x.profile_id)]))}>Cocher ceux qui n’ont pas de classe</button></div>
          <div className="modal-actions">
            <Button type="button" variant="ghost" onClick={onClose}>Annuler</Button>
            <Button type="submit" loading={busy} disabled={!added.length && !removed.length}>Enregistrer ({on.size})</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
