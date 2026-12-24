-- =====================================================================
-- Tests du CRM, lot 4 (migration 35, suivi pédagogique). Suit rls_test_x_crm_lot3.sql : réutilise ses fonctions et ses administrateurs.
-- « Terminé quand » : un enseignant ne voit que ses élèves.
-- =====================================================================
\set ON_ERROR_STOP on
\set QUIET on

reset role;
select tests.login(null);
select set_config('request.jwt.claims', '', false);

-- ---------- Jeu d'essai ----------
insert into public.schools (id, name, kind, city) values
  ('54000000-0000-0000-0000-00000000000a', 'CEM Suivi A', 'college', 'Khoulé'), ('54000000-0000-0000-0000-00000000000b', 'CEM Suivi B', 'college', 'Thiès');
insert into auth.users (id, email, raw_user_meta_data)
select ('b4000000-0000-0000-0000-0000000000' || k)::uuid, 'suivi' || k || '@test.sn', jsonb_build_object('role', 'instructor', 'first_name', 'Prof', 'last_name', 'Suivi ' || k)
from unnest(array['01', '02', '11', '12', '13']) k;   -- 01, 02 : enseignants ; 11 : directeur A ; 12 : responsable des 5e de A ; 13 : directeur B
update public.profiles set status = 'active' where id::text like 'b4000000%';
update public.instructors set application_status = 'approved' where profile_id::text like 'b4000000%';
insert into auth.users (id, email, raw_user_meta_data)
select ('c4000000-0000-0000-0000-0000000000' || k)::uuid, 'eleve' || k || '@test.sn', jsonb_build_object('role', 'student', 'first_name', 'Élève', 'last_name', 'Suivi ' || k, 'class_id', tests.class_of(cl))
from (values ('01', '6E'), ('02', '6E'), ('03', '5E'), ('04', '6E'), ('05', '6E'), ('06', '6E')) v(k, cl);
update public.profiles set status = 'active' where id::text like 'c4000000%';
update public.students set school_id = '54000000-0000-0000-0000-00000000000a', school_status = 'approved' where profile_id in ('c4000000-0000-0000-0000-000000000001', 'c4000000-0000-0000-0000-000000000002', 'c4000000-0000-0000-0000-000000000003');
update public.students set school_id = '54000000-0000-0000-0000-00000000000b', school_status = 'approved' where profile_id = 'c4000000-0000-0000-0000-000000000005';
update public.students set school_id = '54000000-0000-0000-0000-00000000000a', school_status = 'pending' where profile_id = 'c4000000-0000-0000-0000-000000000006';
insert into public.school_staff (school_id, user_id, title, scope, class_ids) values
  ('54000000-0000-0000-0000-00000000000a', 'b4000000-0000-0000-0000-000000000011', 'directeur', 'school', '{}'),
  ('54000000-0000-0000-0000-00000000000a', 'b4000000-0000-0000-0000-000000000012', 'responsable_filiere', 'classes', array[tests.class_of('5E')]),
  ('54000000-0000-0000-0000-00000000000b', 'b4000000-0000-0000-0000-000000000013', 'directeur', 'school', '{}');

create function tests.subj(p int) returns smallint language sql security definer as $$ select id from public.subjects order by id offset p limit 1 $$;
create function tests.st(k int) returns uuid language sql immutable as $$ select ('c4000000-0000-0000-0000-' || lpad(k::text, 12, '0'))::uuid $$;
create function tests.co(k int) returns uuid language sql immutable as $$ select ('d4000000-0000-0000-0000-' || lpad(k::text, 12, '0'))::uuid $$;
create function tests.pr(k int) returns uuid language sql immutable as $$ select ('b4000000-0000-0000-0000-' || lpad(k::text, 12, '0'))::uuid $$;
insert into public.courses (id, title, class_id, subject_id, instructor_id, status) values
  (tests.co(1), 'Suivi 1', tests.class_of('6E'), tests.subj(0), tests.pr(1), 'published'),
  (tests.co(2), 'Suivi 2', tests.class_of('6E'), tests.subj(0), tests.pr(2), 'published'),   -- même matière, autre enseignant
  (tests.co(3), 'Suivi 3', tests.class_of('6E'), tests.subj(1), tests.pr(2), 'published'),
  (tests.co(4), 'Suivi 4', tests.class_of('5E'), tests.subj(1), tests.pr(1), 'published'),
  (tests.co(5), 'Suivi 5 archivé', tests.class_of('6E'), tests.subj(2), tests.pr(1), 'archived');
insert into public.enrollments (course_id, student_id) values
  (tests.co(1), tests.st(1)), (tests.co(1), tests.st(2)), (tests.co(1), tests.st(4)), (tests.co(2), tests.st(1)), (tests.co(2), tests.st(5)),
  (tests.co(3), tests.st(1)), (tests.co(4), tests.st(3)), (tests.co(5), tests.st(1)), (tests.co(1), tests.st(6));

-- Un devoir rendu et noté sur 20, à une date donnée
create function tests.mark(p_course uuid, p_student uuid, p_note numeric, p_days int, p_wait interval default '1 day') returns void language plpgsql security definer as $$
declare v_ex uuid := gen_random_uuid(); v_as uuid := gen_random_uuid(); v_su uuid := gen_random_uuid(); begin
  insert into public.exercises (id, course_id, title, instructions) values (v_ex, p_course, 'Devoir', 'Faire.');
  insert into public.assignments (id, course_id, exercise_id) values (v_as, p_course, v_ex);
  insert into public.submissions (id, assignment_id, student_id, content) values (v_su, v_as, p_student, 'Réponse');
  update public.submissions set submitted_at = now() - make_interval(days => p_days) - p_wait where id = v_su;   -- la base écrit toujours l'heure du dépôt
  insert into public.grades (submission_id, score, created_at, graded_by)
    values (v_su, p_note, now() - make_interval(days => p_days), (select instructor_id from public.courses where id = p_course));
end $$;
grant execute on all functions in schema tests to authenticated, anon;

-- ---------- La règle ----------
do $$ declare r record; begin
  perform tests.mark(tests.co(1), tests.st(1), 4, 40); perform tests.mark(tests.co(1), tests.st(1), 8, 39);
  select * into r from public.subject_results(array[tests.st(1)], array[tests.co(1)]);
  assert r.works = 2 and r.average = 6 and not r.difficulty, 'G1 : deux travaux ne suffisent pas';
  perform tests.mark(tests.co(1), tests.st(1), 9, 38);
  select * into r from public.subject_results(array[tests.st(1)], array[tests.co(1)]);
  assert r.works = 3 and r.recent = 7 and r.difficulty and r.last_notes = '{4.0,8.0,9.0}', 'G2 : trois travaux sous 10, du plus ancien au plus récent';
  -- Un autre cours de la même matière : l'établissement voit l'ensemble, l'enseignant du cours 1 seulement le sien
  perform tests.mark(tests.co(2), tests.st(1), 18, 37); perform tests.mark(tests.co(2), tests.st(1), 17, 36); perform tests.mark(tests.co(2), tests.st(1), 16, 35);
  select * into r from public.subject_results(array[tests.st(1)], null) where subject_id = tests.subj(0);
  assert r.courses = 2 and r.works = 6 and r.average = 12 and r.recent = 13.6 and not r.difficulty, 'G3 : moyenne des 5 derniers sur toute la matière';
  -- Exactement 10 n'est pas une difficulté ; 9,9 en est une
  perform tests.mark(tests.co(1), tests.st(2), 10, 9); perform tests.mark(tests.co(1), tests.st(2), 10, 8); perform tests.mark(tests.co(1), tests.st(2), 10, 7);
  assert not (select difficulty from public.subject_results(array[tests.st(2)], null)), 'G4 : 10/20 tout juste';
  update public.grades set score = 9.7 where student_id = tests.st(2) and created_at = (select max(created_at) from public.grades where student_id = tests.st(2));
  assert (select difficulty and recent = 9.9 from public.subject_results(array[tests.st(2)], null)), 'G5 : 9,9';
  -- Un cours archivé ne compte plus ; ni un cours quitté
  perform tests.mark(tests.co(5), tests.st(1), 1, 3); perform tests.mark(tests.co(5), tests.st(1), 1, 2); perform tests.mark(tests.co(5), tests.st(1), 1, 1);
  assert not exists (select 1 from public.subject_results(array[tests.st(1)], null) where subject_id = tests.subj(2)), 'G6 : cours archivé';
  perform tests.mark(tests.co(4), tests.st(3), 3, 6); perform tests.mark(tests.co(4), tests.st(3), 5, 5); perform tests.mark(tests.co(4), tests.st(3), 4, 4);
  perform tests.mark(tests.co(2), tests.st(5), 2, 6); perform tests.mark(tests.co(2), tests.st(5), 3, 5); perform tests.mark(tests.co(2), tests.st(5), 4, 4);
  perform tests.mark(tests.co(1), tests.st(6), 2, 6); perform tests.mark(tests.co(1), tests.st(6), 3, 5); perform tests.mark(tests.co(1), tests.st(6), 4, 4);
end $$;

-- ---------- Quiz : un travail par quiz, le meilleur essai ----------
insert into public.quizzes (id, course_id, title, published) values
  ('e4000000-0000-0000-0000-000000000001', tests.co(1), 'Quiz suivi', true), ('e4000000-0000-0000-0000-000000000002', tests.co(1), 'Quiz brouillon', false);
insert into public.quiz_attempts (quiz_id, student_id, attempt_no, answers, results, score, max_score) values
  ('e4000000-0000-0000-0000-000000000001', tests.st(4), 1, '{}', '{}', 2, 10), ('e4000000-0000-0000-0000-000000000001', tests.st(4), 2, '{}', '{}', 7, 10),
  ('e4000000-0000-0000-0000-000000000001', tests.st(4), 3, '{}', '{}', 5, 10), ('e4000000-0000-0000-0000-000000000002', tests.st(4), 1, '{}', '{}', 0, 10);
do $$ declare r record; begin
  select * into r from public.subject_results(array[tests.st(4)], null);
  assert r.works = 1 and r.average = 14 and r.last_notes = '{14.0}', 'G7 : meilleur essai, quiz non publié ignoré';
end $$;

-- ---------- Un enseignant ne voit que ses élèves, et que ses cours ----------
select tests.login(tests.pr(1)); set role authenticated;
do $$ declare j jsonb; r record; begin
  select * into r from public.student_subject_progress(tests.st(1));
  assert (select count(*) from public.student_subject_progress(tests.st(1))) = 1 and r.courses = 1 and r.works = 3 and r.average = 7 and r.difficulty, 'H1 : seulement les notes de son cours';
  assert tests.refused($q$select * from public.student_subject_progress(tests.st(5))$q$, 'Accès refusé'), 'H2 : pas l''élève d''un autre';
  assert tests.refused($q$select * from public.course_difficulties(tests.co(2))$q$, 'Accès refusé'), 'H3 : pas le cours d''un autre';
  assert (select count(*) from public.course_difficulties(tests.co(1))) = 4, 'H4 : les quatre élèves de son cours';
  j := public.students_to_support('teaching');
  assert (j ->> 'total')::int = 4 and (select jsonb_agg(x ->> 'student_id' order by x ->> 'student_id') from jsonb_array_elements(j -> 'rows') x)
      = to_jsonb(array[tests.st(1), tests.st(2), tests.st(3), tests.st(6)]), 'H5 : ses élèves en difficulté';
  assert (select bool_and(c ->> 'title' in ('Suivi 1', 'Suivi 4')) from jsonb_array_elements(j -> 'rows') x, jsonb_array_elements(x -> 'courses') c), 'H6 : aucun cours d''un collègue cité';
  assert (public.students_to_support('teaching', p_subject => tests.subj(1)) ->> 'total')::int = 1 and (public.students_to_support('teaching', p_class => tests.class_of('6E')) ->> 'total')::int = 3, 'H7 : filtres';
  assert tests.refused($q$select public.students_to_support('all')$q$, 'Accès refusé') and tests.refused($q$select public.students_to_support('school', '54000000-0000-0000-0000-00000000000a')$q$, 'Accès refusé')
     and tests.refused($q$select public.students_to_support('school')$q$, 'Accès refusé') and tests.refused($q$select public.students_to_support(null)$q$, 'Accès refusé')
     and tests.refused($q$select public.students_to_support('x')$q$, 'Accès refusé'), 'H8 : autres périmètres fermés';
  assert tests.refused($q$select public.results_overview()$q$, 'Accès refusé') and tests.refused($q$select public.results_overview('54000000-0000-0000-0000-00000000000a')$q$, 'Accès refusé'), 'H9';
  assert tests.refused($q$select public.content_ranking(current_date - 30, current_date)$q$, 'Accès refusé'), 'H10';
  assert tests.refused($q$select public.teaching_activity(current_date - 30, current_date, tests.pr(2))$q$, 'Accès refusé'), 'H11 : pas l''activité d''un collègue';
  assert tests.refused($q$select * from public.subject_results(null, null)$q$, 'permission denied%') and tests.refused($q$select * from public.followed_courses(null, null)$q$, 'permission denied%')
     and tests.refused($q$select * from public.difficulty_rule()$q$, 'permission denied%'), 'H12 : calculs internes fermés';
  assert tests.refused($q$select * from public.student_subject_progress(null)$q$, 'Accès refusé'), 'H13';
end $$;
reset role;
select tests.login(null);
-- Élève qui quitte le cours : il sort de la liste de l'enseignant
update public.enrollments set status = 'dropped' where course_id = tests.co(4);
select tests.login(tests.pr(1)); set role authenticated;
do $$ begin
  assert (public.students_to_support('teaching') ->> 'total')::int = 3 and not exists (select 1 from public.student_subject_progress(tests.st(3))), 'H14 : cours quitté';
end $$;
reset role;
select tests.login(null);
update public.enrollments set status = 'active' where course_id = tests.co(4);
select tests.login(null);
-- Enseignant suspendu : plus rien
update public.profiles set status = 'suspended' where id = tests.pr(1);
select tests.login(tests.pr(1)); set role authenticated;
do $$ begin
  assert tests.refused($q$select public.students_to_support('teaching')$q$, 'Accès refusé') and tests.refused($q$select * from public.student_subject_progress(tests.st(1))$q$, 'Accès refusé')
     and tests.refused($q$select public.teaching_activity(current_date, current_date)$q$, 'Accès refusé') and tests.refused($q$select * from public.course_difficulties(tests.co(1))$q$, 'Accès refusé'), 'H15 : enseignant suspendu';
end $$;
reset role;
select tests.login(null);
update public.profiles set status = 'active' where id = tests.pr(1);

-- ---------- L'élève : ses résultats, sans étiquette, et jamais ceux d'un autre ----------
select tests.login(tests.st(1)); set role authenticated;
do $$ begin
  assert (select count(*) from public.student_subject_progress(tests.st(1))) = 2 and (select bool_and(difficulty is null) from public.student_subject_progress(tests.st(1))), 'I1 : toutes ses matières, aucun signal';
  assert tests.refused($q$select * from public.student_subject_progress(tests.st(2))$q$, 'Accès refusé'), 'I2 : pas un camarade';
  assert tests.refused($q$select * from public.course_difficulties(tests.co(1))$q$, 'Accès refusé') and tests.refused($q$select public.students_to_support('teaching')$q$, 'Accès refusé')
     and tests.refused($q$select public.students_to_support('all')$q$, 'Accès refusé') and tests.refused($q$select public.results_overview()$q$, 'Accès refusé')
     and tests.refused($q$select public.content_ranking(current_date, current_date)$q$, 'Accès refusé') and tests.refused($q$select public.teaching_activity(current_date, current_date)$q$, 'Accès refusé'), 'I3';
end $$;
reset role;
select tests.login(null);
set role anon;
do $$ begin
  assert tests.refused($q$select * from public.student_subject_progress('c4000000-0000-0000-0000-000000000001')$q$, 'permission denied%') and tests.refused($q$select public.students_to_support('all')$q$, 'permission denied%')
     and tests.refused($q$select public.results_overview()$q$, 'permission denied%'), 'I4 : visiteur';
end $$;
reset role;

-- ---------- Établissement : ses élèves validés, dans ses niveaux ----------
select tests.login(tests.pr(11)); set role authenticated;
do $$ declare j jsonb; begin
  j := public.students_to_support('school', '54000000-0000-0000-0000-00000000000a');
  assert (select jsonb_agg(x ->> 'student_id' order by x ->> 'student_id') from jsonb_array_elements(j -> 'rows') x) = to_jsonb(array[tests.st(2), tests.st(3)]),
    'J1 : ni l''élève en attente de validation, ni ceux d''ailleurs ; l''élève 1 va bien sur l''ensemble de la matière';
  assert (select works from public.student_subject_progress(tests.st(1)) where subject_id = tests.subj(0)) = 6, 'J2 : tous les cours suivis';
  assert tests.refused($q$select * from public.student_subject_progress(tests.st(5))$q$, 'Accès refusé') and tests.refused($q$select * from public.student_subject_progress(tests.st(6))$q$, 'Accès refusé'), 'J3 : ni une autre école, ni un élève pas encore validé';
  assert tests.refused($q$select public.students_to_support('school', '54000000-0000-0000-0000-00000000000b')$q$, 'Accès refusé') and tests.refused($q$select public.results_overview('54000000-0000-0000-0000-00000000000b')$q$, 'Accès refusé'), 'J4';
  assert tests.refused($q$select public.results_overview()$q$, 'Accès refusé'), 'J5 : pas toute la plateforme';
  j := public.results_overview('54000000-0000-0000-0000-00000000000a');
  assert (select sum((x ->> 'works')::int) from jsonb_array_elements(j -> 'rows') x) = 12 and (j ->> 'min_group')::int = 0, 'J6 : 6 + 3 + 3 travaux';
end $$;
reset role;
select tests.login(tests.pr(12)); set role authenticated;
do $$ declare j jsonb; begin
  j := public.students_to_support('school', '54000000-0000-0000-0000-00000000000a');
  assert (j ->> 'total')::int = 1 and j -> 'rows' -> 0 ->> 'student_id' = tests.st(3)::text, 'J7 : responsable des 5e, seulement les 5e';
  assert jsonb_array_length(public.results_overview('54000000-0000-0000-0000-00000000000a') -> 'rows') = 1, 'J8';
  assert tests.refused($q$select * from public.student_subject_progress(tests.st(1))$q$, 'Accès refusé'), 'J9';
end $$;
reset role;

-- ---------- Responsable pédagogique : des totaux, sans nom et sans petit groupe ----------
select tests.login('ad000000-0000-0000-0000-000000000004'); set role authenticated;
do $$ declare j jsonb; begin
  j := public.results_overview();
  assert (j ->> 'min_group')::int = 5 and jsonb_array_length(j -> 'rows') > 0
     and (select bool_and(case when (x ->> 'marked')::int < 5 then x ->> 'average' is null and x ->> 'difficulties' is null and (x ->> 'masked')::boolean else x ->> 'average' is not null end) from jsonb_array_elements(j -> 'rows') x), 'K1 : petits groupes masqués';
  assert not j::text like '%Suivi 0%' and not j::text like '%c4000000%', 'K2 : aucun nom, aucun identifiant';
  assert jsonb_typeof(public.content_ranking(current_date - 30, current_date) -> 'courses') = 'array', 'K3 : contenus en totaux';
  assert tests.refused($q$select public.students_to_support('all')$q$, 'Accès refusé') and tests.refused($q$select * from public.student_subject_progress(tests.st(1))$q$, 'Accès refusé')
     and tests.refused($q$select public.results_overview('54000000-0000-0000-0000-00000000000a')$q$, 'Accès refusé') and tests.refused($q$select public.teaching_activity(current_date, current_date, tests.pr(1))$q$, 'Accès refusé'), 'K4 : rien de nominatif';
end $$;
reset role;
select tests.login(null);
-- Un groupe de cinq élèves notés n'est plus masqué
do $$ begin perform tests.mark(tests.co(1), tests.st(k), 12, 1) from unnest(array[4, 6]) k; perform tests.mark(tests.co(2), tests.st(5), 12, 1); end $$;
select tests.login('ad000000-0000-0000-0000-000000000004'); set role authenticated;
do $$ begin
  assert exists (select 1 from jsonb_array_elements(public.results_overview() -> 'rows') x where x ->> 'subject_id' = tests.subj(0)::text and x ->> 'class_id' = tests.class_of('6E')::text
    and (x ->> 'marked')::int >= 5 and x ->> 'average' is not null), 'K5';
end $$;
reset role;

-- ---------- Administration : tout, avec la vérification en deux étapes ----------
select tests.aal2('ad000000-0000-0000-0000-000000000002'); set role authenticated;
do $$ declare j jsonb; begin
  j := public.students_to_support('all');
  assert (j ->> 'total')::int >= 4 and (j -> 'rule' ->> 'threshold')::int = 10, 'L1';
  assert (public.students_to_support('all', '54000000-0000-0000-0000-00000000000b') ->> 'total')::int = 1, 'L2 : filtre par établissement';
  assert public.students_to_support('all', p_page => 99) -> 'rows' = '[]', 'L3 : page vide';
  assert (public.teaching_activity(current_date - 60, current_date, tests.pr(1)) ->> 'corrected')::int >= 10, 'L4';
  assert tests.refused($q$select public.teaching_activity(current_date, current_date - 1, tests.pr(1))$q$, 'Période invalide') and tests.refused($q$select public.content_ranking(null, current_date)$q$, 'Période invalide'), 'L5';
end $$;
reset role;

-- ---------- Activité et classement : comparés à un comptage direct ----------
select set_config('request.jwt.claims', '', false);
select tests.login(null);
insert into public.lessons (id, course_id, title, published) values ('f4000000-0000-0000-0000-000000000001', tests.co(1), 'Leçon suivie', true), ('f4000000-0000-0000-0000-000000000002', tests.co(1), 'Leçon cachée', false);
insert into public.lesson_progress (student_id, lesson_id) values (tests.st(1), 'f4000000-0000-0000-0000-000000000001'), (tests.st(2), 'f4000000-0000-0000-0000-000000000001'), (tests.st(1), 'f4000000-0000-0000-0000-000000000002');
insert into public.course_sessions (course_id, title, starts_at, ends_at, status) values
  (tests.co(1), 'Tenue', now() - interval '3 days', now() - interval '3 days' + interval '1 hour', 'scheduled'),
  (tests.co(1), 'Annulée', now() - interval '2 days', now() - interval '2 days' + interval '1 hour', 'cancelled'),
  (tests.co(1), 'À venir', now() + interval '2 days', now() + interval '2 days' + interval '1 hour', 'scheduled');
do $$ declare v_ex uuid; v_as uuid := gen_random_uuid(); begin
  select id into v_ex from public.exercises where course_id = tests.co(1) limit 1;
  insert into public.assignments (id, course_id, exercise_id) values (v_as, tests.co(1), v_ex);
  insert into public.submissions (assignment_id, student_id, content) values (v_as, tests.st(1), 'En attente');
  update public.submissions set submitted_at = now() - interval '4 days 2 hours' where assignment_id = v_as;
end $$;
-- L'élève corrige sa copie avant la note : le texte change, la date de remise non
select tests.login(tests.st(1)); set role authenticated;
do $$ begin
  update public.submissions set content = 'Réponse revue', submitted_at = '2020-01-01' where student_id = tests.st(1) and status = 'submitted';
  assert (select content = 'Réponse revue' and submitted_at < now() - interval '4 days' and submitted_at > now() - interval '5 days' from public.submissions where student_id = tests.st(1) and status = 'submitted'), 'M0 : date de remise protégée';
end $$;
reset role;
select tests.login(tests.pr(1)); set role authenticated;
do $$ declare j jsonb; begin
  j := public.teaching_activity(current_date - 10, current_date);
  assert (j ->> 'courses')::int = 2 and (j ->> 'learners')::int = 5, 'M1 : cours publiés, élèves différents';
  assert (j ->> 'sessions')::int = 1, 'M2 : séance tenue, ni annulée ni à venir';
  assert (j ->> 'lessons')::int = 1, 'M3 : leçon publiée';
  assert (j ->> 'corrected')::int = (select count(*) from public.grades where graded_by = tests.pr(1) and created_at::date between current_date - 10 and current_date), 'M4 : copies corrigées';
  assert (j ->> 'correction_days')::numeric = 1.0, 'M5 : délai moyen, un jour';
  assert (j ->> 'to_correct')::int = 1 and (j ->> 'oldest_days')::int = 4, 'M6 : plus ancienne copie en attente';
  assert jsonb_typeof(public.teaching_activity('2020-01-01', '2020-01-31') -> 'correction_days') = 'null', 'M7 : pas de donnée, pas d''estimation';
  -- Leçons : la leçon cachée ne compte pas
  assert (select lessons_done = 1 and lessons_total = 1 from public.student_subject_progress(tests.st(1))), 'M8';
end $$;
reset role;
select tests.aal2('ad000000-0000-0000-0000-000000000002'); set role authenticated;
do $$ declare j jsonb; begin
  j := public.content_ranking(current_date, current_date);
  assert exists (select 1 from jsonb_array_elements(j -> 'courses') x where x ->> 'id' = tests.co(1)::text and (x ->> 'value')::int = 4)
     and not exists (select 1 from jsonb_array_elements(j -> 'courses') x where x ->> 'id' = tests.co(5)::text), 'M9 : inscriptions, cours archivé absent';
  assert exists (select 1 from jsonb_array_elements(j -> 'lessons') x where x ->> 'id' = 'f4000000-0000-0000-0000-000000000001' and (x ->> 'value')::int = 2)
     and not exists (select 1 from jsonb_array_elements(j -> 'lessons') x where x ->> 'id' = 'f4000000-0000-0000-0000-000000000002'), 'M10 : leçons terminées';
  assert jsonb_array_length(j -> 'courses') <= 10, 'M11 : dix au plus';
end $$;
reset role;

-- ---------- Le calcul, refait autrement sur des notes au hasard ----------
select tests.login(null);
select setseed(0.4);
do $$ begin
  perform tests.mark(tests.co(c), tests.st(s), round((random() * 20)::numeric, 1), (random() * 300)::int)
  from (values (1, 1), (1, 2), (1, 4), (2, 1), (2, 5), (3, 1), (4, 3), (1, 6)) v(c, s), generate_series(1, 9);
end $$;
do $$ declare r record; v numeric[]; v_recent numeric; n int := 0; begin
  for r in select * from public.subject_results(array(select id from public.profiles where role = 'student'), null) loop
    select array_agg(x.note order by x.at, x.ref desc) into v from (
      select g.id as ref, g.created_at as at, 20.0 * g.score / g.max_score as note from public.grades g join public.courses c on c.id = g.course_id
       where g.student_id = r.student_id and c.subject_id = r.subject_id and c.status = 'published'
         and exists (select 1 from public.enrollments e where e.course_id = c.id and e.student_id = r.student_id and e.status = 'active')
      union all
      select q.id, (select max(submitted_at) from public.quiz_attempts t where t.quiz_id = q.id and t.student_id = r.student_id),
             (select max(20.0 * t.score / t.max_score) from public.quiz_attempts t where t.quiz_id = q.id and t.student_id = r.student_id)
       from public.quizzes q join public.courses c on c.id = q.course_id
       where c.subject_id = r.subject_id and c.status = 'published' and q.published and exists (select 1 from public.quiz_attempts t where t.quiz_id = q.id and t.student_id = r.student_id)
         and exists (select 1 from public.enrollments e where e.course_id = c.id and e.student_id = r.student_id and e.status = 'active')) x;
    assert r.works = coalesce(cardinality(v), 0), 'N1 : nombre de travaux';
    if r.works > 0 then
      select round(avg(y), 1) into v_recent from unnest(v[greatest(1, cardinality(v) - 4):]) y;
      assert r.recent = v_recent and r.average = (select round(avg(y), 1) from unnest(v) y), 'N2 : moyennes';
      assert r.last_notes = (select array_agg(round(y, 1) order by o) from unnest(v[greatest(1, cardinality(v) - 4):]) with ordinality u(y, o)), 'N3 : dernières notes';
    end if;
    assert r.difficulty = (r.works >= 3 and v_recent < 10), 'N4 : signal';
    n := n + 1;
  end loop;
  assert n >= 8, 'N5 : assez de cas';
  raise notice 'OK  suivi : % couples élève-matière recalculés autrement, mêmes résultats', n;
end $$;
-- Les résultats remontent : la difficulté disparaît sans que personne n'efface rien
do $$ begin
  perform tests.mark(tests.co(4), tests.st(3), 15, 0) from generate_series(1, 5);
  assert not (select difficulty from public.subject_results(array[tests.st(3)], null)), 'N6 : signal levé';
end $$;

select set_config('request.jwt.claims', '', false);
do $$ begin raise notice 'OK  CRM lot 4 : suivi par matière, élèves à accompagner, activité, contenus suivis'; end $$;
\echo === Tests CRM lot 4 (migration 35) réussis ===
