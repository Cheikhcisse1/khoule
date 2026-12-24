-- =====================================================================
-- CRM, lots 5 et 6 : automatisations réglables et usage de l'assistant IA (docs/ARCHITECTURE_CRM.md, 5.9 et 5.10).
-- Toutes les règles sont DÉSACTIVÉES au départ. Notifications internes seulement ; aucune décision automatique sur une personne.
-- Retour arrière : supabase/inverses/20261225000037_automatisations_ia.sql
-- =====================================================================
create table public.automation_rules (
  key        text primary key check (key in ('inactive_student', 'homework_due', 'content_waiting', 'weekly_report', 'repeated_difficulty')),
  enabled    boolean not null default false,
  params     jsonb not null default '{}',
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz
);
create index automation_rules_updated_by_idx on public.automation_rules (updated_by);
insert into public.automation_rules (key, params) values
  ('inactive_student', '{"days": 14, "teacher_days": 7}'), ('homework_due', '{"hours": 48}'), ('content_waiting', '{"days": 3}'),
  ('weekly_report', '{}'), ('repeated_difficulty', '{"min_works": 3, "threshold": 10}');

create table public.automation_runs (      -- gardé 90 jours
  id          bigint generated always as identity primary key,
  rule_key    text not null references public.automation_rules (key) on delete cascade,
  started_at  timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  notified    integer not null default 0,
  error       text
);
create index automation_runs_rule_idx on public.automation_runs (rule_key, id desc);

create table public.automation_sent (      -- une alerte n'est jamais renvoyée ; gardé 400 jours
  rule_key text not null references public.automation_rules (key) on delete cascade,
  user_id  uuid not null references public.profiles (id) on delete cascade,
  ref      text not null,
  sent_at  timestamptz not null default now(),
  primary key (rule_key, user_id, ref)
);
create index automation_sent_user_idx on public.automation_sent (user_id);

create table public.ai_usage_daily (       -- des totaux : ni nom, ni question
  day      date not null,
  audience text not null check (audience in ('student', 'staff')),
  calls    integer not null,
  users    integer not null,
  primary key (day, audience)
);

alter table public.automation_rules enable row level security;
alter table public.automation_runs enable row level security;
alter table public.automation_sent enable row level security;
alter table public.ai_usage_daily enable row level security;
revoke all on public.automation_rules, public.automation_runs, public.automation_sent, public.ai_usage_daily from anon, authenticated;
grant select on public.automation_rules, public.ai_usage_daily to authenticated;   -- pour la sauvegarde de l'administration
create policy automation_rules_read on public.automation_rules for select to authenticated using ((select public.is_admin()));
create policy ai_usage_daily_read on public.ai_usage_daily for select to authenticated using ((select public.is_admin()));

-- ---------------------------------------------------------------------
-- 1. À qui écrire, et quoi. Lu par l'aperçu comme par l'exécution : l'aperçu ne peut donc pas mentir.
-- ---------------------------------------------------------------------
create function public.automation_targets(p_key text, p_force boolean default false)
returns table (user_id uuid, refs text[], title text, body text, link text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_params jsonb := (select r.params from public.automation_rules r where r.key = p_key);
  v_days   integer := (v_params ->> 'days')::integer;
  v_more   integer := (v_params ->> 'teacher_days')::integer;
  v_week   text := to_char(current_date, 'IYYY-IW');
  v_from   timestamptz := current_date - 7;
  v_to     timestamptz := current_date;
begin
  if p_key = 'inactive_student' then
    return query
    with followed as materialized (       -- cours publiés où il y a quelque chose à faire
      select e.student_id, c.id as course_id, c.instructor_id, e.enrolled_at
      from public.enrollments e
      join public.courses c on c.id = e.course_id and c.status = 'published'
      join public.profiles p on p.id = e.student_id and p.status = 'active' and p.role = 'student'
      where e.status = 'active' and (exists (select 1 from public.lessons l where l.course_id = c.id and l.published)
        or exists (select 1 from public.quizzes q where q.course_id = c.id and q.published) or exists (select 1 from public.assignments a where a.course_id = c.id))
    ), acts as (
      select ev.student_id, max(ev.at) as at from public.learning_events('-infinity', now()) ev group by ev.student_id
    ), seen as materialized (
      select f.student_id, greatest(max(f.enrolled_at), max(a.at)) as at
      from followed f left join acts a on a.student_id = f.student_id group by f.student_id
    )
    select s.student_id, array[to_char(s.at, 'YYYY-MM-DD')], 'Vos cours vous attendent'::text,
           'Reprenez par une leçon courte : quelques minutes suffisent.'::text, '/eleve/cours'::text
    from seen s where s.at < now() - make_interval(days => v_days)
      and not exists (select 1 from public.automation_sent t where t.rule_key = p_key and t.user_id = s.student_id and t.ref = to_char(s.at, 'YYYY-MM-DD'))
    union all
    select x.instructor_id, array_agg(x.ref), count(*) || case when count(*) > 1 then ' élèves sans activité récente' else ' élève sans activité récente' end,
           array_to_string((array_agg(x.name order by x.name))[1:5], ', ') || case when count(*) > 5 then '…' else '' end, '/intervenant/suivi'
    from (select distinct f.instructor_id, s.student_id || ':' || to_char(s.at, 'YYYY-MM-DD') as ref, concat_ws(' ', p.first_name, p.last_name) as name
          from followed f join seen s on s.student_id = f.student_id join public.profiles p on p.id = f.student_id
          join public.profiles i on i.id = f.instructor_id and i.status = 'active'
          where s.at < now() - make_interval(days => v_days + v_more)) x
    where not exists (select 1 from public.automation_sent t where t.rule_key = p_key and t.user_id = x.instructor_id and t.ref = x.ref)
    group by x.instructor_id;

  elsif p_key = 'homework_due' then
    return query
    select e.student_id, array[a.id::text], 'À rendre bientôt : ' || x.title,
           'Avant le ' || to_char(a.due_at at time zone 'Africa/Dakar', 'DD/MM à HH24:MI'), '/eleve/devoirs'::text
    from public.assignments a
    join public.exercises x on x.id = a.exercise_id
    join public.courses c on c.id = a.course_id and c.status = 'published'
    join public.enrollments e on e.course_id = c.id and e.status = 'active'
    join public.profiles p on p.id = e.student_id and p.status = 'active'
    where a.due_at > now() and a.due_at <= now() + make_interval(hours => (v_params ->> 'hours')::integer)
      and not exists (select 1 from public.submissions s where s.assignment_id = a.id and s.student_id = e.student_id)
      and not exists (select 1 from public.automation_sent t where t.rule_key = p_key and t.user_id = e.student_id and t.ref = a.id::text);

  elsif p_key = 'content_waiting' then
    return query
    with waiting as (
      select 'v:' || v.id as ref, 'video' as kind from public.videos v where v.status = 'pending' and v.updated_at < now() - make_interval(days => v_days)
      union all
      select 'r:' || r.id, 'report' from public.content_reports r where r.status = 'open' and r.created_at < now() - make_interval(days => v_days)
    )
    select p.id, array_agg(w.ref), 'Contenus en attente depuis plus de ' || v_days || case when v_days > 1 then ' jours' else ' jour' end,
           concat_ws(' · ', case when count(*) filter (where w.kind = 'video') > 0 then 'Vidéos à valider : ' || count(*) filter (where w.kind = 'video') end,
                            case when count(*) filter (where w.kind = 'report') > 0 then 'Signalements ouverts : ' || count(*) filter (where w.kind = 'report') end),
           case when count(*) filter (where w.kind = 'report') > 0 then '/admin/moderation?onglet=signalements' else '/videos?espace=validation' end
    from public.profiles p cross join waiting w
    where p.role = 'admin' and p.status = 'active'
      and not exists (select 1 from public.automation_sent t where t.rule_key = p_key and t.user_id = p.id and t.ref = w.ref)
    group by p.id;

  elsif p_key = 'weekly_report' then
    if not p_force and extract(isodow from current_date) <> 1 then return; end if;
    return query
    with ev as materialized (select * from public.learning_events(v_from, v_to))
    select p.id, array[v_week], 'Votre rapport de la semaine'::text,
           concat_ws(' · ', 'Élèves et étudiants actifs : ' || (select count(distinct ev.student_id) from ev),
             'devoirs rendus : ' || (select count(*) from ev where ev.kind = 'submission'),
             'corrigés : ' || (select count(*) from public.grades g where g.created_at >= v_from and g.created_at < v_to),
             'nouveaux comptes : ' || (select count(*) from public.profiles n where n.created_at >= v_from and n.created_at < v_to),
             'inscriptions en attente : ' || (select count(*) from public.account_states() st where st.state = 'pending')), '/admin'::text
    from public.profiles p where p.role = 'admin' and p.status = 'active'
      and not exists (select 1 from public.automation_sent t where t.rule_key = p_key and t.user_id = p.id and t.ref = v_week)
    union all
    select st.user_id, array[v_week || ':' || sc.id], 'Rapport de la semaine : ' || sc.name,
           concat_ws(' · ', 'Élèves actifs : ' || (select count(distinct ev.student_id) from ev join public.students s on s.profile_id = ev.student_id
                                                   where s.school_id = sc.id and s.school_status = 'approved'),
             'devoirs rendus : ' || (select count(*) from ev join public.students s on s.profile_id = ev.student_id
                                     where ev.kind = 'submission' and s.school_id = sc.id and s.school_status = 'approved'),
             'absences : ' || (select count(*) from public.attendance_marks m join public.attendance_sheets sh on sh.id = m.sheet_id
                               where sh.school_id = sc.id and m.status = 'absent' and sh.day >= current_date - 7 and sh.day < current_date),
             'demandes à examiner : ' || (select count(*) from public.students s where s.school_id = sc.id and s.school_status = 'pending')), '/ecole'
    from public.school_staff st
    join public.schools sc on sc.id = st.school_id
    join public.profiles p on p.id = st.user_id and p.status = 'active'
    where st.scope = 'school'
      and not exists (select 1 from public.automation_sent t where t.rule_key = p_key and t.user_id = st.user_id and t.ref = v_week || ':' || sc.id);

  elsif p_key = 'repeated_difficulty' then
    return query
    select x.instructor_id, array_agg(x.ref), count(*) || case when count(*) > 1 then ' situations à accompagner' else ' situation à accompagner' end,
           'Des résultats récents sont fragiles. À vous de juger, avec l''élève, ce qui peut l''aider.'::text, '/intervenant/suivi'::text
    from (select i.id as instructor_id, r.student_id || ':' || r.subject_id || ':' || to_char(current_date, 'YYYY-MM') as ref
          from public.profiles i
          cross join lateral public.subject_results(null, array(select c.id from public.courses c where c.instructor_id = i.id)) r
          join public.profiles p on p.id = r.student_id and p.status = 'active'
          where i.role = 'instructor' and i.status = 'active' and r.difficulty
            and exists (select 1 from public.courses c where c.instructor_id = i.id and c.status = 'published')) x
    where not exists (select 1 from public.automation_sent t where t.rule_key = p_key and t.user_id = x.instructor_id and t.ref = x.ref)
    group by x.instructor_id;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. Exécution
-- ---------------------------------------------------------------------
create function public.automation_execute(p_key text, p_force boolean default false) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_run bigint; v_n integer := 0; v_error text;
begin
  perform pg_advisory_xact_lock(hashtext('automation:' || p_key));   -- deux exécutions en même temps n'écrivent pas deux fois
  insert into public.automation_runs (rule_key) values (p_key) returning id into v_run;
  begin
    with t as materialized (select * from public.automation_targets(p_key, p_force)),
    traces as (insert into public.automation_sent (rule_key, user_id, ref) select p_key, t.user_id, r from t, unnest(t.refs) r on conflict do nothing)
    insert into public.notifications (user_id, type, title, body, link) select t.user_id, 'automation', t.title, t.body, t.link from t;
    get diagnostics v_n = row_count;
  exception when others then            -- une règle en erreur n'arrête pas les autres ; rien n'est envoyé à moitié
    v_error := left(sqlerrm, 500); v_n := 0;
  end;
  update public.automation_runs set finished_at = clock_timestamp(), notified = v_n, error = v_error where id = v_run;
  return v_n;
end $$;

create function public.run_automations() returns void
language plpgsql security definer set search_path = '' as $$
declare v_key text;
begin
  for v_key in select r.key from public.automation_rules r where r.enabled order by r.key loop
    perform public.automation_execute(v_key);
  end loop;
  delete from public.automation_runs where started_at < now() - interval '90 days';
  delete from public.automation_sent where sent_at < now() - interval '400 days';
end $$;
select cron.schedule('automations-daily', '0 7 * * *', 'select public.run_automations()');

-- ---------------------------------------------------------------------
-- 3. Réglage : administration ; lecture : aussi le responsable pédagogique
-- ---------------------------------------------------------------------
create function public.automation_set(p_key text, p_enabled boolean, p_params jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_old public.automation_rules; v_new jsonb;
begin
  if not public.is_admin() then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  select * into v_old from public.automation_rules where key = p_key for update;
  if v_old.key is null or p_enabled is null then raise exception 'Règle inconnue'; end if;
  -- Seuls les réglages connus sont gardés, dans des limites raisonnables
  begin
    v_new := case p_key
      when 'inactive_student' then jsonb_build_object('days', (p_params ->> 'days')::integer, 'teacher_days', (p_params ->> 'teacher_days')::integer)
      when 'homework_due' then jsonb_build_object('hours', (p_params ->> 'hours')::integer)
      when 'content_waiting' then jsonb_build_object('days', (p_params ->> 'days')::integer)
      when 'repeated_difficulty' then jsonb_build_object('min_works', (p_params ->> 'min_works')::integer, 'threshold', round((p_params ->> 'threshold')::numeric, 1))
      else '{}'::jsonb end;
  exception when others then raise exception 'Réglage invalide';
  end;
  if not coalesce(case p_key
      when 'inactive_student' then (v_new ->> 'days')::integer between 7 and 90 and (v_new ->> 'teacher_days')::integer between 1 and 30
      when 'homework_due' then (v_new ->> 'hours')::integer between 24 and 168
      when 'content_waiting' then (v_new ->> 'days')::integer between 1 and 30
      when 'repeated_difficulty' then (v_new ->> 'min_works')::integer between 3 and 5 and (v_new ->> 'threshold')::numeric between 5 and 12
      else true end, false) then
    raise exception 'Réglage hors des limites permises';
  end if;
  if v_old.enabled = p_enabled and v_old.params = v_new then return; end if;
  update public.automation_rules set enabled = p_enabled, params = v_new, updated_by = auth.uid(), updated_at = now() where key = p_key;
  perform public.audit_add('automation.change', 'automation_rules', p_key, null, null,
    jsonb_build_object('rule', p_key, 'enabled', p_enabled, 'params', v_new, 'before', jsonb_build_object('enabled', v_old.enabled, 'params', v_old.params)));
end $$;

create function public.automation_run_now(p_key text) returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  if not exists (select 1 from public.automation_rules r where r.key = p_key and r.enabled) then
    raise exception 'Activez d''abord cette règle';
  end if;
  perform public.audit_add('automation.run', 'automation_rules', p_key, null, null, jsonb_build_object('rule', p_key));
  return public.automation_execute(p_key, true);
end $$;

-- Combien de personnes seraient prévenues maintenant, sans rien envoyer
create function public.automation_preview(p_key text) returns integer
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.is_admin() or public.is_pedagogical_lead()) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  return (select count(distinct t.user_id) from public.automation_targets(p_key, true) t);
end $$;

create function public.crm_automations() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.is_admin() or public.is_pedagogical_lead()) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'can_edit', public.is_admin(),
    'rules', (select jsonb_agg(jsonb_build_object('key', r.key, 'enabled', r.enabled, 'params', r.params, 'updated_at', r.updated_at,
                'updated_by', (select nullif(concat_ws(' ', p.first_name, p.last_name), '') from public.profiles p where p.id = r.updated_by))) from public.automation_rules r),
    'runs', coalesce((select jsonb_agg(to_jsonb(x) order by x.id desc) from (
                select a.id, a.rule_key, a.started_at, a.finished_at, a.notified, a.error from public.automation_runs a order by a.id desc limit 40) x), '[]'));
end $$;

-- ---------------------------------------------------------------------
-- 4. Usage de l'assistant : des totaux par jour
-- ---------------------------------------------------------------------
create function public.ai_usage_rollup() returns void
language sql security definer set search_path = '' as $$
  insert into public.ai_usage_daily (day, audience, calls, users)
  select u.day, case when p.role = 'student' then 'student' else 'staff' end, sum(u.count), count(*)
  from public.ai_usage u join public.profiles p on p.id = u.user_id
  where u.day < current_date and u.count > 0
  group by 1, 2
  on conflict (day, audience) do nothing      -- un compte supprimé ensuite ne change pas un total déjà écrit
$$;

create function public.crm_ai(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.is_admin() or public.is_pedagogical_lead()) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 1100 then
    raise exception 'Période invalide';
  end if;
  return (
    with days as materialized (
      select d.day, d.audience, d.calls, d.users from public.ai_usage_daily d where d.day between p_from and p_to
      union all       -- jours pas encore totalisés, dont aujourd'hui
      select u.day, case when p.role = 'student' then 'student' else 'staff' end, sum(u.count)::integer, count(*)::integer
      from public.ai_usage u join public.profiles p on p.id = u.user_id
      where u.count > 0 and u.day between p_from and p_to and not exists (select 1 from public.ai_usage_daily d where d.day = u.day)
      group by 1, 2
    )
    select jsonb_build_object(
      'calls', (select coalesce(sum(calls), 0) from days),
      'student_calls', (select coalesce(sum(calls), 0) from days where audience = 'student'),
      'staff_calls', (select coalesce(sum(calls), 0) from days where audience = 'staff'),
      'peak_users', (select coalesce(max(n), 0) from (select sum(users) as n from days group by day) x),
      'answers', (select jsonb_build_object('total', count(*), 'with_sources', count(*) filter (where jsonb_typeof(to_jsonb(m.sources)) = 'array' and to_jsonb(m.sources) <> '[]'))
                  from public.ai_messages m where m.role = 'assistant' and m.created_at >= p_from and m.created_at < p_to + 1),
      'days', coalesce((select jsonb_agg(jsonb_build_object('start', g::date, 'student', (select calls from days d where d.day = g::date and d.audience = 'student'),
                 'staff', (select calls from days d where d.day = g::date and d.audience = 'staff')) order by g)
               from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g), '[]'),
      'documents', coalesce((select jsonb_agg(to_jsonb(s)) from public.doc_index_stats() s), '[]')));
end $$;

-- ---------------------------------------------------------------------
-- 5. Contenus existants à proposer dans une matière : aucun n'est créé ni imposé
-- ---------------------------------------------------------------------
create function public.support_contents(p_student uuid, p_subject smallint)
returns table (kind text, id uuid, title text, detail text)
language plpgsql stable security definer set search_path = '' as $$
declare v_class smallint := (select s.class_id from public.students s where s.profile_id = p_student);
begin
  if not (p_student = auth.uid() or public.is_admin() or public.staff_sees_student(p_student) or public.teaches_student(p_student)) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  return query
  (select 'quiz', q.id, q.title, c.title from public.quizzes q join public.courses c on c.id = q.course_id and c.status = 'published' and c.subject_id = p_subject
    join public.enrollments e on e.course_id = c.id and e.student_id = p_student and e.status = 'active'
    where q.published and (p_student = auth.uid() or public.can_manage_course(c.id)) order by q.published_at desc nulls last limit 4)
  union all
  (select 'video', v.id, v.title, v.chapter from public.videos v
    where v.status = 'published' and v.visibility = 'all' and v.unavailable_at is null and v.class_id = v_class and v.subject_id = p_subject order by v.published_at desc limit 4)
  union all
  (select 'document', d.id, d.title, d.year::text from public.library_documents d where d.class_id = v_class and d.subject_id = p_subject order by d.created_at desc limit 4);
end $$;

-- ---------------------------------------------------------------------
-- 6. Fonctions existantes : seuil réglable, totaux avant l'effacement
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.difficulty_rule()
 RETURNS TABLE(min_works integer, last_works integer, threshold numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ 
  select (r.params ->> 'min_works')::integer, 5, (r.params ->> 'threshold')::numeric from public.automation_rules r where r.key = 'repeated_difficulty'
 $function$;

CREATE OR REPLACE FUNCTION public.ai_cleanup()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.ai_usage_rollup();   -- les totaux d'abord : la ligne suivante efface le détail
  delete from public.ai_messages where created_at < now() - interval '90 days';
  delete from public.ai_usage where day < current_date - 30;
$function$;

select public.ai_usage_rollup();

-- ---------------------------------------------------------------------
-- 7. Droits d'exécution
-- ---------------------------------------------------------------------
revoke execute on function public.automation_targets(text, boolean), public.automation_execute(text, boolean), public.run_automations(), public.automation_set(text, boolean, jsonb),
  public.automation_run_now(text), public.automation_preview(text), public.crm_automations(), public.ai_usage_rollup(), public.crm_ai(date, date),
  public.support_contents(uuid, smallint) from public, anon, authenticated;
grant execute on function public.automation_set(text, boolean, jsonb), public.automation_run_now(text), public.automation_preview(text), public.crm_automations(),
  public.crm_ai(date, date), public.support_contents(uuid, smallint) to authenticated;
