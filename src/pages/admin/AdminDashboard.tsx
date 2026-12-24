import { useState } from 'react';
import { Link } from 'react-router';
import { fetchAll, must, supabase } from '../../lib/supabase';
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

export function AdminDashboard() {
  const { data, error, loading, reload } = useLoad(async () => {
    const [stats, pendingStudents, reports, pendingVideos, candidates] = await Promise.all([
      supabase.rpc('admin_stats').then(must),
      supabase.rpc('pending_students_count').then(must),
      supabase.from('content_reports').select('id', { count: 'exact', head: true }).eq('status', 'open').then((r) => { must(r); return r.count ?? 0; }),
      supabase.from('videos').select('id', { count: 'exact', head: true }).eq('status', 'pending').then((r) => r.count ?? 0),
      // Mêmes personnes que la liste : une candidature restée « en attente » chez quelqu'un devenu administrateur n'est plus à examiner
      supabase.from('profiles').select('id, instructors!instructors_profile_id_fkey!inner(application_status)', { count: 'exact', head: true })
        .eq('role', 'instructor').eq('instructors.application_status', 'pending').then((r) => { must(r); return r.count ?? 0; }),
    ]);
    return { ...(stats as Stats), pending_instructors: candidates, pending_students: Number(pendingStudents), reports, pendingVideos };
  }, []);
  const { busy, run } = useAction();
  if (loading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;
  const maxWeek = Math.max(1, ...data.weekly_activity.map((w) => Math.max(w.submissions, w.enrollments)));

  return (
    <>
      <PageHeader title="Tableau de bord" subtitle="Vue d’ensemble de la plateforme Khoulé Éducation."
        actions={<Button variant="secondary" loading={busy} onClick={() => void run(downloadBackup,
          'Sauvegarde téléchargée, sans les fichiers déposés ni les mots de passe. Conservez-la en lieu sûr : elle contient des données personnelles.')}>
          <Icon name="download" /> Télécharger une sauvegarde</Button>} />
      {data.pending_students > 0 && (
        <div className="alert alert-info">
          <span><Icon name="group" /> <strong>{data.pending_students}</strong> compte(s) élève en attente de validation.</span>
          <Link to="/admin/personnes?statut=pending" className="btn btn-primary">Valider</Link>
        </div>
      )}
      {data.pendingVideos > 0 && (
        <div className="alert alert-info">
          <span><Icon name="movie" /> <strong>{data.pendingVideos}</strong> vidéo(s) de cours à valider.</span>
          <Link to="/videos?espace=validation" className="btn btn-primary">Examiner</Link>
        </div>
      )}
      {data.pending_instructors > 0 && (
        <div className="alert alert-info">
          <span><Icon name="co_present" /> <strong>{data.pending_instructors}</strong> candidature(s) d’intervenant en attente.</span>
          <Link to="/admin/personnes?type=inst_scolaire" className="btn btn-primary">Examiner</Link>
        </div>
      )}
      {data.reports > 0 && (
        <div className="alert alert-error">
          <span><Icon name="flag" /> <strong>{data.reports}</strong> signalement(s) à examiner.</span>
          <Link to="/admin/moderation?onglet=signalements" className="btn btn-primary">Examiner</Link>
        </div>
      )}
      <div className="stats">
        <StatCard icon="group" label="Élèves actifs" value={data.students} />
        <StatCard icon="co_present" label="Intervenants" value={data.instructors} tone="blue" hint={`${data.pending_instructors} en attente`} />
        <StatCard icon="menu_book" label="Cours publiés" value={data.courses_published} tone="gold" hint={`${data.courses_draft} brouillon(s)`} />
        <StatCard icon="how_to_reg" label="Inscriptions aux cours" value={data.enrollments} tone="clay" />
        <StatCard icon="calendar_month" label="Séances à venir" value={data.upcoming_sessions} />
        <StatCard icon="assignment" label="Devoirs rendus (30 j)" value={data.submissions_30d} tone="blue" />
        <StatCard icon="task_alt" label="Copies à corriger" value={data.pending_corrections} tone="gold" />
        <StatCard icon="help" label="Questions sans réponse" value={data.questions_open} tone="clay" />
      </div>

      <Card title="Accès rapide">
        <div className="quick-grid">
          {([
            { to: '/admin/personnes?type=inst_scolaire', icon: 'co_present', title: 'Valider les candidatures', hint: 'Intervenants en attente', count: data.pending_instructors },
            { to: '/admin/personnes', icon: 'group', title: 'Gérer les comptes', hint: 'Fiches, statuts, rôles' },
            { to: '/admin/affectations', icon: 'assignment_ind', title: 'Affecter les intervenants', hint: 'Classes et matières' },
            { to: '/admin/cours', icon: 'menu_book', title: 'Tous les cours', hint: 'Créer, publier, archiver' },
            { to: '/documents', icon: 'upload_file', title: 'Documents & annales', hint: 'Déposer, consulter, supprimer' },
            { to: '/intervenant/corrections', icon: 'task_alt', title: 'Corrections & notes', hint: 'Copies à corriger', count: data.pending_corrections },
            { to: '/questions', icon: 'help', title: 'Questions des élèves', hint: 'Sans réponse', count: data.questions_open },
            { to: '/calendrier', icon: 'calendar_month', title: 'Calendrier', hint: 'Séances de la semaine' },
            { to: '/admin/annonces', icon: 'campaign', title: 'Publier une annonce', hint: 'Tous, élèves, une classe…' },
            { to: '/admin/referentiel', icon: 'apartment', title: 'Classes & matières', hint: 'Programme par niveau' },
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
        <Card title="Élèves par classe"><BarList items={data.students_by_class} /></Card>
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
