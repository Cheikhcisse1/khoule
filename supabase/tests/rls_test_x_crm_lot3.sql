-- =====================================================================
-- Tests du CRM, lot 3 (migrations 33 et 34). Suit rls_test_x_crm_lot2.sql : réutilise ses fonctions, ses administrateurs et ses écoles.
-- =====================================================================
\set ON_ERROR_STOP on
\set QUIET on

\set sup  '''ad000000-0000-0000-0000-000000000001'''
\set adm  '''ad000000-0000-0000-0000-000000000002'''
\set dA   '''d1000000-0000-0000-0000-000000000001'''
\set rA   '''d1000000-0000-0000-0000-000000000002'''
\set dB   '''d1000000-0000-0000-0000-000000000003'''
\set pA   '''d1000000-0000-0000-0000-000000000004'''
\set u1   '''ae000000-0000-0000-0000-000000000001'''
\set u2   '''ae000000-0000-0000-0000-000000000002'''
\set u3   '''ae000000-0000-0000-0000-000000000003'''
\set u4   '''ae000000-0000-0000-0000-000000000004'''
\set u5   '''ae000000-0000-0000-0000-000000000005'''
\set u6   '''ae000000-0000-0000-0000-000000000006'''

reset role;
select tests.login(null);
select set_config('request.jwt.claims', '', false);

-- Lectures par le propriétaire de la base, pour contrôler ce qui a été écrit
create function tests.last_review(p uuid) returns public.account_reviews language sql security definer as $$
  select * from public.account_reviews where user_id = p order by id desc limit 1 $$;
create function tests.state(p uuid) returns text language sql security definer as $$
  select status || coalesce('/' || review_state, '') from public.profiles where id = p $$;
create function tests.told(p uuid, p_like text) returns bigint language sql security definer as $$
  select count(*) from public.notifications where user_id = p and (title like p_like or body like p_like) $$;
create function tests.class_of(p_code text) returns smallint language sql security definer as $$ select id from public.classes where code = p_code $$;
grant execute on all functions in schema tests to authenticated, anon;

insert into auth.users (id, email, raw_user_meta_data) values
  (:u1, 'u1@test.sn', format('{"role":"student","first_name":"Khady","last_name":"Complet","class_id":%s,"school_id":"5c000000-0000-0000-0000-00000000000a","birth_year":"2014","guardian_name":"M. Complet","guardian_phone":"770000091","guardian_consent":true}', tests.class_of('6E'))::jsonb),
  (:u2, 'u2@test.sn', '{"role":"student","first_name":"Lamine","last_name":"Incomplet"}'),
  (:u3, 'u3@test.sn', '{"role":"instructor","first_name":"Moussa","last_name":"Candidat"}'),
  (:u4, 'u4@test.sn', format('{"role":"student","first_name":"Rokhaya","last_name":"Majeure","class_id":%s,"birth_year":"2002"}', (select id from public.classes where cycle = 'superieur' order by sort_order limit 1))::jsonb),
  (:u5, 'u5@test.sn', format('{"role":"student","first_name":"Pape","last_name":"Cinq","class_id":%s,"school_id":"5c000000-0000-0000-0000-00000000000a"}', tests.class_of('6E'))::jsonb),
  (:u6, 'u6@test.sn', format('{"role":"student","first_name":"Sira","last_name":"Six","class_id":%s,"school_id":"5c000000-0000-0000-0000-00000000000a"}', tests.class_of('TLE'))::jsonb);

-- ---------- Personne d'autre que l'administration ne décide ----------
do $$ declare u uuid; begin
  foreach u in array array['ae000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000004']::uuid[] loop
    perform tests.aal1(u);
    set local role authenticated;
    assert tests.refused($q$select public.review_account('ae000000-0000-0000-0000-000000000002', 'approved')$q$, 'Accès refusé'), 'D1 : décider';
    assert tests.refused($q$select public.crm_enrollments()$q$, 'Accès refusé'), 'D2 : lire la file';
    assert tests.refused($q$select public.crm_dashboard(current_date - 30, current_date)$q$, 'Accès refusé'), 'D3 : lire les indicateurs';
    assert tests.refused($q$insert into public.account_reviews (user_id, scope, decision) values ('ae000000-0000-0000-0000-000000000001', 'platform', 'approved')$q$, 'permission denied%'), 'D4 : écrire l''historique';
    assert tests.refused($q$select * from public.account_states()$q$, 'permission denied%'), 'D5 : fonction interne';
    assert tests.refused($q$select public.learning_events(now() - interval '1 day', now())$q$, 'permission denied%'), 'D6 : fonction interne';
    reset role;
  end loop;
  perform tests.login(null);
  set local role anon;
  assert tests.refused($q$select public.review_account('ae000000-0000-0000-0000-000000000002', 'approved')$q$, 'permission denied%'), 'D7 : visiteur';
  assert tests.refused($q$select * from public.account_reviews$q$, 'permission denied%'), 'D8 : visiteur';
  reset role;
end $$;

-- ---------- Décisions de l'administration ----------
select tests.aal2(:adm); set role authenticated;
do $$ declare j jsonb; r public.account_reviews; begin
  -- Dossiers incomplets : même règle que l'inscription
  j := public.crm_enrollments('{"q":"Incomplet"}');
  assert (j ->> 'total')::int = 1 and j -> 'rows' -> 0 -> 'missing' = '["class","guardian","consent"]', 'D10 : ce qui manque est listé';
  assert public.crm_enrollments('{"q":"Khady"}') -> 'rows' -> 0 -> 'missing' = '[]', 'D11 : dossier complet';
  assert public.crm_enrollments('{"q":"Rokhaya"}') -> 'rows' -> 0 -> 'missing' = '[]', 'D12 : une étudiante majeure n''a pas besoin de tuteur';
  assert (public.crm_enrollments('{"q":"Khady","incomplete":"true"}') ->> 'total')::int = 0, 'D13 : filtre « incomplets »';
  assert (public.crm_enrollments('{"kind":"intervenants","q":"Moussa"}') ->> 'total')::int = 1, 'D14 : candidatures dans la même file';

  assert tests.refused($q$select public.review_account('ae000000-0000-0000-0000-000000000002', 'rejected', '  ')$q$, 'Indiquez un motif%'), 'D15 : refus sans motif impossible';
  assert tests.refused($q$select public.review_account('ae000000-0000-0000-0000-000000000002', 'to_check')$q$, 'Indiquez un motif%'), 'D16 : demande sans motif impossible';
  assert tests.refused($q$select public.review_account('ad000000-0000-0000-0000-000000000002', 'suspended', 'x')$q$, 'Vous ne pouvez pas%'), 'D17 : pas soi-même';
  assert tests.refused($q$select public.review_account('ad000000-0000-0000-0000-000000000003', 'suspended', 'x')$q$, 'Seul le super administrateur%'), 'D18 : un administrateur ne suspend pas un autre administrateur';
  assert tests.refused($q$select public.review_account('ad000000-0000-0000-0000-000000000001', 'suspended', 'x')$q$, 'Retirez d''abord%'), 'D19 : ni le super administrateur';
  assert tests.refused($q$select public.review_account('ae000000-0000-0000-0000-000000000002', 'nimporte')$q$, 'Décision invalide'), 'D20';

  assert public.review_account('ae000000-0000-0000-0000-000000000002', 'to_check', 'Indiquez votre classe') = 'pending', 'D21';
  assert tests.state('ae000000-0000-0000-0000-000000000002') = 'pending/to_check', 'D22 : à vérifier, toujours fermé';
  r := tests.last_review('ae000000-0000-0000-0000-000000000002');
  assert r.decision = 'to_check' and r.reason = 'Indiquez votre classe' and r.decided_by = 'ad000000-0000-0000-0000-000000000002' and r.scope = 'platform', 'D23 : qui, quoi, pourquoi';
  assert tests.told('ae000000-0000-0000-0000-000000000002', 'Indiquez votre classe') = 1, 'D24 : la personne est prévenue du motif';
  assert tests.logged('review.to_check', 'ae000000-0000-0000-0000-000000000002') = 1, 'D25 : au journal';
  assert (public.crm_enrollments('{"q":"Lamine"}') ->> 'total')::int = 0 and (public.crm_enrollments('{"q":"Lamine","state":"to_check"}') ->> 'total')::int = 1, 'D26 : sort de « à traiter »';

  -- L'état ne se force pas par une simple modification
  update public.profiles set review_state = null where id = 'ae000000-0000-0000-0000-000000000002';
  assert tests.state('ae000000-0000-0000-0000-000000000002') = 'pending/to_check', 'D27 : état protégé';

  -- Candidature : à vérifier puis acceptée
  perform public.review_account('ae000000-0000-0000-0000-000000000003', 'to_check', 'Ajoutez votre diplôme');
  assert (tests.last_review('ae000000-0000-0000-0000-000000000003')).scope = 'application', 'D28';
  perform public.review_account('ae000000-0000-0000-0000-000000000003', 'rejected', 'Dossier vide');
  assert (select application_status from public.instructors where profile_id = 'ae000000-0000-0000-0000-000000000003') = 'rejected', 'D28a';
  perform public.review_account('ae000000-0000-0000-0000-000000000003', 'to_check', 'Ajoutez votre diplôme');
  assert tests.state('ae000000-0000-0000-0000-000000000003') = 'pending/to_check'
     and (select application_status from public.instructors where profile_id = 'ae000000-0000-0000-0000-000000000003') = 'pending', 'D28b : une candidature refusée peut être rouverte';
  assert (public.crm_enrollments('{"state":"to_check","kind":"intervenants","q":"Moussa"}') ->> 'total')::int = 1, 'D28c';
  assert (public.crm_enrollments('{"q":"Moussa","state":"to_check"}') ->> 'total')::int = 1, 'D29';
  perform public.review_account('ae000000-0000-0000-0000-000000000003', 'approved');
  assert tests.state('ae000000-0000-0000-0000-000000000003') = 'active' and (select application_status from public.instructors where profile_id = 'ae000000-0000-0000-0000-000000000003') = 'approved', 'D30 : candidature acceptée, compte ouvert';
  assert tests.told('ae000000-0000-0000-0000-000000000003', 'Candidature acceptée%') = 1, 'D31 : un seul message';

  -- Suspension puis réactivation
  perform public.review_account('ae000000-0000-0000-0000-000000000004', 'suspended', 'Doublon');
  assert tests.state('ae000000-0000-0000-0000-000000000004') = 'suspended', 'D32';
  perform public.review_account('ae000000-0000-0000-0000-000000000004', 'reactivated');
  assert tests.state('ae000000-0000-0000-0000-000000000004') = 'pending', 'D33 : réactiver n''est pas valider';
  perform public.review_account('ae000000-0000-0000-0000-000000000004', 'approved');
  assert tests.state('ae000000-0000-0000-0000-000000000004') = 'active', 'D34';
  assert tests.told('ae000000-0000-0000-0000-000000000004', 'Votre compte est validé%') = 1, 'D35 : validation annoncée une fois';
  assert tests.refused($q$select public.review_account('ae000000-0000-0000-0000-000000000004', 'approved')$q$, 'Ce compte n''est plus en attente%'), 'D36 : deux administrateurs en même temps';
  perform public.review_account('ae000000-0000-0000-0000-000000000004', 'suspended', 'Pause');
  perform public.review_account('ae000000-0000-0000-0000-000000000004', 'reactivated');
  assert tests.state('ae000000-0000-0000-0000-000000000004') = 'active', 'D37 : un compte validé redevient actif';

  -- Ancien site ou formulaire « Modifier » : le changement direct laisse une ligne, une seule
  update public.profiles set status = 'suspended' where id = 'ae000000-0000-0000-0000-000000000004';
  r := tests.last_review('ae000000-0000-0000-0000-000000000004');
  assert r.decision = 'suspended' and r.reason is null and r.from_status = 'active', 'D38 : changement direct tracé';
  update public.profiles set status = 'active' where id = 'ae000000-0000-0000-0000-000000000004';
  assert (select count(*) from public.account_reviews where user_id = 'ae000000-0000-0000-0000-000000000004') = 7, 'D39 : une ligne par décision';
end $$;
reset role;

-- ---------- La personne : lit ses décisions, répond une fois, ne s'ouvre pas ----------
select tests.aal1(:u2); set role authenticated;
do $$ begin
  assert (select count(*) from public.account_reviews) = 1 and (select reason from public.account_reviews) = 'Indiquez votre classe', 'D40 : lit ses décisions, pas celles des autres';
  update public.profiles set status = 'active', review_state = null where id = 'ae000000-0000-0000-0000-000000000002';
  assert tests.state('ae000000-0000-0000-0000-000000000002') = 'pending/to_check', 'D41 : ne s''ouvre pas son compte';
  perform public.resubmit_application();
  assert tests.state('ae000000-0000-0000-0000-000000000002') = 'pending', 'D42 : retourne dans la file';
  assert tests.told('ad000000-0000-0000-0000-000000000002', 'Lamine Incomplet a répondu%') = 1, 'D43 : l''administration est prévenue';
  assert tests.refused('select public.resubmit_application()', 'Aucune précision%'), 'D44 : une seule fois';
end $$;
reset role;
select tests.aal2(:adm); set role authenticated;
select public.review_account(:u2, 'rejected', 'Compte en double');
do $$ begin assert tests.state('ae000000-0000-0000-0000-000000000002') = 'pending/rejected', 'D45'; end $$;
reset role;
select tests.aal1(:u2); set role authenticated;
do $$ begin
  assert tests.refused('select public.resubmit_application()', 'Aucune précision%'), 'D46 : un refus ne se relance pas';
end $$;
reset role;

-- ---------- Établissement ----------
select tests.aal1(:dB); set role authenticated;
do $$ begin
  assert tests.refused($q$select public.school_review_student('ae000000-0000-0000-0000-000000000005', false, 'x')$q$, 'Accès refusé'), 'D50 : autre établissement';
end $$;
reset role;
select tests.aal1(:rA); set role authenticated;
do $$ begin
  assert tests.refused($q$select public.school_review_student('ae000000-0000-0000-0000-000000000006', true)$q$, 'Accès refusé'), 'D51 : hors de ses classes';
  perform public.school_review_student('ae000000-0000-0000-0000-000000000005', false, 'Pas inscrit chez nous');
  assert (select school_status from public.students where profile_id = 'ae000000-0000-0000-0000-000000000005') = 'rejected', 'D52';
  assert tests.told('ae000000-0000-0000-0000-000000000005', 'Pas inscrit chez nous') = 1, 'D53 : l''élève est prévenu du refus et de son motif';
  assert (select count(*) from public.account_reviews where user_id = 'ae000000-0000-0000-0000-000000000005') = 1, 'D54 : voit la décision de son établissement';
  assert not exists (select 1 from public.account_reviews where scope <> 'school'), 'D55 : pas celles de l''administration';
end $$;
reset role;
select tests.aal1(:dB); set role authenticated;
do $$ begin assert (select count(*) from public.account_reviews where school_id = '5c000000-0000-0000-0000-00000000000a') = 0, 'D56 : un autre établissement ne voit rien'; end $$;
reset role;
-- Compte que l'administration veut vérifier : l'établissement rattache, mais n'ouvre pas
select tests.aal2(:adm); set role authenticated;
select public.review_account(:u5, 'to_check', 'Nom à corriger');
reset role;
select tests.aal1(:dA); set role authenticated;
do $$ begin
  perform public.school_review_student('ae000000-0000-0000-0000-000000000005', true);
  assert tests.state('ae000000-0000-0000-0000-000000000005') = 'pending/to_check', 'D57 : l''établissement n''ouvre pas un compte à vérifier';
  assert tests.told('ae000000-0000-0000-0000-000000000005', 'Votre compte attend encore%') = 1, 'D58 : message exact';
  perform public.school_review_student('ae000000-0000-0000-0000-000000000001', true);   -- appel à deux paramètres, comme l'ancien site
  assert tests.state('ae000000-0000-0000-0000-000000000001') = 'active', 'D59 : ouverture habituelle inchangée';
  perform public.school_review_student('ae000000-0000-0000-0000-000000000006', true);
end $$;
reset role;
select tests.login(null);
do $$ begin
  assert tests.logged('review.approved', 'ae000000-0000-0000-0000-000000000001') = 1 and tests.logged('review.rejected', 'ae000000-0000-0000-0000-000000000005') = 1, 'D60 : décisions d''établissement au journal';
  assert not exists (select 1 from public.audit_log where details::text like '%Pas inscrit%' or details::text like '%double%'), 'D61 : aucun motif au journal';
end $$;

-- ---------- Années scolaires ----------
select tests.aal1(:dA); set role authenticated;
do $$ begin
  assert tests.refused($q$insert into public.school_years (label, starts_on, ends_on) values ('2026-2027', '2026-10-01', '2027-07-31')$q$, '%row-level security%'), 'E1 : réservé à l''administration';
  assert tests.refused($q$select public.set_current_year(1::smallint)$q$, 'Accès refusé'), 'E2';
end $$;
reset role;
select tests.aal2(:adm); set role authenticated;
insert into public.school_years (label, starts_on, ends_on) values ('2026-2027', '2026-10-01', '2027-07-31'), ('2027-2028', '2027-10-01', '2028-07-31');
do $$ begin
  assert tests.refused($q$insert into public.school_years (label, starts_on, ends_on) values ('2026', '2026-10-01', '2027-07-31')$q$, '%check%'), 'E3 : intitulé';
  assert tests.refused($q$insert into public.school_years (label, starts_on, ends_on) values ('2028-2029', '2029-10-01', '2028-07-31')$q$, '%check%'), 'E4 : dates';
  assert tests.refused($q$update public.school_years set is_current = true$q$, 'permission denied%'), 'E5 : l''année en cours passe par la fonction';
  perform public.set_current_year((select id from public.school_years where label = '2027-2028'));
  perform public.set_current_year((select id from public.school_years where label = '2026-2027'));
  assert (select array_agg(label) from public.school_years where is_current) = array['2026-2027'], 'E6 : une seule année en cours';
end $$;
reset role;

-- ---------- Classes ----------
create function tests.add_group(p_name text, p_code text, p_school uuid default '5c000000-0000-0000-0000-00000000000a', p_year text default '2026-2027') returns uuid language plpgsql as $$
declare v uuid; begin
  insert into public.class_groups (school_id, year_id, class_id, name)
  values (p_school, (select id from public.school_years where label = p_year), tests.class_of(p_code), p_name) returning id into v;
  return v;
end $$;
create function tests.grp(p_name text) returns uuid language sql security definer as $$ select id from public.class_groups where name = p_name $$;
create function tests.members(p_name text) returns bigint language sql security definer as $$
  select count(*) from public.class_group_members m join public.class_groups g on g.id = m.group_id where g.name = p_name and m.left_at is null $$;
grant execute on all functions in schema tests to authenticated, anon;

select tests.aal1(:dA); set role authenticated;
select tests.add_group('6e A', '6E'), tests.add_group('6e B', '6E'), tests.add_group('Tle S', 'TLE');
do $$ begin
  assert tests.refused($q$select tests.add_group('6e A', '6E')$q$, '%duplicate key%'), 'E10 : pas deux fois le même nom';
  assert tests.refused($q$select tests.add_group('6e Z', '6E', '5c000000-0000-0000-0000-00000000000b')$q$, '%row-level security%'), 'E11 : pas dans un autre établissement';
  assert tests.refused($q$update public.class_groups set class_id = tests.class_of('TLE')$q$, 'permission denied%'), 'E12 : le niveau ne change pas';
  assert public.class_group_assign(tests.grp('6e A'), array['ae000000-0000-0000-0000-000000000001', 'ae000000-0000-0000-0000-000000000005']::uuid[]) = 2, 'E13';
  assert public.class_group_assign(tests.grp('6e A'), array['ae000000-0000-0000-0000-000000000001']::uuid[]) = 0, 'E14 : sans doublon';
  assert tests.refused($q$select public.class_group_assign(tests.grp('6e A'), array['ae000000-0000-0000-0000-000000000006']::uuid[])$q$, 'Cet élève n''est pas validé%'), 'E15 : autre niveau';
  assert tests.refused($q$select public.class_group_assign(tests.grp('6e A'), array['e1000000-0000-0000-0000-000000000003']::uuid[])$q$, 'Cet élève n''est pas validé%'), 'E16 : autre établissement';
  assert tests.refused($q$insert into public.class_group_members (group_id, year_id, student_id) select id, year_id, 'ae000000-0000-0000-0000-000000000006' from public.class_groups limit 1$q$, 'permission denied%'), 'E17 : pas d''écriture directe';
  assert public.class_group_assign(tests.grp('6e B'), array['ae000000-0000-0000-0000-000000000005']::uuid[]) = 1, 'E18 : changement de classe';
  assert tests.members('6e A') = 1 and tests.members('6e B') = 1, 'E19 : une seule classe par année';
  assert (select count(*) from public.class_group_members where student_id = 'ae000000-0000-0000-0000-000000000005') = 2, 'E20 : l''ancienne reste dans l''historique';
  assert tests.refused($q$delete from public.class_groups where name = '6e A'$q$, 'Retirez d''abord les élèves%'), 'E21';
end $$;
reset role;
select tests.aal1(:rA); set role authenticated;
do $$ begin
  assert (select count(*) from public.class_groups) = 2, 'E22 : le responsable de la 6e voit les classes de 6e';
  assert tests.refused($q$select public.class_group_assign(tests.grp('Tle S'), array['ae000000-0000-0000-0000-000000000006']::uuid[])$q$, 'Accès refusé'), 'E23';
  assert tests.refused($q$select tests.add_group('Tle L', 'TLE')$q$, '%row-level security%'), 'E24';
end $$;
reset role;
select tests.aal1(:dB); set role authenticated;
do $$ begin
  assert (select count(*) from public.class_groups) = 0 and (select count(*) from public.class_group_members) = 0, 'E25 : un autre établissement ne voit rien';
  assert tests.refused($q$select public.class_group_remove(tests.grp('6e A'), 'ae000000-0000-0000-0000-000000000001')$q$, 'Accès refusé'), 'E26';
end $$;
reset role;
select tests.aal1(:u1); set role authenticated;
do $$ begin
  assert (select array_agg(name) from public.class_groups) = array['6e A'], 'E27 : l''élève voit sa classe seulement';
  assert (select count(*) from public.class_group_members) = 1, 'E28 : et pas la liste de ses camarades';
  assert tests.refused($q$select public.class_group_assign(tests.grp('6e B'), array['ae000000-0000-0000-0000-000000000001']::uuid[])$q$, 'Accès refusé'), 'E29 : ne choisit pas sa classe';
end $$;
reset role;

-- ---------- Appel d'une classe ----------
select tests.aal1(:dA); set role authenticated;
do $$ declare v uuid; begin
  assert tests.refused($q$insert into public.attendance_sheets (school_id, class_id, group_id, day) values ('5c000000-0000-0000-0000-00000000000a', tests.class_of('6E'), tests.grp('Tle S'), current_date)$q$, 'Cette classe ne correspond pas%'), 'E30 : classe d''un autre niveau';
  insert into public.attendance_sheets (school_id, class_id, group_id, day) values ('5c000000-0000-0000-0000-00000000000a', tests.class_of('6E'), tests.grp('6e A'), current_date) returning id into v;
  assert public.sheet_has_student(v, 'ae000000-0000-0000-0000-000000000001'), 'E31 : élève de la classe';
  assert not public.sheet_has_student(v, 'e1000000-0000-0000-0000-000000000001'), 'E32 : même niveau, mais pas dans la classe';
  assert public.sheet_has_student(v, 'ae000000-0000-0000-0000-000000000005'), 'E33 : ancien élève de la classe, pour corriger une feuille passée';
  insert into public.attendance_sheets (school_id, class_id, day) values ('5c000000-0000-0000-0000-00000000000a', tests.class_of('6E'), current_date - 1) returning id into v;
  assert public.sheet_has_student(v, 'e1000000-0000-0000-0000-000000000001') = exists (select 1 from public.students where profile_id = 'e1000000-0000-0000-0000-000000000001' and school_status = 'approved' and class_id = tests.class_of('6E')), 'E34 : sans classe, comme avant';
end $$;
reset role;

-- Changement de niveau : l'élève quitte sa classe tout seul
select tests.login(null);
update public.students set class_id = tests.class_of('TLE') where profile_id = :u1;
do $$ begin
  assert tests.members('6e A') = 0 and tests.members('6e B') = 1, 'E35 : quitte sa classe en changeant de niveau';
end $$;
update public.students set class_id = tests.class_of('6E'), school_status = 'approved' where profile_id = :u1;

-- ---------- Cours rattaché à une classe : ni ouvert ni fermé, la liste d'appel suit la classe ----------
insert into public.courses (id, title, class_id, subject_id, instructor_id, status, school_id, group_id) values
  ('ae000000-0000-0000-0000-0000000000c1', 'Cours lot 3', tests.class_of('6E'), (select id from public.subjects order by id limit 1), :pA, 'published', '5c000000-0000-0000-0000-00000000000a', tests.grp('6e B'));
update public.profiles set status = 'active' where id = :u5;
select tests.aal1(:pA); set role authenticated;
do $$ begin
  assert (select array_agg(profile_id) from public.roll_roster('ae000000-0000-0000-0000-0000000000c1')) = array['ae000000-0000-0000-0000-000000000005']::uuid[], 'E40 : liste d''appel de la classe';
  assert (select count(*) from public.class_groups) = 2, 'E41 : l''enseignant voit les classes du niveau où il enseigne';
end $$;
reset role;
select tests.aal1(:u1); set role authenticated;
do $$ begin assert exists (select 1 from public.courses where id = 'ae000000-0000-0000-0000-0000000000c1'), 'E42 : l''élève d''une autre classe du niveau voit toujours le cours'; end $$;
reset role;
select tests.login(null);
update public.courses set class_id = tests.class_of('TLE') where id = 'ae000000-0000-0000-0000-0000000000c1';
do $$ begin assert (select group_id from public.courses where id = 'ae000000-0000-0000-0000-0000000000c1') is null, 'E43 : niveau changé, classe retirée'; end $$;

-- ---------- Indicateurs : comparés à un comptage direct, écrit autrement ----------
insert into public.lessons (id, course_id, title, published) values
  ('ae000000-0000-0000-0000-0000000000a1', 'ae000000-0000-0000-0000-0000000000c1', 'L1', true), ('ae000000-0000-0000-0000-0000000000a2', 'ae000000-0000-0000-0000-0000000000c1', 'L2', true),
  ('ae000000-0000-0000-0000-0000000000a3', 'ae000000-0000-0000-0000-0000000000c1', 'Brouillon', false);
insert into public.enrollments (course_id, student_id) values ('ae000000-0000-0000-0000-0000000000c1', :u1), ('ae000000-0000-0000-0000-0000000000c1', :u5) on conflict do nothing;
insert into public.lesson_progress (student_id, lesson_id, completed_at) values
  (:u1, 'ae000000-0000-0000-0000-0000000000a1', now()), (:u1, 'ae000000-0000-0000-0000-0000000000a3', now()),
  (:u5, 'ae000000-0000-0000-0000-0000000000a1', now() - interval '29 days'), (:u5, 'ae000000-0000-0000-0000-0000000000a2', now() - interval '45 days');
update public.profiles set created_at = now() - interval '3 months' where id in (:u5, :u6);
do $$ declare j jsonb; v_from date; v_to date; n bigint; v numeric; k int; begin
  foreach k in array array[0, 7, 30, 90, 365] loop
    v_to := current_date - (k % 7); v_from := v_to - k;
    perform tests.aal2('ad000000-0000-0000-0000-000000000002');
    set local role authenticated;
    j := public.crm_dashboard(v_from, v_to);
    reset role;
    perform tests.login(null);
    -- Effectifs
    select count(*) into n from public.profiles p where role = 'student' and status = 'active' and exists (select 1 from public.students s, public.classes c where s.profile_id = p.id and c.id = s.class_id and c.cycle = 'superieur');
    assert (j ->> 'etudiants')::bigint = n, 'F1 : étudiants';
    assert (j ->> 'eleves')::bigint = (select count(*) from public.profiles where role = 'student' and status = 'active') - n, 'F2 : élèves';
    assert (j -> 'new_accounts' ->> 'total')::bigint = (select count(*) from public.profiles where role in ('student', 'instructor') and created_at::date between v_from and v_to), 'F3 : nouveaux comptes';
    assert (j -> 'new_accounts' ->> 'total')::bigint = (j -> 'new_accounts' ->> 'eleves')::bigint + (j -> 'new_accounts' ->> 'etudiants')::bigint + (j -> 'new_accounts' ->> 'intervenants')::bigint, 'F4';
    -- Participation
    select count(*) into n from public.profiles p where role = 'student' and status = 'active'
      and p.id in (select e.student_id from public.enrollments e where e.status = 'active' and e.course_id in (select id from public.courses where status = 'published'));
    assert (j ->> 'enrolled')::bigint = n and n > 0, 'F5 : inscrits à un cours';
    select count(*) into n from public.profiles p where role = 'student' and status = 'active'
      and p.id in (select e.student_id from public.enrollments e where e.status = 'active' and e.course_id in (select id from public.courses where status = 'published'))
      and (exists (select 1 from public.lesson_progress x where x.student_id = p.id and x.completed_at::date between v_to - 29 and v_to)
        or exists (select 1 from public.submissions x where x.student_id = p.id and x.submitted_at::date between v_to - 29 and v_to)
        or exists (select 1 from public.quiz_attempts x where x.student_id = p.id and x.submitted_at::date between v_to - 29 and v_to));
    assert (j ->> 'active')::bigint = n, 'F6 : actifs sur 30 jours';
    -- Progression : moyenne des inscriptions
    select round(avg(q.pct), 1) into v from (
      select 100.0 * (select count(*) from public.lesson_progress x where x.student_id = e.student_id and x.lesson_id in (select id from public.lessons where course_id = e.course_id and published))
             / (select count(*) from public.lessons where course_id = e.course_id and published) as pct
      from public.enrollments e where e.status = 'active' and exists (select 1 from public.lessons where course_id = e.course_id and published)
        and exists (select 1 from public.courses where id = e.course_id and status = 'published')
        and exists (select 1 from public.profiles where id = e.student_id and status = 'active' and role = 'student')) q;
    assert (j ->> 'progression')::numeric = v, 'F7 : progression ' || (j ->> 'progression') || ' au lieu de ' || v;
    -- Travaux et enseignement
    assert (j -> 'work' ->> 'lessons')::bigint = (select count(*) from public.lesson_progress where completed_at::date between v_from and v_to), 'F8';
    assert (j -> 'work' ->> 'submissions')::bigint = (select count(*) from public.submissions where submitted_at::date between v_from and v_to), 'F9';
    assert (j -> 'work' ->> 'quizzes')::bigint = (select count(*) from public.quiz_attempts where submitted_at::date between v_from and v_to), 'F10';
    assert (j -> 'teaching' ->> 'courses')::bigint = (select count(*) from public.courses where status = 'published' and published_at::date between v_from and v_to), 'F11';
    assert (j -> 'teaching' ->> 'corrected')::bigint = (select count(*) from public.grades where created_at::date between v_from and v_to), 'F12';
    -- Courbes et répartitions : les totaux retombent sur les effectifs
    assert jsonb_array_length(j -> 'accounts_by_month') = 12 and jsonb_array_length(j -> 'active_by_week') = 12, 'F13 : 12 mois, 12 semaines';
    assert (select sum((m ->> 'value')::bigint) from jsonb_array_elements(j -> 'accounts_by_month') m)
         = (select count(*) from public.profiles where role in ('student', 'instructor') and created_at::date between (date_trunc('month', v_to) - interval '11 months')::date and v_to), 'F14';
    assert (select sum((m ->> 'value')::bigint) from jsonb_array_elements(j -> 'by_level') m)
         = (select count(*) from public.profiles p join public.students s on s.profile_id = p.id where p.role = 'student' and p.status = 'active' and s.class_id is not null), 'F15';
    assert coalesce((select sum((m ->> 'value')::bigint) from jsonb_array_elements(j -> 'by_school') m), 0)
         = (select count(*) from public.profiles p join public.students s on s.profile_id = p.id where p.status = 'active' and p.role = 'student' and s.school_status = 'approved'), 'F16';
  end loop;
  raise notice 'OK  tableau de bord : 5 périodes comparées à un comptage direct';
  -- File et compteurs : la même définition
  perform tests.aal2('ad000000-0000-0000-0000-000000000002');
  set local role authenticated;
  j := public.crm_enrollments('{}');
  assert coalesce((j -> 'counts' ->> 'pending')::bigint, 0) = (j ->> 'total')::bigint
     and (public.crm_dashboard(current_date, current_date) -> 'reviews' ->> 'pending')::bigint = (j ->> 'total')::bigint, 'F17 : file, onglet et tableau de bord disent le même nombre';
  assert (select sum(t.nb::bigint) from jsonb_each_text(j -> 'counts') t(etat, nb)) = (select count(*) from public.profiles where role in ('student', 'instructor')), 'F18 : chaque compte dans un seul état';
  assert tests.refused($q$select public.crm_dashboard(current_date, current_date - 1)$q$, 'Période invalide'), 'F19';
  assert jsonb_typeof(public.crm_dashboard('2020-01-01', '2020-01-31') -> 'teaching' -> 'correction_days') = 'null', 'F20 : pas de donnée, pas d''estimation';
  reset role;
end $$;

-- ---------- Suppression d'un établissement : ses classes partent, l'historique des élèves reste ----------
select tests.login(null);
delete from public.schools where id = '5c000000-0000-0000-0000-00000000000a';
do $$ begin
  assert (select count(*) from public.class_groups) = 0, 'E50 : classes supprimées avec l''établissement';
  assert exists (select 1 from public.account_reviews where user_id = 'ae000000-0000-0000-0000-000000000001' and scope = 'school' and school_id is null), 'E51 : historique gardé';
end $$;
delete from auth.users where id = :u1;
do $$ begin assert not exists (select 1 from public.account_reviews where user_id = 'ae000000-0000-0000-0000-000000000001'), 'E52 : effacé avec le compte'; end $$;

select set_config('request.jwt.claims', '', false);
do $$ begin raise notice 'OK  CRM lot 3 : décisions motivées, historique, années et classes, indicateurs'; end $$;
\echo === Tests CRM lot 3 (migrations 33 et 34) réussis ===
