-- =====================================================================
-- CRM, lot 3 : années scolaires, classes d'établissement (« 6e A, 2026-2027 ») et indicateurs du tableau de bord.
-- Facultatif : un établissement qui ne crée aucune classe continue exactement comme avant.
-- Retour arrière : supabase/inverses/20261224000034_annees_classes_indicateurs.sql
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Années scolaires
-- ---------------------------------------------------------------------
create table public.school_years (
  id         smallint generated always as identity primary key,
  label      text not null unique check (label ~ '^\d{4}-\d{4}$'),
  starts_on  date not null,
  ends_on    date not null,
  is_current boolean not null default false,
  check (ends_on > starts_on and ends_on - starts_on < 550)
);
create unique index school_years_current_idx on public.school_years (is_current) where is_current;
alter table public.school_years enable row level security;
create policy school_years_read on public.school_years for select to authenticated using (true);
create policy school_years_write on public.school_years for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.school_years from anon, authenticated;
grant select, delete, insert (label, starts_on, ends_on), update (label, starts_on, ends_on) on public.school_years to authenticated;

create function public.set_current_year(p_year smallint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Accès refusé' using errcode = '42501'; end if;
  if not exists (select 1 from public.school_years y where y.id = p_year) then raise exception 'Année introuvable'; end if;
  update public.school_years set is_current = false where is_current and id <> p_year;
  update public.school_years set is_current = true where id = p_year;
end $$;

-- ---------------------------------------------------------------------
-- 2. Classes d'établissement et leurs élèves
-- ---------------------------------------------------------------------
create table public.class_groups (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools (id) on delete cascade,
  year_id    smallint not null references public.school_years (id) on delete restrict,
  class_id   smallint not null references public.classes (id) on delete restrict,   -- le niveau
  program_id uuid references public.school_programs (id) on delete set null,
  name       text not null check (length(trim(name)) between 1 and 60),
  created_at timestamptz not null default now(),
  unique (school_id, year_id, name),
  unique (id, year_id)
);
create index class_groups_year_idx on public.class_groups (year_id);

create table public.class_group_members (
  id         bigint generated always as identity primary key,
  group_id   uuid not null,
  year_id    smallint not null,
  student_id uuid not null references public.profiles (id) on delete cascade,
  joined_at  timestamptz not null default now(),
  left_at    timestamptz,                                   -- vide : élève actuel ; les anciens restent dans l'historique
  foreign key (group_id, year_id) references public.class_groups (id, year_id) on delete cascade
);
-- Une seule classe en cours par élève et par année
create unique index class_group_members_current_idx on public.class_group_members (student_id, year_id) where left_at is null;
create index class_group_members_group_idx on public.class_group_members (group_id);

-- Peut-il gérer cette classe ? Administration, ou responsable qui couvre ce niveau dans cet établissement
create function public.can_manage_group(p_group uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.class_groups g where g.id = p_group
                 and (public.is_admin() or public.staff_covers(g.school_id, g.class_id)))
$$;
create function public.in_group(p_group uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.class_group_members m where m.group_id = p_group and m.student_id = auth.uid() and m.left_at is null)
     and public.auth_role() is not null
$$;
create function public.teaches_level(p_school uuid, p_class smallint) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_active_instructor() and exists (
    select 1 from public.courses c where c.school_id = p_school and c.class_id = p_class and c.instructor_id = auth.uid())
$$;

alter table public.class_groups enable row level security;
alter table public.class_group_members enable row level security;
create policy class_groups_read on public.class_groups for select to authenticated using (
  (select public.is_admin()) or (select public.is_pedagogical_lead())
  or public.staff_covers(school_id, class_id) or public.teaches_level(school_id, class_id) or public.in_group(id));
create policy class_groups_insert on public.class_groups for insert to authenticated
  with check ((select public.is_admin()) or public.staff_covers(school_id, class_id));
create policy class_groups_update on public.class_groups for update to authenticated
  using ((select public.is_admin()) or public.staff_covers(school_id, class_id))
  with check ((select public.is_admin()) or public.staff_covers(school_id, class_id));
create policy class_groups_delete on public.class_groups for delete to authenticated
  using ((select public.is_admin()) or public.staff_covers(school_id, class_id));
create policy class_group_members_read on public.class_group_members for select to authenticated
  using (student_id = (select auth.uid()) or public.can_manage_group(group_id));
revoke all on public.class_groups, public.class_group_members from anon, authenticated;
-- Établissement, année et niveau ne changent plus ; les élèves passent par les deux fonctions ci-dessous
grant select, delete, insert (school_id, year_id, class_id, program_id, name), update (name) on public.class_groups to authenticated;
grant select on public.class_group_members to authenticated;

create function public.class_group_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    -- Suppression de l'établissement entier : on laisse faire
    if exists (select 1 from public.schools s where s.id = old.school_id)
       and exists (select 1 from public.class_group_members m where m.group_id = old.id and m.left_at is null) then
      raise exception 'Retirez d''abord les élèves de cette classe';
    end if;
    return old;
  end if;
  if new.program_id is not null and not exists (
       select 1 from public.school_programs pr where pr.id = new.program_id and pr.school_id = new.school_id) then
    raise exception 'Cette filière n''est pas celle de l''établissement';
  end if;
  return new;
end $$;
create trigger class_groups_check before insert or delete on public.class_groups
  for each row execute function public.class_group_check();

-- L'élève est validé par l'établissement, au même niveau (et dans la filière de la classe, s'il y en a une)
create function public.class_group_member_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.class_groups g join public.students s on s.school_id = g.school_id and s.class_id = g.class_id
                 where g.id = new.group_id and s.profile_id = new.student_id and s.school_status = 'approved'
                   and (g.program_id is null or s.program_id = g.program_id)) then
    raise exception 'Cet élève n''est pas validé dans cet établissement à ce niveau';
  end if;
  return new;
end $$;
create trigger class_group_members_check before insert on public.class_group_members
  for each row execute function public.class_group_member_check();

-- Élève qui change d'établissement, de niveau ou de filière : il quitte sa classe
create function public.student_leaves_group() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.class_group_members m set left_at = now()
    from public.class_groups g
   where m.student_id = new.profile_id and m.left_at is null and g.id = m.group_id
     and (new.school_status is distinct from 'approved' or g.school_id is distinct from new.school_id or g.class_id is distinct from new.class_id
          or (g.program_id is not null and g.program_id is distinct from new.program_id));
  return null;
end $$;
create trigger students_leave_group after update of school_id, school_status, class_id, program_id on public.students
  for each row execute function public.student_leaves_group();

-- Met des élèves dans une classe ; ceux qui étaient dans une autre classe de la même année la quittent. Renvoie le nombre d'arrivées.
create function public.class_group_assign(p_group uuid, p_students uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_year smallint; v_count integer;
begin
  if not public.can_manage_group(p_group) then raise exception 'Accès refusé' using errcode = '42501'; end if;
  select g.year_id into v_year from public.class_groups g where g.id = p_group;
  update public.class_group_members m set left_at = now()
   where m.year_id = v_year and m.student_id = any (p_students) and m.left_at is null and m.group_id <> p_group;
  insert into public.class_group_members (group_id, year_id, student_id)
  select p_group, v_year, x.id from (select distinct unnest(p_students) as id) x
   where not exists (select 1 from public.class_group_members m where m.group_id = p_group and m.student_id = x.id and m.left_at is null);
  get diagnostics v_count = row_count;
  return v_count;
end $$;

create function public.class_group_remove(p_group uuid, p_student uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_manage_group(p_group) then raise exception 'Accès refusé' using errcode = '42501'; end if;
  update public.class_group_members set left_at = now() where group_id = p_group and student_id = p_student and left_at is null;
end $$;

-- ---------------------------------------------------------------------
-- 3. Appel et cours : la classe est facultative
-- ---------------------------------------------------------------------
alter table public.attendance_sheets add column group_id uuid references public.class_groups (id) on delete set null;
alter table public.courses add column group_id uuid references public.class_groups (id) on delete set null;   -- classement : n'ouvre ni ne ferme aucun accès
create index attendance_sheets_group_idx on public.attendance_sheets (group_id) where group_id is not null;
create index courses_group_idx on public.courses (group_id) where group_id is not null;

create function public.group_matches() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.group_id is null or exists (select 1 from public.class_groups g
       where g.id = new.group_id and g.school_id = new.school_id and g.class_id = new.class_id) then
    return new;
  end if;
  -- Niveau ou établissement changé ensuite : la classe ne correspond plus, on la retire
  if tg_op = 'UPDATE' and new.group_id is not distinct from old.group_id then
    new.group_id := null;
    return new;
  end if;
  raise exception 'Cette classe ne correspond pas à l''établissement et au niveau choisis';
end $$;
create trigger attendance_sheets_group before insert or update on public.attendance_sheets
  for each row execute function public.group_matches();
create trigger courses_group before insert or update on public.courses
  for each row execute function public.group_matches();

-- Feuille d'une classe : seulement ses élèves, actuels ou passés (corriger une ancienne feuille reste possible)
create or replace function public.sheet_has_student(p_sheet uuid, p_student uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.attendance_sheets a
    where a.id = p_sheet and (
      (a.school_id is not null and exists (
         select 1 from public.students s
         where s.profile_id = p_student and s.school_id = a.school_id and s.class_id = a.class_id and s.school_status = 'approved')
       and (a.group_id is null or exists (
         select 1 from public.class_group_members m where m.group_id = a.group_id and m.student_id = p_student)))
      or (a.school_id is null and exists (
         select 1 from public.enrollments e
         where e.course_id = a.course_id and e.student_id = p_student and e.status = 'active'))))
$$;

-- Cours rattaché à une classe : la liste d'appel est celle de cette classe
create or replace function public.roll_roster(p_course uuid)
returns table (profile_id uuid, first_name text, last_name text, program_id uuid)
language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  select co.id, co.school_id, co.class_id, co.program_id, co.group_id into c from public.courses co where co.id = p_course;
  if c.id is null or not public.can_take_roll(c.school_id, c.class_id, c.id) then
    raise exception 'Accès refusé';
  end if;
  if c.school_id is not null then
    return query
      select s.profile_id, p.first_name, p.last_name, s.program_id
      from public.students s join public.profiles p on p.id = s.profile_id
      where s.school_id = c.school_id and s.class_id = c.class_id and s.school_status = 'approved'
        and p.status = 'active' and (c.program_id is null or s.program_id = c.program_id)
        and (c.group_id is null or exists (
          select 1 from public.class_group_members m where m.group_id = c.group_id and m.student_id = s.profile_id and m.left_at is null))
      order by p.last_name, p.first_name;
  else
    return query
      select p.id, p.first_name, p.last_name, null::uuid
      from public.enrollments e join public.profiles p on p.id = e.student_id
      where e.course_id = c.id and e.status = 'active' and p.status = 'active'
      order by p.last_name, p.first_name;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 4. Indicateurs du tableau de bord (définitions : docs/ARCHITECTURE_CRM.md, 5.1)
-- ---------------------------------------------------------------------
-- Travaux des élèves : leçon terminée, devoir rendu, quiz envoyé
create function public.learning_events(p_from timestamptz, p_to timestamptz) returns table (student_id uuid, at timestamptz, kind text)
language sql stable security definer set search_path = '' as $$
  select lp.student_id, lp.completed_at, 'lesson' from public.lesson_progress lp where lp.completed_at >= p_from and lp.completed_at < p_to
  union all
  select s.student_id, s.submitted_at, 'submission' from public.submissions s where s.submitted_at >= p_from and s.submitted_at < p_to
  union all
  select t.student_id, t.submitted_at, 'quiz' from public.quiz_attempts t where t.submitted_at >= p_from and t.submitted_at < p_to
$$;

-- Le Sénégal est à l'heure UTC : un jour va de minuit à minuit sans conversion. p_to est compris.
create function public.crm_dashboard(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_start timestamptz := p_from;
  v_end   timestamptz := p_to + 1;
  v_month date := date_trunc('month', p_to);
  v_week  date := date_trunc('week', p_to);
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 1100 then
    raise exception 'Période invalide';
  end if;

  with accounts as materialized (
    select p.id, p.status, p.created_at, s.class_id, s.school_id, s.school_status,
           case when p.role = 'instructor' then 'intervenants' when c.cycle = 'superieur' then 'etudiants' else 'eleves' end as kind
    from public.profiles p
    left join public.students s on s.profile_id = p.id and p.role = 'student'
    left join public.classes c on c.id = s.class_id
    where p.role in ('student', 'instructor')
  ), learners as materialized (
    select * from accounts where kind <> 'intervenants' and status = 'active'
  ), enrolled as materialized (   -- élèves actifs inscrits à au moins un cours publié
    select distinct e.student_id as id from public.enrollments e
    join public.courses c on c.id = e.course_id and c.status = 'published'
    join learners l on l.id = e.student_id
    where e.status = 'active'
  ), events as materialized (     -- assez loin pour les 12 semaines affichées
    select ev.student_id, ev.at from public.learning_events(least(v_week - 77, p_to - 29)::timestamptz, v_end) ev
    join enrolled e on e.id = ev.student_id
  ), course_size as materialized (
    select l.course_id, count(*) as total from public.lessons l
    join public.courses c on c.id = l.course_id and c.status = 'published' where l.published group by l.course_id
  ), done as materialized (       -- une seule lecture des leçons terminées, au lieu d'une recherche par élève et par leçon
    select lp.student_id, l.course_id, count(*) as n from public.lesson_progress lp
    join public.lessons l on l.id = lp.lesson_id and l.published group by lp.student_id, l.course_id
  ), progress as (                -- une ligne par inscription à un cours publié qui a des leçons publiées
    select coalesce(d.n, 0)::numeric / z.total as done
    from public.enrollments e
    join learners k on k.id = e.student_id
    join course_size z on z.course_id = e.course_id
    left join done d on d.student_id = e.student_id and d.course_id = e.course_id
    where e.status = 'active'
  )
  select jsonb_build_object(
    'eleves', (select count(*) from learners where kind = 'eleves'),
    'etudiants', (select count(*) from learners where kind = 'etudiants'),
    'new_accounts', (select jsonb_build_object('total', count(*), 'eleves', count(*) filter (where kind = 'eleves'),
        'etudiants', count(*) filter (where kind = 'etudiants'), 'intervenants', count(*) filter (where kind = 'intervenants'))
      from accounts where created_at >= v_start and created_at < v_end),
    'enrolled', (select count(*) from enrolled),
    'active', (select count(distinct student_id) from events where at >= p_to - 29),
    'progression', (select round(avg(done) * 100, 1) from progress),
    'progression_base', (select count(*) from progress),
    'work', (select jsonb_build_object('lessons', count(*) filter (where kind = 'lesson'),
        'submissions', count(*) filter (where kind = 'submission'), 'quizzes', count(*) filter (where kind = 'quiz'))
      from public.learning_events(v_start, v_end)),
    'teaching', jsonb_build_object(
      'courses', (select count(*) from public.courses where status = 'published' and published_at >= v_start and published_at < v_end),
      'sessions', (select count(*) from public.course_sessions where status <> 'cancelled' and ends_at < now() and starts_at >= v_start and starts_at < v_end),
      'corrected', (select count(*) from public.grades where created_at >= v_start and created_at < v_end),
      'correction_days', (select round((avg(extract(epoch from g.created_at - s.submitted_at)) / 86400)::numeric, 1)
                          from public.grades g join public.submissions s on s.id = g.submission_id
                          where g.created_at >= v_start and g.created_at < v_end)),
    'reviews', (select jsonb_build_object('pending', count(*) filter (where state = 'pending'), 'to_check', count(*) filter (where state = 'to_check'))
                from public.account_states()),
    'accounts_by_month', (select jsonb_agg(jsonb_build_object('start', m::date,
        'value', (select count(*) from accounts a where a.created_at >= m and a.created_at < least(m + interval '1 month', v_end))) order by m)
      from generate_series(v_month - interval '11 months', v_month, interval '1 month') m),
    'active_by_week', (select jsonb_agg(jsonb_build_object('start', w::date,
        'value', (select count(distinct ev.student_id) from events ev where ev.at >= w and ev.at < w + interval '7 days')) order by w)
      from generate_series(v_week - interval '77 days', v_week, interval '7 days') w),
    'by_level', (select coalesce(jsonb_agg(jsonb_build_object('label', c.code, 'value', x.n) order by c.sort_order), '[]')
      from (select class_id, count(*) as n from learners where class_id is not null group by class_id) x join public.classes c on c.id = x.class_id),
    'by_school', (select coalesce(jsonb_agg(jsonb_build_object('label', sc.name, 'value', x.n) order by x.n desc, sc.name), '[]')
      from (select school_id, count(*) as n from learners where school_status = 'approved' group by school_id) x join public.schools sc on sc.id = x.school_id)
  ) into v_result;
  return v_result;
end $$;

-- ---------------------------------------------------------------------
-- 5. Droits d'exécution
-- ---------------------------------------------------------------------
revoke execute on function
  public.set_current_year(smallint), public.can_manage_group(uuid), public.in_group(uuid), public.teaches_level(uuid, smallint),
  public.class_group_check(), public.class_group_member_check(), public.student_leaves_group(), public.class_group_assign(uuid, uuid[]),
  public.class_group_remove(uuid, uuid), public.group_matches(), public.learning_events(timestamptz, timestamptz), public.crm_dashboard(date, date)
  from public, anon, authenticated;
grant execute on function
  public.set_current_year(smallint), public.can_manage_group(uuid), public.in_group(uuid), public.teaches_level(uuid, smallint),
  public.class_group_assign(uuid, uuid[]), public.class_group_remove(uuid, uuid), public.crm_dashboard(date, date)
  to authenticated;
