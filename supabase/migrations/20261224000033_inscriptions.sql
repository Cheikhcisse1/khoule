-- =====================================================================
-- CRM, lot 3 : inscriptions. Motifs, historique des décisions, demande de précision.
-- Rien n'est supprimé. « À vérifier » et « Refusée » restent des comptes « pending » : ils n'ouvrent aucun droit.
-- L'ancien site continue de fonctionner : ses changements de statut directs sont eux aussi inscrits à l'historique.
-- Retour arrière : supabase/inverses/20261224000033_inscriptions.sql
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. État de la demande et historique
-- ---------------------------------------------------------------------
alter table public.profiles add column review_state text check (review_state in ('to_check', 'rejected'));
alter table public.profiles add constraint profiles_review_state_pending check (review_state is null or status = 'pending');

create table public.account_reviews (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  scope       text not null check (scope in ('platform', 'school', 'application')),
  school_id   uuid references public.schools (id) on delete set null,   -- l'historique survit à l'établissement
  decision    text not null check (decision in ('to_check', 'approved', 'rejected', 'suspended', 'reactivated')),
  reason      text check (length(reason) <= 1000),                      -- lu par la personne ; exigé par review_account()
  from_status text,                                                     -- statut d'avant : une réactivation y revient
  decided_by  uuid references public.profiles (id) on delete set null,
  decided_at  timestamptz not null default now()
);
create index account_reviews_user_idx on public.account_reviews (user_id, id desc);
alter table public.account_reviews enable row level security;
revoke all on public.account_reviews from anon, authenticated;
grant select on public.account_reviews to authenticated;   -- écriture par les fonctions ci-dessous seulement
create policy account_reviews_read on public.account_reviews for select to authenticated using (
  user_id = (select auth.uid()) or (select public.is_admin())
  or (scope = 'school' and public.staff_sees_student(user_id)
      and exists (select 1 from public.students s where s.profile_id = user_id and s.school_id = account_reviews.school_id)));

-- L'état d'une demande ne change que par ces fonctions (réglage khoule.review) et disparaît dès que le compte n'est plus en attente
create or replace function public.protect_profile_fields() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not public.is_admin()
     and coalesce(current_setting('khoule.trusted', true), '') <> 'on' then
    new.role   := old.role;
    new.status := old.status;
  end if;
  if auth.uid() is not null and coalesce(current_setting('khoule.review', true), '') <> 'on' then
    new.review_state := old.review_state;
  end if;
  if new.status <> 'pending' then
    new.review_state := null;
  end if;
  if new.role is distinct from old.role or new.status is distinct from old.status then
    if exists (select 1 from public.platform_staff ps where ps.user_id = old.id and ps.level = 'super_admin') then
      raise exception 'Retirez d''abord le titre de super administrateur de ce compte';
    end if;
    if auth.uid() is not null and 'admin' in (old.role, new.role)
       and public.super_admin_exists() and not public.is_super_admin() then
      raise exception 'Seul le super administrateur peut nommer, suspendre ou retirer un administrateur';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

-- Statut changé sans passer par une décision (formulaire « Modifier », ancien site) : l'historique le garde, sans motif
create function public.profile_review_trace() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or new.status = old.status or new.status = 'pending'
     or coalesce(current_setting('khoule.review', true), '') = 'on' then
    return null;
  end if;
  insert into public.account_reviews (user_id, scope, decision, from_status, decided_by)
  values (new.id, 'platform',
          case when new.status = 'suspended' then 'suspended' when old.status = 'suspended' then 'reactivated' else 'approved' end,
          old.status, auth.uid());
  return null;
end $$;
create trigger profiles_review_trace after update of status on public.profiles
  for each row execute function public.profile_review_trace();

-- Au journal : ce que le changement de statut n'y écrit pas déjà. Le motif reste dans l'historique, pas dans le journal.
create function public.audit_review() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.scope = 'school' or new.decision in ('to_check', 'rejected') then
    perform public.audit_add('review.' || new.decision, 'account_reviews', new.id::text, new.user_id,
      coalesce(new.school_id, public.student_school(new.user_id)), jsonb_build_object('scope', new.scope));
  end if;
  return null;
end $$;
create trigger account_reviews_audit after insert on public.account_reviews
  for each row execute function public.audit_review();

-- ---------------------------------------------------------------------
-- 2. Décisions
-- ---------------------------------------------------------------------
-- Candidature d'un intervenant : même signature, même effet, plus l'historique
create or replace function public.review_instructor(p_instructor uuid, p_decision text, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_from   text;
  v_reason text := nullif(trim(p_reason), '');
begin
  if not public.is_admin() then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Décision invalide';
  end if;
  if length(v_reason) > 1000 then raise exception 'Motif trop long (1 000 caractères au plus)'; end if;

  update public.instructors
     set application_status = p_decision,
         rejection_reason   = case when p_decision = 'rejected' then v_reason end,
         reviewed_by        = auth.uid(),
         reviewed_at        = now()
   where profile_id = p_instructor;
  if not found then
    raise exception 'Intervenant introuvable';
  end if;

  perform set_config('khoule.review', 'on', true);
  select p.status into v_from from public.profiles p where p.id = p_instructor for update;
  update public.profiles
     set status = case when p_decision = 'approved' then 'active' else 'pending' end,
         review_state = case when p_decision = 'rejected' then 'rejected' end
   where id = p_instructor;
  insert into public.account_reviews (user_id, scope, decision, reason, from_status, decided_by)
  values (p_instructor, 'application', p_decision, v_reason, v_from, auth.uid());
  perform set_config('khoule.review', 'off', true);

  perform public.notify(p_instructor, 'application_review',
    case when p_decision = 'approved' then 'Candidature acceptée 🎉' else 'Candidature non retenue' end,
    case when p_decision = 'approved'
         then 'Bienvenue parmi les intervenants de Khoulé Éducation ! Vous pouvez créer vos cours.'
         else coalesce(v_reason, 'Contactez l''administration pour plus d''informations.') end,
    '/intervenant');
end $$;

-- Décision de l'administration sur un compte. Renvoie le statut obtenu.
create function public.review_account(p_user uuid, p_decision text, p_reason text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  p        public.profiles;
  v_reason text := nullif(trim(p_reason), '');
  v_status text;
  v_link   text;
begin
  if not public.is_admin() then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('to_check', 'approved', 'rejected', 'suspended', 'reactivated') then
    raise exception 'Décision invalide';
  end if;
  if p_user = auth.uid() then raise exception 'Vous ne pouvez pas décider de votre propre compte'; end if;
  if v_reason is null and p_decision in ('to_check', 'rejected', 'suspended') then
    raise exception 'Indiquez un motif : la personne concernée le lira';
  end if;
  if length(v_reason) > 1000 then raise exception 'Motif trop long (1 000 caractères au plus)'; end if;

  select * into p from public.profiles where id = p_user for update;
  if p.id is null then raise exception 'Compte introuvable'; end if;

  if p.role = 'instructor' and p_decision in ('approved', 'rejected')
     and exists (select 1 from public.instructors i where i.profile_id = p_user) then
    perform public.review_instructor(p_user, p_decision, v_reason);
    return case when p_decision = 'approved' then 'active' else 'pending' end;
  end if;

  if p_decision in ('approved', 'rejected', 'to_check') and p.status <> 'pending' then
    raise exception 'Ce compte n''est plus en attente : rechargez la page';
  elsif p_decision = 'suspended' and p.status = 'suspended' then
    raise exception 'Ce compte est déjà suspendu';
  elsif p_decision = 'reactivated' and p.status <> 'suspended' then
    raise exception 'Ce compte n''est pas suspendu';
  end if;

  v_status := case p_decision
    when 'approved' then 'active'
    when 'suspended' then 'suspended'
    -- Un compte suspendu avant d'avoir été validé redevient « en attente » : réactiver n'est pas valider
    when 'reactivated' then case when (select r.from_status from public.account_reviews r
        where r.user_id = p_user and r.decision = 'suspended' order by r.id desc limit 1) = 'pending' then 'pending' else 'active' end
    else 'pending' end;

  perform set_config('khoule.review', 'on', true);
  update public.profiles
     set status = v_status, review_state = case when p_decision in ('to_check', 'rejected') then p_decision end
   where id = p_user;
  -- Candidature refusée puis rouverte : elle redevient une candidature en attente
  if p_decision = 'to_check' then
    update public.instructors set application_status = 'pending', rejection_reason = null
     where profile_id = p_user and application_status = 'rejected';
  end if;
  insert into public.account_reviews (user_id, scope, decision, reason, from_status, decided_by)
  values (p_user, case when p.role = 'instructor' and p.status = 'pending' and p_decision = 'to_check' then 'application' else 'platform' end,
          p_decision, v_reason, p.status, auth.uid());
  perform set_config('khoule.review', 'off', true);

  -- La validation d'un élève est déjà annoncée par profile_after_activation()
  v_link := case when p.role = 'instructor' then case when v_status = 'pending' then '/candidature' else '/intervenant' end
                 else case when v_status = 'pending' then '/en-attente' else '/' end end;
  if p_decision = 'to_check' then
    perform public.notify(p_user, 'account_review', 'Votre inscription : une précision est demandée', v_reason, v_link);
  elsif p_decision = 'rejected' then
    perform public.notify(p_user, 'account_review', 'Votre inscription n''a pas été acceptée', v_reason, v_link);
  elsif p_decision = 'suspended' then
    perform public.notify(p_user, 'account_review', 'Votre compte a été suspendu', v_reason, '/');
  elsif p_decision = 'reactivated' then
    perform public.notify(p_user, 'account_review', 'Votre compte est réactivé', v_reason, v_link);
  end if;
  return v_status;
end $$;

-- La personne a complété son dossier : la demande revient dans la file. Une seule fois par demande de précision.
create function public.resubmit_application() returns void
language plpgsql security definer set search_path = '' as $$
declare p public.profiles;
begin
  select * into p from public.profiles where id = auth.uid() for update;
  if p.id is null or p.status <> 'pending' or p.review_state is distinct from 'to_check' then
    raise exception 'Aucune précision n''est attendue pour ce compte';
  end if;
  perform set_config('khoule.review', 'on', true);
  update public.profiles set review_state = null where id = p.id;
  perform set_config('khoule.review', 'off', true);
  insert into public.notifications (user_id, type, title, body, link)
  select a.id, 'account_resubmitted', 'Dossier complété, à revoir', p.first_name || ' ' || p.last_name || ' a répondu à votre demande.', '/admin/inscriptions'
  from public.profiles a where a.role = 'admin' and a.status = 'active';
end $$;

-- Établissement : motif facultatif ajouté (les appels à deux paramètres restent valables), historique, élève prévenu d'un refus.
-- L'établissement n'ouvre pas un compte que l'administration a refusé ou veut vérifier.
drop function public.school_review_student(uuid, boolean);
create function public.school_review_student(p_student uuid, p_approve boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_school uuid; v_class smallint; v_name text; v_from text; v_active boolean;
  v_reason text := nullif(trim(p_reason), '');
begin
  select s.school_id, s.class_id into v_school, v_class from public.students s where s.profile_id = p_student;
  if v_school is null or not (public.is_admin() or public.staff_covers(v_school, v_class)) then
    raise exception 'Accès refusé';
  end if;
  if length(v_reason) > 1000 then raise exception 'Motif trop long (1 000 caractères au plus)'; end if;
  select sc.name into v_name from public.schools sc where sc.id = v_school;
  select p.status into v_from from public.profiles p where p.id = p_student for update;
  perform set_config('khoule.trusted', 'on', true);
  perform set_config('khoule.review', 'on', true);
  update public.students set school_status = case when p_approve then 'approved' else 'rejected' end
   where profile_id = p_student;
  if p_approve then
    update public.profiles set status = 'active' where id = p_student and status = 'pending' and review_state is null;
    select p.status = 'active' into v_active from public.profiles p where p.id = p_student;
    perform public.notify(p_student, 'school_approved', 'Votre établissement vous a validé 🎉',
      case when v_active then 'Vous avez maintenant accès aux cours de ' || v_name || '.'
           else 'Votre compte attend encore la décision de l''administration.' end,
      case when v_active then '/eleve/cours' else '/en-attente' end);
  else
    perform public.notify(p_student, 'school_rejected', v_name || ' n''a pas validé votre demande',
      coalesce(v_reason, 'Vérifiez l''établissement choisi, ou contactez-le.'),
      case when v_from = 'active' then '/profil' else '/en-attente' end);
  end if;
  insert into public.account_reviews (user_id, scope, school_id, decision, reason, from_status, decided_by)
  values (p_student, 'school', v_school, case when p_approve then 'approved' else 'rejected' end, v_reason, v_from, auth.uid());
  perform set_config('khoule.review', 'off', true);
  perform set_config('khoule.trusted', 'off', true);
end $$;

-- ---------------------------------------------------------------------
-- 3. File des inscriptions
-- ---------------------------------------------------------------------
-- Ce qui manque au dossier d'un élève : même règle que le formulaire d'inscription (mineur, ou élève sans année de naissance)
create function public.student_missing(s public.students) returns text[]
language sql stable security definer set search_path = '' as $$
  select array_remove(array[
    case when s.class_id is null then 'class' end,
    case when m.minor and (nullif(trim(s.guardian_name), '') is null
                           or coalesce(nullif(trim(s.guardian_phone), ''), nullif(trim(s.guardian_email), '')) is null) then 'guardian' end,
    case when m.minor and not coalesce(s.guardian_consent, false) then 'consent' end], null)
  from (select case when exists (select 1 from public.classes c where c.id = s.class_id and c.cycle = 'superieur')
                    then coalesce(extract(year from now()) - s.birth_year < 18, false)
                    else coalesce(extract(year from now()) - s.birth_year < 18, true) end as minor) m
$$;

-- État de chaque inscription : pending, to_check, rejected, active, suspended. Une seule définition pour la file et le tableau de bord.
create function public.account_states() returns table (id uuid, state text)
language sql stable security definer set search_path = '' as $$
  select p.id, case
      when p.status = 'suspended' then 'suspended'
      when p.review_state is not null then p.review_state
      -- Une candidature d'intervenant a son propre état, sauf pour un responsable d'établissement
      when p.role = 'instructor' and i.application_status in ('pending', 'rejected')
           and not exists (select 1 from public.school_staff st where st.user_id = p.id) then i.application_status
      else p.status end
  from public.profiles p left join public.instructors i on i.profile_id = p.id
  where p.role in ('student', 'instructor')
$$;

-- Filtres : state, kind (eleves, etudiants, intervenants), class_id, school_id, incomplete, q. 30 par page.
create function public.crm_enrollments(p_filters jsonb default '{}', p_page integer default 1) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  c_size       constant integer := 30;
  v_state      text := coalesce(nullif(p_filters ->> 'state', ''), 'pending');
  v_kind       text := nullif(p_filters ->> 'kind', '');
  v_class      smallint := public.try_smallint(p_filters ->> 'class_id');
  v_school     uuid := public.try_uuid(p_filters ->> 'school_id');
  v_incomplete boolean := coalesce(p_filters ->> 'incomplete', '') = 'true';
  v_q          text := nullif(trim(p_filters ->> 'q'), '');
  v_page       integer := greatest(coalesce(p_page, 1), 1);
  v_result     jsonb;
begin
  if not public.is_admin() then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  with states as materialized (
    select * from public.account_states()
  ), found as materialized (
    select p.id, p.role, p.status, p.first_name, p.last_name, p.created_at, s.class_id, coalesce(sc.name, s.school) as school,
           s.school_status, i.instructor_type, i.specialty, i.education_level, i.experience,
           case when p.role = 'student' then public.student_missing(s) else '{}' end as missing,
           r.decision, r.reason, r.scope, r.decided_at, nullif(concat_ws(' ', d.first_name, d.last_name), '') as decided_by
    from states x
    join public.profiles p on p.id = x.id
    left join public.students s on s.profile_id = p.id and p.role = 'student'
    left join public.classes c on c.id = s.class_id
    left join public.schools sc on sc.id = s.school_id
    left join public.instructors i on i.profile_id = p.id and p.role = 'instructor'
    left join lateral (select * from public.account_reviews ar where ar.user_id = p.id order by ar.id desc limit 1) r on true
    left join public.profiles d on d.id = r.decided_by
    where x.state = v_state
      and (v_kind is null or v_kind = case when p.role = 'instructor' then 'intervenants' when c.cycle = 'superieur' then 'etudiants' else 'eleves' end)
      and (v_class is null or s.class_id = v_class)
      and (v_school is null or s.school_id = v_school)
      and (v_q is null or public.text_matches(p.first_name || ' ' || p.last_name, v_q))
      and (not v_incomplete or (p.role = 'student' and cardinality(public.student_missing(s)) > 0))
  )
  select jsonb_build_object(
    'total', (select count(*) from found),
    'size', c_size,
    'counts', (select coalesce(jsonb_object_agg(k.state, k.n), '{}') from (select state, count(*) as n from states group by state) k),
    'rows', coalesce((
      select jsonb_agg(to_jsonb(r) - 'pos' order by r.pos) from (
        -- En attente : les plus anciennes d'abord ; ailleurs : les dernières décisions d'abord
        select f.*, row_number() over (order by case when v_state = 'pending' then f.created_at end,
                                                coalesce(f.decided_at, f.created_at) desc, f.id) as pos
        from found f order by pos limit c_size offset (v_page - 1) * c_size) r), '[]'::jsonb))
  into v_result;
  return v_result;
end $$;

-- « À valider » ne compte plus les demandes refusées ou à vérifier : l'administration y a déjà répondu
create or replace function public.pending_students_count() returns bigint
language sql stable security definer set search_path = '' as $$
  select case when public.is_admin()
    then (select count(*) from public.profiles where role = 'student' and status = 'pending' and review_state is null) else 0 end
$$;

-- Liste des personnes : même fonction que la migration 31, avec l'état de la demande
create or replace function public.crm_people(p_filters jsonb default '{}', p_page integer default 1, p_sort text default 'recent')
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
    select p.id, p.role, p.status, p.review_state, p.first_name, p.last_name, p.created_at,
           s.class_id, coalesce(sc.name, s.school) as school, s.school_id, st.schools, st.titles,
           i.instructor_type, i.specialty, i.application_status, ps.level,
           array_remove(array[
             case when p.role = 'student' and cl.cycle is distinct from 'superieur' then 'eleves' end,
             case when p.role = 'student' and cl.cycle = 'superieur' then 'etudiants' end,
             case when p.role = 'instructor' and st.user_id is null and (inst.instructor_id is null or inst.lower) then 'inst_scolaire' end,
             case when p.role = 'instructor' and st.user_id is null and inst.higher then 'inst_superieur' end,
             case when st.user_id is not null then 'staff' end,
             case when p.role = 'admin' then 'admins' end], null) as kinds,
           case when p.role = 'instructor' and st.user_id is null then i.application_status = 'pending' and p.review_state is null else p.status = 'pending' and p.review_state is null end as waiting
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
        select f.id, f.role, f.status, f.review_state, f.first_name, f.last_name, f.created_at, f.class_id, f.school, f.titles,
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

-- ---------------------------------------------------------------------
-- 4. Droits d'exécution
-- ---------------------------------------------------------------------
revoke execute on function
  public.profile_review_trace(), public.audit_review(), public.review_account(uuid, text, text), public.resubmit_application(),
  public.school_review_student(uuid, boolean, text), public.student_missing(public.students), public.account_states(),
  public.crm_enrollments(jsonb, integer)
  from public, anon, authenticated;
grant execute on function
  public.review_account(uuid, text, text), public.resubmit_application(), public.school_review_student(uuid, boolean, text),
  public.crm_enrollments(jsonb, integer)
  to authenticated;
