-- Annule la migration 34 (avant la 33). ATTENTION : efface les années, les classes d'établissement et leurs élèves ; les exporter d'abord.
-- Remettre avant cela en ligne le site d'avant le lot 3.
drop function public.crm_dashboard(date, date), public.learning_events(timestamptz, timestamptz);
drop trigger attendance_sheets_group on public.attendance_sheets;
drop trigger courses_group on public.courses;
drop trigger students_leave_group on public.students;
create or replace function public.sheet_has_student(p_sheet uuid, p_student uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.attendance_sheets a
    where a.id = p_sheet and (
      (a.school_id is not null and exists (
         select 1 from public.students s
         where s.profile_id = p_student and s.school_id = a.school_id and s.class_id = a.class_id and s.school_status = 'approved'))
      or (a.school_id is null and exists (
         select 1 from public.enrollments e
         where e.course_id = a.course_id and e.student_id = p_student and e.status = 'active'))))
$$;
create or replace function public.roll_roster(p_course uuid)
returns table (profile_id uuid, first_name text, last_name text, program_id uuid)
language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  select co.id, co.school_id, co.class_id, co.program_id into c from public.courses co where co.id = p_course;
  if c.id is null or not public.can_take_roll(c.school_id, c.class_id, c.id) then
    raise exception 'Accès refusé';
  end if;
  if c.school_id is not null then
    return query
      select s.profile_id, p.first_name, p.last_name, s.program_id
      from public.students s join public.profiles p on p.id = s.profile_id
      where s.school_id = c.school_id and s.class_id = c.class_id and s.school_status = 'approved'
        and p.status = 'active' and (c.program_id is null or s.program_id = c.program_id)
      order by p.last_name, p.first_name;
  else
    return query
      select p.id, p.first_name, p.last_name, null::uuid
      from public.enrollments e join public.profiles p on p.id = e.student_id
      where e.course_id = c.id and e.status = 'active' and p.status = 'active'
      order by p.last_name, p.first_name;
  end if;
end $$;
alter table public.attendance_sheets drop column group_id;
alter table public.courses drop column group_id;
drop table public.class_group_members;
drop table public.class_groups;
drop table public.school_years;
drop function public.group_matches(), public.student_leaves_group(), public.class_group_member_check(), public.class_group_check(),
  public.class_group_assign(uuid, uuid[]), public.class_group_remove(uuid, uuid), public.set_current_year(smallint),
  public.can_manage_group(uuid), public.in_group(uuid), public.teaches_level(uuid, smallint);
