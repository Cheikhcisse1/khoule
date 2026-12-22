-- =====================================================================
-- Migration 28 : my_course_ids() doit donner exactement les mêmes droits que can_access_course(),
-- pour chaque compte et chaque cours laissés par les tests précédents, et pour les cas limites.
-- =====================================================================
\set ON_ERROR_STOP on
\set QUIET on
reset role;
select tests.login(null);

create function tests.compare_acces(etape text) returns void language plpgsql as $$
declare u uuid; c uuid; attendu boolean; liste uuid[]; oui int := 0; non int := 0;
begin
  for u in select id from public.profiles union all select null loop
    perform tests.login(u);
    select coalesce(array_agg(x), '{}') into liste from public.my_course_ids() x;
    for c in select id from public.courses loop
      attendu := coalesce(public.can_access_course(c), false);
      assert attendu = (c = any (liste)), format('%s : droits différents pour le compte %s, cours %s', etape, u, c);
      if attendu then oui := oui + 1; else non := non + 1; end if;
    end loop;
  end loop;
  perform tests.login(null);
  assert oui > 0 and non > 0, etape || ' : jeu de données trop pauvre';
  raise notice 'OK  %, mêmes droits : % accès, % refus', etape, oui, non;
end $$;

-- Un compte de chaque sorte, rattaché à des cours réels
insert into auth.users (id, email, raw_user_meta_data)
select ('a8000000-0000-0000-0000-00000000000' || n)::uuid, 'p4-' || n || '@test.sn',
       case when n <= 2 then '{"role":"student","first_name":"E","last_name":"P4"}' else '{"role":"instructor","first_name":"I","last_name":"P4"}' end::jsonb
from generate_series(1, 5) n;
update public.profiles set status = 'active' where id::text like 'a8000000%';
update public.instructors set application_status = 'approved' where profile_id::text like 'a8000000%';
insert into public.schools (id, name, kind, city) values ('5c000000-0000-0000-0000-0000000000f4', 'École P4', 'college', 'Khoulé');
insert into public.school_staff (school_id, user_id, scope, class_ids) values
  ('5c000000-0000-0000-0000-0000000000f4', 'a8000000-0000-0000-0000-000000000004', 'school', '{}'),
  ('5c000000-0000-0000-0000-0000000000f4', 'a8000000-0000-0000-0000-000000000005', 'classes', array[(select min(id) from public.classes)]);
set session_replication_role = replica;
insert into public.courses (id, title, class_id, subject_id, instructor_id, school_id, status)
select ('c8000000-0000-0000-0000-00000000000' || n)::uuid, 'Cours P4 ' || n,
       (select min(id) from public.classes) + (n % 2), (select min(id) from public.subjects), 'a8000000-0000-0000-0000-000000000003',
       case when n > 2 then '5c000000-0000-0000-0000-0000000000f4'::uuid end, case when n % 3 = 0 then 'draft' else 'published' end
from generate_series(1, 6) n;
insert into public.enrollments (course_id, student_id, status)
select id, 'a8000000-0000-0000-0000-000000000001', case when id::text like '%4' then 'dropped' else 'active' end from public.courses where id::text like 'c8000000%';
insert into public.questions (course_id, author_id, title, body, is_hidden)
select id, 'a8000000-0000-0000-0000-000000000001', 'Question P4', 'Texte', id::text like '%2' from public.courses where id::text like 'c8000000%';
insert into public.messages (course_id, sender_id, body, is_hidden)
select id, 'a8000000-0000-0000-0000-000000000003', 'Message P4', id::text like '%2' from public.courses where id::text like 'c8000000%';
set session_replication_role = origin;

select tests.compare_acces('comptes actifs');
update public.profiles set status = 'suspended' where id::text like 'a8000000%';
select tests.compare_acces('comptes suspendus');
update public.profiles set status = 'active' where id::text like 'a8000000%';

-- Lignes réellement visibles : élève inscrite (cours 1, 2 et 5), élève non inscrit, responsable d'école
select tests.login('a8000000-0000-0000-0000-000000000001'); set role authenticated;
do $$ begin
  assert (select count(*) from public.questions where title = 'Question P4') = 3, 'R1 : questions des cours publiés suivis, y compris la sienne masquée';
  assert (select count(*) from public.messages where body = 'Message P4') = 2, 'R2 : le message masqué reste invisible';
end $$;
reset role; select tests.login('a8000000-0000-0000-0000-000000000002'); set role authenticated;
do $$ begin
  assert (select count(*) from public.questions) + (select count(*) from public.messages) = 0, 'R3 : rien sans inscription';
end $$;
reset role; select tests.login('a8000000-0000-0000-0000-000000000004'); set role authenticated;
do $$ begin
  assert (select count(*) from public.questions) = 4 and (select count(*) from public.messages) = 4, 'R4 : toute son école, rien d''autre';
end $$;
reset role; select tests.login(null);
do $$ begin
  assert not has_function_privilege('anon', 'public.my_course_ids()', 'execute'), 'R5 : fermé aux visiteurs';
  raise notice 'OK  questions et discussions : mêmes lignes visibles qu''avant';
end $$;
\echo '=== Tests accès aux cours (migration 28) réussis ==='
