-- Annule la migration 33 (après la 34). ATTENTION : efface l'historique des décisions ; l'exporter d'abord.
-- Les demandes « à vérifier » et « refusées » redeviennent de simples comptes en attente : aucun compte ne s'ouvre.
-- Remettre avant cela en ligne le site d'avant le lot 3.
drop trigger profiles_review_trace on public.profiles;
drop function public.crm_enrollments(jsonb, integer), public.account_states(), public.student_missing(public.students),
  public.review_account(uuid, text, text), public.resubmit_application(), public.school_review_student(uuid, boolean, text),
  public.profile_review_trace();
create or replace function public.protect_profile_fields() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not public.is_admin()
     and coalesce(current_setting('khoule.trusted', true), '') <> 'on' then
    new.role   := old.role;
    new.status := old.status;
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
create or replace function public.review_instructor(p_instructor uuid, p_decision text, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Décision invalide';
  end if;

  update public.instructors
     set application_status = p_decision,
         rejection_reason   = case when p_decision = 'rejected' then p_reason end,
         reviewed_by        = auth.uid(),
         reviewed_at        = now()
   where profile_id = p_instructor;
  if not found then
    raise exception 'Intervenant introuvable';
  end if;

  update public.profiles
     set status = case when p_decision = 'approved' then 'active' else 'pending' end
   where id = p_instructor;

  perform public.notify(p_instructor, 'application_review',
    case when p_decision = 'approved' then 'Candidature acceptée 🎉' else 'Candidature non retenue' end,
    case when p_decision = 'approved'
         then 'Bienvenue parmi les intervenants de Khoulé Éducation ! Vous pouvez créer vos cours.'
         else coalesce(p_reason, 'Contactez l''administration pour plus d''informations.') end,
    '/intervenant');
end $$;
create or replace function public.school_review_student(p_student uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_school uuid; v_class smallint;
begin
  select s.school_id, s.class_id into v_school, v_class from public.students s where s.profile_id = p_student;
  if v_school is null or not (public.is_admin() or public.staff_covers(v_school, v_class)) then
    raise exception 'Accès refusé';
  end if;
  perform set_config('khoule.trusted', 'on', true);
  update public.students set school_status = case when p_approve then 'approved' else 'rejected' end
   where profile_id = p_student;
  if p_approve then
    update public.profiles set status = 'active' where id = p_student and status = 'pending';
    insert into public.notifications (user_id, type, title, body, link)
    select p_student, 'school_approved', 'Votre établissement vous a validé 🎉',
           'Vous avez maintenant accès aux cours de ' || sc.name || '.', '/eleve/cours'
    from public.schools sc where sc.id = v_school;
  end if;
  perform set_config('khoule.trusted', 'off', true);
end $$;
revoke execute on function public.school_review_student(uuid, boolean) from public, anon;
grant execute on function public.school_review_student(uuid, boolean) to authenticated;
create or replace function public.pending_students_count() returns bigint
language sql stable security definer set search_path = '' as $$
  select case when public.is_admin()
    then (select count(*) from public.profiles where role = 'student' and status = 'pending') else 0 end
$$;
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
drop table public.account_reviews;
drop function public.audit_review();
alter table public.profiles drop column review_state;
