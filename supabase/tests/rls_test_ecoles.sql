-- =====================================================================
-- Tests RLS des espaces école, de l'appel, du suivi d'élève et de l'assistant IA
-- (migrations 12 à 24). Exécuté après rls_test.sql (réutilise le schéma tests).
-- École A (collège) : directeur dA, responsable de la 6e rA, professeur pA, élèves a1 (6e) et a2 (Tle)
-- École B (collège) : directeur dB, élève b1 (6e)
-- =====================================================================
\set ON_ERROR_STOP on
\set QUIET on

\set schA '''5c000000-0000-0000-0000-00000000000a'''
\set schB '''5c000000-0000-0000-0000-00000000000b'''
\set dA   '''d1000000-0000-0000-0000-000000000001'''
\set rA   '''d1000000-0000-0000-0000-000000000002'''
\set dB   '''d1000000-0000-0000-0000-000000000003'''
\set pA   '''d1000000-0000-0000-0000-000000000004'''
\set a1   '''e1000000-0000-0000-0000-000000000001'''
\set a2   '''e1000000-0000-0000-0000-000000000002'''
\set b1   '''e1000000-0000-0000-0000-000000000003'''

reset role;
select tests.login(null);

insert into public.schools (id, name, kind, city) values
  (:schA, 'CEM de Khoulé', 'college', 'Khoulé'),
  (:schB, 'CEM de Thiès',  'college', 'Thiès');

insert into auth.users (id, email, raw_user_meta_data) values
  (:dA, 'da@test.sn', '{"role":"instructor","first_name":"Directeur","last_name":"A"}'),
  (:rA, 'ra@test.sn', '{"role":"instructor","first_name":"Responsable","last_name":"A"}'),
  (:dB, 'db@test.sn', '{"role":"instructor","first_name":"Directeur","last_name":"B"}'),
  (:pA, 'pa@test.sn', '{"role":"instructor","first_name":"Prof","last_name":"A"}');

-- Comptes créés par l'administration (hors RLS), avant les inscriptions d'élèves
update public.profiles set status = 'active' where id in (:dA, :rA, :dB, :pA);
update public.instructors set application_status = 'approved' where profile_id = :pA;
insert into public.school_staff (school_id, user_id, title, scope, class_ids) values
  (:schA, :dA, 'directeur', 'school', '{}'),
  (:schA, :rA, 'autre', 'classes', array[(select id from public.classes where code = '6E')]),
  (:schB, :dB, 'directeur', 'school', '{}');

insert into auth.users (id, email, raw_user_meta_data) values
  (:a1, 'a1@test.sn', format('{"role":"student","first_name":"Awa","last_name":"Un","class_id":%s,"school_id":"5c000000-0000-0000-0000-00000000000a","guardian_phone":"770000001","guardian_consent":true}',
        (select id from public.classes where code = '6E'))::jsonb),
  (:a2, 'a2@test.sn', format('{"role":"student","first_name":"Bou","last_name":"Deux","class_id":%s,"school_id":"5c000000-0000-0000-0000-00000000000a"}',
        (select id from public.classes where code = 'TLE'))::jsonb),
  (:b1, 'b1@test.sn', format('{"role":"student","first_name":"Coumba","last_name":"Trois","class_id":%s,"school_id":"5c000000-0000-0000-0000-00000000000b"}',
        (select id from public.classes where code = '6E'))::jsonb);

do $$ begin
  assert (select school_status from public.students where profile_id = 'e1000000-0000-0000-0000-000000000001') = 'pending',
         'E1 : l''élève qui choisit une école attend sa validation';
  assert (select count(*) from public.notifications where type = 'school_signup'
          and user_id = 'd1000000-0000-0000-0000-000000000001') = 2, 'E2 : le directeur est prévenu des 2 demandes';
  assert (select count(*) from public.notifications where type = 'school_signup'
          and user_id = 'd1000000-0000-0000-0000-000000000002') = 1, 'E3 : le responsable de la 6e est prévenu pour la 6e seulement';
end $$;

-- ---------- Périmètre de chaque responsable --------------------------------
select tests.login(:dA); set role authenticated;
do $$ begin
  assert (select count(*) from public.students) = 2, 'E4 : le directeur A voit les élèves de son école';
  assert (select count(*) from public.students where school_id = '5c000000-0000-0000-0000-00000000000b') = 0,
         'E5 : le directeur A ne voit pas les élèves de l''école B';
end $$;
reset role;

select tests.login(:rA); set role authenticated;
do $$ begin
  assert (select count(*) from public.students) = 1, 'E6 : le responsable de la 6e ne voit que la 6e';
  perform tests.should_fail('select public.school_review_student(''e1000000-0000-0000-0000-000000000002'', true)');
end $$;
reset role;

select tests.login(:dB); set role authenticated;
do $$ begin
  assert (select count(*) from public.students) = 1, 'E7 : le directeur B ne voit que son élève';
  perform tests.should_fail('select public.school_review_student(''e1000000-0000-0000-0000-000000000001'', true)');
end $$;
reset role;

-- Un élève ne peut pas se valider lui-même ni lire l'équipe de direction
select tests.login(:b1); set role authenticated;
update public.students set school_status = 'approved' where profile_id = :b1;
do $$ begin
  assert (select count(*) from public.school_staff) = 0, 'E8 : un élève ne lit pas l''équipe de direction';
end $$;
reset role;
select tests.login(null);
do $$ begin
  assert (select school_status from public.students where profile_id = 'e1000000-0000-0000-0000-000000000003') = 'pending',
         'E9 : un élève ne peut pas valider sa propre inscription';
  raise notice 'OK  écoles : périmètre directeur / responsable de classe, validation réservée';
end $$;

-- ---------- Validation et cours d'établissement ----------------------------
select tests.login(:dA); set role authenticated;
select public.school_review_student(:a1, true);
select public.school_review_student(:a2, true);
insert into public.courses (title, class_id, subject_id, instructor_id, status, school_id)
values ('Maths 6e école A', (select id from public.classes where code = '6E'),
        (select id from public.subjects where name = 'Mathématiques'), :pA, 'published', :schA);
reset role;
select tests.login(:dB); set role authenticated;
select public.school_review_student(:b1, true);
do $$ begin
  perform tests.should_fail(format(
    'insert into public.courses (title, class_id, subject_id, instructor_id, status, school_id) values (%L, %s, %s, %L, %L, %L)',
    'Cours pirate', (select id from public.classes where code = '6E'), (select id from public.subjects where name = 'Mathématiques'),
    'd1000000-0000-0000-0000-000000000004', 'published', '5c000000-0000-0000-0000-00000000000a'));
end $$;
reset role;

select tests.login(null);
do $$ begin
  assert (select status from public.profiles where id = 'e1000000-0000-0000-0000-000000000001') = 'active',
         'E10 : la validation par l''école active le compte';
  assert (select count(*) from public.notifications where type = 'new_course'
          and user_id = 'e1000000-0000-0000-0000-000000000001') = 1, 'E11 : l''élève validé est prévenu du cours';
  assert (select count(*) from public.notifications where type = 'new_course'
          and user_id = 'e1000000-0000-0000-0000-000000000003') = 0, 'E12 : pas de notification pour une autre école';
end $$;

select tests.login(:b1); set role authenticated;
do $$ begin
  assert (select count(*) from public.courses where title = 'Maths 6e école A') = 0,
         'E13 : un cours d''école est invisible pour les élèves d''une autre école';
end $$;
reset role;

select tests.login(:a1); set role authenticated;
insert into public.enrollments (course_id, student_id)
values ((select id from public.courses where title = 'Maths 6e école A'), :a1);
reset role;

-- ---------- Minimisation : le professeur ne lit pas la fiche élève ---------
select tests.login(:pA); set role authenticated;
do $$
declare c uuid := (select id from public.courses where title = 'Maths 6e école A');
begin
  assert (select count(*) from public.students) = 0, 'E14 : le professeur ne lit pas téléphone / tuteur de ses élèves';
  assert (select count(*) from public.profiles where id = 'e1000000-0000-0000-0000-000000000001') = 1,
         'E15 : le professeur voit le nom de son élève';
  assert (select count(*) from public.course_progress(c)) = 1, 'E16 : le professeur suit la progression';
  assert (select count(*) from public.roll_roster(c)) = 1, 'E17 : liste d''appel = élèves validés de la classe';
  raise notice 'OK  cours d''établissement, isolation entre écoles, fiche élève réservée à la direction';
end $$;
reset role;

-- ---------- Appel ------------------------------------------------------------
select tests.login(:rA); set role authenticated;
insert into public.attendance_sheets (school_id, class_id, label)
values (:schA, (select id from public.classes where code = '6E'), 'Appel 6e matin');
do $$
declare s uuid := (select id from public.attendance_sheets where label = 'Appel 6e matin');
begin
  insert into public.attendance_marks (sheet_id, student_id, status) values (s, 'e1000000-0000-0000-0000-000000000001', 'present');
  perform tests.should_fail(format('insert into public.attendance_marks (sheet_id, student_id, status) values (%L, %L, ''absent'')',
                                   s, 'e1000000-0000-0000-0000-000000000002'));
  perform tests.should_fail(format('insert into public.attendance_marks (sheet_id, student_id, status) values (%L, %L, ''absent'')',
                                   s, 'e1000000-0000-0000-0000-000000000003'));
  perform tests.should_fail(format('insert into public.attendance_sheets (school_id, class_id, label) values (%L, %s, ''hors périmètre'')',
                                   '5c000000-0000-0000-0000-00000000000a', (select id from public.classes where code = 'TLE')));
end $$;
reset role;

select tests.login(:dB); set role authenticated;
do $$ begin
  assert (select count(*) from public.attendance_sheets) = 0, 'E18 : l''école B ne voit pas l''appel de l''école A';
  assert (select count(*) from public.attendance_marks) = 0, 'E19 : ni les présences';
  perform tests.should_fail(format('insert into public.attendance_sheets (school_id, class_id, label) values (%L, %s, ''pirate'')',
                                   '5c000000-0000-0000-0000-00000000000a', (select id from public.classes where code = '6E')));
end $$;
reset role;

select tests.login(:a1); set role authenticated;
do $$ begin
  assert (select count(*) from public.attendance_marks) = 1, 'E20 : l''élève voit sa propre présence';
end $$;
reset role;
select tests.login(:a2); set role authenticated;
do $$ begin
  assert (select count(*) from public.attendance_marks) = 0, 'E21 : un élève ne voit pas les présences des autres';
  raise notice 'OK  appel : responsable de classe, élèves de la classe seulement, isolation entre écoles';
end $$;
reset role;

-- ---------- Suivi de l'élève (observations internes) -------------------------
select tests.login(:dA); set role authenticated;
insert into public.student_followups (school_id, student_id, author_id, kind, body)
values (:schA, :a1, :dA, 'encouragement', 'Très bon trimestre, continue ainsi.');
reset role;
select tests.login(:rA); set role authenticated;
insert into public.student_followups (school_id, student_id, author_id, kind, body)
values (:schA, :a1, :rA, 'observation', 'Bavardages en classe.');
do $$ begin
  perform tests.should_fail(format(
    'insert into public.student_followups (school_id, student_id, author_id, body) values (%L, %L, %L, ''hors classe'')',
    '5c000000-0000-0000-0000-00000000000a', 'e1000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000002'));
end $$;
delete from public.student_followups where author_id = :dA;   -- refusé silencieusement par la RLS
reset role;

select tests.login(:dA); set role authenticated;
do $$ begin
  assert (select count(*) from public.student_followups) = 2, 'E22 : le directeur voit tout le suivi ; le responsable n''a pas pu effacer celui du directeur';
end $$;
reset role;
select tests.login(:dB); set role authenticated;
do $$ begin
  assert (select count(*) from public.student_followups) = 0, 'E23 : le suivi reste dans l''école';
end $$;
reset role;
select tests.login(:pA); set role authenticated;
do $$ begin
  assert (select count(*) from public.student_followups) = 0, 'E24 : le professeur ne lit pas les observations de la direction';
end $$;
reset role;
select tests.login(:a1); set role authenticated;
do $$ begin
  assert (select count(*) from public.student_followups) = 0, 'E25 : observations internes à l''établissement';
  raise notice 'OK  suivi de l''élève : direction et responsable de classe, jamais hors de l''école';
end $$;
reset role;

-- ---------- Assistant IA : écritures réservées au serveur --------------------
select tests.login(null);
insert into public.ai_messages (user_id, mode, thread, role, content) values
  (:a1, 'tutor', 'general', 'user', 'Comment calculer une fraction ?'),
  (:a2, 'tutor', 'general', 'user', 'Qu''est-ce qu''un verbe ?');

select tests.login(:a1); set role authenticated;
do $$ begin
  assert (select count(*) from public.ai_messages) = 1, 'E26 : chacun ne lit que son historique IA';
  perform tests.should_fail('insert into public.ai_messages (user_id, mode, role, content) values (auth.uid(), ''tutor'', ''assistant'', ''faux'')');
  perform tests.should_fail('select public.ai_consume(auth.uid(), 1000)');
  perform tests.should_fail('select public.ai_refund(auth.uid())');
end $$;
delete from public.ai_messages;   -- l'élève peut effacer son propre historique
reset role;
select tests.login(:pA); set role authenticated;
do $$ begin
  assert (select count(*) from public.ai_messages) = 0, 'E27 : l''historique IA d''un élève est invisible pour le professeur';
  assert (select count(*) from public.ai_usage) = 0, 'E28 : les quotas des autres sont invisibles';
end $$;
reset role;
select tests.login(null);
do $$ begin
  assert (select count(*) from public.ai_messages where user_id = 'e1000000-0000-0000-0000-000000000001') = 0,
         'E29 : l''élève a pu effacer son historique';
  assert (select count(*) from public.ai_messages where user_id = 'e1000000-0000-0000-0000-000000000002') = 1,
         'E30 : sans toucher à celui des autres';
  assert exists (select 1 from cron.job where jobname = 'ai-cleanup-nightly'), 'E31 : purge nocturne planifiée';
  raise notice 'OK  assistant IA : historique privé, quotas et écritures réservés au serveur, purge planifiée';
end $$;

\echo '=== Tests écoles / appel / suivi / IA réussis ==='
