-- =====================================================================
-- CRM, lot 2 : liste des personnes, fiche et recherche. Aucune table, aucune donnée modifiée.
-- Ces fonctions vérifient elles-mêmes que l'appelant est un administrateur (vérification en deux étapes comprise).
-- Retour arrière : supabase/inverses/20261224000031_crm_listes_fiche.sql
-- =====================================================================

-- Tous les mots cherchés se trouvent dans le texte, sans tenir compte des accents ni de l'ordre
create function public.text_matches(p_text text, p_query text) returns boolean
language sql immutable set search_path = '' as $$
  select not exists (
    select 1 from regexp_split_to_table(trim(public.search_norm(p_query)), '\s+') w
    where strpos(public.search_norm(p_text), w) = 0)
$$;

-- Liste paginée. Filtres : kind, status, class_id, school_id, application (approved, todo), q.
-- Une personne peut figurer dans deux catégories (enseignant du scolaire et du supérieur, administrateur et responsable).
create function public.crm_people(p_filters jsonb default '{}', p_page integer default 1, p_sort text default 'recent')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c_size   constant integer := 50;
  v_kind   text := coalesce(nullif(p_filters ->> 'kind', ''), 'eleves');
  v_status text := nullif(p_filters ->> 'status', '');
  v_class  smallint := public.try_smallint(p_filters ->> 'class_id');
  v_school uuid := public.try_uuid(p_filters ->> 'school_id');
  v_app    text := nullif(p_filters ->> 'application', '');
  v_q      text := nullif(trim(p_filters ->> 'q'), '');
  v_page   integer := greatest(coalesce(p_page, 1), 1);
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;

  with inst as (   -- cycles des classes souhaitées ou affectées
    select w.instructor_id, bool_or(c.cycle = 'superieur') as higher, bool_or(c.cycle <> 'superieur') as lower
    from (select ic.instructor_id, ic.class_id from public.instructor_classes ic
          union all select ta.instructor_id, ta.class_id from public.teaching_assignments ta) w
    join public.classes c on c.id = w.class_id
    group by w.instructor_id
  ), staff as (
    select st.user_id, array_agg(st.school_id) as schools,
           jsonb_agg(jsonb_build_object('title', st.title, 'school', sc.name) order by sc.name) as titles
    from public.school_staff st join public.schools sc on sc.id = st.school_id
    group by st.user_id
  ), people as materialized (
    select p.id, p.role, p.status, p.first_name, p.last_name, p.created_at,
           s.class_id, coalesce(sc.name, s.school) as school, s.school_id, st.schools, st.titles,
           i.instructor_type, i.specialty, i.application_status, ps.level,
           array_remove(array[
             case when p.role = 'student' and cl.cycle is distinct from 'superieur' then 'eleves' end,
             case when p.role = 'student' and cl.cycle = 'superieur' then 'etudiants' end,
             case when p.role = 'instructor' and st.user_id is null and (inst.instructor_id is null or inst.lower) then 'inst_scolaire' end,
             case when p.role = 'instructor' and st.user_id is null and inst.higher then 'inst_superieur' end,
             case when st.user_id is not null then 'staff' end,
             case when p.role = 'admin' then 'admins' end], null) as kinds,
           case when p.role = 'instructor' and st.user_id is null then i.application_status = 'pending' else p.status = 'pending' end as waiting
    from public.profiles p
    left join public.students s on s.profile_id = p.id
    left join public.classes cl on cl.id = s.class_id
    left join public.schools sc on sc.id = s.school_id
    left join public.instructors i on i.profile_id = p.id
    left join inst on inst.instructor_id = p.id
    left join staff st on st.user_id = p.id
    left join public.platform_staff ps on ps.user_id = p.id
  ), found as materialized (
    select * from people x
    where v_kind = any (x.kinds)
      and (v_status is null or x.status = v_status)
      and (v_class is null or x.class_id = v_class)
      and (v_school is null or x.school_id = v_school or v_school = any (x.schools))
      and (v_app is null or (v_app = 'approved') = (x.application_status is not distinct from 'approved'))
      and (v_q is null or public.text_matches(x.first_name || ' ' || x.last_name, v_q))
  )
  select jsonb_build_object(
    'total', (select count(*) from found),
    'size', c_size,
    'counts', (select coalesce(jsonb_object_agg(k.kind, jsonb_build_object('total', k.n, 'pending', k.w)), '{}')
               from (select u.kind, count(*) as n, count(*) filter (where x.waiting) as w
                     from people x, unnest(x.kinds) as u(kind) group by u.kind) k),
    'rows', coalesce((
      select jsonb_agg(to_jsonb(r) - 'pos' order by r.pos) from (
        select f.id, f.role, f.status, f.first_name, f.last_name, f.created_at, f.class_id, f.school, f.titles,
               f.instructor_type, f.specialty, f.application_status, f.level,
               row_number() over (order by
                 case when p_sort = 'recent' then (f.waiting)::int end desc nulls last,
                 case when p_sort = 'name' then public.search_norm(f.last_name || ' ' || f.first_name) end,
                 case when p_sort = 'oldest' then f.created_at end,
                 f.created_at desc, f.id) as pos
        from found f order by pos limit c_size offset (v_page - 1) * c_size) r), '[]'::jsonb))
  into v_result;
  return v_result;
end $$;

-- Fiche complète. L'ouverture de la fiche d'un élève est écrite au journal (une fois par dizaine de minutes et par administrateur).
create function public.crm_person(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  p        public.profiles;
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  select * into p from public.profiles where id = p_id;
  if p.id is null then return null; end if;

  v_result := jsonb_build_object(
    'profile', to_jsonb(p),
    'level', (select ps.level from public.platform_staff ps where ps.user_id = p_id),
    'staff', coalesce((select jsonb_agg(jsonb_build_object('school_id', st.school_id, 'school', sc.name, 'title', st.title, 'scope', st.scope) order by sc.name)
                       from public.school_staff st join public.schools sc on sc.id = st.school_id where st.user_id = p_id), '[]'));

  if p.role = 'student' then
    if not exists (select 1 from public.audit_log a where a.person_id = p_id and a.actor_id = auth.uid()
                   and a.action = 'person.open' and a.at > now() - interval '10 minutes') then
      perform public.audit_add('person.open', 'profiles', p_id::text, p_id, public.student_school(p_id));
    end if;
    return v_result || jsonb_build_object(
      'student', (select to_jsonb(s) || jsonb_build_object('school_name', sc.name, 'program', pr.name)
                  from public.students s
                  left join public.schools sc on sc.id = s.school_id
                  left join public.school_programs pr on pr.id = s.program_id
                  where s.profile_id = p_id),
      'courses', coalesce((select jsonb_agg(to_jsonb(x) order by x.title) from (
          select c.id, c.title, c.status, sj.name as subject,
                 (select count(*) from public.lesson_progress lp join public.lessons l on l.id = lp.lesson_id
                   where l.course_id = c.id and l.published and lp.student_id = p_id) as lessons_done,
                 (select count(*) from public.lessons l where l.course_id = c.id and l.published) as lessons_total,
                 (select count(*) from public.submissions s join public.assignments a on a.id = s.assignment_id
                   where a.course_id = c.id and s.student_id = p_id) as submissions,
                 (select count(*) from public.assignments a where a.course_id = c.id) as assignments_total,
                 (select round(avg(g.score / g.max_score * 20), 1) from public.grades g
                   where g.course_id = c.id and g.student_id = p_id) as average
          from public.enrollments e
          join public.courses c on c.id = e.course_id
          join public.subjects sj on sj.id = c.subject_id
          where e.student_id = p_id and e.status = 'active') x), '[]'),
      'grades', coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc) from (
          select g.id, e.title, c.title as course, g.score, g.max_score, g.created_at as at
          from public.grades g
          join public.courses c on c.id = g.course_id
          join public.assignments a on a.id = g.assignment_id
          join public.exercises e on e.id = a.exercise_id
          where g.student_id = p_id order by g.created_at desc limit 30) x), '[]'),
      'quizzes', coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc) from (
          select q.id, q.title, c.title as course, count(*) as attempts,
                 round(max(t.score / t.max_score * 20), 1) as best, max(t.submitted_at) as at
          from public.quiz_attempts t
          join public.quizzes q on q.id = t.quiz_id
          join public.courses c on c.id = q.course_id
          where t.student_id = p_id group by q.id, q.title, c.title order by max(t.submitted_at) desc limit 30) x), '[]'),
      'attendance', (select jsonb_build_object(
          'present', count(*) filter (where m.status = 'present'), 'absent', count(*) filter (where m.status = 'absent'),
          'retard', count(*) filter (where m.status = 'retard'), 'excuse', count(*) filter (where m.status = 'excuse'))
        from public.attendance_marks m where m.student_id = p_id),
      'absences', coalesce((select jsonb_agg(to_jsonb(x) order by x.day desc) from (
          select sh.id, sh.day, sh.label, m.status, m.note, c.title as course
          from public.attendance_marks m
          join public.attendance_sheets sh on sh.id = m.sheet_id
          left join public.courses c on c.id = sh.course_id
          where m.student_id = p_id and m.status <> 'present' order by sh.day desc limit 30) x), '[]'),
      'followups', coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc) from (
          select f.id, f.kind, f.body, f.created_at as at, sc.name as school,
                 nullif(concat_ws(' ', pa.first_name, pa.last_name), '') as author
          from public.student_followups f
          join public.schools sc on sc.id = f.school_id
          left join public.profiles pa on pa.id = f.author_id
          where f.student_id = p_id order by f.created_at desc limit 50) x), '[]'));
  end if;

  if p.role = 'instructor' then
    return v_result || jsonb_build_object(
      'instructor', (select to_jsonb(i) || jsonb_build_object('phone', ic.phone, 'whatsapp', ic.whatsapp)
                     from public.instructors i left join public.instructor_contacts ic on ic.profile_id = i.profile_id
                     where i.profile_id = p_id),
      'wish_subjects', coalesce((select jsonb_agg(sj.name order by sj.name) from public.instructor_subjects x
                                 join public.subjects sj on sj.id = x.subject_id where x.instructor_id = p_id), '[]'),
      'wish_classes', coalesce((select jsonb_agg(c.code order by c.sort_order) from public.instructor_classes x
                                join public.classes c on c.id = x.class_id where x.instructor_id = p_id), '[]'),
      'assignments', coalesce((select jsonb_agg(jsonb_build_object('class', c.name, 'subject', sj.name) order by c.sort_order, sj.name)
                               from public.teaching_assignments x join public.classes c on c.id = x.class_id
                               join public.subjects sj on sj.id = x.subject_id where x.instructor_id = p_id), '[]'),
      'availabilities', coalesce((select jsonb_agg(to_jsonb(x) order by x.day_of_week, x.start_time)
                                  from public.instructor_availabilities x where x.instructor_id = p_id), '[]'),
      'courses', coalesce((select jsonb_agg(to_jsonb(x) order by x.title) from (
          select c.id, c.title, c.status, sj.name as subject, cl.code as class,
                 (select count(*) from public.enrollments e where e.course_id = c.id and e.status = 'active') as students,
                 (select count(*) from public.lessons l where l.course_id = c.id and l.published) as lessons
          from public.courses c join public.subjects sj on sj.id = c.subject_id join public.classes cl on cl.id = c.class_id
          where c.instructor_id = p_id) x), '[]'),
      -- Ces chiffres aident à accompagner l'enseignant ; ils ne servent pas à le classer
      'activity', (select jsonb_build_object(
          'sessions_done', (select count(*) from public.course_sessions cs join public.courses c on c.id = cs.course_id
                             where c.instructor_id = p_id and cs.status <> 'cancelled' and cs.ends_at < now()),
          'to_correct', (select count(*) from public.submissions s join public.assignments a on a.id = s.assignment_id
                          join public.courses c on c.id = a.course_id where c.instructor_id = p_id and s.status = 'submitted'),
          'corrected', count(*),
          'correction_days', round((avg(extract(epoch from g.created_at - s.submitted_at)) / 86400)::numeric, 1))
        from public.grades g join public.submissions s on s.id = g.submission_id where g.graded_by = p_id));
  end if;
  return v_result;
end $$;

-- Recherche de l'administration : personnes et établissements.
-- search_catalog(), ouverte à tous les comptes, ne change pas : elle ne renvoie jamais d'élève.
create function public.crm_search(p_query text)
returns table (kind text, id uuid, title text, subtitle text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_query, ''))) < 2 then return; end if;
  return query
  (select 'person', p.id, p.first_name || ' ' || p.last_name,
          case p.role when 'admin' then 'Administrateur' when 'instructor' then coalesce(i.specialty, 'Intervenant')
                      else concat_ws(' · ', case when c.cycle = 'superieur' then 'Étudiant' else 'Élève' end, c.name) end
          || case p.status when 'pending' then ' (en attente)' when 'suspended' then ' (suspendu)' else '' end
   from public.profiles p
   left join public.instructors i on i.profile_id = p.id
   left join public.students s on s.profile_id = p.id
   left join public.classes c on c.id = s.class_id
   where public.text_matches(p.first_name || ' ' || p.last_name, p_query)
   order by p.last_name, p.first_name, p.id limit 20)
  union all
  (select 'school', sc.id, sc.name, coalesce(sc.city, '')
   from public.schools sc where public.text_matches(sc.name || ' ' || coalesce(sc.city, ''), p_query)
   order by sc.name limit 10);
end $$;

revoke execute on function public.text_matches(text, text), public.crm_people(jsonb, integer, text), public.crm_person(uuid), public.crm_search(text)
  from public, anon, authenticated;
grant execute on function public.crm_people(jsonb, integer, text), public.crm_person(uuid), public.crm_search(text) to authenticated;
