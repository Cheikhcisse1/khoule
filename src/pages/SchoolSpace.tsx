import { useState } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { must, supabase } from '../lib/supabase';
import { useLoad, useRefData } from '../lib/hooks';
import { COURSE_SELECT } from '../lib/queries';
import { fullName } from '../lib/format';
import { KIND_CYCLES, SCHOOL_KINDS, STAFF_TITLES, covers, isHigher, useMySchools } from '../lib/schools';
import type { Course, SchoolProgram, SchoolStaff } from '../lib/types';
import { ReportCardsButton } from '../components/ReportCards';
import { ResultsTable } from '../components/crm/ResultsTable';
import { SupportList } from '../components/crm/SupportList';
import { NO_FILTER } from '../lib/progress';
import { JournalList } from '../components/crm/JournalList';
import { Button, Card, Empty, ErrorBox, PageHeader, Spinner, StatCard, Tabs, type TabItem } from '../components/ui';
import { AdminPanel } from './school/AdminPanel';
import { ClassesPanel } from './school/ClassesPanel';
import { CoursesPanel } from './school/CoursesPanel';
import { FollowupModal } from './school/FollowupModal';
import { NewsPanel } from './school/NewsPanel';
import { PlanningPanel } from './school/PlanningPanel';
import { ProgramsPanel } from './school/ProgramsPanel';
import { RollPanel } from './school/RollPanel';
import { StudentsPanel } from './school/StudentsPanel';
import { TeamPanel } from './school/TeamPanel';
import type { SchoolStudent } from './school/shared';

type Tab = 'dash' | 'students' | 'classes' | 'programs' | 'courses' | 'planning' | 'roll' | 'grades' | 'progress' | 'admin' | 'news' | 'team' | 'journal';
interface GradeRow { student_id: string; score: number; max_score: number; course: { title: string; subject: { name: string } | null } | null; assignment: { exercise: { title: string } | null } | null }

/**
 * Espace d'un responsable d'établissement (directeur, proviseur, responsable de filière).
 * Tout ce qui s'affiche est filtré par la base : le responsable ne voit que son école,
 * et un responsable de filière seulement ses classes.
 */
export function SchoolSpace() {
  const { profile } = useAuth();
  const uid = profile!.id;
  const { data: mine, error, loading, reload } = useMySchools(uid);
  const [schoolId, setSchoolId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('dash');

  if (loading) return <Spinner />;
  if (error || !mine) return <ErrorBox error={error ?? ''} onRetry={reload} />;
  if (!mine.length) {
    return (
      <>
        <PageHeader title="Mon école" />
        <Card><Empty icon="apartment" title="Vous n’êtes responsable d’aucun établissement">
          L’administration de Khoulé Éducation vous nomme responsable de votre école (directeur, proviseur ou responsable de filière).
        </Empty></Card>
      </>
    );
  }
  const st = mine.find((m) => m.school_id === schoolId) ?? mine[0];
  const director = st.scope === 'school';
  // Université / école supérieure : on parle d'étudiants, le responsable gère des filières (pas des cours)
  const higher = isHigher(st.school?.kind);

  const tabs: TabItem<Tab>[] = [
    { id: 'dash', icon: 'dashboard', label: 'Tableau de bord' },
    { id: 'students', icon: higher ? 'school' : 'group', label: higher ? 'Étudiants' : 'Élèves' },
    ...(higher ? [{ id: 'programs', icon: 'explore', label: 'Filières' }] satisfies TabItem<Tab>[] : []),
    { id: 'classes', icon: 'apartment', label: 'Classes' },
    { id: 'courses', icon: 'menu_book', label: 'Cours' },
    { id: 'planning', icon: 'event_note', label: 'Planning' },
    { id: 'roll', icon: 'how_to_reg', label: 'Appel' },
    { id: 'grades', icon: 'insights', label: 'Notes' },
    { id: 'progress', icon: 'star', label: 'Suivi' },
    { id: 'admin', icon: 'folder_open', label: 'Administratif' },
    { id: 'news', icon: 'campaign', label: 'Annonces' },
    ...(director ? [{ id: 'team', icon: 'badge', label: 'Équipe' }, { id: 'journal', icon: 'fact_check', label: 'Journal' }] satisfies TabItem<Tab>[] : []),
  ];

  return (
    <>
      <PageHeader
        title={st.school?.name ?? 'Mon école'}
        subtitle={`${SCHOOL_KINDS[st.school?.kind ?? 'autre']} · ${STAFF_TITLES[st.title] ?? st.title}${director ? '' : ' (vos classes uniquement)'}`}
        actions={mine.length > 1 ? (
          <select value={st.school_id} onChange={(e) => { setSchoolId(e.target.value); setTab('dash'); }} aria-label="Établissement">
            {mine.map((m) => <option key={m.school_id} value={m.school_id}>{m.school?.name}</option>)}
          </select>
        ) : undefined}
      />
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      <div className="tab-panel">
        <SchoolPanels key={st.school_id} st={st} tab={tab} setTab={setTab} uid={uid} />
      </div>
    </>
  );
}

function SchoolPanels({ st, tab, setTab, uid }: { st: SchoolStaff; tab: Tab; setTab: (t: Tab) => void; uid: string }) {
  const { data: ref } = useRefData();
  const [follow, setFollow] = useState<SchoolStudent | null>(null);
  const [support, setSupport] = useState({ ...NO_FILTER, school_id: st.school_id });
  const { data, error, loading, reload } = useLoad(async () => {
    const [students, courses, programs] = await Promise.all([
      supabase.from('students')
        .select('*, profile:profiles(first_name,last_name,status,review_state)')
        .eq('school_id', st.school_id).then(must),
      supabase.from('courses').select(COURSE_SELECT).eq('school_id', st.school_id)
        .order('created_at', { ascending: false }).then(must),
      supabase.from('school_programs').select('*').eq('school_id', st.school_id).order('name').then(must),
    ]);
    const list = (students as unknown as SchoolStudent[])
      .sort((a, b) => fullName(a.profile).localeCompare(fullName(b.profile)));
    const approved = list.filter((s) => s.school_status === 'approved').map((s) => s.profile_id);
    const grades = approved.length
      ? must(await supabase.from('grades')
          .select('student_id, score, max_score, course:courses(title, subject:subjects(name)), assignment:assignments(exercise:exercises(title))')
          .in('student_id', approved)) as unknown as GradeRow[]
      : [];
    return { students: list, courses: courses as unknown as Course[], grades, programs: programs as SchoolProgram[] };
  }, [st.school_id]);

  if (loading || !ref) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;

  const cls = (id: number | null) => ref.classes.find((c) => c.id === id);
  // Classes de l'établissement (selon son type) que ce responsable couvre
  const cycles = KIND_CYCLES[st.school?.kind ?? 'autre'];
  const myClasses = ref.classes.filter((c) => covers(st, c.id) && (st.scope === 'classes' || !cycles || cycles.includes(c.cycle)));
  const pending = data.students.filter((s) => s.school_status === 'pending');
  const approved = data.students.filter((s) => s.school_status === 'approved');
  const avg = (rows: GradeRow[]) => rows.length ? rows.reduce((t, g) => t + (Number(g.score) / Number(g.max_score)) * 20, 0) / rows.length : null;
  const higher = isHigher(st.school?.kind);
  const learner = higher ? 'étudiant' : 'élève';
  const fmt20 = (v: number | null) => (v == null ? '—' : `${(Math.round(v * 10) / 10).toString().replace('.', ',')}/20`);

  if (tab === 'dash') {
    return (
      <>
        <div className="stats">
          <StatCard icon={higher ? 'school' : 'group'} label={higher ? 'Étudiants validés' : 'Élèves validés'} value={approved.length} />
          <StatCard icon="hourglass_top" label="Inscriptions à valider" value={pending.length} tone="gold" />
          {higher
            ? <StatCard icon="explore" label="Filières" value={data.programs.length} tone="blue" />
            : <StatCard icon="menu_book" label="Cours de l’école" value={data.courses.length} tone="blue" />}
          <StatCard icon="insights" label="Moyenne des devoirs" value={fmt20(avg(data.grades))} tone="clay" />
        </div>
        {pending.length > 0 && (
          <div className="alert alert-info">
            {pending.length} {learner}(s) attendent votre validation. <button className="link-btn" onClick={() => setTab('students')}>Les voir</button>
          </div>
        )}
        <Card title="Effectifs par classe">
          {approved.length ? (
            <ul className="list">
              {myClasses.filter((c) => approved.some((s) => s.class_id === c.id)).map((c) => {
                const ids = approved.filter((s) => s.class_id === c.id).map((s) => s.profile_id);
                return (
                  <li key={c.id} className="list-row">
                    <span><strong>{c.name}</strong> · {ids.length} {learner}(s)</span>
                    <span className="muted small">Moyenne {fmt20(avg(data.grades.filter((g) => ids.includes(g.student_id))))}</span>
                  </li>
                );
              })}
            </ul>
          ) : <Empty icon="group" title={`Aucun ${learner} validé pour l’instant`} />}
        </Card>
      </>
    );
  }

  const followModal = follow && (
    <FollowupModal st={st} student={follow} grades={data.grades} onClose={() => setFollow(null)}
      className={`${cls(follow.class_id)?.name ?? ''}${follow.program_id ? ` · ${data.programs.find((p) => p.id === follow.program_id)?.name ?? ''}` : ''}`} />
  );

  if (tab === 'students') return <><StudentsPanel st={st} students={data.students} cls={cls} programs={data.programs} onChange={reload} onFollow={setFollow} />{followModal}</>;

  if (tab === 'classes') return <ClassesPanel schoolId={st.school_id} higher={higher} levels={myClasses} programs={data.programs} students={approved} />;

  if (tab === 'planning') return <PlanningPanel courses={data.courses} myClasses={myClasses} programs={data.programs} canEdit />;

  if (tab === 'roll') return <RollPanel st={st} students={approved} myClasses={myClasses} programs={data.programs} courses={data.courses} />;

  if (tab === 'admin') return <><AdminPanel st={st} students={approved} cls={cls} programs={data.programs} onFollow={setFollow} />{followModal}</>;

  if (tab === 'programs') return <ProgramsPanel st={st} programs={data.programs} students={data.students} myClasses={myClasses} onChange={reload} />;

  if (tab === 'courses') return <CoursesPanel st={st} courses={data.courses} myClasses={myClasses} onChange={reload} />;

  if (tab === 'grades') {
    return (
      <Card title="Notes des élèves" actions={approved.length > 0 && (
        <div className="row">
          <ReportCardsButton schoolName={st.school?.name ?? ''} higher={higher} classes={myClasses}
            programs={data.programs} students={approved} grades={data.grades} />
          <Button variant="secondary" onClick={() => exportCsv(st, approved, data.grades, cls)}>Exporter (CSV)</Button>
        </div>
      )}>
        {approved.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Élève</th><th>Classe</th><th>Devoirs notés</th><th>Moyenne</th><th>Détail</th></tr></thead>
              <tbody>
                {approved.map((s) => {
                  const g = data.grades.filter((x) => x.student_id === s.profile_id);
                  return (
                    <tr key={s.profile_id}>
                      <td><strong>{fullName(s.profile)}</strong></td>
                      <td>{cls(s.class_id)?.code}</td>
                      <td>{g.length}</td>
                      <td>{fmt20(avg(g))}</td>
                      <td className="small">{g.slice(0, 4).map((x, i) => (
                        <div key={i}>{x.course?.title} · {x.assignment?.exercise?.title} : {String(x.score).replace('.', ',')}/{x.max_score}</div>
                      ))}{g.length > 4 && <span className="muted">… {g.length - 4} autre(s)</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <Empty icon="insights" title="Aucun élève validé" />}
        <p className="small muted">Notes de tous les cours suivis par vos élèves (cours de l’école et cours communautaires).</p>
      </Card>
    );
  }

  if (tab === 'progress') {
    return (
      <>
        <SupportList scope="school" value={support} onChange={setSupport} classIds={myClasses.map((c) => c.id)} action={(r) => {
          const s = approved.find((x) => x.profile_id === r.student_id);
          return s && <Button variant="secondary" onClick={() => setFollow(s)}>Suivi</Button>;
        }} />
        <ResultsTable schoolId={st.school_id} onOpen={(c, s) => { setSupport({ ...support, class_id: String(c), subject_id: String(s), page: 1 }); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />
        {followModal}
      </>
    );
  }

  if (tab === 'journal') {
    return (
      <Card title="Journal de l’établissement">
        <p className="small muted" style={{ marginTop: 0 }}>Rôles, statuts, équipe, notes modifiées, responsables légaux et fiches ouvertes par l’administration. Conservé 24 mois.</p>
        <JournalList filters={{ school_id: st.school_id }} />
      </Card>
    );
  }

  if (tab === 'news') return <NewsPanel st={st} myClasses={myClasses} uid={uid} />;

  return <TeamPanel st={st} />;
}

// ---------------------------------------------------------------------------
function exportCsv(st: SchoolStaff, students: SchoolStudent[], grades: GradeRow[], cls: (id: number | null) => { code: string } | undefined) {
  const cell = (v: unknown) => { const t = String(v ?? ''); return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const rows = [['Nom', 'Prénom', 'Classe', 'Cours', 'Devoir', 'Note', 'Sur']];
  for (const s of students) {
    const g = grades.filter((x) => x.student_id === s.profile_id);
    if (!g.length) rows.push([s.profile.last_name, s.profile.first_name, cls(s.class_id)?.code ?? '', '', '', '', '']);
    for (const x of g) rows.push([s.profile.last_name, s.profile.first_name, cls(s.class_id)?.code ?? '', x.course?.title ?? '',
      x.assignment?.exercise?.title ?? '', String(x.score).replace('.', ','), String(x.max_score)]);
  }
  const blob = new Blob(['﻿' + rows.map((r) => r.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `notes-${(st.school?.name ?? 'ecole').replace(/[^\p{L}\p{N}]+/gu, '-')}.csv`;
  document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
