-- =============================================================================
-- Khoulé Éducation — 28. Lecture plus rapide des questions et des discussions de cours
--  * Les règles de lecture de questions et messages appelaient can_access_course() pour chaque
--    ligne. Elles comparent maintenant le cours à la liste des cours accessibles, calculée une
--    seule fois par requête. Les droits sont les mêmes : supabase/tests/rls_test_p4.sql vérifie
--    que la liste et can_access_course() donnent le même résultat pour chaque compte et chaque cours.
--  * Deux index pour des recherches faites à chaque suppression de leçon ou de compte.
-- Aucune donnée n'est modifiée. Retour arrière : recréer les deux règles de la migration 3,
-- puis supprimer la fonction et les deux index.
-- =============================================================================

-- Même définition que can_access_course() : administration, intervenant du cours,
-- équipe de l'école concernée, élève inscrit à un cours publié.
create function public.my_course_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select c.id from public.courses c
  where (select public.is_admin())
     or (c.instructor_id = (select auth.uid()) and (select public.is_active_instructor()))
     or (c.school_id is not null and (select public.auth_role()) is not null and exists (
           select 1 from public.school_staff st
           where st.school_id = c.school_id and st.user_id = (select auth.uid())
             and (st.scope = 'school' or c.class_id = any (st.class_ids))))
     or (c.status = 'published' and (select public.is_active_student()) and exists (
           select 1 from public.enrollments e
           where e.course_id = c.id and e.student_id = (select auth.uid()) and e.status = 'active'))
$$;
revoke all on function public.my_course_ids() from public, anon;
grant execute on function public.my_course_ids() to authenticated;

alter policy questions_read on public.questions
  using (course_id in (select public.my_course_ids())
         and (not is_hidden or author_id = (select auth.uid()) or public.can_manage_course(course_id)));

alter policy messages_read on public.messages
  using (sender_id = (select auth.uid()) or recipient_id = (select auth.uid()) or (select public.is_admin())
         or (course_id is not null and course_id in (select public.my_course_ids())
             and (not is_hidden or public.can_manage_course(course_id))));

create index lesson_progress_lesson_idx on public.lesson_progress (lesson_id);
create index answers_author_idx on public.answers (author_id);
