-- =====================================================================
-- CRM, lot 2 : super administrateur, responsable pédagogique et journal des opérations sensibles.
-- Rien n'est supprimé. is_admin() garde son sens ; tant qu'aucun super administrateur n'est désigné,
-- les administrateurs gardent exactement leurs droits actuels.
-- Retour arrière : supabase/inverses/20261224000030_roles_journal.sql
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Équipe de la plateforme
-- ---------------------------------------------------------------------
create table public.platform_staff (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  level      text not null check (level in ('super_admin', 'pedagogical_lead')),
  granted_by uuid references public.profiles (id) on delete set null,
  granted_at timestamptz not null default now()
);
alter table public.platform_staff enable row level security;
revoke all on public.platform_staff from anon, authenticated;
grant select on public.platform_staff to authenticated;   -- écriture par set_platform_staff() seulement
create policy platform_staff_read on public.platform_staff for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

-- Super administrateur : administrateur actif, avec le code de vérification en deux étapes saisi pour cette session
create function public.is_super_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() and coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
     and exists (select 1 from public.platform_staff ps where ps.user_id = auth.uid() and ps.level = 'super_admin')
$$;

create function public.is_pedagogical_lead() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_active_instructor()
     and exists (select 1 from public.platform_staff ps where ps.user_id = auth.uid() and ps.level = 'pedagogical_lead')
$$;

create function public.super_admin_exists() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_staff ps where ps.level = 'super_admin')
$$;

-- Un titre ne va qu'à un compte qui peut le porter, même quand la commande est lancée hors du site
create function public.platform_staff_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.level = 'super_admin' and not exists (
       select 1 from public.profiles p where p.id = new.user_id and p.role = 'admin' and p.status = 'active') then
    raise exception 'Seul un administrateur actif peut devenir super administrateur';
  end if;
  if new.level = 'pedagogical_lead' and not exists (
       select 1 from public.profiles p join public.instructors i on i.profile_id = p.id
       where p.id = new.user_id and p.role = 'instructor' and p.status = 'active' and i.application_status = 'approved') then
    raise exception 'Seul un intervenant validé peut devenir responsable pédagogique';
  end if;
  return new;
end $$;
create trigger platform_staff_check before insert or update on public.platform_staff
  for each row execute function public.platform_staff_check();

-- Donner (p_level) ou retirer (p_level vide) un titre
create function public.set_platform_staff(p_user uuid, p_level text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_super_admin() then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  -- Un seul changement à la fois : deux retraits simultanés ne peuvent pas laisser la plateforme sans super administrateur
  lock table public.platform_staff in share row exclusive mode;
  if p_level is distinct from 'super_admin'
     and exists (select 1 from public.platform_staff where user_id = p_user and level = 'super_admin')
     and not exists (select 1 from public.platform_staff where user_id <> p_user and level = 'super_admin') then
    raise exception 'Le dernier super administrateur ne peut pas être retiré : désignez d''abord un remplaçant';
  end if;
  if p_level is null then
    delete from public.platform_staff where user_id = p_user;
  else
    insert into public.platform_staff (user_id, level, granted_by) values (p_user, p_level, auth.uid())
    on conflict (user_id) do update set level = excluded.level, granted_by = excluded.granted_by, granted_at = now()
      where public.platform_staff.level <> excluded.level;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. Comptes administrateurs protégés dès qu'un super administrateur existe
-- ---------------------------------------------------------------------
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

-- Raison qui empêche de supprimer un compte (vide : suppression possible). La fonction serveur la demande
-- AVANT d'effacer les fichiers, et la base la vérifie de toute façon au moment de la suppression.
create function public.account_delete_block(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when p.role = 'admin' and public.super_admin_exists()
              then 'Retirez d''abord le rôle d''administrateur de ce compte (super administrateur seulement)' end
  from public.profiles p where p.id = p_user
$$;

create function public.profile_before_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_block text := public.account_delete_block(old.id);
begin
  if v_block is not null then raise exception '%', v_block; end if;
  return old;
end $$;
create trigger profiles_before_delete before delete on public.profiles
  for each row execute function public.profile_before_delete();

-- ---------------------------------------------------------------------
-- 3. Journal. Il garde des identifiants et des noms de champs, jamais le contenu personnel :
--    après la suppression d'un compte, il n'y reste aucun nom.
-- ---------------------------------------------------------------------
create table public.audit_log (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  actor_id  uuid,          -- sans clé étrangère : la trace survit au compte ; vide = opération automatique
  action    text not null,
  entity    text not null,
  entity_id text,
  person_id uuid,          -- personne concernée, sans clé étrangère
  school_id uuid,
  details   jsonb not null default '{}'
);
create index audit_log_at_idx on public.audit_log (at desc);
create index audit_log_person_idx on public.audit_log (person_id, at desc) where person_id is not null;
create index audit_log_actor_idx on public.audit_log (actor_id, at desc);
create index audit_log_school_idx on public.audit_log (school_id, at desc) where school_id is not null;
alter table public.audit_log enable row level security;
-- Aucun droit direct, même en lecture : crm_journal() lit, audit_add() écrit
revoke all on public.audit_log from anon, authenticated, service_role;

create function public.audit_add(p_action text, p_entity text, p_entity_id text, p_person uuid, p_school uuid, p_details jsonb default '{}')
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_log (actor_id, action, entity, entity_id, person_id, school_id, details)
  values (auth.uid(), p_action, p_entity, p_entity_id, p_person, p_school, coalesce(p_details, '{}'))
$$;

-- Établissement qui a validé l'élève
create function public.student_school(p_student uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select s.school_id from public.students s where s.profile_id = p_student and s.school_status = 'approved'
$$;

-- Fonctions serveur (clé service) : la base n'y connaît pas l'auteur, elles l'indiquent après l'avoir vérifié
create function public.audit_service(p_actor uuid, p_action text, p_person uuid, p_school uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_actor is null or p_action not in ('account.create', 'account.delete', 'account.delete_failed', 'account.password_reset', 'account.email_change') then
    raise exception 'Opération inconnue';
  end if;
  insert into public.audit_log (actor_id, action, entity, entity_id, person_id, school_id)
  values (p_actor, p_action, 'profiles', p_person::text, p_person, coalesce(p_school, public.student_school(p_person)));
end $$;

-- Sauvegarde téléchargée depuis le tableau de bord
create function public.log_backup() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Accès refusé' using errcode = '42501'; end if;
  perform public.audit_add('backup.download', 'backup', null, null, null);
end $$;

create function public.audit_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    -- Déjà écrit, avec son auteur, par la fonction serveur admin-delete-user
    if not exists (select 1 from public.audit_log a where a.person_id = old.id and a.action = 'account.delete' and a.at > now() - interval '5 minutes') then
      perform public.audit_add('account.delete', 'profiles', old.id::text, old.id, null, jsonb_build_object('role', old.role));
    end if;
    return null;
  end if;
  if new.role is distinct from old.role then
    perform public.audit_add('role.change', 'profiles', new.id::text, new.id, public.student_school(new.id),
                             jsonb_build_object('from', old.role, 'to', new.role));
  end if;
  if new.status is distinct from old.status then
    perform public.audit_add('status.change', 'profiles', new.id::text, new.id, public.student_school(new.id),
                             jsonb_build_object('from', old.status, 'to', new.status));
  end if;
  return null;
end $$;
create trigger profiles_audit after update of role, status or delete on public.profiles
  for each row execute function public.audit_profile();

create function public.audit_platform_staff() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from public.profiles p where p.id = old.user_id) then   -- sinon : compte supprimé, déjà au journal
      perform public.audit_add('platform.revoke', 'platform_staff', old.user_id::text, old.user_id, null, jsonb_build_object('level', old.level));
    end if;
  elsif tg_op = 'INSERT' or new.level is distinct from old.level then
    perform public.audit_add('platform.grant', 'platform_staff', new.user_id::text, new.user_id, null, jsonb_build_object('level', new.level));
  end if;
  return null;
end $$;
create trigger platform_staff_audit after insert or update or delete on public.platform_staff
  for each row execute function public.audit_platform_staff();

create function public.audit_school_staff() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r public.school_staff := case when tg_op = 'DELETE' then old else new end;
begin
  if tg_op = 'UPDATE' and (new.title, new.scope, new.class_ids) is not distinct from (old.title, old.scope, old.class_ids) then return null; end if;
  if tg_op = 'DELETE' and not (exists (select 1 from public.profiles p where p.id = r.user_id)
                               and exists (select 1 from public.schools s where s.id = r.school_id)) then return null; end if;
  perform public.audit_add(case tg_op when 'INSERT' then 'staff.add' when 'UPDATE' then 'staff.update' else 'staff.remove' end,
    'school_staff', r.user_id::text, r.user_id, r.school_id, jsonb_build_object('title', r.title, 'scope', r.scope));
  return null;
end $$;
create trigger school_staff_audit after insert or update or delete on public.school_staff
  for each row execute function public.audit_school_staff();

-- Responsable légal : seulement le nom des champs modifiés
create function public.audit_guardian() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_fields text[] := array_remove(array[
  case when new.guardian_name     is distinct from old.guardian_name     then 'name' end,
  case when new.guardian_relation is distinct from old.guardian_relation then 'relation' end,
  case when new.guardian_phone    is distinct from old.guardian_phone    then 'phone' end,
  case when new.guardian_email    is distinct from old.guardian_email    then 'email' end,
  case when new.guardian_consent  is distinct from old.guardian_consent  then 'consent' end], null);
begin
  if cardinality(v_fields) > 0 then
    perform public.audit_add('guardian.update', 'students', new.profile_id::text, new.profile_id,
      case when new.school_status = 'approved' then new.school_id end, jsonb_build_object('fields', v_fields));
  end if;
  return null;
end $$;
create trigger students_audit after update of guardian_name, guardian_relation, guardian_phone, guardian_email, guardian_consent
  on public.students for each row execute function public.audit_guardian();

-- Notes déjà données : qui, quand, pour qui. La note elle-même n'est pas recopiée.
create function public.audit_grade() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.score is not distinct from old.score then return null; end if;
  -- Cours ou compte supprimé : la suppression elle-même est au journal, pas chacune de ses notes
  if tg_op = 'DELETE' and not (exists (select 1 from public.courses c where c.id = old.course_id)
                               and exists (select 1 from public.profiles p where p.id = old.student_id)) then return null; end if;
  perform public.audit_add(case tg_op when 'UPDATE' then 'grade.update' else 'grade.delete' end,
    'grades', old.id::text, old.student_id, public.student_school(old.student_id), jsonb_build_object('course_id', old.course_id));
  return null;
end $$;
create trigger grades_audit after update or delete on public.grades
  for each row execute function public.audit_grade();

create function public.audit_course() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.audit_add('course.delete', 'courses', old.id::text, null, old.school_id, jsonb_build_object('title', old.title));
  return null;
end $$;
create trigger courses_audit after delete on public.courses
  for each row execute function public.audit_course();

-- Lecture : super administrateur, tout ; administrateur, ses propres actions ; direction d'un établissement, le sien.
-- 50 lignes, de la plus récente à la plus ancienne ; p_before = dernier identifiant déjà affiché.
create function public.crm_journal(p_filters jsonb default '{}', p_before bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_me     uuid := auth.uid();
  v_super  boolean := public.is_super_admin();
  v_admin  boolean := public.is_admin();
  v_school uuid := public.try_uuid(p_filters ->> 'school_id');
  v_person uuid := public.try_uuid(p_filters ->> 'person_id');
  v_group  text := nullif(p_filters ->> 'group', '');
  v_from   date := nullif(p_filters ->> 'from', '')::date;
  v_to     date := nullif(p_filters ->> 'to', '')::date;
begin
  if not v_admin and not coalesce(public.is_school_director(v_school), false) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(x) order by x.id desc) from (
      select a.id, a.at, a.actor_id, nullif(concat_ws(' ', pa.first_name, pa.last_name), '') as actor,
             a.action, a.person_id, nullif(concat_ws(' ', pp.first_name, pp.last_name), '') as person,
             sc.name as school, c.title as course, a.details
      from public.audit_log a
      left join public.profiles pa on pa.id = a.actor_id
      left join public.profiles pp on pp.id = a.person_id
      left join public.schools sc on sc.id = a.school_id
      left join public.courses c on c.id = public.try_uuid(a.details ->> 'course_id')
      where (v_super or (v_admin and a.actor_id = v_me) or (not v_admin and a.school_id = v_school))
        and (p_before is null or a.id < p_before)
        and (v_school is null or a.school_id = v_school)
        and (v_person is null or a.person_id = v_person)
        and (v_group is null or split_part(a.action, '.', 1) = v_group)
        and (v_from is null or a.at >= v_from)              -- le Sénégal est à l'heure UTC
        and (v_to is null or a.at < v_to + 1)
      order by a.id desc limit 50) x), '[]'::jsonb);
end $$;

-- Conservation : 24 mois
create function public.audit_cleanup() returns void
language sql security definer set search_path = '' as $$
  delete from public.audit_log where at < now() - interval '24 months'
$$;
select cron.schedule('audit-cleanup-weekly', '50 3 * * 0', 'select public.audit_cleanup()');

-- ---------------------------------------------------------------------
-- 4. Droits d'exécution : jamais sans connexion ; fonctions internes non appelables
-- ---------------------------------------------------------------------
revoke execute on function
  public.is_super_admin(), public.is_pedagogical_lead(), public.super_admin_exists(), public.platform_staff_check(),
  public.set_platform_staff(uuid, text), public.account_delete_block(uuid), public.profile_before_delete(),
  public.audit_add(text, text, text, uuid, uuid, jsonb), public.student_school(uuid), public.audit_service(uuid, text, uuid, uuid),
  public.log_backup(), public.audit_profile(), public.audit_platform_staff(), public.audit_school_staff(), public.audit_guardian(),
  public.audit_grade(), public.audit_course(), public.crm_journal(jsonb, bigint), public.audit_cleanup()
  from public, anon, authenticated;
grant execute on function
  public.is_super_admin(), public.is_pedagogical_lead(), public.set_platform_staff(uuid, text),
  public.log_backup(), public.crm_journal(jsonb, bigint)
  to authenticated;
grant execute on function public.audit_service(uuid, text, uuid, uuid), public.account_delete_block(uuid) to service_role;
revoke execute on function public.audit_add(text, text, text, uuid, uuid, jsonb), public.audit_cleanup(), public.set_platform_staff(uuid, text) from service_role;
