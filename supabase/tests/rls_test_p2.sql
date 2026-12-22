-- =====================================================================
-- Tests de la migration 27 : quiz (réponses jamais lisibles par l'élève, correction par la base,
-- nombre de tentatives), favoris privés, historique, signalements lus par l'administration seulement.
-- Prof i1 (cours de 6e), prof i2 (sans lien), élèves s1 et s3 (inscrits), s2 (Terminale, non inscrit)
-- =====================================================================
\set ON_ERROR_STOP on
\set QUIET on

\set i1  '''a7000000-0000-0000-0000-000000000001'''
\set i2  '''a7000000-0000-0000-0000-000000000002'''
\set s1  '''a7000000-0000-0000-0000-000000000003'''
\set s2  '''a7000000-0000-0000-0000-000000000004'''
\set s3  '''a7000000-0000-0000-0000-000000000005'''
\set adm '''a7000000-0000-0000-0000-000000000006'''
\set crs '''a7000000-0000-0000-0000-0000000000c1'''
\set cr2 '''a7000000-0000-0000-0000-0000000000c2'''
\set l1  '''a7000000-0000-0000-0000-0000000000d1'''
\set l2  '''a7000000-0000-0000-0000-0000000000d2'''

reset role;
select tests.login(null);
insert into auth.users (id, email, raw_user_meta_data) values
  (:i1, 'p2-i1@test.sn', '{"role":"instructor","first_name":"Prof","last_name":"Quiz"}'),
  (:i2, 'p2-i2@test.sn', '{"role":"instructor","first_name":"Autre","last_name":"Prof"}'),
  (:adm, 'p2-adm@test.sn', '{"role":"instructor","first_name":"Admin","last_name":"Deux"}'),
  (:s1, 'p2-s1@test.sn', format('{"role":"student","first_name":"Awa","last_name":"Un","class_id":%s}', (select id from public.classes where code = '6E'))::jsonb),
  (:s2, 'p2-s2@test.sn', format('{"role":"student","first_name":"Bou","last_name":"Deux","class_id":%s}', (select id from public.classes where code = 'TLE'))::jsonb),
  (:s3, 'p2-s3@test.sn', format('{"role":"student","first_name":"Codou","last_name":"Trois","class_id":%s}', (select id from public.classes where code = '6E'))::jsonb);
update public.profiles set status = 'active' where id in (:i1, :i2, :adm, :s1, :s2, :s3);
update public.profiles set role = 'admin' where id = :adm;
update public.instructors set application_status = 'approved' where profile_id in (:i1, :i2);
insert into public.courses (id, title, class_id, subject_id, instructor_id, status) values
  (:crs, 'Fractions quiz', (select id from public.classes where code = '6E'), (select id from public.subjects where name = 'Mathématiques'), :i1, 'published'),
  (:cr2, 'Autre cours', (select id from public.classes where code = '6E'), (select id from public.subjects where name = 'Mathématiques'), :i2, 'published');
insert into public.enrollments (course_id, student_id, status) values (:crs, :s1, 'active'), (:crs, :s3, 'active');
insert into public.lessons (id, course_id, title, content, published) values
  (:l1, :crs, 'Fractions', 'Contenu', true), (:l2, :crs, 'Brouillon', 'Caché', false);

-- ---------- Comparaison des réponses ----------
do $$ begin
  assert public.normalize_answer('  Élève. ') = public.normalize_answer('eleve'), 'P1 : accents, majuscules, point final';
  assert public.normalize_answer('3,50') = public.normalize_answer('3.5'), 'P2 : virgule ou point décimal';
  assert public.normalize_answer('1 000') = public.normalize_answer('1000'), 'P3 : séparateur de milliers';
  assert public.normalize_answer(U&'1\00A0000') = '1000', 'P3b : espace insécable';
  assert public.normalize_answer('Cœur') = 'coeur', 'P4 : ligature';
  assert public.normalize_answer('x = 2') = public.normalize_answer('x=2'), 'P5 : espaces autour des signes';
  assert public.normalize_answer('12') <> public.normalize_answer('1 2'), 'P6 : 1 2 n''est pas 12';
  assert public.quiz_is_right('choice', '[0,2]', '[2,0]'), 'P7 : ordre des cases indifférent';
  assert not public.quiz_is_right('choice', '[0,2]', '[0]'), 'P8 : réponse incomplète';
  assert not public.quiz_is_right('choice', '[0]', '[0,1]'), 'P9 : tout cocher ne suffit pas';
  assert not public.quiz_is_right('truefalse', 'true', null) and not public.quiz_is_right('short', '["a"]', '{"x":1}')
     and not public.quiz_is_right('truefalse', 'true', '"true"') and not public.quiz_is_right('short', '["a"]', '" "'), 'P10 : forme inattendue = faux';
end $$;

-- ---------- Création par l'intervenant du cours ----------
create table tests.p2 (k text primary key, v uuid);
grant all on tests.p2 to authenticated;
grant usage on schema tests to authenticated, anon;
select tests.login(:i1); set role authenticated;
insert into tests.p2 select 'quiz', public.save_quiz(:crs, jsonb_build_object('title', 'Quiz fractions', 'lesson_id', :l1, 'max_attempts', 2, 'questions', '[
  {"kind":"choice","prompt":"Quelles fractions valent un demi ?","choices":["2/4","1/3","3/6"],"correct":[2,0],"points":2,"explanation":"2/4 = 3/6 = 1/2"},
  {"kind":"truefalse","prompt":"1/2 est plus grand que 1/3","correct":true},
  {"kind":"short","prompt":"Écris 1/2 en nombre décimal","correct":["0,5"]}]'::jsonb));
do $$ declare q uuid := (select v from tests.p2 where k = 'quiz'); begin
  assert (select count(*) from public.quiz_questions where quiz_id = q) = 3, 'P11 : questions enregistrées';
  assert (select count(*) from public.quiz_answer_keys) = 3, 'P12 : l''intervenant lit les bonnes réponses';
  assert (select multiple from public.quiz_questions where quiz_id = q and position = 1), 'P13 : choix multiple détecté';
  assert not (select published from public.quizzes where id = q), 'P14 : un quiz naît en brouillon';
end $$;
select tests.should_fail(format('select public.save_quiz(%L, %L)', :crs, '{"title":"x","questions":[]}'));
select tests.should_fail(format('select public.save_quiz(%L, %L)', :crs, '{"title":"x","questions":[{"kind":"choice","prompt":"p","choices":["a","b"],"correct":[2]}]}'));
select tests.should_fail(format('select public.save_quiz(%L, %L)', :crs, '{"title":"x","questions":[{"kind":"choice","prompt":"p","choices":["a","b"],"correct":[]}]}'));
select tests.should_fail(format('select public.save_quiz(%L, %L)', :crs, '{"title":"x","questions":[{"kind":"short","prompt":"p","correct":[" . "]}]}'));
select tests.should_fail(format('select public.save_quiz(%L, %L)', :crs, '{"title":"x","questions":[{"kind":"truefalse","prompt":"p","correct":"oui"}]}'));
select tests.should_fail(format('select public.save_quiz(%L, %L)', :cr2, '{"title":"x","questions":[{"kind":"truefalse","prompt":"p","correct":true}]}'));
select tests.should_fail($q$insert into public.quizzes (course_id, title) values ('a7000000-0000-0000-0000-0000000000c1', 'direct')$q$);
select tests.should_fail($q$update public.quizzes set published = true$q$);
reset role;

-- ---------- Brouillon invisible, puis publication ----------
select tests.login(:s1); set role authenticated;
do $$ begin
  assert (select count(*) from public.quizzes) = 0 and (select count(*) from public.quiz_questions) = 0, 'P15 : brouillon invisible de l''élève';
end $$;
select tests.should_fail($q$select public.submit_quiz((select v from tests.p2 where k = 'quiz'), '{}')$q$);
select tests.should_fail($q$select public.publish_quiz((select v from tests.p2 where k = 'quiz'), true)$q$);
reset role;
select tests.login(:i2); set role authenticated;
select tests.should_fail($q$select public.publish_quiz((select v from tests.p2 where k = 'quiz'), true)$q$);
reset role;
select tests.login(:i1); set role authenticated;
select public.publish_quiz((select v from tests.p2 where k = 'quiz'), true);
select public.publish_quiz((select v from tests.p2 where k = 'quiz'), false);
select public.publish_quiz((select v from tests.p2 where k = 'quiz'), true);
reset role;
do $$ begin
  assert (select count(*) from public.notifications where type = 'quiz' and user_id::text like 'a7000000%') = 2, 'P16 : élèves prévenus une seule fois';
end $$;

-- ---------- L'élève répond ----------
select tests.login(:s1); set role authenticated;
do $$ declare q uuid := (select v from tests.p2 where k = 'quiz'); a uuid; r jsonb; begin
  assert (select count(*) from public.quiz_questions where quiz_id = q) = 3, 'P17 : questions visibles après publication';
  assert (select count(*) from public.quiz_answer_keys) = 0, 'P18 : bonnes réponses illisibles pour l''élève';
  a := public.submit_quiz(q, (select jsonb_object_agg(id, case position when 1 then '[0]'::jsonb when 2 then 'true' else '" 0.50 "' end) from public.quiz_questions where quiz_id = q));
  assert (select score = 2 and max_score = 4 and attempt_no = 1 from public.quiz_attempts where id = a), 'P19 : 2 points sur 4';
  r := public.quiz_review(a);
  assert not (r ->> 'revealed')::boolean and r::text not like '%explanation%' and r::text not like '%"correct"%', 'P20 : correction cachée tant qu''il reste une tentative';
  a := public.submit_quiz(q, (select jsonb_object_agg(id, case position when 1 then '[0,2]'::jsonb when 2 then 'true' else '"0,5"' end) from public.quiz_questions where quiz_id = q));
  assert (select score = 4 from public.quiz_attempts where id = a), 'P21 : sans faute';
  r := public.quiz_review(a);
  assert (r ->> 'revealed')::boolean and r::text like '%2/4 = 3/6%', 'P22 : correction après la dernière tentative';
  assert (select kind from public.my_activity() limit 1) = 'quiz', 'P23 : quiz dans l''historique';
end $$;
select tests.should_fail($q$select public.submit_quiz((select v from tests.p2 where k = 'quiz'), '{}')$q$);
select tests.should_fail($q$update public.quiz_attempts set score = 4$q$);
select tests.should_fail($q$insert into public.quiz_attempts (quiz_id, student_id, attempt_no, answers, results, score, max_score)
  values ((select v from tests.p2 where k = 'quiz'), 'a7000000-0000-0000-0000-000000000003', 9, '{}', '{}', 4, 4)$q$);
select tests.should_fail($q$select * from public.quiz_stats('a7000000-0000-0000-0000-0000000000c1')$q$);
select tests.should_fail($q$select * from public.quiz_student_results((select v from tests.p2 where k = 'quiz'))$q$);
select tests.should_fail($q$select * from public.course_quiz_progress('a7000000-0000-0000-0000-0000000000c1')$q$);
select tests.should_fail($q$select public.quiz_is_right('truefalse', 'true', 'true')$q$);
select tests.should_fail(format('select public.save_quiz(%L, %L)', :crs, '{"title":"x","questions":[{"kind":"truefalse","prompt":"p","correct":true}]}'));
delete from public.quizzes;
reset role;
do $$ begin
  assert (select count(*) from public.quizzes) = 1, 'P24 : un élève ne supprime pas un quiz';
end $$;
insert into tests.p2 select 'try', id from public.quiz_attempts where student_id = :s1 and attempt_no = 1;

-- ---------- Autres comptes ----------
select tests.login(:s3); set role authenticated;
do $$ begin
  assert (select count(*) from public.quiz_attempts) = 0, 'P25 : un camarade ne voit pas les résultats';
end $$;
select tests.should_fail($q$select public.quiz_review((select v from tests.p2 where k = 'try'))$q$);
reset role;
select tests.login(:s2); set role authenticated;
do $$ begin
  assert (select count(*) from public.quizzes) = 0, 'P26 : quiz invisible sans inscription au cours';
end $$;
select tests.should_fail($q$select public.submit_quiz((select v from tests.p2 where k = 'quiz'), '{}')$q$);
reset role;
select tests.login(:i2); set role authenticated;
do $$ begin
  assert (select count(*) from public.quizzes) + (select count(*) from public.quiz_attempts) + (select count(*) from public.quiz_answer_keys) = 0,
         'P27 : un autre intervenant ne voit rien';
end $$;
select tests.should_fail($q$select public.quiz_review((select v from tests.p2 where k = 'try'))$q$);
reset role;
set role anon;
select tests.should_fail($q$select * from public.quizzes$q$);
select tests.should_fail($q$select public.my_activity()$q$);
reset role;

-- ---------- Statistiques et modification après des tentatives ----------
select tests.login(:i1); set role authenticated;
do $$ declare q uuid := (select v from tests.p2 where k = 'quiz'); ids uuid[]; apres uuid[]; begin
  assert (select students = 1 and attempts = 2 and first_pct = 50 and best_pct = 100 from public.quiz_stats('a7000000-0000-0000-0000-0000000000c1')), 'P28 : statistiques du quiz';
  assert (select count(*) from public.quiz_student_results(q)) = 2, 'P29 : élèves sans tentative affichés';
  assert (select sum(correct) = 2 and sum(answered) = 3 from public.quiz_question_stats(q)), 'P30 : réussite par question (première tentative)';
  assert (select quizzes_done = 1 and quizzes_total = 1 from public.course_quiz_progress('a7000000-0000-0000-0000-0000000000c1')
          where student_id = 'a7000000-0000-0000-0000-000000000003'), 'P31 : progression par élève';
  assert (public.quiz_review((select v from tests.p2 where k = 'try')) ->> 'revealed')::boolean, 'P32 : l''intervenant voit toujours la correction';
  select array_agg(id order by position) into ids from public.quiz_questions where quiz_id = q;
  perform public.save_quiz('a7000000-0000-0000-0000-0000000000c1', jsonb_build_object('id', q, 'title', 'Quiz corrigé', 'questions', jsonb_build_array(
    jsonb_build_object('id', ids[2], 'kind', 'truefalse', 'prompt', '1/2 > 1/3 ?', 'correct', true),
    jsonb_build_object('id', ids[3], 'kind', 'short', 'prompt', 'Écris 1/2 en décimal', 'correct', jsonb_build_array('0,5', '.5')))));
  select array_agg(id order by position) into apres from public.quiz_questions where quiz_id = q;
  assert cardinality(apres) = 2 and apres[1] = ids[2] and apres[2] <> ids[3], 'P33 : énoncé retouché = même question ; réponse changée = nouvelle question';
  assert (select count(*) from public.quiz_attempts where quiz_id = q and max_score = 4) = 2, 'P34 : les notes obtenues ne bougent pas';
end $$;
reset role;

-- ---------- Favoris ----------
select tests.login(:s1); set role authenticated;
insert into public.favorites (kind, ref_id) values ('course', :crs), ('lesson', :l1);
insert into public.favorites (kind, ref_id) select 'quiz', v from tests.p2 where k = 'quiz';
do $$ begin
  assert (select count(*) from public.my_favorites()) = 3, 'P35 : favoris retrouvés';
end $$;
select tests.should_fail($q$insert into public.favorites (kind, ref_id) values ('lesson', 'a7000000-0000-0000-0000-0000000000d2')$q$);
select tests.should_fail($q$insert into public.favorites (user_id, kind, ref_id) values ('a7000000-0000-0000-0000-000000000005', 'course', 'a7000000-0000-0000-0000-0000000000c1')$q$);
reset role;
select tests.login(:adm); set role authenticated;
do $$ begin
  assert (select count(*) from public.favorites) = 0, 'P36 : même l''administration ne voit pas les favoris d''un élève';
end $$;
reset role;
select tests.login(null);
delete from public.lessons where id = :l1;
do $$ begin
  assert (select count(*) from public.favorites where user_id = 'a7000000-0000-0000-0000-000000000003') = 2, 'P37 : contenu supprimé retiré des favoris';
  assert (select lesson_id from public.quizzes where id = (select v from tests.p2 where k = 'quiz')) is null, 'P38 : le quiz survit à sa leçon';
end $$;

-- ---------- Signalements ----------
insert into public.messages (id, sender_id, course_id, body) values ('a7000000-0000-0000-0000-0000000000e1', :s3, :crs, 'Message déplacé');
insert into public.messages (id, sender_id, recipient_id, body) values
  ('a7000000-0000-0000-0000-0000000000e2', :i1, :s1, 'Message privé'), ('a7000000-0000-0000-0000-0000000000e3', :i1, :s3, 'Autre message privé');
select tests.login(:s1); set role authenticated;
insert into public.content_reports (kind, ref_id, reason, details) values ('message', 'a7000000-0000-0000-0000-0000000000e1', 'harcelement', ' Il insiste ');
insert into public.content_reports (kind, ref_id, reason) values ('message', 'a7000000-0000-0000-0000-0000000000e2', 'inapproprie');
select tests.should_fail($q$insert into public.content_reports (kind, ref_id, reason) values ('message', 'a7000000-0000-0000-0000-0000000000e1', 'autre')$q$);
select tests.should_fail($q$insert into public.content_reports (kind, ref_id, reason) values ('message', 'a7000000-0000-0000-0000-0000000000e3', 'autre')$q$);
select tests.should_fail($q$insert into public.content_reports (kind, ref_id, reason, reporter_id) values ('message', 'a7000000-0000-0000-0000-0000000000e2', 'autre', 'a7000000-0000-0000-0000-000000000005')$q$);
do $$ begin
  assert (select count(*) from public.content_reports) = 0, 'P39 : la file est réservée à l''administration';
end $$;
reset role;
select tests.login(:i1); set role authenticated;
do $$ begin
  assert (select count(*) from public.content_reports) = 0, 'P40 : l''intervenant signalé n''est pas informé';
end $$;
update public.content_reports set status = 'dismissed';
reset role;
delete from public.messages where id = 'a7000000-0000-0000-0000-0000000000e1';
select tests.login(:adm); set role authenticated;
do $$ begin
  assert (select count(*) from public.content_reports where status = 'open') = 2, 'P41 : l''administration voit les signalements, intacts';
  assert (select excerpt = 'Message déplacé' and details = 'Il insiste' and author_id = 'a7000000-0000-0000-0000-000000000005'
          from public.content_reports where reason = 'harcelement'), 'P42 : extrait conservé même si le message est effacé';
  assert exists (select 1 from public.notifications where type = 'report' and title = 'Signalement urgent'), 'P43 : administration prévenue';
  update public.content_reports set status = 'resolved' where reason = 'harcelement';
  assert (select handled_by = 'a7000000-0000-0000-0000-000000000006' and handled_at is not null from public.content_reports where reason = 'harcelement'), 'P44 : traitement daté';
end $$;
select tests.should_fail($q$update public.content_reports set excerpt = 'modifié'$q$);
select tests.should_fail($q$select public.reports_cleanup()$q$);
reset role;

-- Limite quotidienne et durée de conservation
select tests.login(null);
insert into public.content_reports (reporter_id, kind, ref_id, reason) select :s3, 'message', gen_random_uuid(), 'autre' from generate_series(1, 20);
select tests.should_fail($q$insert into public.content_reports (reporter_id, kind, ref_id, reason) values ('a7000000-0000-0000-0000-000000000005', 'message', gen_random_uuid(), 'autre')$q$);
alter table public.content_reports disable trigger content_reports_fill;
update public.content_reports set handled_at = now() - interval '13 months' where reason = 'harcelement';
alter table public.content_reports enable trigger content_reports_fill;
select public.reports_cleanup();
do $$ begin
  assert not exists (select 1 from public.content_reports where reason = 'harcelement'), 'P45 : signalement traité effacé après 12 mois';
end $$;

-- Suppression d'un compte élève : ses tentatives et favoris partent avec lui
delete from auth.users where id = :s1;
do $$ begin
  assert (select count(*) from public.quiz_attempts) + (select count(*) from public.favorites) = 0, 'P46 : rien ne reste du compte supprimé';
  assert (select count(*) from public.content_reports where reporter_id is null) = 1, 'P47 : son signalement reste, sans son nom';
  raise notice 'OK  quiz corrigés par la base, favoris privés, historique, signalements réservés à l''administration';
end $$;
drop table tests.p2;
\echo '=== Tests quiz, favoris et signalements réussis ==='
