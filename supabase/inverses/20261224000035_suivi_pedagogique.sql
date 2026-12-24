-- Annule la migration 35. Aucune donnée n'est perdue : elle n'ajoute que des calculs.
-- Remettre avant cela en ligne le site d'avant le lot 4.
drop function public.content_ranking(date, date), public.teaching_activity(date, date, uuid), public.results_overview(uuid),
  public.students_to_support(text, uuid, smallint, smallint, integer), public.course_difficulties(uuid), public.student_subject_progress(uuid),
  public.subject_results(uuid[], uuid[]), public.followed_courses(uuid[], uuid[]), public.difficulty_rule();
create or replace function public.submission_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.status := 'submitted';
    new.submitted_at := now();
  elsif auth.uid() is not null and not public.can_manage_course(public.assignment_course(new.assignment_id)) then
    -- l'élève ne peut modifier ni le statut ni le devoir visé
    new.status := old.status;
    new.assignment_id := old.assignment_id;
    new.student_id := old.student_id;
  end if;
  return new;
end $$;
