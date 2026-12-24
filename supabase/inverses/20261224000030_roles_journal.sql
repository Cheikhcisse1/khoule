-- Annule la migration 30 (après la 31). ATTENTION : efface le journal et les titres de super administrateur ;
-- les exporter d'abord. Remettre avant cela en ligne le site et les fonctions serveur d'avant le lot 2.
select cron.unschedule('audit-cleanup-weekly');
drop trigger courses_audit on public.courses;
drop trigger grades_audit on public.grades;
drop trigger students_audit on public.students;
drop trigger school_staff_audit on public.school_staff;
drop trigger profiles_audit on public.profiles;
drop trigger profiles_before_delete on public.profiles;
create or replace function public.protect_profile_fields() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not public.is_admin()
     and coalesce(current_setting('khoule.trusted', true), '') <> 'on' then
    new.role   := old.role;
    new.status := old.status;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop table public.platform_staff;
drop table public.audit_log;
drop function public.audit_course(), public.audit_grade(), public.audit_guardian(), public.audit_school_staff(),
  public.audit_platform_staff(), public.audit_profile(), public.profile_before_delete(), public.account_delete_block(uuid),
  public.crm_journal(jsonb, bigint), public.audit_cleanup(), public.log_backup(), public.audit_service(uuid, text, uuid, uuid),
  public.student_school(uuid), public.audit_add(text, text, text, uuid, uuid, jsonb), public.set_platform_staff(uuid, text),
  public.platform_staff_check(), public.is_super_admin(), public.is_pedagogical_lead(), public.super_admin_exists();
