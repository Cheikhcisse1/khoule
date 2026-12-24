-- =====================================================================
-- Tests du CRM, lot 2 (migrations 30 à 32). Exécuté en dernier : réutilise les écoles de rls_test_ecoles.sql
-- et compare les droits de lecture des profils pour tous les comptes créés par les autres fichiers.
-- =====================================================================
\set ON_ERROR_STOP on
\set QUIET on

\set sup  '''ad000000-0000-0000-0000-000000000001'''
\set adm  '''ad000000-0000-0000-0000-000000000002'''
\set adm3 '''ad000000-0000-0000-0000-000000000003'''
\set ens  '''ad000000-0000-0000-0000-000000000004'''
\set att  '''ad000000-0000-0000-0000-000000000005'''
\set sus  '''ad000000-0000-0000-0000-000000000006'''
\set el   '''ad000000-0000-0000-0000-000000000007'''
\set et   '''ad000000-0000-0000-0000-000000000008'''
\set crs  '''ad000000-0000-0000-0000-0000000000c1'''
\set dA   '''d1000000-0000-0000-0000-000000000001'''
\set rA   '''d1000000-0000-0000-0000-000000000002'''
\set dB   '''d1000000-0000-0000-0000-000000000003'''

reset role;
select tests.login(null);
select set_config('request.jwt.claims', '', false);

create function tests.aal2(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', '{"aal":"aal2"}', false), set_config('request.jwt.claim.sub', p::text, false)
$$;
create function tests.aal1(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', '{"aal":"aal1"}', false), set_config('request.jwt.claim.sub', p::text, false)
$$;
-- Refusé, pour la raison attendue
create function tests.refused(q text, p_like text) returns boolean language plpgsql as $$
begin
  execute q;
  return false;
exception when others then
  if sqlerrm not like p_like then raise exception 'Refusé, mais pour une autre raison : %', sqlerrm; end if;
  return true;
end $$;
-- Lecture du journal par le propriétaire de la base, pour contrôler ce qui a été écrit
create function tests.logged(p_action text, p_person uuid default null) returns bigint language sql security definer as $$
  select count(*) from public.audit_log where action = p_action and (p_person is null or person_id = p_person)
$$;
grant execute on all functions in schema tests to authenticated, anon;
grant usage on schema tests to anon;

insert into auth.users (id, email, raw_user_meta_data) values
  (:sup,  'sup@test.sn',  '{"role":"instructor","first_name":"Sokhna","last_name":"Super"}'),
  (:adm,  'adm@test.sn',  '{"role":"instructor","first_name":"Alioune","last_name":"Admin"}'),
  (:adm3, 'adm3@test.sn', '{"role":"instructor","first_name":"Aïssatou","last_name":"Admin"}'),
  (:ens,  'ens@test.sn',  '{"role":"instructor","first_name":"Éric","last_name":"Enseignant"}'),
  (:att,  'att@test.sn',  '{"role":"student","first_name":"Anta","last_name":"Attente"}'),
  (:sus,  'sus@test.sn',  '{"role":"student","first_name":"Samba","last_name":"Suspendu"}'),
  (:el,   'el@test.sn',   format('{"role":"student","first_name":"Ndèye","last_name":"Guèye","class_id":%s,"school_id":"5c000000-0000-0000-0000-00000000000a","guardian_name":"M. Guèye","guardian_phone":"770000099"}',
          (select id from public.classes where code = '6E'))::jsonb),
  (:et,   'et@test.sn',   format('{"role":"student","first_name":"Omar","last_name":"Diop","class_id":%s}',
          (select id from public.classes where cycle = 'superieur' order by sort_order limit 1))::jsonb);
update public.profiles set status = 'active' where id in (:sup, :adm, :adm3, :ens, :el, :et);
update public.profiles set status = 'suspended' where id = :sus;
update public.profiles set role = 'admin' where id in (:sup, :adm, :adm3);
update public.instructors set application_status = 'approved' where profile_id = :ens;
update public.students set school_status = 'approved' where profile_id = :el;
delete from public.platform_staff;

-- ---------- Avant toute désignation : rien ne change pour les administrateurs ----------
select tests.aal1(:adm); set role authenticated;
update public.profiles set status = 'suspended' where id = 'ad000000-0000-0000-0000-000000000003';
update public.profiles set status = 'active' where id = 'ad000000-0000-0000-0000-000000000003';
do $$ begin
  assert public.is_admin() and not public.is_super_admin(), 'C1 : administrateur, pas super administrateur';
  assert tests.logged('status.change', 'ad000000-0000-0000-0000-000000000003') >= 2, 'C2 : sans super administrateur, droits inchangés, et tracés';
  assert tests.refused($q$select public.set_platform_staff('ad000000-0000-0000-0000-000000000002', 'super_admin')$q$, 'Accès refusé'), 'C3 : un administrateur ne se nomme pas lui-même';
  assert tests.refused($q$insert into public.platform_staff (user_id, level) values ('ad000000-0000-0000-0000-000000000002', 'super_admin')$q$, 'permission denied%'), 'C4 : pas d''écriture directe';
end $$;
reset role;

-- ---------- Désignation du premier, hors du site ----------
select tests.login(null);
do $$ begin
  assert tests.refused($q$insert into public.platform_staff (user_id, level) values ('ad000000-0000-0000-0000-000000000004', 'super_admin')$q$, 'Seul un administrateur actif%'), 'C5 : un enseignant ne peut pas être super administrateur';
  assert tests.refused($q$insert into public.platform_staff (user_id, level) values ('ad000000-0000-0000-0000-000000000007', 'pedagogical_lead')$q$, 'Seul un intervenant validé%'), 'C6 : un élève ne peut pas être responsable pédagogique';
end $$;
insert into public.platform_staff (user_id, level) values (:sup, 'super_admin');

-- ---------- Administrateur ordinaire, une fois le super administrateur désigné ----------
select tests.aal2(:adm); set role authenticated;
do $$ begin
  assert tests.refused($q$update public.profiles set role = 'admin' where id = 'ad000000-0000-0000-0000-000000000004'$q$, 'Seul le super administrateur%'), 'C7 : ne nomme pas d''administrateur';
  assert tests.refused($q$update public.profiles set status = 'suspended' where id = 'ad000000-0000-0000-0000-000000000003'$q$, 'Seul le super administrateur%'), 'C8 : ne suspend pas un administrateur';
  assert tests.refused($q$update public.profiles set role = 'student' where id = 'ad000000-0000-0000-0000-000000000001'$q$, 'Retirez d''abord%'), 'C9 : ne touche pas au super administrateur';
  assert tests.refused($q$delete from public.profiles where id = 'ad000000-0000-0000-0000-000000000003'$q$, 'Retirez d''abord%'), 'C10 : ne supprime pas un administrateur';
  assert tests.refused($q$select public.set_platform_staff('ad000000-0000-0000-0000-000000000001', null)$q$, 'Accès refusé'), 'C11 : ne retire pas le super administrateur';
  assert (select count(*) from public.platform_staff) = 1, 'C12 : voit qui est super administrateur';
  -- Gestion ordinaire inchangée
  update public.profiles set status = 'active' where id = 'ad000000-0000-0000-0000-000000000005';
  assert (select status from public.profiles where id = 'ad000000-0000-0000-0000-000000000005') = 'active', 'C13 : valide toujours un élève';
  update public.profiles set status = 'pending' where id = 'ad000000-0000-0000-0000-000000000005';
  update public.profiles set first_name = 'Alioune B.', role = 'admin', status = 'active' where id = 'ad000000-0000-0000-0000-000000000002';
  assert (select first_name from public.profiles where id = 'ad000000-0000-0000-0000-000000000002') = 'Alioune B.', 'C14 : modifie sa fiche sans changer de rôle';
end $$;
reset role;

-- ---------- Super administrateur ----------
select tests.aal1(:sup); set role authenticated;
do $$ begin
  assert public.is_admin() and not public.is_super_admin(), 'C15 : sans le code de vérification, pas de pouvoirs de super administrateur';
end $$;
reset role;
select tests.aal2(:sup); set role authenticated;
do $$ begin
  assert public.is_super_admin(), 'C16 : super administrateur reconnu avec le code';
  assert tests.refused($q$select public.set_platform_staff('ad000000-0000-0000-0000-000000000001', null)$q$, 'Le dernier super administrateur%'), 'C17 : le dernier ne peut pas être retiré';
  assert tests.refused($q$select public.set_platform_staff('ad000000-0000-0000-0000-000000000001', 'pedagogical_lead')$q$, 'Le dernier super administrateur%'), 'C18 : ni rétrogradé';
  assert tests.refused($q$update public.profiles set status = 'suspended' where id = 'ad000000-0000-0000-0000-000000000001'$q$, 'Retirez d''abord%'), 'C19 : ni suspendu';
  assert tests.refused($q$delete from public.profiles where id = 'ad000000-0000-0000-0000-000000000001'$q$, 'Retirez d''abord%'), 'C20 : ni supprimé';
  update public.profiles set role = 'admin' where id = 'ad000000-0000-0000-0000-000000000004';
  assert (select role from public.profiles where id = 'ad000000-0000-0000-0000-000000000004') = 'admin', 'C21 : nomme un administrateur';
  update public.profiles set role = 'instructor' where id = 'ad000000-0000-0000-0000-000000000004';
  assert (select role from public.profiles where id = 'ad000000-0000-0000-0000-000000000004') = 'instructor', 'C22 : et le retire';
  perform public.set_platform_staff('ad000000-0000-0000-0000-000000000003', 'super_admin');
  perform public.set_platform_staff('ad000000-0000-0000-0000-000000000003', null);
  perform public.set_platform_staff('ad000000-0000-0000-0000-000000000004', 'pedagogical_lead');
  assert tests.logged('role.change', 'ad000000-0000-0000-0000-000000000004') = 2 and tests.logged('platform.grant') = 3 and tests.logged('platform.revoke') = 1, 'C23 : nominations au journal';
end $$;
reset role;

-- La suppression passe par l'authentification (fonction serveur) : la base la refuse aussi
select tests.login(null);
do $$ begin
  assert tests.refused($q$delete from auth.users where id = 'ad000000-0000-0000-0000-000000000001'$q$, 'Retirez d''abord%'), 'C24 : super administrateur protégé jusque dans la suppression du compte';
  assert public.account_delete_block('ad000000-0000-0000-0000-000000000002') is not null and public.account_delete_block('ad000000-0000-0000-0000-000000000007') is null, 'C25 : raison donnée avant d''effacer les fichiers';
end $$;

select tests.aal1(:ens); set role authenticated;
do $$ begin
  assert public.is_pedagogical_lead() and not public.is_admin(), 'C26 : responsable pédagogique, sans droits d''administrateur';
  assert (select count(*) from public.platform_staff) = 1, 'C27 : ne voit que son propre titre';
end $$;
reset role;

-- ---------- Ce que le journal enregistre ----------
select tests.login(null);
insert into public.courses (id, title, class_id, subject_id, instructor_id, status)
  select :crs, 'Cours du journal', (select id from public.classes where code = '6E'), (select id from public.subjects order by id limit 1), :ens, 'published';
insert into public.enrollments (course_id, student_id) values (:crs, :el);
insert into public.exercises (id, course_id, title, instructions) values ('ad000000-0000-0000-0000-0000000000e1', :crs, 'Devoir', 'Faire.');
insert into public.assignments (id, course_id, exercise_id, due_at)
  values ('ad000000-0000-0000-0000-0000000000a1', :crs, 'ad000000-0000-0000-0000-0000000000e1', now() + interval '2 days');
insert into public.submissions (id, assignment_id, student_id, content) values ('ad000000-0000-0000-0000-0000000000b1', 'ad000000-0000-0000-0000-0000000000a1', :el, 'Réponse');

select tests.aal1(:ens); set role authenticated;
insert into public.grades (submission_id, score) values ('ad000000-0000-0000-0000-0000000000b1', 12);
do $$ begin assert tests.logged('grade.update') = 0, 'C28 : une première note n''est pas une modification'; end $$;
update public.grades set score = 15 where submission_id = 'ad000000-0000-0000-0000-0000000000b1';
update public.grades set score = 15 where submission_id = 'ad000000-0000-0000-0000-0000000000b1';
reset role;
do $$ declare r public.audit_log; begin
  select * into strict r from public.audit_log where action = 'grade.update';
  assert r.actor_id = 'ad000000-0000-0000-0000-000000000004' and r.person_id = 'ad000000-0000-0000-0000-000000000007'
     and r.school_id = '5c000000-0000-0000-0000-00000000000a', 'C29 : qui, pour quel élève, dans quel établissement';
  assert not (r.details ?| array['score', 'from', 'to']), 'C30 : note non recopiée';
end $$;

select tests.aal1(:el); set role authenticated;
update public.students set guardian_phone = '771234567' where profile_id = :el;
update public.students set phone = '770001122' where profile_id = :el;
update public.profiles set role = 'admin' where id = :el;
reset role;
do $$ begin
  assert (select details from public.audit_log where action = 'guardian.update') = '{"fields": ["phone"]}', 'C31 : nom du champ seulement, jamais le numéro';
  assert not exists (select 1 from public.audit_log where details::text like '%771234567%'), 'C32 : aucun numéro dans le journal';
  assert tests.logged('role.change', 'ad000000-0000-0000-0000-000000000007') = 0, 'C33 : une tentative sans effet ne crée pas de fausse ligne';
end $$;

-- ---------- Fiche, liste et recherche : administration seulement ----------
select tests.aal2(:adm); set role authenticated;
do $$ declare j jsonb; begin
  j := public.crm_person('ad000000-0000-0000-0000-000000000007');
  assert j #>> '{student,guardian_name}' = 'M. Guèye' and j #>> '{grades,0,score}' = '15.00' and jsonb_array_length(j -> 'courses') = 1, 'C34 : fiche d''élève complète';
  perform public.crm_person('ad000000-0000-0000-0000-000000000007');
  assert tests.logged('person.open', 'ad000000-0000-0000-0000-000000000007') = 1, 'C35 : ouverture au journal, une fois';
  j := public.crm_person('ad000000-0000-0000-0000-000000000004');
  assert j ->> 'level' = 'pedagogical_lead' and j #>> '{activity,corrected}' = '1' and j #>> '{courses,0,students}' = '1', 'C36 : fiche d''enseignant';
  assert tests.logged('person.open', 'ad000000-0000-0000-0000-000000000004') = 0, 'C37 : fiche d''un adulte non journalisée';
  assert public.crm_person(gen_random_uuid()) is null, 'C38 : personne inconnue';

  j := public.crm_people('{"kind":"eleves","q":"gueye ndeye"}');
  assert (j ->> 'total')::int = 1 and j #>> '{rows,0,school}' = 'CEM de Khoulé', 'C39 : recherche sans accents, dans n''importe quel ordre';
  assert (public.crm_people('{"kind":"eleves","q":"%"}') ->> 'total')::int = 0, 'C40 : caractères spéciaux sans effet';
  assert (public.crm_people('{"kind":"etudiants","q":"diop omar"}') ->> 'total')::int = 1, 'C41 : étudiants séparés des élèves';
  assert (public.crm_people('{"kind":"eleves","status":"suspended","q":"samba"}') ->> 'total')::int = 1, 'C42 : filtre de statut';
  assert (public.crm_people('{"kind":"eleves","school_id":"5c000000-0000-0000-0000-00000000000a"}') ->> 'total')::int
       = (select count(*) from public.students s join public.profiles p on p.id = s.profile_id where s.school_id = '5c000000-0000-0000-0000-00000000000a' and p.role = 'student'), 'C43 : filtre d''établissement';
  assert (public.crm_people('{"kind":"staff"}') ->> 'total')::int = (select count(distinct user_id) from public.school_staff), 'C44 : responsables d''établissement';
  assert (select sum((v ->> 'total')::int) from jsonb_each(public.crm_people() -> 'counts') as c(k, v) where k in ('eleves', 'etudiants'))
       = (select count(*) from public.profiles where role = 'student'), 'C45 : aucun élève oublié';
  assert jsonb_array_length(public.crm_people('{"kind":"eleves"}', 1) -> 'rows') = least((public.crm_people('{"kind":"eleves"}') ->> 'total')::int, 50)
     and jsonb_array_length(public.crm_people('{"kind":"eleves"}', 999) -> 'rows') = 0, 'C46 : pages';

  assert exists (select 1 from public.crm_search('guèye') where kind = 'person') and exists (select 1 from public.crm_search('thies') where kind = 'school')
     and not exists (select 1 from public.crm_search('g')), 'C47 : recherche de l''administration';
  assert not exists (select 1 from public.search_catalog('Guèye')), 'C48 : la recherche commune ne renvoie jamais d''élève';
end $$;
reset role;

-- Tous les autres comptes : refus
do $$ declare u text; q text; begin
  foreach u in array array['ad000000-0000-0000-0000-000000000004', 'ad000000-0000-0000-0000-000000000005', 'ad000000-0000-0000-0000-000000000006',
                           'ad000000-0000-0000-0000-000000000007', 'd1000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000002'] loop
    perform tests.aal2(u::uuid);
    set local role authenticated;
    foreach q in array array['select public.crm_people()', $q$select public.crm_person('ad000000-0000-0000-0000-000000000007')$q$,
                             $q$select * from public.crm_search('gueye')$q$, 'select public.crm_journal()', 'select public.log_backup()',
                             $q$select public.set_platform_staff('ad000000-0000-0000-0000-000000000007', null)$q$] loop
      assert tests.refused(q, 'Accès refusé'), 'C49 : refus attendu pour ' || u || ' : ' || q;
    end loop;
    reset role;
  end loop;
  perform tests.login(null);
  set local role anon;
  foreach q in array array['select public.crm_people()', 'select public.crm_journal()', $q$select * from public.crm_search('gueye')$q$, 'select * from public.platform_staff',
                           'select public.is_super_admin()', 'select public.my_visible_profile_ids()'] loop
    assert tests.refused(q, 'permission denied%'), 'C50 : visiteur : ' || q;
  end loop;
end $$;
reset role;

-- ---------- Lecture du journal ----------
select tests.aal2(:adm); set role authenticated;
select public.log_backup();
do $$ declare j jsonb := public.crm_journal(); begin
  assert jsonb_array_length(j) > 0 and not exists (select 1 from jsonb_array_elements(j) x where x ->> 'actor_id' <> 'ad000000-0000-0000-0000-000000000002'), 'C51 : un administrateur lit ses propres actions';
  assert j #>> '{0,action}' = 'backup.download' and j #>> '{0,actor}' = 'Alioune B. Admin', 'C52 : sauvegarde au journal';
end $$;
reset role;
select tests.aal2(:sup); set role authenticated;
do $$ declare j jsonb; begin
  assert (select count(distinct x ->> 'actor_id') from jsonb_array_elements(public.crm_journal()) x) >= 3, 'C53 : le super administrateur lit tout';
  j := public.crm_journal('{"group":"grade"}');
  assert jsonb_array_length(j) = 1 and j #>> '{0,person}' = 'Ndèye Guèye' and j #>> '{0,course}' = 'Cours du journal', 'C54 : filtre et noms';
  assert jsonb_array_length(public.crm_journal('{"person_id":"ad000000-0000-0000-0000-000000000007"}')) = 4, 'C55 : historique d''une personne';
  assert jsonb_array_length(public.crm_journal('{}', (public.crm_journal() #>> '{0,id}')::bigint)) = least(50, (select count(*) from jsonb_array_elements(public.crm_journal())) - 1)
      or jsonb_array_length(public.crm_journal()) = 50, 'C56 : suite de la liste';
  assert jsonb_array_length(public.crm_journal(jsonb_build_object('to', current_date - 1))) = 0 and jsonb_array_length(public.crm_journal(jsonb_build_object('from', current_date, 'to', current_date))) > 0, 'C57 : dates';
end $$;
-- Personne n'écrit ni n'efface, pas même le super administrateur, ni la clé des fonctions serveur
do $$ declare q text; begin
  foreach q in array array['select * from public.audit_log', 'delete from public.audit_log', 'update public.audit_log set action = ''x''', 'truncate public.audit_log',
      'insert into public.audit_log (action, entity) values (''x'', ''x'')', $q$select public.audit_add('x', 'x', null, null, null)$q$, 'select public.audit_cleanup()',
      $q$select public.audit_service('ad000000-0000-0000-0000-000000000001', 'account.create', 'ad000000-0000-0000-0000-000000000007')$q$] loop
    assert tests.refused(q, 'permission denied%'), 'C58 : journal intouchable : ' || q;
  end loop;
end $$;
reset role;
set role service_role;
select public.audit_service('ad000000-0000-0000-0000-000000000002', 'account.password_reset', 'ad000000-0000-0000-0000-000000000007');
do $$ begin
  begin delete from public.audit_log; raise exception 'effacé'; exception when insufficient_privilege then null; end;
  begin perform public.audit_service('ad000000-0000-0000-0000-000000000002', 'nimporte.quoi', 'ad000000-0000-0000-0000-000000000007'); raise exception 'accepté';
  exception when others then assert sqlerrm = 'Opération inconnue', 'C59 : liste fermée d''opérations'; end;
end $$;
reset role;

select tests.aal1(:dA); set role authenticated;
do $$ declare j jsonb := public.crm_journal('{"school_id":"5c000000-0000-0000-0000-00000000000a"}'); begin
  assert jsonb_array_length(j) > 0 and not exists (select 1 from jsonb_array_elements(j) x where x ->> 'school' <> 'CEM de Khoulé'), 'C60 : la direction lit le journal de son école';
  assert tests.refused($q$select public.crm_journal('{"school_id":"5c000000-0000-0000-0000-00000000000b"}')$q$, 'Accès refusé'), 'C61 : pas celui d''une autre école';
end $$;
reset role;
select tests.aal1(:rA); set role authenticated;
do $$ begin
  assert tests.refused($q$select public.crm_journal('{"school_id":"5c000000-0000-0000-0000-00000000000a"}')$q$, 'Accès refusé'), 'C62 : un responsable limité à ses classes ne lit pas le journal de toute l''école';
end $$;
reset role;

-- ---------- Suppressions : une seule ligne, pas une par note ----------
select tests.login(null);
delete from public.courses where id = :crs;
do $$ begin
  assert tests.logged('course.delete') >= 1 and tests.logged('grade.delete') = 0, 'C63 : cours supprimé, une ligne';
end $$;
set role service_role;
select public.audit_service('ad000000-0000-0000-0000-000000000002', 'account.delete', 'ad000000-0000-0000-0000-000000000006');
reset role;
delete from auth.users where id in (:sus, :et);
do $$ begin
  assert (select actor_id from public.audit_log where action = 'account.delete' and person_id = 'ad000000-0000-0000-0000-000000000006') = 'ad000000-0000-0000-0000-000000000002', 'C64 : suppression attribuée à son auteur, sans doublon';
  assert tests.logged('account.delete', 'ad000000-0000-0000-0000-000000000008') = 1, 'C65 : suppression faite ailleurs, tracée aussi';
  update public.audit_log set at = now() - interval '25 months' where action = 'course.delete';
  perform public.audit_cleanup();
  assert tests.logged('course.delete') = 0 and tests.logged('account.delete') >= 2, 'C66 : effacement après 24 mois, pas avant';
  assert exists (select 1 from cron.job where jobname = 'audit-cleanup-weekly'), 'C67 : effacement programmé';
end $$;

-- ---------- Profils visibles : la règle rapide et l'ancienne donnent exactement le même résultat ----------
do $$ declare u record; v_old uuid[]; v_new uuid[]; n int := 0; begin
  for u in select id from public.profiles loop
    perform tests.aal1(u.id);
    select array_agg(p.id order by p.id) into v_old from public.profiles p where public.can_see_profile(p.id);
    set local role authenticated;
    select array_agg(p.id order by p.id) into v_new from public.profiles p;
    reset role;
    assert v_old is not distinct from v_new, 'C68 : profils visibles différents pour ' || u.id;
    n := n + coalesce(cardinality(v_new), 0);
  end loop;
  assert n > (select count(*) from public.profiles), 'C69 : comparaison non vide';
  raise notice 'OK  profils visibles : % comptes comparés, droits identiques', (select count(*) from public.profiles);
end $$;

select tests.login(null);
select set_config('request.jwt.claims', '', false);
do $$ begin raise notice 'OK  CRM lot 2 : super administrateur, journal intouchable, liste et fiche réservées'; end $$;
\echo === Tests CRM lot 2 (migrations 30 à 32) réussis ===
