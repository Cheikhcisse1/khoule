-- =====================================================================
-- Tests de l'assistant avec sources (migrations 25 et 26) : un morceau de document n'est
-- visible (et retrouvé par la recherche) que par ceux qui peuvent lire le contenu d'origine.
-- Prof i1 (cours de 6e publié), élève s1 (6e, inscrit), élève s2 (Terminale)
-- =====================================================================
\set ON_ERROR_STOP on
\set QUIET on

\set i1 '''a9000000-0000-0000-0000-000000000001'''
\set s1 '''a9000000-0000-0000-0000-000000000002'''
\set s2 '''a9000000-0000-0000-0000-000000000003'''
\set crs '''a9000000-0000-0000-0000-0000000000c1'''
\set l1  '''a9000000-0000-0000-0000-0000000000d1'''
\set l2  '''a9000000-0000-0000-0000-0000000000d2'''
\set d6  '''a9000000-0000-0000-0000-0000000000e1'''
\set dt  '''a9000000-0000-0000-0000-0000000000e2'''

reset role;
select tests.login(null);

insert into auth.users (id, email, raw_user_meta_data) values
  (:i1, 'rag-prof@test.sn', '{"role":"instructor","first_name":"Prof","last_name":"Rag"}'),
  (:s1, 'rag-s1@test.sn', format('{"role":"student","first_name":"Sokhna","last_name":"Six","class_id":%s,"guardian_consent":true}',
        (select id from public.classes where code = '6E'))::jsonb),
  (:s2, 'rag-s2@test.sn', format('{"role":"student","first_name":"Modou","last_name":"Term","class_id":%s}',
        (select id from public.classes where code = 'TLE'))::jsonb);
update public.profiles set status = 'active' where id in (:i1, :s1, :s2);
update public.instructors set application_status = 'approved' where profile_id = :i1;

insert into public.courses (id, title, class_id, subject_id, instructor_id, status) values
  (:crs, 'Fractions en 6e', (select id from public.classes where code = '6E'),
   (select id from public.subjects where name = 'Mathématiques'), :i1, 'published');
insert into public.enrollments (course_id, student_id, status) values (:crs, :s1, 'active');
insert into public.lessons (id, course_id, title, content, published) values
  (:l1, :crs, 'Additionner des fractions', 'Pour additionner deux fractions, on les met au même dénominateur.', true),
  (:l2, :crs, 'Brouillon', 'Leçon pas encore publiée.', false);
insert into public.library_documents (id, title, kind, class_id, subject_id, file_path, uploaded_by) values
  (:d6, 'Annale 6e', 'annale', (select id from public.classes where code = '6E'),
   (select id from public.subjects where name = 'Mathématiques'), 'x/annale6.pdf', :i1),
  (:dt, 'Annale Terminale', 'annale', (select id from public.classes where code = 'TLE'),
   (select id from public.subjects where name = 'Mathématiques'), 'x/annaleT.pdf', :i1);

do $$ begin
  assert (select count(*) from public.doc_sources where ref_id::text like 'a9000000%' and status = 'pending') = 4,
         'R1 : chaque nouveau contenu est mis en attente d''indexation';
end $$;

-- L'Edge Function (clé service) écrit les morceaux : simulé ici hors RLS
create function tests.vec(x real) returns extensions.vector language sql as $$
  select (array[x] || array_fill(0.01::real, array[383]))::extensions.vector
$$;
insert into public.doc_chunks (source_id, position, page, content, embedding)
select s.id, 0, case when s.kind = 'library' then 1 end,
       s.title || ' : fractions, dénominateur commun, exercices corrigés', tests.vec(case s.kind when 'lesson' then 1 else 0.5 end)
from public.doc_sources s where s.ref_id::text like 'a9000000%';
update public.doc_sources set status = 'indexed', chunk_count = 1 where ref_id::text like 'a9000000%';

-- ---------- Élève de 6e inscrit au cours ----------
select tests.login(:s1); set role authenticated;
do $$ begin
  assert (select count(*) from public.doc_chunks) = 2, 'R2 : l''élève voit la leçon publiée et l''annale de sa classe';
  assert not exists (select 1 from public.doc_sources where ref_id = 'a9000000-0000-0000-0000-0000000000d2'),
         'R3 : une leçon non publiée reste invisible';
  assert not exists (select 1 from public.doc_sources where ref_id = 'a9000000-0000-0000-0000-0000000000e2'),
         'R4 : l''annale d''une autre classe reste invisible';
  assert (select count(*) from public.match_doc_chunks(tests.vec(1), 'fractions dénominateur', 6)) = 2,
         'R5 : la recherche ne renvoie que ce que l''élève peut lire';
  assert (select kind from public.match_doc_chunks(tests.vec(1), 'fractions', 6) limit 1) = 'lesson',
         'R6 : le morceau le plus proche arrive en premier';
  assert (select count(*) from public.match_doc_chunks(tests.vec(1), 'fractions', 6,
          (select id from public.doc_sources where ref_id = 'a9000000-0000-0000-0000-0000000000e1'))) = 1,
         'R7 : la recherche peut être limitée à un seul document';
  assert (select course_id from public.doc_source_links(array(select id from public.doc_sources where kind = 'lesson')))
         = 'a9000000-0000-0000-0000-0000000000c1', 'R8 : lien vers le cours de la leçon citée';
  assert (select count(*) from public.doc_index_stats()) = 0, 'R9 : l''état de l''indexation est réservé à l''admin';
end $$;
select tests.should_fail($q$insert into public.doc_chunks (source_id, position, content, embedding)
  select id, 9, 'injecté', tests.vec(1) from public.doc_sources limit 1$q$);
select tests.should_fail($q$update public.doc_sources set title = 'piraté'$q$);
select tests.should_fail($q$delete from public.doc_chunks$q$);
reset role;

-- Passage lu mais pas encore traité (embedding vide) : absent de la recherche, même par mots-clés
insert into public.doc_chunks (source_id, position, content)
select id, 1, 'fractions fractions fractions en attente' from public.doc_sources where ref_id = :l1;
select tests.login(:s1); set role authenticated;
do $$ begin
  assert not exists (select 1 from public.match_doc_chunks(tests.vec(1), 'fractions attente', 12) where content like '%en attente'),
         'R17 : un passage sans embedding n''est pas proposé';
end $$;
reset role;
delete from public.doc_chunks where embedding is null;
update public.doc_sources set next_page = null, attempts = 2 where ref_id = :l1;

-- ---------- Élève de Terminale, non inscrit ----------
select tests.login(:s2); set role authenticated;
do $$ begin
  assert (select count(*) from public.doc_chunks) = 1, 'R10 : l''élève de Terminale ne voit que l''annale de sa classe';
  assert (select title from public.match_doc_chunks(tests.vec(1), 'fractions', 6) limit 1) = 'Annale Terminale',
         'R11 : sa recherche ne remonte rien du cours de 6e';
end $$;
reset role;

-- ---------- Intervenant ----------
select tests.login(:i1); set role authenticated;
do $$ begin
  assert (select count(*) from public.doc_sources where kind = 'lesson') = 2, 'R12 : l''intervenant voit ses deux leçons';
end $$;
reset role;

-- ---------- Cycle de vie ----------
select tests.login(null);
update public.lessons set content = 'Nouvelle version de la leçon.' where id = :l1;
update public.lessons set position = 3 where id = :l2;
do $$ begin
  assert (select status from public.doc_sources where ref_id = 'a9000000-0000-0000-0000-0000000000d1') = 'pending',
         'R13 : une leçon modifiée repart en indexation';
  assert (select next_page = 1 and attempts = 0 from public.doc_sources where ref_id = 'a9000000-0000-0000-0000-0000000000d1'),
         'R18 : elle est relue depuis la première page';
  assert (select status from public.doc_sources where ref_id = 'a9000000-0000-0000-0000-0000000000d2') = 'indexed',
         'R14 : un simple déplacement ne relance pas l''indexation';
end $$;
delete from public.library_documents where id = :d6;
do $$ begin
  assert not exists (select 1 from public.doc_sources where ref_id = 'a9000000-0000-0000-0000-0000000000e1'),
         'R15 : un document supprimé quitte l''index';
  assert (select count(*) from public.doc_chunks c join public.doc_sources s on s.id = c.source_id
          where s.ref_id::text like 'a9000000%') = 3, 'R16 : ses morceaux sont supprimés avec lui';
end $$;
insert into public.ai_messages (user_id, mode, role, content, sources)
values (:s1, 'tutor', 'assistant', 'Réponse [1]', '[{"n":1,"title":"Additionner des fractions"}]');
select tests.should_fail($q$insert into public.ai_messages (user_id, mode, role, content, sources)
  values ('a9000000-0000-0000-0000-000000000002', 'tutor', 'assistant', 'x', '{"n":1}')$q$);

do $$ begin
  raise notice 'OK  assistant avec sources : morceaux visibles selon le contenu d''origine, recherche filtrée, index tenu à jour';
end $$;
\echo '=== Tests assistant avec sources réussis ==='
