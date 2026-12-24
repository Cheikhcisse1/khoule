-- =====================================================================
-- CRM, lot 5 : espace parent (docs/ARCHITECTURE_CRM.md, 6) et décisions D4 (messages privés) et D6 (observations partagées).
-- Principe : auth_role() ne reconnaît pas les parents. Toutes les règles existantes leur sont donc fermées d'elles-mêmes ;
-- un parent ne lit que ce que lui donnent my_children() et child_overview(), et les annonces qui le concernent.
-- Retour arrière : supabase/inverses/20261225000036_parents.sql
-- =====================================================================
alter table public.roles drop constraint roles_id_check;
alter table public.roles add constraint roles_id_check check (id in ('admin', 'instructor', 'student', 'parent'));
insert into public.roles (id, label) values ('parent', 'Parent ou tuteur') on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- 1. Tables. Aucune écriture directe : tout passe par les fonctions.
-- ---------------------------------------------------------------------
create table public.parent_links (
  parent_id    uuid not null references public.profiles (id) on delete cascade,
  student_id   uuid not null references public.profiles (id) on delete cascade,
  relation     text not null check (relation in ('pere', 'mere', 'tuteur', 'autre')),
  status       text not null check (status in ('awaiting_student', 'active', 'revoked')),
  created_at   timestamptz not null default now(),
  confirmed_at timestamptz,
  revoked_at   timestamptz,
  revoked_by   uuid references public.profiles (id) on delete set null,
  primary key (parent_id, student_id),
  check (parent_id <> student_id)
);
create index parent_links_student_idx on public.parent_links (student_id);
create index parent_links_revoked_by_idx on public.parent_links (revoked_by);

create table public.parent_invites (
  id         uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id) on delete cascade,
  relation   text not null check (relation in ('pere', 'mere', 'tuteur', 'autre')),
  code_hash  text not null unique,            -- le code n'est montré qu'une fois, jamais gardé en clair
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  used_at    timestamptz,
  used_by    uuid references public.profiles (id) on delete set null
);
create index parent_invites_student_idx on public.parent_invites (student_id);
create index parent_invites_created_by_idx on public.parent_invites (created_by);
create index parent_invites_used_by_idx on public.parent_invites (used_by);

-- Codes refusés : freine les essais au hasard
create table public.parent_code_tries (
  user_id uuid not null references public.profiles (id) on delete cascade,
  at      timestamptz not null default now()
);
create index parent_code_tries_idx on public.parent_code_tries (user_id, at);

-- Accord donné depuis un compte parent. L'accord déclaré à l'inscription reste dans students, sans prétendre qu'un parent l'a confirmé.
create table public.consent_records (
  id             uuid primary key default gen_random_uuid(),
  student_id     uuid not null references public.profiles (id) on delete cascade,
  given_by       uuid references public.profiles (id) on delete set null,
  policy_version text not null,
  given_at       timestamptz not null default now(),
  withdrawn_at   timestamptz
);
create unique index consent_records_open_idx on public.consent_records (student_id, given_by) where withdrawn_at is null;
create index consent_records_given_by_idx on public.consent_records (given_by);

alter table public.student_followups add column shared_with_parent boolean not null default false;   -- l'existant reste privé

alter table public.parent_links enable row level security;
alter table public.parent_invites enable row level security;
alter table public.parent_code_tries enable row level security;
alter table public.consent_records enable row level security;
revoke all on public.parent_links, public.parent_invites, public.parent_code_tries, public.consent_records from anon, authenticated;
grant select on public.parent_links, public.consent_records to authenticated;

create policy parent_links_read on public.parent_links for select to authenticated
  using (parent_id = (select auth.uid()) or student_id = (select auth.uid()) or (select public.is_admin()));
create policy consent_records_read on public.consent_records for select to authenticated
  using (given_by = (select auth.uid()) or student_id = (select auth.uid()) or (select public.is_admin()));

-- ---------------------------------------------------------------------
-- 2. Qui est parent, qui gère les liens
-- ---------------------------------------------------------------------
create function public.is_active_parent() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'parent' and p.status = 'active')
$$;

create function public.is_parent_of(p_student uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_active_parent() and exists (
    select 1 from public.parent_links l where l.parent_id = auth.uid() and l.student_id = p_student and l.status = 'active')
$$;

-- L'administration, ou l'équipe de l'établissement qui a accepté l'élève
create function public.can_manage_family(p_student uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.students s where s.profile_id = p_student
                 and (public.is_admin() or (s.school_status = 'approved' and public.staff_covers(s.school_id, s.class_id))))
$$;

-- Étudiant du supérieur, ou 18 ans passés de façon certaine : le lien demande son accord
create function public.needs_own_consent(p_student uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.students s left join public.classes c on c.id = s.class_id
                 where s.profile_id = p_student and (c.cycle = 'superieur' or extract(year from current_date) - s.birth_year >= 19))
$$;

create function public.notify_family_managers(p_student uuid, p_type text, p_title text, p_body text) returns void
language sql security definer set search_path = '' as $$
  insert into public.notifications (user_id, type, title, body, link)
  select p.id, p_type, p_title, p_body, '/admin/personnes/' || p_student from public.profiles p where p.role = 'admin' and p.status = 'active'
  union
  select st.user_id, p_type, p_title, p_body, '/ecole'
  from public.students s join public.school_staff st on st.school_id = s.school_id
  where s.profile_id = p_student and s.school_status = 'approved' and (st.scope = 'school' or s.class_id = any (st.class_ids))
$$;

-- ---------------------------------------------------------------------
-- 3. Invitation, code, lien
-- ---------------------------------------------------------------------
create function public.parent_invite(p_student uuid, p_relation text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c_letters constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   -- sans I, L, O, 0, 1, faciles à confondre
  v_bytes bytea := sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8'));
  v_code  text := '';
  v_end   timestamptz;
begin
  if not public.can_manage_family(p_student) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  if p_relation is null or p_relation not in ('pere', 'mere', 'tuteur', 'autre') then
    raise exception 'Choisissez le lien avec l''élève';
  end if;
  if (select count(*) from public.parent_invites i where i.student_id = p_student and i.used_at is null and i.expires_at > now()) >= 5 then
    raise exception 'Cinq codes attendent déjà pour cet élève : annulez-les avant d''en créer un autre';
  end if;
  for k in 0..9 loop
    v_code := v_code || substr(c_letters, get_byte(v_bytes, k) % length(c_letters) + 1, 1);
  end loop;
  insert into public.parent_invites (student_id, relation, code_hash, created_by)
  values (p_student, p_relation, encode(sha256(convert_to(v_code, 'UTF8')), 'hex'), auth.uid()) returning expires_at into v_end;
  perform public.audit_add('parent.invite', 'parent_invites', null, p_student, public.student_school(p_student), jsonb_build_object('relation', p_relation));
  return jsonb_build_object('code', substr(v_code, 1, 5) || '-' || substr(v_code, 6), 'expires_at', v_end);
end $$;

create function public.parent_cancel_invites(p_student uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  if not public.can_manage_family(p_student) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  delete from public.parent_invites where student_id = p_student and used_at is null;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- Ne lève pas d'erreur sur un mauvais code : l'essai doit rester compté
create function public.parent_redeem(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me     uuid := auth.uid();
  v_code   text := regexp_replace(upper(coalesce(p_code, '')), '[^A-Z0-9]', '', 'g');
  v_invite public.parent_invites;
  v_adult  boolean;
  v_name   text;
begin
  if not public.is_active_parent() then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('parent_redeem' || v_me));   -- des essais simultanés ne contournent pas la limite
  if (select count(*) from public.parent_code_tries t where t.user_id = v_me and t.at > now() - interval '1 hour') >= 10 then
    return jsonb_build_object('ok', false, 'reason', 'too_many');
  end if;
  select * into v_invite from public.parent_invites i
   where i.code_hash = encode(sha256(convert_to(v_code, 'UTF8')), 'hex') and i.used_at is null and i.expires_at > now() for update;
  if v_invite.id is null then
    insert into public.parent_code_tries (user_id) values (v_me);
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  v_adult := public.needs_own_consent(v_invite.student_id);
  insert into public.parent_links (parent_id, student_id, relation, status, confirmed_at)
  values (v_me, v_invite.student_id, v_invite.relation, case when v_adult then 'awaiting_student' else 'active' end, case when not v_adult then now() end)
  on conflict (parent_id, student_id) do update set relation = excluded.relation, status = excluded.status, confirmed_at = excluded.confirmed_at,
    created_at = now(), revoked_at = null, revoked_by = null where public.parent_links.status <> 'active';
  update public.parent_invites set used_at = now(), used_by = v_me where id = v_invite.id;
  select concat_ws(' ', p.first_name, p.last_name) into v_name from public.profiles p where p.id = v_me;
  perform public.notify(v_invite.student_id, 'parent_link',
    case when v_adult then 'Un proche demande à suivre votre scolarité' else 'Un parent suit maintenant votre scolarité' end,
    v_name || case when v_adult then ' : acceptez ou refusez dans votre profil.' else ' voit vos notes, vos devoirs et vos présences.' end, '/profil');
  perform public.audit_add('parent.link', 'parent_links', v_me::text, v_invite.student_id, public.student_school(v_invite.student_id), jsonb_build_object('relation', v_invite.relation));
  return jsonb_build_object('ok', true, 'status', case when v_adult then 'awaiting_student' else 'active' end);
end $$;

-- L'étudiant concerné accepte ou refuse
create function public.parent_answer(p_parent uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.parent_links set status = case when p_accept then 'active' else 'revoked' end,
         confirmed_at = case when p_accept then now() end, revoked_at = case when not p_accept then now() end,
         revoked_by = case when not p_accept then auth.uid() end
   where parent_id = p_parent and student_id = auth.uid() and status = 'awaiting_student';
  if not found then raise exception 'Cette demande n''existe plus'; end if;
  perform public.notify(p_parent, 'parent_link', case when p_accept then 'Votre demande est acceptée' else 'Votre demande est refusée' end, null, '/parent');
  perform public.audit_add(case when p_accept then 'parent.accept' else 'parent.refuse' end, 'parent_links', p_parent::text, auth.uid(), public.student_school(auth.uid()));
end $$;

-- Coupe l'accès tout de suite : établissement, administration, le parent lui-même, ou l'étudiant dont l'accord est requis
create function public.parent_revoke(p_parent uuid, p_student uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (public.can_manage_family(p_student) or (p_parent = auth.uid() and public.is_active_parent())
          or (p_student = auth.uid() and public.needs_own_consent(p_student))) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  update public.parent_links set status = 'revoked', revoked_at = now(), revoked_by = auth.uid()
   where parent_id = p_parent and student_id = p_student and status <> 'revoked';
  if not found then raise exception 'Ce lien n''est plus actif'; end if;
  if p_parent <> auth.uid() then
    perform public.notify(p_parent, 'parent_link', 'Votre accès au suivi d''un élève est terminé', 'Pour toute question, adressez-vous à l''établissement ou à l''administration.', '/parent');
  end if;
  perform public.audit_add('parent.revoke', 'parent_links', p_parent::text, p_student, public.student_school(p_student));
end $$;

-- Parents d'un élève, pour ceux qui gèrent le lien et pour l'élève lui-même
create function public.family_links(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (p_student = auth.uid() or public.can_manage_family(p_student)) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'own_consent', public.needs_own_consent(p_student),
    'links', coalesce((select jsonb_agg(jsonb_build_object('parent_id', p.id, 'first_name', p.first_name, 'last_name', p.last_name, 'relation', l.relation,
                         'status', l.status, 'at', coalesce(l.confirmed_at, l.created_at),
                         'consent_at', (select c.given_at from public.consent_records c where c.student_id = p_student and c.given_by = p.id and c.withdrawn_at is null)) order by l.created_at)
                       from public.parent_links l join public.profiles p on p.id = l.parent_id
                       where l.student_id = p_student and l.status <> 'revoked'), '[]'),
    'invites', case when p_student = auth.uid() then '[]'::jsonb else coalesce((
                 select jsonb_agg(jsonb_build_object('relation', i.relation, 'expires_at', i.expires_at) order by i.expires_at)
                 from public.parent_invites i where i.student_id = p_student and i.used_at is null and i.expires_at > now()), '[]') end);
end $$;

-- ---------------------------------------------------------------------
-- 4. Ce que lit un parent
-- ---------------------------------------------------------------------
create function public.my_children() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', l.student_id, 'relation', l.relation, 'status', l.status,
           'first_name', p.first_name, 'last_name', case when l.status = 'active' then p.last_name end,
           'class', case when l.status = 'active' then c.name end, 'school', case when l.status = 'active' and s.school_status = 'approved' then sc.name end,
           'consent_at', (select r.given_at from public.consent_records r where r.student_id = l.student_id and r.given_by = l.parent_id and r.withdrawn_at is null))
         order by p.first_name), '[]')
  from public.parent_links l
  join public.profiles p on p.id = l.student_id
  join public.students s on s.profile_id = l.student_id
  left join public.classes c on c.id = s.class_id
  left join public.schools sc on sc.id = s.school_id
  where l.parent_id = auth.uid() and l.status <> 'revoked' and public.is_active_parent()
$$;

-- Jamais ici : messages, questions, conversations avec l'assistant, vidéos regardées, signal « À accompagner », observations non partagées
create function public.child_overview(p_student uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_parent_of(p_student) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'subjects', coalesce((select jsonb_agg(jsonb_build_object('subject_id', r.subject_id, 'subject', sj.name, 'color', sj.color, 'courses', r.courses, 'lessons_done', r.lessons_done,
                            'lessons_total', r.lessons_total, 'works', r.works, 'average', r.average, 'recent', r.recent, 'last_notes', r.last_notes, 'difficulty', null) order by sj.name)
                          from public.subject_results(array[p_student], null) r join public.subjects sj on sj.id = r.subject_id), '[]'),
    'grades', coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc) from (
        select g.id, e.title, c.title as course, g.score, g.max_score, g.created_at as at
        from public.grades g join public.courses c on c.id = g.course_id
        join public.assignments a on a.id = g.assignment_id join public.exercises e on e.id = a.exercise_id
        where g.student_id = p_student order by g.created_at desc limit 30) x), '[]'),
    'homework', coalesce((select jsonb_agg(to_jsonb(x) order by x.due_at nulls last, x.title) from (
        select a.id, e.title, c.title as course, a.due_at, a.due_at < now() as late
        from public.assignments a join public.exercises e on e.id = a.exercise_id
        join public.courses c on c.id = a.course_id and c.status = 'published'
        join public.enrollments n on n.course_id = c.id and n.student_id = p_student and n.status = 'active'
        where (a.due_at is null or a.due_at > now() - interval '30 days')
          and not exists (select 1 from public.submissions s where s.assignment_id = a.id and s.student_id = p_student)
        order by a.due_at nulls last limit 30) x), '[]'),
    'attendance', (select jsonb_build_object('present', count(*) filter (where m.status = 'present'), 'absent', count(*) filter (where m.status = 'absent'),
          'retard', count(*) filter (where m.status = 'retard'), 'excuse', count(*) filter (where m.status = 'excuse'))
        from public.attendance_marks m where m.student_id = p_student),
    'absences', coalesce((select jsonb_agg(to_jsonb(x) order by x.day desc) from (
        select sh.id, sh.day, sh.label, m.status, c.title as course
        from public.attendance_marks m join public.attendance_sheets sh on sh.id = m.sheet_id left join public.courses c on c.id = sh.course_id
        where m.student_id = p_student and m.status <> 'present' order by sh.day desc limit 30) x), '[]'),
    'sessions', coalesce((select jsonb_agg(to_jsonb(x) order by x.starts_at) from (
        select cs.id, cs.title, c.title as course, cs.starts_at, cs.ends_at
        from public.course_sessions cs join public.courses c on c.id = cs.course_id and c.status = 'published'
        join public.enrollments n on n.course_id = c.id and n.student_id = p_student and n.status = 'active'
        where cs.status <> 'cancelled' and cs.ends_at > now() order by cs.starts_at limit 10) x), '[]'),
    'followups', coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc) from (
        select f.id, f.kind, f.body, f.created_at as at, sc.name as school
        from public.student_followups f join public.schools sc on sc.id = f.school_id
        where f.student_id = p_student and f.shared_with_parent order by f.created_at desc limit 50) x), '[]'));
end $$;

-- Accord du parent, donné ou retiré. Le retrait prévient l'établissement et l'administration ; aucune décision automatique.
create function public.parent_consent(p_student uuid, p_given boolean, p_version text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_parent_of(p_student) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  if p_given then
    insert into public.consent_records (student_id, given_by, policy_version) values (p_student, auth.uid(), left(coalesce(p_version, ''), 40))
    on conflict (student_id, given_by) where withdrawn_at is null do nothing;
  else
    update public.consent_records set withdrawn_at = now() where student_id = p_student and given_by = auth.uid() and withdrawn_at is null;
    if not found then raise exception 'Aucun accord à retirer'; end if;
    perform public.notify_family_managers(p_student, 'consent_withdrawn', 'Un parent retire son accord', 'Contactez la famille pour décider de la suite.');
  end if;
  perform public.audit_add(case when p_given then 'parent.consent' else 'parent.withdraw' end, 'consent_records', null, p_student, public.student_school(p_student));
end $$;

-- ---------------------------------------------------------------------
-- 5. Observations partagées (D6)
-- ---------------------------------------------------------------------
create function public.followup_share(p_id uuid, p_shared boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.student_followups f set shared_with_parent = coalesce(p_shared, false)
   where f.id = p_id and (public.is_admin() or (public.staff_sees_student(f.student_id)
     and exists (select 1 from public.students s where s.profile_id = f.student_id and s.school_id = f.school_id)));
  if not found then raise exception 'Accès refusé' using errcode = '42501'; end if;
end $$;

create function public.followup_shared() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.shared_with_parent and (tg_op = 'INSERT' or not old.shared_with_parent) then
    insert into public.notifications (user_id, type, title, body, link)
    select l.parent_id, 'followup_shared', 'Nouvelle observation de l''établissement', 'Ouvrez le suivi de votre enfant pour la lire.', '/parent'
    from public.parent_links l where l.student_id = new.student_id and l.status = 'active';
  end if;
  return null;
end $$;
create trigger followup_shared after insert or update of shared_with_parent on public.student_followups
  for each row execute function public.followup_shared();

-- ---------------------------------------------------------------------
-- 6. Annonces aux parents
-- ---------------------------------------------------------------------
alter table public.announcements drop constraint announcements_audience_check;
alter table public.announcements add constraint announcements_audience_check check (audience in ('all', 'students', 'instructors', 'class', 'parents'));

create function public.parent_sees_announcement(p_audience text, p_class smallint, p_school uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_active_parent() and exists (
    select 1 from public.parent_links l join public.students s on s.profile_id = l.student_id
    where l.parent_id = auth.uid() and l.status = 'active'
      and (p_audience in ('all', 'parents') or (p_audience = 'class' and s.class_id = p_class))
      and (p_school is null or (s.school_id = p_school and s.school_status = 'approved')))
$$;
create policy announcements_parent on public.announcements for select to authenticated
  using (published_at <= now() and (expires_at is null or expires_at > now()) and public.parent_sees_announcement(audience, class_id, school_id));

-- ---------------------------------------------------------------------
-- 7. Messages privés (D4) : l'administration ne lit que les siens et ceux qui ont été signalés
-- ---------------------------------------------------------------------
create function public.is_reported_message(p_message uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.content_reports r where r.kind = 'message' and r.ref_id = p_message)
$$;
drop policy messages_read on public.messages;
create policy messages_read on public.messages for select to authenticated
  using (sender_id = (select auth.uid()) or recipient_id = (select auth.uid())
         or ((select public.is_admin()) and (course_id is not null or public.is_reported_message(id)))
         or (course_id is not null and course_id in (select public.my_course_ids()) and (not is_hidden or public.can_manage_course(course_id))));

-- Affectations (identifiants des enseignants) : ouvertes à tout compte connecté jusqu'ici, donc aussi aux parents
drop policy teaching_assignments_read on public.teaching_assignments;
create policy teaching_assignments_read on public.teaching_assignments for select to authenticated
  using ((select public.auth_role()) is not null or instructor_id = (select auth.uid()));

-- ---------------------------------------------------------------------
-- 8. Fonctions existantes : comptes, listes, recherche, annonces
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.auth_role()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.role from public.profiles p where p.id = auth.uid() and p.status = 'active' and p.role <> 'parent'
$function$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  meta      jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_role    text  := coalesce(meta ->> 'role', 'student');
  v_school  uuid;
  v_program uuid;
  v_class   smallint;
begin
  if v_role not in ('student', 'instructor', 'parent') then
    v_role := 'student';
  end if;

  insert into public.profiles (id, role, status, first_name, last_name)
  -- Un parent n'attend pas de validation : sans lien confirmé, son compte n'ouvre rien
  values (new.id, v_role, case when v_role = 'parent' then 'active' else 'pending' end,
          coalesce(nullif(trim(meta ->> 'first_name'), ''), 'Utilisateur'),
          coalesce(nullif(trim(meta ->> 'last_name'), ''), '—'));

  if v_role = 'student' then
    v_class := nullif(meta ->> 'class_id', '')::smallint;
    select sc.id into v_school from public.schools sc
     where sc.id::text = nullif(meta ->> 'school_id', '');
    select pr.id into v_program from public.school_programs pr
     where pr.id::text = nullif(meta ->> 'program_id', '') and pr.school_id = v_school;
    insert into public.students (profile_id, class_id, school, birth_year, phone,
                                 guardian_name, guardian_relation, guardian_phone, guardian_email,
                                 guardian_consent, consent_at, school_id, school_status, program_id)
    values (new.id, v_class,
            nullif(trim(meta ->> 'school'), ''),
            nullif(meta ->> 'birth_year', '')::smallint,
            nullif(trim(meta ->> 'phone'), ''),
            nullif(trim(meta ->> 'guardian_name'), ''),
            nullif(trim(meta ->> 'guardian_relation'), ''),
            nullif(trim(meta ->> 'guardian_phone'), ''),
            nullif(trim(meta ->> 'guardian_email'), ''),
            coalesce((meta ->> 'guardian_consent')::boolean, false),
            case when coalesce((meta ->> 'guardian_consent')::boolean, false) then now() end,
            v_school, case when v_school is not null then 'pending' end, v_program);

    insert into public.notifications (user_id, type, title, body, link)
    select p.id, 'student_signup',
           case when exists (select 1 from public.classes c where c.id = v_class and c.cycle = 'superieur')
                then 'Nouvelle inscription étudiant à valider' else 'Nouvelle inscription élève à valider' end,
           coalesce(meta ->> 'first_name', '') || ' ' || coalesce(meta ->> 'last_name', '') || ' attend la validation de son compte.',
           '/admin/utilisateurs'
    from public.profiles p where p.role = 'admin' and p.status = 'active';

    if v_school is not null then
      insert into public.notifications (user_id, type, title, body, link)
      select st.user_id, 'school_signup', 'Nouvelle inscription dans votre établissement',
             coalesce(meta ->> 'first_name', '') || ' ' || coalesce(meta ->> 'last_name', '') || ' demande à rejoindre votre établissement.',
             '/ecole'
      from public.school_staff st
      where st.school_id = v_school and (st.scope = 'school' or v_class = any (st.class_ids));
    end if;
  elsif v_role = 'instructor' then
    insert into public.instructors (profile_id, instructor_type, education_level, specialty, experience)
    values (new.id,
            coalesce(nullif(meta ->> 'instructor_type', ''), 'enseignant'),
            nullif(trim(meta ->> 'education_level'), ''),
            nullif(trim(meta ->> 'specialty'), ''),
            nullif(trim(meta ->> 'experience'), ''));
    insert into public.instructor_contacts (profile_id, phone)
    values (new.id, nullif(trim(meta ->> 'phone'), ''));

    insert into public.notifications (user_id, type, title, body, link)
    select p.id, 'instructor_application', 'Nouvelle candidature d''intervenant',
           coalesce(meta ->> 'first_name', '') || ' ' || coalesce(meta ->> 'last_name', '') || ' souhaite rejoindre la plateforme.',
           '/admin/utilisateurs'
    from public.profiles p where p.role = 'admin' and p.status = 'active';
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.crm_people(p_filters jsonb DEFAULT '{}'::jsonb, p_page integer DEFAULT 1, p_sort text DEFAULT 'recent'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
           case when p.role = 'parent' then (select string_agg(concat_ws(' ', ch.first_name, ch.last_name), ', ' order by ch.first_name)
             from public.parent_links l join public.profiles ch on ch.id = l.student_id where l.parent_id = p.id and l.status = 'active') end as children,
           array_remove(array[
             case when p.role = 'student' and cl.cycle is distinct from 'superieur' then 'eleves' end,
             case when p.role = 'student' and cl.cycle = 'superieur' then 'etudiants' end,
             case when p.role = 'instructor' and st.user_id is null and (inst.instructor_id is null or inst.lower) then 'inst_scolaire' end,
             case when p.role = 'instructor' and st.user_id is null and inst.higher then 'inst_superieur' end,
             case when st.user_id is not null then 'staff' end,
             case when p.role = 'parent' then 'parents' end,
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
               f.instructor_type, f.specialty, f.application_status, f.level, f.children,
               row_number() over (order by
                 case when p_sort = 'recent' then (f.waiting)::int end desc nulls last,
                 case when p_sort = 'name' then public.search_norm(f.last_name || ' ' || f.first_name) end,
                 case when p_sort = 'oldest' then f.created_at end,
                 f.created_at desc, f.id) as pos
        from found f order by pos limit c_size offset (v_page - 1) * c_size) r), '[]'::jsonb))
  into v_result;
  return v_result;
end $function$;

CREATE OR REPLACE FUNCTION public.crm_person(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
          select f.id, f.kind, f.body, f.created_at as at, f.shared_with_parent, sc.name as school,
                 nullif(concat_ws(' ', pa.first_name, pa.last_name), '') as author
          from public.student_followups f
          join public.schools sc on sc.id = f.school_id
          left join public.profiles pa on pa.id = f.author_id
          where f.student_id = p_id order by f.created_at desc limit 50) x), '[]'));
  end if;

  if p.role = 'parent' then
    return v_result || jsonb_build_object('children', coalesce((
      select jsonb_agg(jsonb_build_object('id', ch.id, 'first_name', ch.first_name, 'last_name', ch.last_name, 'class', cl.name,
                                          'relation', l.relation, 'status', l.status, 'at', coalesce(l.revoked_at, l.confirmed_at, l.created_at)) order by ch.first_name)
      from public.parent_links l join public.profiles ch on ch.id = l.student_id
      left join public.students s on s.profile_id = ch.id left join public.classes cl on cl.id = s.class_id
      where l.parent_id = p_id), '[]'));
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
end $function$;

CREATE OR REPLACE FUNCTION public.crm_search(p_query text)
 RETURNS TABLE(kind text, id uuid, title text, subtitle text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_admin() then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_query, ''))) < 2 then return; end if;
  return query
  (select 'person', p.id, p.first_name || ' ' || p.last_name,
          case p.role when 'admin' then 'Administrateur' when 'parent' then 'Parent' when 'instructor' then coalesce(i.specialty, 'Intervenant')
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
end $function$;

CREATE OR REPLACE FUNCTION public.announcement_after_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.notifications (user_id, type, title, body, link)
  select p.id, 'announcement', '📢 ' || new.title, left(new.body, 160), '/annonces'
  from public.profiles p
  left join public.students s on s.profile_id = p.id
  where p.status = 'active' and p.role <> 'parent' and p.id is distinct from new.author_id
    and (new.audience = 'all'
         or (new.audience = 'students' and p.role = 'student')
         or (new.audience = 'instructors' and p.role = 'instructor')
         or (new.audience = 'class' and s.class_id = new.class_id))
    and (new.school_id is null
         or (s.school_id = new.school_id and s.school_status = 'approved')
         or exists (select 1 from public.school_staff st where st.school_id = new.school_id and st.user_id = p.id)
         or exists (select 1 from public.courses c where c.school_id = new.school_id and c.instructor_id = p.id));
  insert into public.notifications (user_id, type, title, body, link)
  select distinct l.parent_id, 'announcement', '📢 ' || new.title, left(new.body, 160), '/annonces'
  from public.parent_links l
  join public.profiles p on p.id = l.parent_id and p.status = 'active' and p.role = 'parent'
  join public.students s on s.profile_id = l.student_id
  where l.status = 'active' and (new.audience in ('all', 'parents') or (new.audience = 'class' and s.class_id = new.class_id))
    and (new.school_id is null or (s.school_id = new.school_id and s.school_status = 'approved'));
  return null;
end $function$;

-- ---------------------------------------------------------------------
-- 9. Droits d'exécution
-- ---------------------------------------------------------------------
revoke execute on function public.is_active_parent(), public.is_parent_of(uuid), public.can_manage_family(uuid), public.needs_own_consent(uuid),
  public.notify_family_managers(uuid, text, text, text), public.parent_invite(uuid, text), public.parent_cancel_invites(uuid), public.parent_redeem(text),
  public.parent_answer(uuid, boolean), public.parent_revoke(uuid, uuid), public.family_links(uuid), public.my_children(), public.child_overview(uuid),
  public.parent_consent(uuid, boolean, text), public.followup_share(uuid, boolean), public.followup_shared(),
  public.parent_sees_announcement(text, smallint, uuid), public.is_reported_message(uuid) from public, anon, authenticated;
grant execute on function public.parent_invite(uuid, text), public.parent_cancel_invites(uuid), public.parent_redeem(text), public.parent_answer(uuid, boolean),
  public.parent_revoke(uuid, uuid), public.family_links(uuid), public.my_children(), public.child_overview(uuid), public.parent_consent(uuid, boolean, text),
  public.followup_share(uuid, boolean), public.parent_sees_announcement(text, smallint, uuid), public.is_reported_message(uuid) to authenticated;
