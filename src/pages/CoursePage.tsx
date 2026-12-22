import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { must, supabase } from '../lib/supabase';
import { useLoad } from '../lib/hooks';
import { COURSE_SELECT } from '../lib/queries';
import { CourseLiveControl, LiveNowButton } from '../components/LiveNow';
import { COURSE_FORMAT, COURSE_STATUS, fullName } from '../lib/format';
import { readable } from '../lib/color';
import { covers, useMySchools } from '../lib/schools';
import type { Course } from '../lib/types';
import { Icon } from '../components/Icon';
import { Badge, Button, Card, Empty, ErrorBox, RichText, Spinner, Tabs, useAction, usePageTitle, type TabItem } from '../components/ui';
import { ExercisesPanel, LessonsPanel, MaterialsPanel } from '../components/course/ContentPanels';
import { VideosPanel } from '../components/course/VideosPanel';
import { QuizPanel } from '../components/course/QuizPanel';
import { FavoriteButton } from '../components/Favorite';
import { SessionsPanel } from '../components/course/SessionsPanel';
import { QuestionsPanel } from '../components/course/QuestionsPanel';
import { DiscussionPanel } from '../components/course/DiscussionPanel';
import { StudentsPanel } from '../components/course/StudentsPanel';
import { CourseSettingsPanel } from '../components/course/CourseSettingsPanel';

const TABS = ['lessons', 'videos', 'materials', 'exercises', 'quiz', 'sessions', 'questions', 'discussion', 'students', 'settings'] as const;
type Tab = typeof TABS[number];

export function CoursePage() {
  const { id } = useParams();
  const { profile } = useAuth();
  const uid = profile!.id;
  const isAdmin = profile!.role === 'admin';
  // Lien direct vers un onglet : /cours/<id>?onglet=quiz
  const [params] = useSearchParams();
  const asked = TABS.find((t) => t === params.get('onglet'));
  const [tab, setTab] = useState<Tab>(asked ?? 'lessons');
  useEffect(() => { if (asked) setTab(asked); }, [asked]);
  const [liveKey, setLiveKey] = useState(0);
  const { run, busy } = useAction();
  const { data: mySchools } = useMySchools(uid);

  const { data, error, loading, reload } = useLoad(async () => {
    const course = must(await supabase.from('courses').select(COURSE_SELECT).eq('id', id!).maybeSingle()) as unknown as Course | null;
    let enrolled = false;
    if (course && profile!.role === 'student') {
      const { data: e } = await supabase.from('enrollments').select('status').eq('course_id', course.id).eq('student_id', uid).maybeSingle();
      enrolled = e?.status === 'active';
    }
    return { course, enrolled };
  }, [id, uid]);

  usePageTitle(data?.course?.title);

  if (loading) return <Spinner />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data?.course) return <Card><Empty icon="lock" title="Cours introuvable ou non accessible">
    <Link to="/">Retour à l’accueil</Link></Empty></Card>;

  const { course, enrolled } = data;
  // La direction de l'établissement gère aussi les cours de son école (la base le vérifie)
  const manage = isAdmin || course.instructor_id === uid
    || (!!course.school_id && covers(mySchools?.find((m) => m.school_id === course.school_id), course.class_id));
  const hasAccess = manage || enrolled;
  const color = readable(course.subject?.color ?? '#188038');

  const enroll = () => run(async () => {
    must(await supabase.from('enrollments').upsert({ course_id: course.id, student_id: uid, status: 'active' }, { onConflict: 'course_id,student_id' }));
    await reload();
  }, 'Bienvenue dans ce cours !');

  const leave = () => run(async () => {
    must(await supabase.from('enrollments').update({ status: 'dropped' }).eq('course_id', course.id).eq('student_id', uid));
    await reload();
  }, 'Vous avez quitté ce cours.');

  const staffTabs: TabItem<Tab>[] = [{ id: 'students', icon: 'group', label: 'Élèves' }, { id: 'settings', icon: 'settings', label: 'Paramètres' }];
  const tabs: TabItem<Tab>[] = [
    { id: 'lessons', icon: 'menu_book', label: 'Leçons' },
    { id: 'videos', icon: 'movie', label: 'Vidéos' },
    { id: 'materials', icon: 'folder_open', label: 'Supports' },
    { id: 'exercises', icon: 'assignment', label: manage ? 'Exercices & devoirs' : 'Exercices' },
    { id: 'quiz', icon: 'quiz', label: 'Quiz' },
    { id: 'sessions', icon: 'calendar_month', label: 'Séances' },
    { id: 'questions', icon: 'help', label: 'Questions' },
    { id: 'discussion', icon: 'chat', label: 'Discussion' },
    ...(manage ? staffTabs : []),
  ];
  const panelProps = { course, manage, userId: uid };

  return (
    <>
      <header className="course-hero" style={{ ['--accent' as string]: color }}>
        <div>
          <div className="row">
            <Badge color={color}>{course.subject?.name}</Badge>
            <Badge>{course.class?.name}</Badge>
            {course.format && course.format !== 'cours' && <Badge tone="info">{COURSE_FORMAT[course.format]}</Badge>}
            {course.school && <Badge tone="warning"><Icon name="apartment" /> {course.school.name}</Badge>}
            {course.program && <Badge tone="info"><Icon name="explore" /> {course.program.name}</Badge>}
            {course.status !== 'published' && <Badge tone="warning">{COURSE_STATUS[course.status]}</Badge>}
          </div>
          <h1>{course.title}</h1>
          <p><Icon name="co_present" /> <Link to={`/intervenants/${course.instructor_id}`}>{fullName(course.instructor)}</Link></p>
        </div>
        <div className="row">
          <FavoriteButton kind="course" id={course.id} title={course.title} withLabel />
          {(enrolled || manage) && <Link className="btn btn-secondary" to={`/assistant?cours=${course.id}`}><Icon name="smart_toy" /> {profile!.role === 'student' ? 'Coup de pouce' : 'Assistant IA'}</Link>}
          {manage && <LiveNowButton courseId={course.id} label="Démarrer le direct" onStarted={() => setLiveKey((k) => k + 1)} />}
          {profile!.role === 'student' && (
            enrolled
              ? <Button variant="ghost" onClick={() => window.confirm('Quitter ce cours ?') && void leave()}>Quitter le cours</Button>
              : <Button loading={busy} onClick={() => void enroll()}>S’inscrire à ce cours</Button>
          )}
        </div>
      </header>

      {manage && <CourseLiveControl courseId={course.id} userId={uid} refreshKey={liveKey} />}
      {course.description && <Card><RichText text={course.description} /></Card>}

      {hasAccess ? (
        <>
          <Tabs tabs={tabs} value={tab} onChange={setTab} />
          <div className="tab-panel">
            {tab === 'lessons' && <LessonsPanel {...panelProps} />}
            {tab === 'videos' && <VideosPanel {...panelProps} />}
            {tab === 'materials' && <MaterialsPanel {...panelProps} />}
            {tab === 'exercises' && <ExercisesPanel {...panelProps} />}
            {tab === 'quiz' && <QuizPanel {...panelProps} />}
            {tab === 'sessions' && <SessionsPanel {...panelProps} />}
            {tab === 'questions' && <QuestionsPanel {...panelProps} />}
            {tab === 'discussion' && <DiscussionPanel {...panelProps} />}
            {tab === 'students' && manage && <StudentsPanel {...panelProps} isAdmin={isAdmin} />}
            {tab === 'settings' && manage && <CourseSettingsPanel {...panelProps} isAdmin={isAdmin} onSaved={reload} />}
          </div>
        </>
      ) : (
        <Card title="Séances prévues">
          <SessionsPanel {...panelProps} />
          {profile!.role === 'student' && <p className="muted">Inscrivez-vous pour accéder aux leçons, supports, exercices et à la discussion.</p>}
        </Card>
      )}
    </>
  );
}
