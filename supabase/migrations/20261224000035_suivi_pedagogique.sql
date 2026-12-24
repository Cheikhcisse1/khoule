-- =====================================================================
-- CRM, lot 4 : suivi pédagogique (docs/ARCHITECTURE_CRM.md, 5.6 et 5.8).
-- Aucune table : tout est calculé à partir des notes, des quiz et des leçons. Une difficulté n'est écrite nulle part ;
-- elle disparaît d'elle-même quand les résultats remontent, et l'élève ne la voit pas affichée.
-- Retour arrière : supabase/inverses/20261224000035_suivi_pedagogique.sql
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Calculs internes (non appelables depuis l'application)
-- ---------------------------------------------------------------------
-- La règle, à un seul endroit : au moins 3 travaux notés dans la matière, et moyenne des 5 derniers sous 10/20.
create function public.difficulty_rule() returns table (min_works integer, last_works integer, threshold numeric)
language sql immutable set search_path = '' as $$ select 3, 5, 10::numeric $$;

-- Cours publiés effectivement suivis. Un paramètre nul veut dire « tous ».
create function public.followed_courses(p_students uuid[], p_courses uuid[])
returns table (student_id uuid, course_id uuid, subject_id smallint, title text)
language sql stable security definer set search_path = '' as $$
  select e.student_id, c.id, c.subject_id, c.title
  from public.enrollments e
  join public.courses c on c.id = e.course_id and c.status = 'published'
  where e.status = 'active'
    and (p_students is null or e.student_id = any (p_students))
    and (p_courses is null or e.course_id = any (p_courses))
$$;

-- Résultats d'un élève dans une matière. Travail noté = devoir corrigé, ou quiz publié (son meilleur essai, pour que refaire un quiz compte).
create function public.subject_results(p_students uuid[], p_courses uuid[])
returns table (student_id uuid, subject_id smallint, courses bigint, lessons_done bigint, lessons_total bigint,
               works bigint, average numeric, recent numeric, last_notes numeric[], difficulty boolean)
language sql stable security definer set search_path = '' as $$
  with followed as materialized (
    select * from public.followed_courses(p_students, p_courses)
  ), works as (
    select f.student_id, f.subject_id, g.id as ref, g.created_at as at, g.score / g.max_score * 20 as note
    from followed f join public.grades g on g.student_id = f.student_id and g.course_id = f.course_id
    union all
    select f.student_id, f.subject_id, q.id, max(t.submitted_at), max(t.score / t.max_score) * 20
    from followed f
    join public.quizzes q on q.course_id = f.course_id and q.published
    join public.quiz_attempts t on t.quiz_id = q.id and t.student_id = f.student_id
    group by f.student_id, f.subject_id, q.id
  ), ranked as (
    select w.*, row_number() over (partition by w.student_id, w.subject_id order by w.at desc, w.ref) as place from works w
  ), marks as (
    select k.student_id, k.subject_id, count(*) as works, round(avg(k.note), 1) as average,
           round(avg(k.note) filter (where k.place <= r.last_works), 1) as recent,
           array_agg(round(k.note, 1) order by k.place desc) filter (where k.place <= r.last_works) as last_notes
    from ranked k cross join public.difficulty_rule() r
    group by k.student_id, k.subject_id
  ), size as (
    select l.course_id, count(*) as n from public.lessons l
    where l.published and l.course_id in (select f.course_id from followed f) group by l.course_id
  ), done as (
    select f.student_id, f.course_id, count(*) as n
    from followed f
    join public.lessons l on l.course_id = f.course_id and l.published
    join public.lesson_progress lp on lp.lesson_id = l.id and lp.student_id = f.student_id
    group by f.student_id, f.course_id
  ), base as (
    select f.student_id, f.subject_id, count(*) as courses, coalesce(sum(d.n), 0)::bigint as lessons_done, coalesce(sum(z.n), 0)::bigint as lessons_total
    from followed f
    left join size z on z.course_id = f.course_id
    left join done d on d.student_id = f.student_id and d.course_id = f.course_id
    group by f.student_id, f.subject_id
  )
  select b.student_id, b.subject_id, b.courses, b.lessons_done, b.lessons_total,
         coalesce(m.works, 0), m.average, m.recent, coalesce(m.last_notes, '{}'),
         coalesce(m.works >= r.min_works and m.recent < r.threshold, false)
  from base b cross join public.difficulty_rule() r
  left join marks m on m.student_id = b.student_id and m.subject_id = b.subject_id
$$;

-- ---------------------------------------------------------------------
-- 2. Un élève, par matière
-- ---------------------------------------------------------------------
-- L'élève lui-même, l'administration, le responsable de son établissement ; un enseignant, pour ses propres cours seulement.
create function public.student_subject_progress(p_student uuid)
returns table (subject_id smallint, subject text, color text, courses bigint, lessons_done bigint, lessons_total bigint,
               works bigint, average numeric, recent numeric, last_notes numeric[], difficulty boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_courses uuid[];
begin
  if p_student = auth.uid() or public.is_admin()
     or exists (select 1 from public.students s where s.profile_id = p_student and s.school_status = 'approved' and public.staff_covers(s.school_id, s.class_id)) then
    v_courses := null;
  elsif public.teaches_student(p_student) then
    v_courses := array(select c.id from public.courses c where c.instructor_id = auth.uid());
  else
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  return query
  select r.subject_id, sj.name, sj.color, r.courses, r.lessons_done, r.lessons_total, r.works, r.average, r.recent, r.last_notes,
         case when p_student = auth.uid() then null else r.difficulty end   -- le signal est destiné aux adultes qui accompagnent
  from public.subject_results(array[p_student], v_courses) r
  join public.subjects sj on sj.id = r.subject_id
  order by sj.name;
end $$;

-- ---------------------------------------------------------------------
-- 3. Les élèves d'un cours, et la liste des élèves à accompagner
-- ---------------------------------------------------------------------
create function public.course_difficulties(p_course uuid)
returns table (student_id uuid, works bigint, average numeric, recent numeric, last_notes numeric[], difficulty boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.can_manage_course(p_course), false) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  return query
  select r.student_id, r.works, r.average, r.recent, r.last_notes, r.difficulty from public.subject_results(null, array[p_course]) r;
end $$;

-- p_scope : « teaching » (mes cours), « school » (mon établissement, p_school obligatoire), « all » (administration, p_school facultatif)
create function public.students_to_support(p_scope text, p_school uuid default null, p_class smallint default null,
                                           p_subject smallint default null, p_page integer default 1) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c_size    constant integer := 50;
  v_courses uuid[];
  v_result  jsonb;
begin
  if p_scope = 'teaching' and public.is_active_instructor() then
    v_courses := array(select c.id from public.courses c where c.instructor_id = auth.uid());
  elsif not (p_scope = 'school' and public.is_school_staff(p_school)) and not (p_scope = 'all' and public.is_admin()) or p_scope is null then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;

  with people as materialized (
    select p.id, p.first_name, p.last_name, s.class_id, sc.name as school
    from public.profiles p
    join public.students s on s.profile_id = p.id
    left join public.schools sc on sc.id = s.school_id and s.school_status = 'approved'
    where p.role = 'student' and p.status = 'active'
      and (p_class is null or s.class_id = p_class)
      and case p_scope
            when 'teaching' then exists (select 1 from public.enrollments e where e.student_id = p.id and e.status = 'active' and e.course_id = any (v_courses))
            when 'school' then s.school_id = p_school and s.school_status = 'approved' and public.staff_covers(s.school_id, s.class_id)
            else p_school is null or (s.school_id = p_school and s.school_status = 'approved') end
  ), hits as materialized (
    select r.*, pe.first_name, pe.last_name, pe.class_id, pe.school
    from public.subject_results(array(select pe.id from people pe), v_courses) r
    join people pe on pe.id = r.student_id
    where r.difficulty and (p_subject is null or r.subject_id = p_subject)
  ), page as (
    select h.*, cl.code as class, sj.name as subject from hits h
    join public.subjects sj on sj.id = h.subject_id
    left join public.classes cl on cl.id = h.class_id
    order by h.last_name, h.first_name, h.student_id, sj.name
    limit c_size offset (greatest(coalesce(p_page, 1), 1) - 1) * c_size
  )
  select jsonb_build_object(
    'size', c_size,
    'total', (select count(*) from hits),
    'students', (select count(distinct h.student_id) from hits h),
    'rule', (select to_jsonb(r) from public.difficulty_rule() r),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'student_id', g.student_id, 'first_name', g.first_name, 'last_name', g.last_name, 'class', g.class, 'school', g.school,
        'subject_id', g.subject_id, 'subject', g.subject, 'works', g.works, 'average', g.average, 'recent', g.recent, 'last_notes', g.last_notes,
        'courses', (select jsonb_agg(jsonb_build_object('id', f.course_id, 'title', f.title) order by f.title)
                    from public.followed_courses(array[g.student_id], v_courses) f where f.subject_id = g.subject_id))
        order by g.last_name, g.first_name, g.student_id, g.subject) from page g), '[]')
  ) into v_result;
  return v_result;
end $$;

-- ---------------------------------------------------------------------
-- 4. Résultats par niveau et par matière, sans aucun nom
-- ---------------------------------------------------------------------
-- Administration ; responsable d'établissement (son établissement, ses niveaux) ; responsable pédagogique : pour lui, les groupes
-- de moins de 5 élèves notés restent masqués, car une moyenne sur un seul élève serait la note de cet élève.
create function public.results_overview(p_school uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_min    integer := 0;
  v_staff  boolean := false;
  v_result jsonb;
begin
  if public.is_admin() then null;
  elsif public.is_school_staff(p_school) then v_staff := true;
  elsif public.is_pedagogical_lead() and p_school is null then v_min := 5;
  else raise exception 'Accès refusé' using errcode = '42501';
  end if;

  with people as materialized (
    select p.id, s.class_id from public.profiles p join public.students s on s.profile_id = p.id
    where p.role = 'student' and p.status = 'active' and s.class_id is not null
      and (p_school is null or (s.school_id = p_school and s.school_status = 'approved'))
      and (not v_staff or public.staff_covers(s.school_id, s.class_id))
  ), cells as (
    select pe.class_id, r.subject_id, count(*) as learners, count(*) filter (where r.works > 0) as marked, sum(r.works)::bigint as works,
           round(avg(r.average), 1) as average, count(*) filter (where r.difficulty) as difficulties,
           sum(r.lessons_done)::bigint as lessons_done, sum(r.lessons_total)::bigint as lessons_total
    from public.subject_results(array(select pe.id from people pe), null) r join people pe on pe.id = r.student_id
    group by pe.class_id, r.subject_id
  )
  select jsonb_build_object('min_group', v_min, 'rows', coalesce(jsonb_agg(jsonb_build_object(
      'class_id', cl.id, 'class', cl.name, 'subject_id', sj.id, 'subject', sj.name, 'learners', c.learners, 'marked', c.marked, 'works', c.works,
      'masked', c.marked < v_min,
      'average', case when c.marked >= v_min then c.average end,
      'difficulties', case when c.marked >= v_min then c.difficulties end,
      'lessons_done', case when c.learners >= v_min then c.lessons_done end,
      'lessons_total', c.lessons_total) order by cl.sort_order, sj.name), '[]'))
  into v_result
  from cells c join public.classes cl on cl.id = c.class_id join public.subjects sj on sj.id = c.subject_id;
  return v_result;
end $$;

-- ---------------------------------------------------------------------
-- 5. Activité d'un enseignant : lui-même, ou l'administration. Aucune fonction ne compare les enseignants entre eux.
-- ---------------------------------------------------------------------
create function public.teaching_activity(p_from date, p_to date, p_instructor uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_id    uuid := coalesce(p_instructor, auth.uid());
  v_start timestamptz := p_from;
  v_end   timestamptz := p_to + 1;   -- p_to est compris ; le Sénégal est à l'heure UTC
begin
  if not ((v_id = auth.uid() and public.is_active_instructor()) or public.is_admin()) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 1100 then
    raise exception 'Période invalide';
  end if;
  return (
    with mine as materialized (select c.id, c.status from public.courses c where c.instructor_id = v_id),
    marked as (
      select extract(epoch from g.created_at - s.submitted_at) / 86400 as days
      from public.grades g join public.submissions s on s.id = g.submission_id
      where g.graded_by = v_id and g.created_at >= v_start and g.created_at < v_end
    ), waiting as (
      select s.submitted_at from public.submissions s join public.assignments a on a.id = s.assignment_id
      where a.course_id in (select id from mine) and s.status = 'submitted'
    )
    select jsonb_build_object(
      'courses', (select count(*) from mine where status = 'published'),
      'learners', (select count(distinct f.student_id) from public.followed_courses(null, array(select id from mine)) f),
      'lessons', (select count(*) from public.lessons l where l.course_id in (select id from mine) and l.published and l.created_at >= v_start and l.created_at < v_end),
      'sessions', (select count(*) from public.course_sessions x where x.course_id in (select id from mine) and x.status <> 'cancelled'
                     and x.ends_at < now() and x.starts_at >= v_start and x.starts_at < v_end),
      'corrected', (select count(*) from marked),
      'correction_days', (select round(avg(days)::numeric, 1) from marked),
      'to_correct', (select count(*) from waiting),
      'oldest_days', (select floor(extract(epoch from now() - min(submitted_at)) / 86400)::integer from waiting)));
end $$;

-- ---------------------------------------------------------------------
-- 6. Contenus les plus suivis : des totaux, jamais qui a suivi quoi
-- ---------------------------------------------------------------------
create function public.content_ranking(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c_top   constant integer := 10;
  v_start timestamptz := p_from;
  v_end   timestamptz := p_to + 1;
begin
  if not (public.is_admin() or public.is_pedagogical_lead()) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 1100 then
    raise exception 'Période invalide';
  end if;
  return jsonb_build_object(
    'courses', coalesce((select jsonb_agg(to_jsonb(x) order by x.value desc, x.title) from (
        select c.id, c.title, cl.code as class, sj.name as subject, count(*) as value
        from public.enrollments e join public.courses c on c.id = e.course_id and c.status = 'published'
        join public.classes cl on cl.id = c.class_id join public.subjects sj on sj.id = c.subject_id
        where e.status = 'active' and e.enrolled_at >= v_start and e.enrolled_at < v_end
        group by c.id, c.title, cl.code, sj.name order by count(*) desc, c.title limit c_top) x), '[]'),
    'lessons', coalesce((select jsonb_agg(to_jsonb(x) order by x.value desc, x.title) from (
        select l.id, l.title, c.id as course_id, c.title as course, cl.code as class, count(*) as value
        from public.lesson_progress lp join public.lessons l on l.id = lp.lesson_id and l.published
        join public.courses c on c.id = l.course_id and c.status = 'published' join public.classes cl on cl.id = c.class_id
        where lp.completed_at >= v_start and lp.completed_at < v_end
        group by l.id, l.title, c.id, c.title, cl.code order by count(*) desc, l.title limit c_top) x), '[]'),
    -- Une vidéo terminée est comptée à la date de sa dernière lecture : la date exacte de fin n'est pas conservée
    'videos', coalesce((select jsonb_agg(to_jsonb(x) order by x.value desc, x.title) from (
        select v.id, v.title, cl.code as class, sj.name as subject, count(*) as value
        from public.video_progress g join public.videos v on v.id = g.video_id and v.status = 'published' and g.user_id is distinct from v.author_id
        join public.classes cl on cl.id = v.class_id join public.subjects sj on sj.id = v.subject_id
        where g.completed and g.updated_at >= v_start and g.updated_at < v_end
        group by v.id, v.title, cl.code, sj.name order by count(*) desc, v.title limit c_top) x), '[]'));
end $$;

-- ---------------------------------------------------------------------
-- 7. Date de remise d'une copie : écrite par la base au dépôt, l'élève ne peut plus la changer (retards, délai de correction)
-- ---------------------------------------------------------------------
create or replace function public.submission_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.status := 'submitted';
    new.submitted_at := now();
  elsif auth.uid() is not null and not public.can_manage_course(public.assignment_course(new.assignment_id)) then
    -- l'élève ne peut modifier ni le statut ni le devoir visé, ni la date de remise
    new.status := old.status;
    new.assignment_id := old.assignment_id;
    new.student_id := old.student_id;
    new.submitted_at := old.submitted_at;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 8. Droits d'exécution
-- ---------------------------------------------------------------------
revoke execute on function
  public.difficulty_rule(), public.followed_courses(uuid[], uuid[]), public.subject_results(uuid[], uuid[]),
  public.student_subject_progress(uuid), public.course_difficulties(uuid), public.students_to_support(text, uuid, smallint, smallint, integer),
  public.results_overview(uuid), public.teaching_activity(date, date, uuid), public.content_ranking(date, date)
  from public, anon, authenticated;
grant execute on function
  public.student_subject_progress(uuid), public.course_difficulties(uuid), public.students_to_support(text, uuid, smallint, smallint, integer),
  public.results_overview(uuid), public.teaching_activity(date, date, uuid), public.content_ranking(date, date)
  to authenticated;
