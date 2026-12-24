import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { fetchAll, must, supabase } from '../../lib/supabase';
import { PRESETS, fetchDashboard, frNumber, percent, readPeriod, type Period } from '../../lib/dashboard';
import { TimeChart } from '../../components/crm/TimeChart';
import { formatDate } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { Icon } from '../../components/Icon';
import type { IconName } from '../../lib/icons';
import { BarList, Button, Card, ErrorBox, PageHeader, Spinner, StatCard, useAction, useToast } from '../../components/ui';
import { indexContent } from '../../lib/ai';

interface Stats {
  students: number; instructors: number; pending_instructors: number; suspended: number;
  courses_published: number; courses_draft: number; enrollments: number; upcoming_sessions: number;
  submissions_30d: number; pending_corrections: number; questions_open: number;
  students_by_class: { label: string; value: number }[];
  courses_by_subject: { label: string; value: number }[];
  weekly_activity: { week: string; submissions: number; enrollments: number }[];
}

// Tables exportées dans la sauvegarde (l'administrateur les lit toutes grâce à la RLS), avec leur clé
// lorsqu'elle n'est pas « id » : la lecture se fait page par page, dans un ordre stable.
const BACKUP_KEYS: Record<string, string> = {
  students: 'profile_id', instructors: 'profile_id', instructor_contacts: 'profile_id',
  class_subjects: 'class_id,subject_id', lesson_progress: 'student_id,lesson_id', quiz_answer_keys: 'question_id',
  instructor_subjects: 'instructor_id,subject_id', instructor_classes: 'instructor_id,class_id',
  school_staff: 'school_id,user_id', school_teachers: 'school_id,user_id', attendance_marks: 'sheet_id,student_id',
  video_courses: 'video_id,course_id', video_path_items: 'path_id,video_id', platform_staff: 'user_id',
};
const BACKUP_TABLES = [
  'profiles', 'students', 'instructors', 'instructor_contacts', 'instructor_availabilities', 'classes', 'subjects',
  'class_subjects', 'teaching_assignments', 'courses', 'schedules', 'course_sessions', 'enrollments', 'lessons',
  'course_materials', 'lesson_progress', 'exercises', 'assignments', 'submissions', 'corrections', 'grades',
  'questions', 'answers', 'messages', 'announcements', 'library_documents',
  'quizzes', 'quiz_questions', 'quiz_answer_keys', 'quiz_attempts', 'content_reports',
  'videos', 'video_categories', 'video_courses', 'video_resources', 'video_paths', 'video_path_items',
  'instructor_subjects', 'instructor_classes', 'schools', 'school_staff', 'school_teachers', 'school_programs',
  'attendance_sheets', 'attendance_marks', 'student_followups', 'platform_staff',
  'account_reviews', 'school_years', 'class_groups', 'class_group_members',
];
// Écrit dans le fichier, pour que personne ne le croie complet au moment de restaurer
const BACKUP_EXCLUDED = {
  'comptes de connexion et mots de passe': 'non lisibles depuis l’application',
  'fichiers déposés (copies, supports, vidéos)': 'à télécharger depuis le stockage Supabase',
  'favoris, notifications, historique des vidéos': 'privés, visibles de leur seul propriétaire',
  'conversations avec l’assistant': 'effacées après 90 jours : une copie les conserverait plus longtemps',
  'journal des opérations': 'consultable dans Administration, Journal',
  'liste des rôles, index de l’assistant, cache YouTube, compteurs': 'recréés par la plateforme',
};

/** Télécharge les données de la plateforme dans un fichier JSON daté (voir BACKUP_EXCLUDED pour le reste). */
async function downloadBackup() {
  // Écrit d'abord au journal : pas de copie des données sans trace
  must(await supabase.rpc('log_backup'));
  const backup: Record<string, unknown[]> = {};
  for (const table of BACKUP_TABLES) {
    const keys = (BACKUP_KEYS[table] ?? 'id').split(',');
    backup[table] = await fetchAll((from, to) =>
      keys.reduce((q, k) => q.order(k), supabase.from(table).select('*')).range(from, to));
  }
  const blob = new Blob([JSON.stringify({ exported_at: new Date().toISOString(), non_inclus: BACKUP_EXCLUDED, tables: backup }, null, 1)],
    { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `sauvegarde-khoule-education-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

const INDEX_LABEL: Record<string, string> = {
  indexed: 'prêts', pending: 'en attente', indexing: 'en cours', skipped: 'non lisibles (liens, vidéos, PDF scannés)', error: 'en erreur',
};

/** Contenus lus par l'assistant (leçons, PDF) : état de l'indexation et relance manuelle. */
function AssistantIndexCard() {
  const { data, reload } = useLoad(async () =>
    must(await supabase.rpc('doc_index_stats')) as { status: string; sources: number; chunks: number }[], []);
  const { busy, run } = useAction();
  const toast = useToast();
  const [left, setLeft] = useState<number | null>(null);
  const waiting = (data ?? []).filter((r) => ['pending', 'indexing', 'error'].includes(r.status)).reduce((n, r) => n + Number(r.sources), 0);
  return (
    <Card title="Assistant : contenus lus">
      <p className="small muted" style={{ marginTop: 0 }}>
        L’assistant répond d’après les leçons, les PDF et les PowerPoint de la plateforme et cite ses sources. Les nouveaux contenus
        sont préparés automatiquement après chaque dépôt.
      </p>
      <ul className="small" style={{ margin: '0 0 .7rem', paddingLeft: '1.1rem' }}>
        {(data ?? []).map((r) => <li key={r.status}><strong>{r.sources}</strong> {INDEX_LABEL[r.status] ?? r.status}{r.status === 'indexed' ? ` (${r.chunks} passages)` : ''}</li>)}
        {data && data.length === 0 && <li>Aucun contenu pour le moment.</li>}
      </ul>
      <Button variant="secondary" loading={busy} onClick={() => void run(async () => {
        try {
          const r = await indexContent((p) => setLeft(p.left), true);
          toast(`${r.indexed} contenu(s) préparé(s)${r.left ? `, ${r.left} restant(s) : relancez` : ''}${r.errors ? `, ${r.errors} erreur(s)` : ''}.`);
        } finally { setLeft(null); await reload(); }
      })}>Indexer maintenant{waiting ? ` (${waiting})` : ''}</Button>
      {left !== null && <p className="small muted" role="status" style={{ marginBottom: 0 }}>Préparation en cours : {left} contenu(s) restant(s). Gardez cette page ouverte.</p>}
    </Card>
  );
}

const MONTH = (d: string, long: boolean) => new Date(d).toLocaleDateString('fr-FR', { month: long ? 'long' : 'short', year: long ? 'numeric' : undefined, timeZone: 'UTC' });
const WEEK = (d: string, long: boolean) => `${long ? 'Semaine du ' : ''}${new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: long ? 'long' : 'short', timeZone: 'UTC' })}`;
const NONE = <span className="stat-none">Aucune donnée</span>;

export function AdminDashboard() {
  const [params, setParams] = useSearchParams();
  const today = new Date().toISOString().slice(0, 10);
  const period = readPeriod(params, today);
  const { data, error, loading, reload } = useLoad(async () => {
    const [stats, reports, pendingVideos] = await Promise.all([
      supabase.rpc('admin_stats').then(must),
      supabase.from('content_reports').select('id', { count: 'exact', head: true }).eq('status', 'open').then((r) => { must(r); return r.count ?? 0; }),
      supabase.from('videos').select('id', { count: 'exact', head: true }).eq('status', 'pending').then((r) => r.count ?? 0),
    ]);
    return { ...(stats as Stats), reports, pendingVideos };
  }, []);
  const { data: d, error: dashError, loading: dashLoading, reload: dashReload } = useLoad(() => fetchDashboard(period), [period.from, period.to]);
  const { busy, run } = useAction();
  if (error || dashError) return <><PageHeader title="Tableau de bord" /><ErrorBox error={error ?? dashError ?? ''} onRetry={() => { void reload(); void dashReload(); }} /></>;
  if (!data || !d || (loading && !data)) return <Spinner />;
  const maxWeek = Math.max(1, ...data.weekly_activity.map((w) => Math.max(w.submissions, w.enrollments)));
  const running = period.to === today;
  const work = d.work.lessons + d.work.submissions + d.work.quizzes;

  return (
    <>
      <PageHeader title="Tableau de bord" subtitle="Vue d’ensemble de la plateforme Khoulé Éducation."
        actions={<Button variant="secondary" loading={busy} onClick={() => void run(downloadBackup,
          'Sauvegarde téléchargée, sans les fichiers déposés ni les mots de passe. Conservez-la en lieu sûr : elle contient des données personnelles.')}>
          <Icon name="download" /> Télécharger une sauvegarde</Button>} />
      {d.reviews.pending > 0 && (
        <div className="alert alert-info">
          <span><Icon name="how_to_reg" /> <strong>{d.reviews.pending}</strong> inscription(s) à traiter, élèves et intervenants.
            {d.reviews.to_check > 0 && ` ${d.reviews.to_check} autre(s) en attente d’une précision.`}</span>
          <Link to="/admin/inscriptions" className="btn btn-primary">Traiter</Link>
        </div>
      )}
      {data.pendingVideos > 0 && (
        <div className="alert alert-info">
          <span><Icon name="movie" /> <strong>{data.pendingVideos}</strong> vidéo(s) de cours à valider.</span>
          <Link to="/videos?espace=validation" className="btn btn-primary">Examiner</Link>
        </div>
      )}
      {data.reports > 0 && (
        <div className="alert alert-error">
          <span><Icon name="flag" /> <strong>{data.reports}</strong> signalement(s) à examiner.</span>
          <Link to="/admin/moderation?onglet=signalements" className="btn btn-primary">Examiner</Link>
        </div>
      )}

      <h2 className="section-title">Aujourd’hui</h2>
      <div className="stats">
        <StatCard icon="group" label="Élèves" value={frNumber(d.eleves)} hint="Comptes validés, du CI à la Terminale" />
        <StatCard icon="school" label="Étudiants" value={frNumber(d.etudiants)} hint="Comptes validés, Licence à Doctorat" />
        <StatCard icon="co_present" label="Intervenants" value={frNumber(data.instructors)} tone="blue" />
        <StatCard icon="menu_book" label="Cours publiés" value={frNumber(data.courses_published)} tone="gold" hint={`${data.courses_draft} brouillon(s)`} />
        <StatCard icon="how_to_reg" label="Inscriptions aux cours" value={frNumber(data.enrollments)} tone="clay" />
        <StatCard icon="insights" label="Progression moyenne" value={d.progression == null ? NONE : `${String(d.progression).replace('.', ',')} %`} tone="blue"
          hint={d.progression == null ? 'Aucun cours suivi n’a de leçon' : `Leçons terminées, sur ${frNumber(d.progression_base)} inscription(s) à un cours`} />
        <StatCard icon="calendar_month" label="Séances à venir" value={frNumber(data.upcoming_sessions)} />
        <StatCard icon="task_alt" label="Copies à corriger" value={frNumber(data.pending_corrections)} tone="gold" />
        <StatCard icon="help" label="Questions sans réponse" value={frNumber(data.questions_open)} tone="clay" />
      </div>

      <h2 className="section-title">Sur une période</h2>
      <PeriodFilter key={`${period.from}${period.to}`} period={period} today={today} onChange={(next) => setParams(next, { replace: true })} />
      <div className={dashLoading ? 'crm-loading' : undefined} aria-busy={dashLoading}>
        <div className="stats">
          <StatCard icon="person_add" label="Nouveaux comptes" value={frNumber(d.new_accounts.total)}
            hint={d.new_accounts.total ? `${d.new_accounts.eleves} élève(s), ${d.new_accounts.etudiants} étudiant(s), ${d.new_accounts.intervenants} intervenant(s)` : undefined} />
          <StatCard icon="bolt" label="Participation" value={percent(d.active, d.enrolled) ?? NONE} tone="blue"
            hint={d.enrolled ? `${frNumber(d.active)} actifs sur ${frNumber(d.enrolled)} inscrits à un cours, dans les 30 jours avant le ${formatDate(period.to)}` : 'Aucun élève inscrit à un cours'} />
          <StatCard icon="assignment" label="Travail des élèves" value={frNumber(work)} tone="gold"
            hint={work ? `${frNumber(d.work.lessons)} leçon(s), ${frNumber(d.work.submissions)} devoir(s), ${frNumber(d.work.quizzes)} quiz` : undefined} />
          <StatCard icon="history_edu" label="Travail des intervenants" value={frNumber(d.teaching.corrected)} tone="clay"
            hint={`copie(s) corrigée(s)${d.teaching.correction_days == null ? '' : d.teaching.correction_days < 1 ? ' en moins d’un jour en moyenne' : ` en ${String(d.teaching.correction_days).replace('.', ',')} jour(s) en moyenne`} ; ${d.teaching.courses} cours publié(s), ${d.teaching.sessions} séance(s) faite(s)`} />
        </div>
        <div className="grid-dash">
          <Card title="Nouveaux comptes par mois">
            <TimeChart kind="columns" points={d.accounts_by_month} unit="nouveaux comptes" label="Nouveaux comptes par mois, sur douze mois" name={MONTH} partial={running} />
          </Card>
          <Card title="Élèves actifs par semaine">
            <TimeChart kind="line" points={d.active_by_week} unit="élèves actifs" label="Élèves actifs par semaine, sur douze semaines" name={WEEK} partial={running} />
          </Card>
        </div>
        <p className="small muted">Un élève est « actif » s’il a terminé une leçon, rendu un devoir ou envoyé un quiz. Les comptes supprimés ne sont plus comptés.</p>
      </div>

      <Card title="Accès rapide">
        <div className="quick-grid">
          {([
            { to: '/admin/inscriptions', icon: 'how_to_reg', title: 'Traiter les inscriptions', hint: 'Élèves et intervenants', count: d.reviews.pending },
            { to: '/admin/personnes', icon: 'group', title: 'Gérer les comptes', hint: 'Fiches, statuts, rôles' },
            { to: '/admin/ecoles', icon: 'apartment', title: 'Établissements', hint: 'Responsables, années, classes' },
            { to: '/admin/affectations', icon: 'assignment_ind', title: 'Affecter les intervenants', hint: 'Classes et matières' },
            { to: '/admin/cours', icon: 'menu_book', title: 'Tous les cours', hint: 'Créer, publier, archiver' },
            { to: '/documents', icon: 'upload_file', title: 'Documents & annales', hint: 'Déposer, consulter, supprimer' },
            { to: '/intervenant/corrections', icon: 'task_alt', title: 'Corrections & notes', hint: 'Copies à corriger', count: data.pending_corrections },
            { to: '/questions', icon: 'help', title: 'Questions des élèves', hint: 'Sans réponse', count: data.questions_open },
            { to: '/calendrier', icon: 'calendar_month', title: 'Calendrier', hint: 'Séances de la semaine' },
            { to: '/admin/annonces', icon: 'campaign', title: 'Publier une annonce', hint: 'Tous, élèves, une classe…' },
            { to: '/admin/referentiel', icon: 'category', title: 'Classes & matières', hint: 'Programme par niveau' },
            { to: '/admin/moderation', icon: 'shield', title: 'Modération', hint: 'Signalements, questions, discussions', count: data.reports },
            { to: '/admin/journal', icon: 'fact_check', title: 'Journal', hint: 'Opérations sensibles' },
            { to: '/messages', icon: 'chat', title: 'Messagerie', hint: 'Écrire à un membre' },
            { to: '/recherche', icon: 'search', title: 'Recherche', hint: 'Personnes, cours, établissements' },
          ] satisfies { to: string; icon: IconName; title: string; hint: string; count?: number }[]).map((q: { to: string; icon: IconName; title: string; hint: string; count?: number }) => (
            <Link key={q.title} to={q.to} className="quick">
              <span className="quick-icon"><Icon name={q.icon} /></span>
              <strong>{q.title}</strong>
              <small>{q.hint}</small>
              {q.count ? <span className="badge badge-warning">{q.count} en attente</span> : null}
            </Link>
          ))}
        </div>
      </Card>

      <div className="grid-dash">
        <Card title="Élèves et étudiants par niveau"><BarList items={d.by_level} /></Card>
        <Card title="Par établissement"><BarList items={d.by_school} /></Card>
        <Card title="Cours publiés par matière"><BarList items={data.courses_by_subject} /></Card>
        <AssistantIndexCard />
        <Card title="Activité des 8 dernières semaines" className="span-2">
          <div className="weekchart" role="img" aria-label="Devoirs rendus et inscriptions aux cours, par semaine">
            {data.weekly_activity.map((w) => (
              <div key={w.week} className="weekchart-col">
                <div className="weekchart-bars">
                  <span className="wb wb-a" style={{ height: `${(w.submissions / maxWeek) * 100}%` }} title={`${w.submissions} devoirs`} />
                  <span className="wb wb-b" style={{ height: `${(w.enrollments / maxWeek) * 100}%` }} title={`${w.enrollments} inscriptions aux cours`} />
                </div>
                <span className="small muted">{w.week}</span>
              </div>
            ))}
          </div>
          <div className="legend"><span><i className="wb-a" /> Devoirs rendus</span><span><i className="wb-b" /> Inscriptions aux cours</span></div>
        </Card>
      </div>
    </>
  );
}

/** Durées toutes prêtes d'abord ; deux dates pour le reste. */
function PeriodFilter({ period, today, onChange }: { period: Period & { preset: string }; today: string; onChange: (p: Record<string, string>) => void }) {
  const [custom, setCustom] = useState(!period.preset);
  const [f, setF] = useState<Period>({ from: period.from, to: period.to });
  return (
    <form className="toolbar" onSubmit={(e) => { e.preventDefault(); onChange({ du: f.from, au: f.to }); }}>
      <select value={custom ? 'dates' : period.preset} aria-label="Période" onChange={(e) => {
        if (e.target.value === 'dates') return setCustom(true);
        setCustom(false); onChange(e.target.value === '30' ? {} : { periode: e.target.value });
      }}>
        {Object.entries(PRESETS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        <option value="dates">Choisir les dates…</option>
      </select>
      {custom && (
        <>
          <input type="date" value={f.from} max={f.to || today} onChange={(e) => setF({ ...f, from: e.target.value })} aria-label="Du" required />
          <input type="date" value={f.to} min={f.from} max={today} onChange={(e) => setF({ ...f, to: e.target.value })} aria-label="Au" required />
          <Button type="submit" variant="secondary">Afficher</Button>
        </>
      )}
      <span className="small muted crm-period">du {formatDate(period.from)} au {formatDate(period.to)}</span>
    </form>
  );
}
