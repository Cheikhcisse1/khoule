import { useState } from 'react';
import { Link } from 'react-router';
import { must, supabase } from '../../lib/supabase';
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

// Tables exportées dans la sauvegarde (l'administrateur les lit toutes grâce à la RLS)
const BACKUP_TABLES = [
  'profiles', 'students', 'instructors', 'instructor_contacts', 'instructor_availabilities', 'classes', 'subjects',
  'class_subjects', 'teaching_assignments', 'courses', 'schedules', 'course_sessions', 'enrollments', 'lessons',
  'course_materials', 'lesson_progress', 'exercises', 'assignments', 'submissions', 'corrections', 'grades',
  'questions', 'answers', 'messages', 'announcements', 'library_documents',
  'quizzes', 'quiz_questions', 'quiz_answer_keys', 'quiz_attempts', 'content_reports',
  'videos', 'video_categories', 'video_courses', 'video_resources', 'video_paths', 'video_path_items',
];

/** Télécharge toutes les données de la plateforme dans un fichier JSON daté. */
async function downloadBackup() {
  const backup: Record<string, unknown[]> = {};
  for (const table of BACKUP_TABLES) {
    const rows: unknown[] = [];
    for (let from = 0; ; from += 1000) {
      const page = must(await supabase.from(table).select('*').range(from, from + 999)) as unknown[];
      rows.push(...page);
      if (page.length < 1000) break;
    }
    backup[table] = rows;
  }
  const blob = new Blob([JSON.stringify({ exported_at: new Date().toISOString(), tables: backup }, null, 1)],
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
    const [stats, pendingStudents, reports, pendingVideos] = await Promise.all([
      supabase.rpc('admin_stats').then(must),
      supabase.rpc('pending_students_count').then(must),
      supabase.from('content_reports').select('id', { count: 'exact', head: true }).eq('status', 'open').then((r) => { must(r); return r.count ?? 0; }),
      supabase.from('videos').select('id', { count: 'exact', head: true }).eq('status', 'pending').then((r) => r.count ?? 0),
    ]);
    return { ...(stats as Stats), pending_students: Number(pendingStudents), reports, pendingVideos };
  }, []);
  const { busy, run } = useAction();
  if (loading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;
  const maxWeek = Math.max(1, ...data.weekly_activity.map((w) => Math.max(w.submissions, w.enrollments)));

  return (
    <>
      <PageHeader title="Tableau de bord" subtitle="Vue d’ensemble de la plateforme Khoulé Éducation."
        actions={<Button variant="secondary" loading={busy} onClick={() => void run(downloadBackup,
          'Sauvegarde téléchargée. Conservez ce fichier en lieu sûr : il contient des données personnelles.')}>
          <Icon name="download" /> Télécharger une sauvegarde</Button>} />
      {data.pending_students > 0 && (
        <div className="alert alert-info">
          <span><Icon name="group" /> <strong>{data.pending_students}</strong> compte(s) élève en attente de validation.</span>
          <Link to="/admin/utilisateurs" className="btn btn-primary">Valider</Link>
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
          <Link to="/admin/utilisateurs" className="btn btn-primary">Examiner</Link>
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
        <StatCard icon="how_to_reg" label="Inscriptions" value={data.enrollments} tone="clay" />
        <StatCard icon="calendar_month" label="Séances à venir" value={data.upcoming_sessions} />
        <StatCard icon="assignment" label="Devoirs rendus (30 j)" value={data.submissions_30d} tone="blue" />
        <StatCard icon="task_alt" label="Copies à corriger" value={data.pending_corrections} tone="gold" />
        <StatCard icon="help" label="Questions sans réponse" value={data.questions_open} tone="clay" />
      </div>

      <Card title="Accès rapide">
        <div className="quick-grid">
          {([
            { to: '/admin/utilisateurs', icon: 'co_present', title: 'Valider les candidatures', hint: 'Intervenants en attente', count: data.pending_instructors },
            { to: '/admin/utilisateurs', icon: 'group', title: 'Gérer les comptes', hint: 'Modifier, suspendre, rôles' },
            { to: '/admin/affectations', icon: 'assignment_ind', title: 'Affecter les intervenants', hint: 'Classes et matières' },
            { to: '/admin/cours', icon: 'menu_book', title: 'Tous les cours', hint: 'Créer, publier, archiver' },
            { to: '/documents', icon: 'upload_file', title: 'Documents & annales', hint: 'Déposer, consulter, supprimer' },
            { to: '/intervenant/corrections', icon: 'task_alt', title: 'Corrections & notes', hint: 'Copies à corriger', count: data.pending_corrections },
            { to: '/questions', icon: 'help', title: 'Questions des élèves', hint: 'Sans réponse', count: data.questions_open },
            { to: '/calendrier', icon: 'calendar_month', title: 'Calendrier', hint: 'Séances de la semaine' },
            { to: '/admin/annonces', icon: 'campaign', title: 'Publier une annonce', hint: 'Tous, élèves, une classe…' },
            { to: '/admin/referentiel', icon: 'apartment', title: 'Classes & matières', hint: 'Programme par niveau' },
            { to: '/admin/moderation', icon: 'shield', title: 'Modération', hint: 'Signalements, questions, discussions', count: data.reports },
            { to: '/messages', icon: 'chat', title: 'Messagerie', hint: 'Écrire à un membre' },
            { to: '/recherche', icon: 'search', title: 'Recherche', hint: 'Cours, matières, intervenants' },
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
          <div className="weekchart" role="img" aria-label="Devoirs rendus et inscriptions par semaine">
            {data.weekly_activity.map((w) => (
              <div key={w.week} className="weekchart-col">
                <div className="weekchart-bars">
                  <span className="wb wb-a" style={{ height: `${(w.submissions / maxWeek) * 100}%` }} title={`${w.submissions} devoirs`} />
                  <span className="wb wb-b" style={{ height: `${(w.enrollments / maxWeek) * 100}%` }} title={`${w.enrollments} inscriptions`} />
                </div>
                <span className="small muted">{w.week}</span>
              </div>
            ))}
          </div>
          <div className="legend"><span><i className="wb-a" /> Devoirs rendus</span><span><i className="wb-b" /> Inscriptions</span></div>
        </Card>
      </div>
    </>
  );
}
