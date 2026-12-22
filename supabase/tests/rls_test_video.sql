-- =====================================================================
-- Tests de la migration 29 : cours vidéo.
-- Prof i1 (cours de 6e), prof i2 (sans lien), élève s1 (6e, inscrit), s2 (Terminale), admin, i3 (candidature non validée)
-- =====================================================================
\set ON_ERROR_STOP on
\set QUIET on

\set i1  '''ac000000-0000-0000-0000-000000000001'''
\set i2  '''ac000000-0000-0000-0000-000000000002'''
\set i3  '''ac000000-0000-0000-0000-000000000003'''
\set s1  '''ac000000-0000-0000-0000-000000000004'''
\set s2  '''ac000000-0000-0000-0000-000000000005'''
\set adm '''ac000000-0000-0000-0000-000000000006'''

reset role;
select tests.login(null);
insert into auth.users (id, email, raw_user_meta_data) values
  (:i1, 'v-i1@test.sn', '{"role":"instructor","first_name":"Prof","last_name":"Vidéo"}'),
  (:i2, 'v-i2@test.sn', '{"role":"instructor","first_name":"Autre","last_name":"Prof"}'),
  (:i3, 'v-i3@test.sn', '{"role":"instructor","first_name":"Pas","last_name":"Validé"}'),
  (:adm, 'v-adm@test.sn', '{"role":"instructor","first_name":"Admin","last_name":"Vidéo"}'),
  (:s1, 'v-s1@test.sn', format('{"role":"student","first_name":"Awa","last_name":"Six","class_id":%s}', (select id from public.classes where code = '6E'))::jsonb),
  (:s2, 'v-s2@test.sn', format('{"role":"student","first_name":"Bou","last_name":"Term","class_id":%s}', (select id from public.classes where code = 'TLE'))::jsonb);
update public.profiles set status = 'active' where id in (:i1, :i2, :adm, :s1, :s2);
update public.instructors set application_status = 'approved' where profile_id in (:i1, :i2);
update public.profiles set role = 'admin' where id = :adm;
insert into public.courses (id, title, class_id, subject_id, instructor_id, status) values
  ('ac000000-0000-0000-0000-0000000000c1', 'Fractions', (select id from public.classes where code = '6E'), (select id from public.subjects where name = 'Mathématiques'), :i1, 'published'),
  ('ac000000-0000-0000-0000-0000000000c2', 'Autre cours', (select id from public.classes where code = '6E'), (select id from public.subjects where name = 'Mathématiques'), :i2, 'published');
insert into public.enrollments (course_id, student_id, status) values ('ac000000-0000-0000-0000-0000000000c1', :s1, 'active');
insert into public.lessons (id, course_id, title, content, published) values
  ('ac000000-0000-0000-0000-0000000000d1', 'ac000000-0000-0000-0000-0000000000c1', 'Leçon 1', 'x', true),
  ('ac000000-0000-0000-0000-0000000000d2', 'ac000000-0000-0000-0000-0000000000c2', 'Leçon d''un autre cours', 'x', true);

grant usage on schema tests to authenticated, anon;
/* Vrai si l'ordre est refusé : erreur, ou aucune ligne touchée */
create or replace function tests.refuse(q text) returns boolean language plpgsql as $$
declare n bigint;
begin
  execute q; get diagnostics n = row_count; return n = 0;
exception when others then return true; end $$;
create or replace function tests.v(n integer) returns uuid language sql immutable as $$ select ('ac000000-0000-0000-0000-0000000000e' || n)::uuid $$;
grant execute on function tests.refuse(text), tests.v(integer) to authenticated, anon;

-- ---------- Sans connexion : rien ----------
set role anon;
do $$ begin
  assert tests.refuse('select * from public.videos') and tests.refuse('select * from public.video_progress') and tests.refuse('select * from public.video_paths'), 'V1 : tables fermées sans connexion';
  assert tests.refuse('select * from public.recommended_videos()') and tests.refuse('select * from public.video_stats()'), 'V2 : fonctions fermées sans connexion';
end $$;
reset role;

-- ---------- L'intervenant prépare ses vidéos ----------
select tests.login(:i1); set role authenticated;
insert into public.videos (id, title, source, youtube_id, class_id, subject_id, chapter)
  select tests.v(1), 'Les fractions en vidéo', 'youtube', 'abcdefghijk', c.id, s.id, 'Fractions' from public.classes c, public.subjects s where c.code = '6E' and s.name = 'Mathématiques';
insert into public.videos (id, title, source, class_id, subject_id, visibility)
  select tests.v(2), 'Vidéo de ma classe', 'upload', c.id, s.id, 'courses' from public.classes c, public.subjects s where c.code = '6E' and s.name = 'Mathématiques';
insert into storage.objects (bucket_id, name) values ('videos', tests.v(2) || '/video.mp4'), ('videos', tests.v(2) || '/oublie.mp4');
do $$
declare ins text := 'insert into public.videos (title, source, youtube_id, class_id, subject_id, status) select ''Essai'', ''youtube'', %L, c.id, s.id, %L from public.classes c, public.subjects s where c.code = ''6E'' and s.name = ''Mathématiques''';
begin
  assert tests.refuse(format(ins, 'abcdefghijk', 'published')), 'V3 : un intervenant ne publie pas sans validation';
  assert tests.refuse(format(ins, 'abcdefghijk', 'approved')), 'V4 : ni ne s''approuve';
  assert tests.refuse(format(ins, 'javascript:', 'draft')), 'V5 : identifiant YouTube vérifié';
  assert tests.refuse('update public.videos set status = ''pending'' where id = tests.v(2)'), 'V6 : pas de soumission sans fichier';
  assert tests.refuse('update public.videos set file_path = ''autre/video.mp4'' where id = tests.v(2)'), 'V7 : fichier dans le dossier de la vidéo seulement';
  assert tests.refuse('update public.videos set status = ''published'' where id = tests.v(1)'), 'V8 : brouillon vers publiée refusé';
  assert tests.refuse('update public.videos set author_id = ''ac000000-0000-0000-0000-000000000002'' where id = tests.v(1)') or (select author_id from public.videos where id = tests.v(1)) = auth.uid(), 'V9 : auteur fixe';
end $$;
update public.videos set file_path = tests.v(2) || '/video.mp4', status = 'pending' where id = tests.v(2);
update public.videos set status = 'pending' where id = tests.v(1);
insert into public.video_courses (video_id, course_id, lesson_id) values (tests.v(2), 'ac000000-0000-0000-0000-0000000000c1', 'ac000000-0000-0000-0000-0000000000d1');
insert into public.video_resources (video_id, kind, title, body) values (tests.v(2), 'exercise', 'Exercice', 'Calculer 1/2 + 1/4');
do $$ begin
  assert tests.refuse('insert into public.video_courses (video_id, course_id) values (tests.v(1), ''ac000000-0000-0000-0000-0000000000c2'')'), 'V10 : pas d''association au cours d''un autre';
  assert tests.refuse('update public.video_courses set lesson_id = ''ac000000-0000-0000-0000-0000000000d2'' where video_id = tests.v(2)'), 'V11 : leçon du même cours seulement';
  assert tests.refuse('update public.videos set status = ''approved'' where id = tests.v(1)'), 'V12 : en attente vers approuvée réservé à l''administration';
  assert tests.refuse('delete from public.videos where id = tests.v(1)'), 'V13 : pas de suppression une fois soumise';
  assert tests.refuse('delete from storage.objects where bucket_id = ''videos'' and name = tests.v(2) || ''/video.mp4'''), 'V14 : fichier soumis verrouillé';
  assert not tests.refuse('delete from storage.objects where bucket_id = ''videos'' and name = tests.v(2) || ''/oublie.mp4'''), 'V15 : fichier non utilisé supprimable';
end $$;
reset role;
do $$ begin
  assert (select count(*) from public.notifications where type = 'video_review' and user_id = 'ac000000-0000-0000-0000-000000000006') = 2, 'V16 : administration prévenue';
end $$;

-- ---------- Les autres ne voient rien avant publication ----------
select tests.login(:s1); set role authenticated;
do $$ begin
  assert (select count(*) from public.videos where id in (tests.v(1), tests.v(2))) = 0, 'V17 : élève, vidéos non publiées invisibles';
  assert (select count(*) from public.video_courses) = 0 and (select count(*) from public.video_resources) = 0, 'V18 : ni associations ni ressources';
  assert (select count(*) from storage.objects where bucket_id = 'videos') = 0, 'V19 : ni fichiers';
  assert tests.refuse('insert into public.videos (title, source, youtube_id, class_id, subject_id) values (''Élève'', ''youtube'', ''abcdefghijk'', 1, 1)'), 'V20 : un élève ne publie pas';
  assert tests.refuse('select public.save_video_progress(tests.v(1), 5, 100, 5)'), 'V21 : pas de suivi d''une vidéo invisible';
  assert tests.refuse('insert into storage.objects (bucket_id, name) values (''videos'', tests.v(2) || ''/pirate.mp4'')'), 'V22 : pas d''envoi de fichier';
end $$;
reset role;
select tests.login(:i2); set role authenticated;
do $$ begin
  assert (select count(*) from public.videos where id in (tests.v(1), tests.v(2))) = 0, 'V23 : autre intervenant';
  assert tests.refuse('update public.videos set title = ''Piratée'' where id = tests.v(1)') and tests.refuse('insert into public.video_resources (video_id, kind, title, body) values (tests.v(1), ''document'', ''x'', ''x'')'), 'V24 : chacun ses publications';
  assert tests.refuse('insert into public.video_courses (video_id, course_id) values (tests.v(2), ''ac000000-0000-0000-0000-0000000000c2'')'), 'V25 : pas d''accès par association';
end $$;
reset role;
select tests.login(:i3); set role authenticated;
do $$ begin
  assert tests.refuse('insert into public.videos (title, source, youtube_id, class_id, subject_id) values (''Candidat'', ''youtube'', ''abcdefghijk'', 1, 1)'), 'V26 : candidature non validée';
  assert (select count(*) from public.videos) = 0, 'V27 : compte non actif';
end $$;
reset role;

-- ---------- Décisions de l'administration ----------
select tests.login(:adm); set role authenticated;
do $$ begin assert tests.refuse('update public.videos set status = ''rejected'' where id = tests.v(1)'), 'V28 : refus avec motif'; end $$;
update public.videos set status = 'rejected', review_note = 'Son inaudible' where id = tests.v(1);
update public.videos set status = 'published' where id = tests.v(2);
reset role;
do $$ begin
  assert (select body from public.notifications where type = 'video_status' and link = '/videos/' || tests.v(1)) like '%Son inaudible', 'V29 : auteur prévenu du motif';
  assert (select count(*) from public.notifications where type = 'video' and link = '/videos/' || tests.v(2)) = 1
     and (select user_id from public.notifications where type = 'video' and link = '/videos/' || tests.v(2)) = 'ac000000-0000-0000-0000-000000000004', 'V30 : seul l''élève inscrit est prévenu, une fois';
  assert (select reviewed_by from public.videos where id = tests.v(2)) = 'ac000000-0000-0000-0000-000000000006', 'V31 : décision signée';
end $$;
select tests.login(:i1); set role authenticated;
update public.videos set review_note = 'effacé', reviewed_by = null, status = 'pending' where id = tests.v(1);
reset role;
select tests.login(:adm); set role authenticated;
update public.videos set status = 'approved' where id = tests.v(1);
reset role;
select tests.login(:i1); set role authenticated;
update public.videos set status = 'published' where id = tests.v(1);
do $$ begin assert (select status = 'published' and published_at is not null from public.videos where id = tests.v(1)), 'V32 : approuvée, puis publiée par son auteur'; end $$;
reset role;

-- ---------- Visibilité : tout le monde, ou cours associés ----------
select tests.login(:s2); set role authenticated;
do $$ begin
  assert (select count(*) from public.videos where id = tests.v(1)) = 1, 'V33 : vidéo ouverte à tous';
  assert (select count(*) from public.videos where id = tests.v(2)) = 0 and (select count(*) from public.video_resources where video_id = tests.v(2)) = 0, 'V34 : vidéo réservée au cours';
  assert (select count(*) from storage.objects where bucket_id = 'videos') = 0, 'V35 : fichier réservé au cours';
end $$;
reset role;
select tests.login(:s1); set role authenticated;
do $$ begin
  assert (select count(*) from public.videos where id in (tests.v(1), tests.v(2))) = 2 and (select count(*) from public.video_resources) = 1 and (select count(*) from public.video_courses) = 1, 'V36 : élève inscrit';
  assert (select count(*) from storage.objects where bucket_id = 'videos') = 1, 'V37 : fichier lisible';
  assert tests.refuse('update public.videos set title = ''x'' where id = tests.v(1)') and tests.refuse('delete from public.videos where id = tests.v(1)'), 'V38 : lecture seule';
end $$;

-- ---------- Suivi personnel ----------
do $$ begin
  assert not public.save_video_progress(tests.v(1), 95, 100, 5000), 'V39 : avancer le curseur ne termine pas la vidéo';
  assert (select watched_s from public.video_progress where video_id = tests.v(1)) = 30, 'V40 : temps regardé borné';
  assert tests.refuse('update public.video_progress set completed = true') and tests.refuse('insert into public.video_progress (user_id, video_id, completed) values (auth.uid(), tests.v(2), true)'), 'V41 : écriture par la fonction seulement';
end $$;
reset role;
update public.video_progress set updated_at = now() - interval '60 seconds' where video_id = tests.v(1);
select tests.login(:s1); set role authenticated;
do $$ begin
  assert public.save_video_progress(tests.v(1), 85, 100, 60), 'V42 : terminée après 80 % regardés';
  assert public.save_video_progress(tests.v(1), 3, 100, 1), 'V43 : reste terminée';
  assert (select count(*) from public.my_activity(20) where kind = 'video') = 1, 'V44 : activité récente';
  insert into public.favorites (user_id, kind, ref_id) values (auth.uid(), 'video', tests.v(1));
  assert (select count(*) from public.my_favorites() where kind = 'video') = 1, 'V45 : favori';
  assert (select count(*) from public.recommended_videos() where video_id = tests.v(2) and reason like 'Vous suivez%') = 1
     and (select count(*) from public.recommended_videos() where video_id = tests.v(1)) = 0, 'V46 : recommandation expliquée, sans la vidéo déjà vue';
  insert into public.content_reports (kind, ref_id, reason) values ('video', tests.v(1), 'erreur');
end $$;
reset role;
do $$ begin
  assert (select author_id from public.content_reports where kind = 'video') = 'ac000000-0000-0000-0000-000000000001', 'V47 : signalement complété';
  assert (select count(*) from public.doc_sources where kind = 'video' and ref_id in (tests.v(1), tests.v(2))) = 2, 'V48 : contenu proposé à l''assistant';
end $$;
select tests.login(:adm); set role authenticated;
do $$ begin
  assert (select count(*) from public.video_progress) = 0, 'V49 : même l''administration ne lit pas le suivi d''un élève';
  assert (select viewers = 1 and completions = 1 from public.video_stats() where video_id = tests.v(1)), 'V50 : totaux anonymes';
end $$;
reset role;
select tests.login(:i2); set role authenticated;
do $$ begin
  assert (select count(*) from public.video_stats()) = 0 and (select count(*) from public.video_progress) = 0, 'V51 : statistiques de ses vidéos seulement';
  insert into public.video_courses (video_id, course_id) values (tests.v(1), 'ac000000-0000-0000-0000-0000000000c2');
  assert (select count(*) from public.video_courses where video_id = tests.v(1)) = 1, 'V52 : une vidéo publiée sert dans un autre cours';
end $$;
reset role;

-- ---------- Modifier une vidéo publiée ----------
select tests.login(:i1); set role authenticated;
update public.videos set chapter = 'Nombres' where id = tests.v(1);
do $$ begin assert (select status from public.videos where id = tests.v(1)) = 'published', 'V53 : le classement se corrige sans nouvelle validation'; end $$;
update public.videos set youtube_id = 'zzzzzzzzzzz' where id = tests.v(1);
do $$ begin
  assert (select status from public.videos where id = tests.v(1)) = 'pending', 'V54 : contenu changé, nouvelle validation';
  assert tests.refuse('select public.save_video_path(null, ''Parcours'', null, 1::smallint, 1::smallint, array[]::uuid[])'), 'V55 : parcours vide';
end $$;

-- ---------- Parcours ----------
create temp table parcours as select public.save_video_path(null, 'Les fractions pas à pas', null, (select class_id from public.videos where id = tests.v(2)),
  (select subject_id from public.videos where id = tests.v(2)), array[tests.v(2), tests.v(1)]) as id;
grant select on parcours to authenticated;
do $$ begin
  assert tests.refuse('update public.video_paths set published = true'), 'V56 : parcours publié par l''administration';
  assert (select array_agg(video_id order by position) from public.video_path_items) = array[tests.v(2), tests.v(1)], 'V57 : ordre gardé';
end $$;
reset role;
grant select on parcours to authenticated;
select tests.login(:adm); set role authenticated;
update public.video_paths set published = true where id = (select id from parcours);
reset role;
select tests.login(:s1); set role authenticated;
do $$ begin
  assert (select count(*) from public.video_paths) = 1 and (select count(*) from public.video_path_items) = 1, 'V58 : parcours visible, sans la vidéo dépubliée';
  assert tests.refuse('select public.save_video_path(null, ''Élève'', null, 1::smallint, 1::smallint, array[tests.v(2)])'), 'V59 : un élève ne crée pas de parcours';
end $$;
reset role;
select tests.login(:i1); set role authenticated;
select public.save_video_path((select id from parcours), 'Les fractions, version 2', null, (select class_id from public.videos where id = tests.v(2)), (select subject_id from public.videos where id = tests.v(2)), array[tests.v(2)]);
do $$ begin
  assert not (select published from public.video_paths), 'V60 : parcours modifié, relecture';
  assert not tests.refuse('update public.videos set status = ''archived'' where id = tests.v(2)'), 'V61 : archivage par l''auteur';
end $$;
reset role;

-- ---------- Documents changés après validation ----------
reset role; select tests.login(null);
insert into public.videos (id, title, source, youtube_id, class_id, subject_id, author_id, status)
  select tests.v(8), 'Vidéo avec PDF', 'youtube', 'abcdefghijz', c.id, s.id, :i1, 'published' from public.classes c, public.subjects s where c.code = '6E' and s.name = 'Mathématiques';
insert into public.video_resources (video_id, kind, title, file_path) values (tests.v(8), 'document', 'Résumé', tests.v(8) || '/resume.pdf');
insert into storage.objects (bucket_id, name) values ('videos', tests.v(8) || '/resume.pdf');
select tests.login(:i1); set role authenticated;
do $$ begin
  assert (select status from public.videos where id = tests.v(8)) = 'published', 'V66 : départ';
  assert tests.refuse('delete from storage.objects where name = tests.v(8) || ''/resume.pdf'''), 'V67 : PDF validé non remplaçable sous le même nom';
  insert into public.video_resources (video_id, kind, title, body) values (tests.v(8), 'document', 'Ajout', 'x');
  assert (select status from public.videos where id = tests.v(8)) = 'pending', 'V68 : document ajouté, nouvelle validation';
end $$;
select tests.login(:adm);
do $$ begin
  update public.videos set status = 'published' where id = tests.v(8);
  update public.video_resources set body = 'y' where video_id = tests.v(8) and title = 'Ajout';
  assert (select status from public.videos where id = tests.v(8)) = 'published', 'V69 : l''administration corrige sans dépublier';
  delete from public.videos where id = tests.v(8);
end $$;
reset role; select tests.login(null);
delete from storage.objects where name = tests.v(8) || '/resume.pdf';

-- ---------- Fonctions internes, quota YouTube, suppression ----------
set role authenticated;
do $$ begin
  assert tests.refuse('select public.youtube_consume(auth.uid(), 5, 50)') and tests.refuse('select public.video_notify_students(tests.v(1))') and tests.refuse('select * from public.youtube_cache'), 'V62 : fonctions internes';
end $$;
reset role;
do $$ begin
  assert public.youtube_consume('ac000000-0000-0000-0000-000000000001', 1, 50) and not public.youtube_consume('ac000000-0000-0000-0000-000000000001', 1, 50)
     and not public.youtube_consume('ac000000-0000-0000-0000-000000000002', 5, 1), 'V63 : quota par personne et total';
  delete from public.youtube_usage;
end $$;
select tests.login(:adm); set role authenticated;
delete from public.videos where id = tests.v(1);
reset role;
do $$ begin
  assert (select count(*) from public.favorites where kind = 'video') = 0 and (select count(*) from public.doc_sources where ref_id = tests.v(1)) = 0
     and (select count(*) from public.video_progress where video_id = tests.v(1)) = 0, 'V64 : suppression sans reste';
end $$;
select tests.login(null);
delete from public.courses where instructor_id = :i1;
delete from auth.users where id = :i1;
do $$ begin
  assert (select author_id is null from public.videos where id = tests.v(2)), 'V65 : auteur supprimé, vidéo gardée sans nom';
  raise notice 'OK  cours vidéo : publication après validation, fichiers et suivi protégés, parcours, quota';
end $$;
\echo === Tests cours vidéo (migration 29) réussis ===
