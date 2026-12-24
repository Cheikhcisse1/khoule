import { Suspense, useEffect } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router';
import { RequireRole } from './auth/RequireRole';
import { homeFor, useAuth } from './auth/AuthProvider';
import { Layout } from './components/Layout';
import { FullPageSpinner } from './components/ui';
import { PageBoundary } from './components/PageBoundary';
import { lazyPage as lazy } from './lib/lazyPage';
import { Landing } from './pages/Landing';
import { MfaChallenge, MfaSetup } from './components/Mfa';
import { isConfigured, mayHaveSession } from './lib/supabase';
import { SetupNotice } from './pages/SetupNotice';

// Chaque page est chargée à la demande : le premier affichage reste léger sur une connexion 3G
const PrivacyPage = lazy(() => import('./pages/PrivacyPage').then((m) => ({ default: m.PrivacyPage })));
const Login = lazy(() => import('./pages/Login').then((m) => ({ default: m.Login })));
const Register = lazy(() => import('./pages/Register').then((m) => ({ default: m.Register })));
const ForgotPassword = lazy(() => import('./pages/PasswordPages').then((m) => ({ default: m.ForgotPassword })));
const ResetPassword = lazy(() => import('./pages/PasswordPages').then((m) => ({ default: m.ResetPassword })));
const Suspended = lazy(() => import('./pages/Suspended').then((m) => ({ default: m.Suspended })));
const Application = lazy(() => import('./pages/instructor/Application').then((m) => ({ default: m.Application })));
const PendingStudent = lazy(() => import('./pages/student/PendingStudent').then((m) => ({ default: m.PendingStudent })));
const StudentDashboard = lazy(() => import('./pages/student/StudentDashboard').then((m) => ({ default: m.StudentDashboard })));
const StudentCourses = lazy(() => import('./pages/student/StudentCourses').then((m) => ({ default: m.StudentCourses })));
const StudentAssignments = lazy(() => import('./pages/student/StudentAssignments').then((m) => ({ default: m.StudentAssignments })));
const StudentGrades = lazy(() => import('./pages/student/StudentGrades').then((m) => ({ default: m.StudentGrades })));
const InstructorDashboard = lazy(() => import('./pages/instructor/InstructorDashboard').then((m) => ({ default: m.InstructorDashboard })));
const InstructorCourses = lazy(() => import('./pages/instructor/InstructorCourses').then((m) => ({ default: m.InstructorCourses })));
const Followup = lazy(() => import('./pages/instructor/Followup').then((m) => ({ default: m.Followup })));
const Pedagogy = lazy(() => import('./pages/admin/Pedagogy').then((m) => ({ default: m.Pedagogy })));
const Corrections = lazy(() => import('./pages/instructor/Corrections').then((m) => ({ default: m.Corrections })));
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard').then((m) => ({ default: m.AdminDashboard })));
const Enrollments = lazy(() => import('./pages/admin/Enrollments').then((m) => ({ default: m.Enrollments })));
const People = lazy(() => import('./pages/admin/People').then((m) => ({ default: m.People })));
const PersonPage = lazy(() => import('./pages/admin/PersonPage').then((m) => ({ default: m.PersonPage })));
const Automations = lazy(() => import('./pages/admin/Automations').then((m) => ({ default: m.Automations })));
const AiUsagePage = lazy(() => import('./pages/admin/AiUsage').then((m) => ({ default: m.AiUsagePage })));
const ParentSpace = lazy(() => import('./pages/parent/ParentSpace').then((m) => ({ default: m.ParentSpace })));
const AuditLog = lazy(() => import('./pages/admin/AuditLog').then((m) => ({ default: m.AuditLog })));
const AdminReferential = lazy(() => import('./pages/admin/AdminReferential').then((m) => ({ default: m.AdminReferential })));
const AdminAssignments = lazy(() => import('./pages/admin/AdminAssignments').then((m) => ({ default: m.AdminAssignments })));
const AdminCourses = lazy(() => import('./pages/admin/AdminCourses').then((m) => ({ default: m.AdminCourses })));
const AdminAnnouncements = lazy(() => import('./pages/admin/AdminAnnouncements').then((m) => ({ default: m.AdminAnnouncements })));
const AdminModeration = lazy(() => import('./pages/admin/AdminModeration').then((m) => ({ default: m.AdminModeration })));
const CoursePage = lazy(() => import('./pages/CoursePage').then((m) => ({ default: m.CoursePage })));
const CalendarPage = lazy(() => import('./pages/CalendarPage').then((m) => ({ default: m.CalendarPage })));
const QuestionsPage = lazy(() => import('./pages/QuestionsPage').then((m) => ({ default: m.QuestionsPage })));
const QuestionDetail = lazy(() => import('./pages/QuestionDetail').then((m) => ({ default: m.QuestionDetail })));
const MessagesPage = lazy(() => import('./pages/MessagesPage').then((m) => ({ default: m.MessagesPage })));
const AnnouncementsPage = lazy(() => import('./pages/AnnouncementsPage').then((m) => ({ default: m.AnnouncementsPage })));
const SearchPage = lazy(() => import('./pages/SearchPage').then((m) => ({ default: m.SearchPage })));
const ProfilePage = lazy(() => import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage })));
const InstructorPublicPage = lazy(() => import('./pages/InstructorPublicPage').then((m) => ({ default: m.InstructorPublicPage })));
const LibraryPage = lazy(() => import('./pages/LibraryPage').then((m) => ({ default: m.LibraryPage })));
const VideosPage = lazy(() => import('./pages/videos/VideosPage').then((m) => ({ default: m.VideosPage })));
const VideoPage = lazy(() => import('./pages/videos/VideoPage').then((m) => ({ default: m.VideoPage })));
const VideoFormPage = lazy(() => import('./pages/videos/VideoFormPage').then((m) => ({ default: m.VideoFormPage })));
const PathPage = lazy(() => import('./pages/videos/Paths').then((m) => ({ default: m.PathPage })));
const QuizPage = lazy(() => import('./pages/QuizPage').then((m) => ({ default: m.QuizPage })));
const FavoritesPage = lazy(() => import('./pages/FavoritesPage').then((m) => ({ default: m.FavoritesPage })));
const AssistantPage = lazy(() => import('./pages/AssistantPage').then((m) => ({ default: m.AssistantPage })));
const SchoolSpace = lazy(() => import('./pages/SchoolSpace').then((m) => ({ default: m.SchoolSpace })));
const AdminSchools = lazy(() => import('./pages/admin/AdminSchools').then((m) => ({ default: m.AdminSchools })));
const InstructorRoll = lazy(() => import('./pages/instructor/VieClasse').then((m) => ({ default: m.InstructorRoll })));
const InstructorPlanning = lazy(() => import('./pages/instructor/VieClasse').then((m) => ({ default: m.InstructorPlanning })));

function Home() {
  const { session, profile, loading } = useAuth();
  // Visiteur sans session : l'accueil s'affiche sans attendre la vérification du compte
  if (loading) return mayHaveSession ? <FullPageSpinner /> : <Landing />;
  if (session && profile) return <Navigate to={homeFor(profile)} replace />;
  return <Landing />;
}

/** Adresse de référence de chaque page : sans elle, Google prend l'inscription ou la confidentialité pour des copies de l'accueil. */
function useCanonical() {
  const { pathname } = useLocation();
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (link) link.href = new URL(pathname, link.href).href;
  }, [pathname]);
}

export default function App() {
  const { session, mfaRequired, mfaMissing } = useAuth();
  const { pathname } = useLocation();
  useCanonical();
  if (!isConfigured) return <SetupNotice />;
  // Vérification en deux étapes activée : le code est demandé avant tout accès
  if (session && mfaRequired) return <MfaChallenge />;
  // Administrateur sans vérification en deux étapes : il l'active avant d'entrer
  if (session && mfaMissing) return <MfaSetup />;

  return (
    <PageBoundary path={pathname}>
    <Suspense fallback={<FullPageSpinner />}>
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/connexion" element={<Login />} />
      <Route path="/confidentialite" element={<PrivacyPage />} />
      <Route path="/inscription" element={<Register />} />
      <Route path="/mot-de-passe-oublie" element={<ForgotPassword />} />
      <Route path="/nouveau-mot-de-passe" element={<ResetPassword />} />
      <Route path="/compte-suspendu" element={<Suspended />} />
      <Route path="/en-attente" element={
        <RequireRole roles={['student']} allowPending><PendingStudent /></RequireRole>
      } />
      <Route path="/candidature" element={
        <RequireRole roles={['instructor']} allowPending><Application /></RequireRole>
      } />

      <Route element={<RequireRole><Layout /></RequireRole>}>
        {/* Élève */}
        <Route path="/eleve" element={<RequireRole roles={['student']}><StudentDashboard /></RequireRole>} />
        <Route path="/eleve/cours" element={<RequireRole roles={['student']}><StudentCourses /></RequireRole>} />
        <Route path="/eleve/devoirs" element={<RequireRole roles={['student']}><StudentAssignments /></RequireRole>} />
        <Route path="/eleve/notes" element={<RequireRole roles={['student']}><StudentGrades /></RequireRole>} />

        {/* Intervenant */}
        <Route path="/intervenant" element={<RequireRole roles={['instructor']}><InstructorDashboard /></RequireRole>} />
        <Route path="/intervenant/cours" element={<RequireRole roles={['instructor']}><InstructorCourses /></RequireRole>} />
        <Route path="/intervenant/appel" element={<RequireRole roles={['instructor']}><InstructorRoll /></RequireRole>} />
        <Route path="/intervenant/planning" element={<RequireRole roles={['instructor']}><InstructorPlanning /></RequireRole>} />
        <Route path="/intervenant/corrections" element={<RequireRole roles={['instructor', 'admin']}><Corrections /></RequireRole>} />
        <Route path="/intervenant/suivi" element={<RequireRole roles={['instructor']}><Followup /></RequireRole>} />

        {/* Administration */}
        <Route path="/admin" element={<RequireRole roles={['admin']}><AdminDashboard /></RequireRole>} />
        <Route path="/admin/inscriptions" element={<RequireRole roles={['admin']}><Enrollments /></RequireRole>} />
        <Route path="/admin/personnes" element={<RequireRole roles={['admin']}><People /></RequireRole>} />
        <Route path="/admin/personnes/:id" element={<RequireRole roles={['admin']}><PersonPage /></RequireRole>} />
        {/* Aussi pour le responsable pédagogique : la page vérifie ce titre, et la base ne lui donne que des totaux */}
        <Route path="/admin/suivi" element={<RequireRole roles={['admin', 'instructor']}><Pedagogy /></RequireRole>} />
        <Route path="/admin/journal" element={<RequireRole roles={['admin']}><AuditLog /></RequireRole>} />
        <Route path="/admin/automatisations" element={<RequireRole roles={['admin', 'instructor']}><Automations /></RequireRole>} />
        <Route path="/admin/ia" element={<RequireRole roles={['admin', 'instructor']}><AiUsagePage /></RequireRole>} />
        {/* Ancienne adresse, encore citée par les notifications */}
        <Route path="/admin/utilisateurs" element={<Navigate to="/admin/inscriptions" replace />} />
        <Route path="/admin/referentiel" element={<RequireRole roles={['admin']}><AdminReferential /></RequireRole>} />
        <Route path="/admin/affectations" element={<RequireRole roles={['admin']}><AdminAssignments /></RequireRole>} />
        <Route path="/admin/cours" element={<RequireRole roles={['admin']}><AdminCourses /></RequireRole>} />
        <Route path="/admin/annonces" element={<RequireRole roles={['admin']}><AdminAnnouncements /></RequireRole>} />
        <Route path="/admin/moderation" element={<RequireRole roles={['admin']}><AdminModeration /></RequireRole>} />

        {/* Parent : son espace, les annonces et son profil. Le reste lui est fermé, ici comme dans la base */}
        <Route path="/parent" element={<RequireRole roles={['parent']}><ParentSpace /></RequireRole>} />
        <Route path="/annonces" element={<AnnouncementsPage />} />
        <Route path="/profil" element={<ProfilePage />} />

        {/* Commun aux élèves, aux intervenants et à l'administration */}
        <Route element={<RequireRole roles={['student', 'instructor', 'admin']}><Outlet /></RequireRole>}>
          <Route path="/cours/:id" element={<CoursePage />} />
          <Route path="/quiz/:id" element={<QuizPage />} />
          <Route path="/favoris" element={<FavoritesPage />} />
          <Route path="/calendrier" element={<CalendarPage />} />
          <Route path="/questions" element={<QuestionsPage />} />
          <Route path="/questions/:id" element={<QuestionDetail />} />
          <Route path="/messages" element={<MessagesPage />} />
          <Route path="/documents" element={<LibraryPage />} />
          <Route path="/videos" element={<VideosPage />} />
          <Route path="/videos/nouvelle" element={<VideoFormPage />} />
          <Route path="/videos/parcours/:id" element={<PathPage />} />
          <Route path="/videos/:id" element={<VideoPage />} />
          <Route path="/videos/:id/modifier" element={<VideoFormPage />} />
          <Route path="/ecole" element={<SchoolSpace />} />
          <Route path="/admin/ecoles" element={<RequireRole roles={['admin']}><AdminSchools /></RequireRole>} />
          <Route path="/assistant" element={<RequireRole roles={['student', 'instructor', 'admin']}><AssistantPage /></RequireRole>} />
          <Route path="/recherche" element={<SearchPage />} />
          <Route path="/intervenants/:id" element={<InstructorPublicPage />} />
        </Route>
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
    </PageBoundary>
  );
}
