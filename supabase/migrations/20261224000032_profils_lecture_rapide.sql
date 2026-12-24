-- =====================================================================
-- Lecture des profils plus rapide, à droits strictement égaux (vérifié par les tests, compte par compte).
-- can_see_profile() était appelée une fois par ligne : la page Messages d'un intervenant attendait plusieurs
-- secondes avec des milliers de comptes. La liste des profils visibles est désormais calculée une seule fois.
-- can_see_profile() reste utilisée ailleurs et ne change pas.
-- Retour arrière : supabase/inverses/20261224000032_profils_lecture_rapide.sql
-- =====================================================================
create function public.my_visible_profile_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  -- Compte actif : administrateurs et intervenants validés
  select p.id from public.profiles p left join public.instructors i on i.profile_id = p.id
   where (select public.auth_role()) is not null and p.status = 'active'
     and (p.role = 'admin' or (p.role = 'instructor' and i.application_status = 'approved'))
  union
  -- Intervenant : inscrits à ses cours
  select e.student_id from public.enrollments e join public.courses c on c.id = e.course_id
   where (select public.is_active_instructor()) and c.instructor_id = (select auth.uid())
  union
  -- Équipe d'un établissement : élèves de ses classes
  select s.profile_id from public.students s join public.school_staff st on st.school_id = s.school_id
   where (select public.auth_role()) is not null and st.user_id = (select auth.uid())
     and (st.scope = 'school' or s.class_id = any (st.class_ids))
  union
  -- Élève : camarades de ses cours
  select other.student_id from public.enrollments mine join public.enrollments other on other.course_id = mine.course_id
   where (select public.is_active_student()) and mine.student_id = (select auth.uid())
     and mine.status = 'active' and other.status = 'active'
$$;
revoke execute on function public.my_visible_profile_ids() from public, anon;
grant execute on function public.my_visible_profile_ids() to authenticated;

drop policy profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()) or id in (select public.my_visible_profile_ids()));
