-- =====================================================================
-- Tests du CRM, lots 5 et 6 (migrations 36 et 37). Suit rls_test_x_crm_lot4.sql : mêmes élèves, enseignants et établissements.
-- « Terminé quand » : un parent ne voit que ses enfants ; les totaux de l'IA sont sans nom ; aucune alerte n'est envoyée deux fois.
-- =====================================================================
\set ON_ERROR_STOP on
\set QUIET on

reset role;
select tests.login(null);
select set_config('request.jwt.claims', '', false);

create function tests.pa(k int) returns uuid language sql immutable as $$ select ('a5000000-0000-0000-0000-' || lpad(k::text, 12, '0'))::uuid $$;
create function tests.n(q text) returns bigint language plpgsql security definer as $$ declare v bigint; begin execute q into v; return v; end $$;   -- comptage par le propriétaire
create table tests.codes (k text primary key, code text);
grant all on tests.codes to authenticated;
insert into auth.users (id, email, raw_user_meta_data)
select tests.pa(k), 'parent' || k || '@test.sn', jsonb_build_object('role', 'parent', 'first_name', 'Parent', 'last_name', 'Lot5 ' || k) from generate_series(1, 4) k;
-- Un étudiant majeur, et une tentative de se donner un rôle interdit à l'inscription
insert into auth.users (id, email, raw_user_meta_data) values
  (tests.pa(20), 'majeur5@test.sn', jsonb_build_object('role', 'student', 'first_name', 'Majeur', 'last_name', 'Lot5', 'class_id', (select id from public.classes where cycle = 'superieur' order by sort_order limit 1))),
  (tests.pa(21), 'pirate5@test.sn', '{"role":"admin","first_name":"Pirate","last_name":"Lot5"}');
update public.profiles set status = 'active' where id = tests.pa(20);
grant execute on all functions in schema tests to authenticated, anon;
do $$ begin
  assert (select role = 'parent' and status = 'active' from public.profiles where id = tests.pa(1)), 'A1 : compte parent actif';
  assert not exists (select 1 from public.students where profile_id = tests.pa(1)) and not exists (select 1 from public.instructors where profile_id = tests.pa(1)), 'A2 : ni élève ni intervenant';
  assert (select role = 'student' and status = 'pending' from public.profiles where id = tests.pa(21)), 'A3 : aucun rôle d''administration à l''inscription';
end $$;

-- ---------- Un parent sans lien ne lit rien : toutes les tables, une par une ----------
insert into public.student_followups (id, school_id, student_id, author_id, kind, body) values
  ('f5000000-0000-0000-0000-000000000001', '54000000-0000-0000-0000-00000000000a', tests.st(1), tests.pr(11), 'observation', 'Observation interne lot5'),
  ('f5000000-0000-0000-0000-000000000002', '54000000-0000-0000-0000-00000000000a', tests.st(1), tests.pr(11), 'encouragement', 'Bravo lot5');
create function tests.readable() returns text[] language plpgsql as $$   -- avec les droits de celui qui appelle
declare t text; v_n bigint; v_out text[] := '{}'; begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'p') order by 1 loop
    begin execute format('select count(*) from public.%I', t) into v_n; exception when insufficient_privilege then v_n := 0; end;
    if v_n > 0 then v_out := v_out || t; end if;
  end loop;
  return v_out;
end $$;
grant execute on function tests.readable() to authenticated;
select tests.login(tests.pa(1)); set role authenticated;
do $$ declare v text[] := tests.readable(); begin
  assert v <@ array['classes', 'subjects', 'class_subjects', 'schools', 'school_programs', 'school_years', 'roles', 'profiles', 'notifications', 'video_categories'], 'B1 : tables lisibles par un parent : ' || v::text;
  assert (select count(*) from public.profiles) = 1, 'B2 : seulement son propre profil';
  assert public.auth_role() is null and public.my_children() = '[]', 'B3';
  assert tests.refused($q$select public.child_overview(tests.st(1))$q$, 'Accès refusé') and tests.refused($q$select * from public.student_subject_progress(tests.st(1))$q$, 'Accès refusé')
     and tests.refused($q$select public.family_links(tests.st(1))$q$, 'Accès refusé') and tests.refused($q$select * from public.support_contents(tests.st(1), tests.subj(0))$q$, 'Accès refusé')
     and tests.refused($q$select public.parent_invite(tests.st(1), 'pere')$q$, 'Accès refusé') and tests.refused($q$select public.crm_person(tests.st(1))$q$, 'Accès refusé')
     and tests.refused($q$select public.followup_share('f5000000-0000-0000-0000-000000000001', true)$q$, 'Accès refusé') and tests.refused($q$select public.crm_automations()$q$, 'Accès refusé')
     and tests.refused($q$select public.parent_consent(tests.st(1), true, 'v')$q$, 'Accès refusé'), 'B4 : fonctions fermées';
  assert tests.refused($q$insert into public.messages (sender_id, recipient_id, body) values (tests.pa(1), tests.st(1), 'Bonjour')$q$, '%row-level security%')
     and tests.refused($q$insert into public.parent_links (parent_id, student_id, relation, status) values (tests.pa(1), tests.st(1), 'pere', 'active')$q$, 'permission denied%')
     and tests.refused($q$select * from public.parent_invites$q$, 'permission denied%'), 'B5 : pas de lien fabriqué, pas de message';
  update public.profiles set role = 'admin' where id = tests.pa(1);
  assert (select role from public.profiles where id = tests.pa(1)) = 'parent', 'B6 : le rôle ne se change pas soi-même';
end $$;
reset role;

-- ---------- Qui invite ----------
select tests.login(tests.st(1)); set role authenticated;
do $$ begin assert tests.refused($q$select public.parent_invite(tests.st(1), 'pere')$q$, 'Accès refusé') and tests.refused($q$select public.parent_redeem('X')$q$, 'Accès refusé'), 'C1 : l''élève ne crée pas le lien'; end $$;
reset role; select tests.login(tests.pr(1)); set role authenticated;
do $$ begin assert tests.refused($q$select public.parent_invite(tests.st(1), 'pere')$q$, 'Accès refusé'), 'C2 : ni son enseignant'; end $$;
reset role; select tests.login(tests.pr(13)); set role authenticated;
do $$ begin assert tests.refused($q$select public.parent_invite(tests.st(1), 'pere')$q$, 'Accès refusé') and tests.refused($q$select public.family_links(tests.st(1))$q$, 'Accès refusé'), 'C3 : ni une autre école'; end $$;
reset role; select tests.login(tests.pr(12)); set role authenticated;
do $$ begin assert tests.refused($q$select public.parent_invite(tests.st(1), 'pere')$q$, 'Accès refusé'), 'C4 : responsable des 5e, élève de 6e'; end $$;
reset role; select tests.login(tests.pr(11)); set role authenticated;
do $$ begin
  assert tests.refused($q$select public.parent_invite(tests.st(6), 'pere')$q$, 'Accès refusé'), 'C5 : élève pas encore accepté par l''école';
  assert tests.refused($q$select public.parent_invite(tests.st(1), 'voisin')$q$, 'Choisissez%') and tests.refused($q$select public.parent_invite(tests.st(1), null)$q$, 'Choisissez%'), 'C6';
  insert into tests.codes select 'a', public.parent_invite(tests.st(1), 'mere') ->> 'code';
  insert into tests.codes select 'vieux', public.parent_invite(tests.st(1), 'tuteur') ->> 'code';
  assert (select code ~ '^[A-Z2-9]{5}-[A-Z2-9]{5}$' from tests.codes where k = 'a'), 'C7 : forme du code';
  assert jsonb_array_length(public.family_links(tests.st(1)) -> 'invites') = 2 and not public.family_links(tests.st(1))::text like '%hash%', 'C8';
end $$;
reset role; select tests.login(null);
do $$ begin
  assert not exists (select 1 from public.parent_invites i join tests.codes c on i.code_hash like '%' || replace(c.code, '-', '') || '%'), 'C9 : le code n''est jamais gardé en clair';
  assert not exists (select 1 from public.audit_log a, tests.codes c where a.details::text like '%' || c.code || '%') and tests.logged('parent.invite', tests.st(1)) = 2, 'C10 : journalisé, sans le code';
  update public.parent_invites set expires_at = now() - interval '1 second' where relation = 'tuteur';
end $$;

-- ---------- Utiliser un code ----------
select tests.login(tests.pa(1)); set role authenticated;
do $$ begin
  assert public.parent_redeem('AAAAA-AAAAA') = '{"ok": false, "reason": "invalid"}' and public.parent_redeem(null) ->> 'reason' = 'invalid', 'D1';
  assert public.parent_redeem((select code from tests.codes where k = 'vieux')) ->> 'reason' = 'invalid', 'D2 : code expiré';
  assert public.parent_redeem((select lower(replace(code, '-', ' ')) from tests.codes where k = 'a')) = '{"ok": true, "status": "active"}', 'D3 : minuscules et espace acceptés';
  assert public.parent_redeem((select code from tests.codes where k = 'a')) ->> 'reason' = 'invalid', 'D4 : une seule fois';
end $$;
reset role; select tests.login(tests.pa(2)); set role authenticated;
do $$ begin
  assert public.parent_redeem((select code from tests.codes where k = 'a')) ->> 'reason' = 'invalid', 'D5 : ni par un autre';
  for k in 1..9 loop perform public.parent_redeem('BBBBB-BBBB' || k); end loop;
  assert public.parent_redeem('CCCCC-CCCCC') ->> 'reason' = 'too_many', 'D6 : dix essais par heure';
end $$;
reset role;

-- ---------- Ce que voit le parent ----------
select tests.login(tests.pa(1)); set role authenticated;
do $$ declare j jsonb := public.child_overview(tests.st(1)); v text[]; begin
  assert jsonb_array_length(public.my_children()) = 1 and public.my_children() -> 0 ->> 'relation' = 'mere', 'E1';
  assert jsonb_array_length(j -> 'grades') = tests.n('select least(30, count(*)) from public.grades where student_id = tests.st(1)') and jsonb_array_length(j -> 'grades') > 0
     and jsonb_array_length(j -> 'subjects') = tests.n('select count(distinct subject_id) from public.followed_courses(array[tests.st(1)], null)'), 'E2 : ses notes, ses matières';
  assert j -> 'followups' = '[]' and not j::text like '%interne lot5%', 'E3 : aucune observation tant qu''elle n''est pas partagée';
  assert not exists (select 1 from jsonb_array_elements(j -> 'subjects') x where x -> 'difficulty' <> 'null'), 'E4 : pas de signal « À accompagner »';
  assert tests.refused($q$select public.child_overview(tests.st(2))$q$, 'Accès refusé') and tests.refused($q$select public.child_overview(null)$q$, 'Accès refusé'), 'E5 : pas un autre élève';
  v := tests.readable();
  assert v <@ array['classes', 'subjects', 'class_subjects', 'schools', 'school_programs', 'school_years', 'roles', 'profiles', 'notifications', 'video_categories', 'parent_links', 'consent_records', 'announcements'], 'E6 : ' || v::text;
  assert (select count(*) from public.profiles) = 1 and (select count(*) from public.parent_links) = 1, 'E7 : même lié, aucune table de l''élève ouverte';
end $$;
reset role; select tests.login(tests.pa(2)); set role authenticated;
do $$ begin assert tests.refused($q$select public.child_overview(tests.st(1))$q$, 'Accès refusé') and (select count(*) from public.parent_links) = 0, 'E8 : un autre parent ne voit rien'; end $$;
reset role;

-- ---------- Observations partagées (D6) ----------
select tests.login(tests.pr(13)); set role authenticated;
do $$ begin assert tests.refused($q$select public.followup_share('f5000000-0000-0000-0000-000000000002', true)$q$, 'Accès refusé'), 'F1 : autre école'; end $$;
reset role; select tests.login(tests.pr(11)); set role authenticated;
select public.followup_share('f5000000-0000-0000-0000-000000000002', true);
reset role; select tests.login(tests.pa(1)); set role authenticated;
do $$ declare j jsonb := public.child_overview(tests.st(1)) -> 'followups'; begin
  assert jsonb_array_length(j) = 1 and j -> 0 ->> 'body' = 'Bravo lot5' and tests.told(tests.pa(1), 'Nouvelle observation%') = 1, 'F2 : celle-là seulement, et le parent est prévenu';
  assert not exists (select 1 from public.notifications where body like '%Bravo%'), 'F3 : le texte n''est pas dans la notification';
end $$;
reset role; select tests.login(tests.pr(11)); set role authenticated;
select public.followup_share('f5000000-0000-0000-0000-000000000002', false);
reset role; select tests.login(tests.pa(1)); set role authenticated;
do $$ begin assert public.child_overview(tests.st(1)) -> 'followups' = '[]', 'F4 : le partage se retire'; end $$;

-- ---------- Accord du parent ----------
do $$ begin
  assert tests.refused($q$select public.parent_consent(tests.st(1), false, 'v1')$q$, 'Aucun accord%'), 'G1';
  perform public.parent_consent(tests.st(1), true, 'v1'); perform public.parent_consent(tests.st(1), true, 'v1');
  assert (select count(*) from public.consent_records) = 1 and public.my_children() -> 0 ->> 'consent_at' is not null, 'G2 : un seul accord ouvert';
  perform public.parent_consent(tests.st(1), false, 'v1');
  assert (select count(*) from public.consent_records where withdrawn_at is not null) = 1 and tests.told(tests.pr(11), 'Un parent retire%') = 1, 'G3 : retrait gardé, école prévenue';
end $$;
reset role;

-- ---------- Annonces ----------
select tests.login(null);
insert into public.announcements (title, body, audience, class_id, school_id, author_id) values
  ('L5 parents A', 'x', 'parents', null, '54000000-0000-0000-0000-00000000000a', tests.pr(11)), ('L5 parents B', 'x', 'parents', null, '54000000-0000-0000-0000-00000000000b', tests.pr(13)),
  ('L5 tous', 'x', 'all', null, null, null), ('L5 eleves', 'x', 'students', null, null, null), ('L5 6e', 'x', 'class', tests.class_of('6E'), null, null), ('L5 5e', 'x', 'class', tests.class_of('5E'), null, null);
do $$ begin
  assert tests.told(tests.pa(1), '%L5 parents A') = 1 and tests.told(tests.pa(1), '%L5 6e') = 1 and tests.told(tests.pa(1), '%L5 tous') = 1 and tests.told(tests.pa(1), '%L5 parents B') = 0
     and tests.told(tests.pa(1), '%L5 eleves') = 0 and tests.told(tests.pa(1), '%L5 5e') = 0, 'H1 : le parent prévenu pour ses enfants seulement';
  assert tests.told(tests.pa(2), '%L5%') = 0 and tests.told(tests.st(1), '%L5 parents%') = 0 and tests.told(tests.st(1), '%L5 eleves') = 1, 'H2 : sans lien, rien ; les élèves comme avant';
end $$;
select tests.login(tests.pa(1)); set role authenticated;
do $$ begin assert (select array_agg(title order by title) from public.announcements where title like 'L5%') = array['L5 6e', 'L5 parents A', 'L5 tous'], 'H3'; end $$;
reset role; select tests.login(tests.st(1)); set role authenticated;
do $$ begin assert (select array_agg(title order by title) from public.announcements where title like 'L5%') = array['L5 6e', 'L5 eleves', 'L5 tous'], 'H4'; end $$;
reset role; select tests.login(tests.pa(2)); set role authenticated;
do $$ begin assert not exists (select 1 from public.announcements), 'H5'; end $$;
reset role;

-- ---------- Couper l'accès ----------
select tests.login(tests.st(1)); set role authenticated;
do $$ begin
  assert jsonb_array_length(public.family_links(tests.st(1)) -> 'links') = 1 and public.family_links(tests.st(1)) -> 'invites' = '[]', 'I1 : l''élève sait qui le suit';
  assert tests.refused($q$select public.parent_revoke(tests.pa(1), tests.st(1))$q$, 'Accès refusé'), 'I2 : un élève mineur ne coupe pas seul';
end $$;
reset role; select tests.login(tests.pr(13)); set role authenticated;
do $$ begin assert tests.refused($q$select public.parent_revoke(tests.pa(1), tests.st(1))$q$, 'Accès refusé'), 'I3'; end $$;
reset role; select tests.login(null);
update public.profiles set status = 'suspended' where id = tests.pa(1);
select tests.login(tests.pa(1)); set role authenticated;
do $$ begin assert tests.refused($q$select public.child_overview(tests.st(1))$q$, 'Accès refusé') and public.my_children() = '[]' and not exists (select 1 from public.announcements), 'I4 : parent suspendu'; end $$;
reset role; select tests.login(null);
update public.profiles set status = 'active' where id = tests.pa(1);
select tests.login(tests.pr(11)); set role authenticated;
select public.parent_revoke(tests.pa(1), tests.st(1));
reset role; select tests.login(tests.pa(1)); set role authenticated;
do $$ begin assert tests.refused($q$select public.child_overview(tests.st(1))$q$, 'Accès refusé') and public.my_children() = '[]' and not exists (select 1 from public.announcements), 'I5 : révoqué, accès coupé aussitôt'; end $$;
reset role; select tests.login(null);
do $$ begin assert tests.logged('parent.revoke', tests.st(1)) = 1 and tests.logged('parent.link', tests.st(1)) = 1, 'I6 : journal'; end $$;

-- ---------- Étudiant majeur : son accord d'abord ----------
select tests.aal2('ad000000-0000-0000-0000-000000000001'); set role authenticated;
insert into tests.codes select 'm', public.parent_invite(tests.pa(20), 'pere') ->> 'code';
do $$ begin
  for k in 1..4 loop perform public.parent_invite(tests.pa(20), 'autre'); end loop;
  assert tests.refused($q$select public.parent_invite(tests.pa(20), 'autre')$q$, 'Cinq codes%') and public.parent_cancel_invites(tests.st(1)) >= 0, 'J1 : cinq codes au plus';
end $$;
reset role; select set_config('request.jwt.claims', '', false); select tests.login(tests.pa(3)); set role authenticated;
do $$ begin
  assert public.parent_redeem((select code from tests.codes where k = 'm')) ->> 'status' = 'awaiting_student', 'J2';
  assert tests.refused($q$select public.child_overview(tests.pa(20))$q$, 'Accès refusé') and public.my_children() -> 0 ->> 'last_name' is null, 'J3 : rien avant l''accord';
  assert tests.refused($q$select public.parent_answer(tests.pa(3), true)$q$, 'Cette demande%'), 'J4 : le parent ne répond pas à sa place';
end $$;
reset role; select tests.login(tests.pa(20)); set role authenticated;
select public.parent_answer(tests.pa(3), true);
reset role; select tests.login(tests.pa(3)); set role authenticated;
do $$ begin assert public.child_overview(tests.pa(20)) ? 'grades', 'J5'; end $$;
reset role; select tests.login(tests.pa(20)); set role authenticated;
select public.parent_revoke(tests.pa(3), tests.pa(20));
reset role; select tests.login(tests.pa(3)); set role authenticated;
do $$ begin assert tests.refused($q$select public.child_overview(tests.pa(20))$q$, 'Accès refusé'), 'J6 : l''étudiant majeur peut retirer son accord'; end $$;
reset role; select tests.login(null);

-- ---------- Messages privés (D4) ----------
insert into public.messages (id, sender_id, recipient_id, body) values
  ('95000000-0000-0000-0000-000000000001', tests.pr(1), tests.st(1), 'Privé lot5 un'), ('95000000-0000-0000-0000-000000000002', tests.pr(1), tests.st(1), 'Privé lot5 deux');
select tests.aal2('ad000000-0000-0000-0000-000000000001'); set role authenticated;
do $$ begin
  assert not exists (select 1 from public.messages where body like 'Privé lot5%'), 'K1 : même le super administrateur ne lit pas';
  assert tests.refused($q$insert into public.content_reports (kind, ref_id, reason) values ('message', '95000000-0000-0000-0000-000000000001', 'autre')$q$, '%row-level security%'),
    'K2 : il ne peut pas signaler lui-même pour lire';
end $$;
reset role; select set_config('request.jwt.claims', '', false); select tests.login(tests.st(1)); set role authenticated;
insert into public.content_reports (kind, ref_id, reason) values ('message', '95000000-0000-0000-0000-000000000001', 'harcelement');
reset role; select tests.aal2('ad000000-0000-0000-0000-000000000001'); set role authenticated;
do $$ begin
  assert (select array_agg(body) from public.messages where body like 'Privé lot5%') = array['Privé lot5 un'], 'K3 : le message signalé seulement';
  delete from public.messages where id = '95000000-0000-0000-0000-000000000001';
end $$;
reset role; select set_config('request.jwt.claims', '', false); select tests.login(tests.st(1)); set role authenticated;
do $$ begin assert (select count(*) from public.messages where body like 'Privé lot5%') = 1, 'K4 : l''élève lit les siens ; le signalé est supprimé'; end $$;
reset role; select tests.login(null);

-- ---------- Administration ----------
select tests.aal2('ad000000-0000-0000-0000-000000000002'); set role authenticated;
do $$ declare j jsonb; begin
  assert (public.crm_people('{"kind":"parents"}') ->> 'total')::int >= 4, 'L1 : onglet Parents';
  j := public.crm_person(tests.pa(1));
  assert jsonb_array_length(j -> 'children') = 1 and j -> 'children' -> 0 ->> 'status' = 'revoked', 'L2 : fiche parent avec l''historique';
  assert exists (select 1 from public.crm_search('Lot5') where subtitle = 'Parent'), 'L3';
end $$;
reset role; select set_config('request.jwt.claims', '', false); select tests.login(null);

-- =====================================================================
-- Automatisations
-- =====================================================================
do $$ begin
  assert not exists (select 1 from public.automation_rules where enabled) and (select count(*) from public.automation_rules) = 5, 'M1 : tout est désactivé au départ';
  perform public.run_automations();
  assert not exists (select 1 from public.automation_runs) and not exists (select 1 from public.notifications where type = 'automation'), 'M2 : rien ne part';
  assert (select count(*) from cron.job where jobname = 'automations-daily') = 1, 'M3';
end $$;
select tests.login(tests.pr(1)); set role authenticated;
do $$ begin
  assert tests.refused($q$select public.crm_automations()$q$, 'Accès refusé') and tests.refused($q$select public.automation_preview('homework_due')$q$, 'Accès refusé') and tests.refused($q$select public.automation_set('homework_due', true, '{"hours":48}')$q$, 'Accès refusé')
     and tests.refused($q$select public.automation_run_now('homework_due')$q$, 'Accès refusé') and tests.refused($q$select public.run_automations()$q$, 'permission denied%') and tests.refused($q$select * from public.automation_targets('homework_due')$q$, 'permission denied%')
     and tests.refused($q$select public.automation_execute('homework_due')$q$, 'permission denied%') and tests.refused($q$select public.crm_ai(current_date, current_date)$q$, 'Accès refusé') and (select count(*) from public.automation_rules) = 0, 'M4 : enseignant';
end $$;
reset role; select tests.login('ad000000-0000-0000-0000-000000000004'); set role authenticated;   -- responsable pédagogique
do $$ begin
  assert not (public.crm_automations() ->> 'can_edit')::boolean and public.automation_preview('homework_due') >= 0 and public.crm_ai(current_date, current_date) ? 'calls', 'M5 : lecture';
  assert tests.refused($q$select public.automation_set('homework_due', true, '{"hours":48}')$q$, 'Accès refusé') and tests.refused($q$select public.automation_run_now('homework_due')$q$, 'Accès refusé'), 'M6 : pas de réglage';
end $$;
reset role; select tests.aal2('ad000000-0000-0000-0000-000000000002'); set role authenticated;
do $$ begin
  assert tests.refused($q$select public.automation_set('homework_due', true, '{"hours":2}')$q$, 'Réglage hors%') and tests.refused($q$select public.automation_set('homework_due', true, '{}')$q$, 'Réglage hors%')
     and tests.refused($q$select public.automation_set('homework_due', true, null)$q$, 'Réglage hors%') and tests.refused($q$select public.automation_set('homework_due', true, '{"hours":"x"}')$q$, 'Réglage invalide')
     and tests.refused($q$select public.automation_set('repeated_difficulty', true, '{"min_works":1,"threshold":10}')$q$, 'Réglage hors%') and tests.refused($q$select public.automation_set('inconnue', true, '{}')$q$, 'Règle inconnue'), 'M7 : limites';
  assert tests.refused($q$select public.automation_run_now('homework_due')$q$, 'Activez%'), 'M8 : une règle éteinte ne s''exécute pas';
  perform public.automation_set('homework_due', true, '{"hours":48,"pirate":"x"}');
  perform public.automation_set('content_waiting', true, '{"days":3}'); perform public.automation_set('weekly_report', true, '{}');
  perform public.automation_set('repeated_difficulty', true, '{"min_works":3,"threshold":10}'); perform public.automation_set('inactive_student', true, '{"days":14,"teacher_days":7}');
  assert (select params from public.automation_rules where key = 'homework_due') = '{"hours": 48}', 'M9 : réglage inconnu ignoré';
end $$;
reset role; select set_config('request.jwt.claims', '', false); select tests.login(null);

-- Jeu d'essai : un devoir dans 24 h, un dans 5 jours ; l'élève 1 a déjà rendu le premier
insert into public.exercises (id, course_id, title, instructions) values ('e5000000-0000-0000-0000-000000000001', tests.co(1), 'Bientôt lot5', 'x'), ('e5000000-0000-0000-0000-000000000002', tests.co(1), 'Plus tard lot5', 'x');
insert into public.assignments (id, course_id, exercise_id, due_at) values
  ('e5000000-0000-0000-0000-0000000000a1', tests.co(1), 'e5000000-0000-0000-0000-000000000001', now() + interval '24 hours'),
  ('e5000000-0000-0000-0000-0000000000a2', tests.co(1), 'e5000000-0000-0000-0000-000000000002', now() + interval '5 days');
insert into public.submissions (assignment_id, student_id, content) values ('e5000000-0000-0000-0000-0000000000a1', tests.st(1), 'Fait');
do $$ declare v_n bigint; begin
  perform public.run_automations();
  assert tests.told(tests.st(2), 'À rendre bientôt : Bientôt lot5') = 1 and tests.told(tests.st(1), 'À rendre bientôt%') = 0 and tests.told(tests.st(2), 'À rendre bientôt : Plus tard%') = 0, 'N1 : seulement qui n''a pas rendu, et seulement le devoir proche';
  assert tests.told(tests.pr(1), '% à accompagner') = 1 and tests.told(tests.st(1), '% à accompagner') = 0, 'N2 : l''enseignant, jamais l''élève';
  assert not exists (select 1 from public.automation_runs where error is not null) and (select count(*) from public.automation_runs) = 5, 'N3 : cinq exécutions, sans erreur';
  select count(*) into v_n from public.notifications where type = 'automation';
  perform public.run_automations();
  assert (select count(*) from public.notifications where type = 'automation') = v_n, 'N4 : rien n''est renvoyé';
  assert (select count(*) from public.automation_targets('weekly_report', false)) = 0, 'N5 : rapport le lundi, une fois';
end $$;

-- Inactivité : l'élève d'abord, l'enseignant une semaine plus tard
do $$ begin
  insert into public.lessons (course_id, title, published) values (tests.co(4), 'Leçon lot5', true);
  update public.submissions set submitted_at = now() - interval '17 days' where student_id = tests.st(3);
  update public.enrollments set enrolled_at = now() - interval '60 days' where student_id = tests.st(3);
  perform public.automation_execute('inactive_student');
  assert tests.told(tests.st(3), 'Vos cours vous attendent') = 1 and tests.told(tests.pr(1), '%sans activité%') = 0, 'O1 : 17 jours, l''élève seulement';
  update public.submissions set submitted_at = now() - interval '22 days' where student_id = tests.st(3);
  perform public.automation_execute('inactive_student'); perform public.automation_execute('inactive_student');
  assert tests.told(tests.pr(1), '1 élève sans activité récente') = 1 and tests.told(tests.pr(2), '%sans activité%') = 0, 'O2 : puis son enseignant, une fois';
end $$;

-- Une règle en erreur n'arrête pas les autres, et n'envoie rien à moitié
create function tests.boom() returns trigger language plpgsql as $$ begin if new.type = 'automation' and new.title like 'À rendre%' then raise exception 'Panne simulée'; end if; return new; end $$;
create trigger boom before insert on public.notifications for each row execute function tests.boom();
delete from public.automation_sent where rule_key in ('homework_due', 'repeated_difficulty');
do $$ declare v_id bigint := (select max(id) from public.automation_runs); begin
  perform public.run_automations();
  assert (select error = 'Panne simulée' and notified = 0 from public.automation_runs where id > v_id and rule_key = 'homework_due')
     and (select error is null and notified > 0 from public.automation_runs where id > v_id and rule_key = 'repeated_difficulty'), 'P1';
  assert not exists (select 1 from public.automation_sent where rule_key = 'homework_due'), 'P2 : sera retenté demain';
end $$;
drop trigger boom on public.notifications;

-- Contenus en attente, rapport, seuil réglable
insert into public.videos (id, title, source, youtube_id, class_id, subject_id, author_id, status) values ('b5000000-0000-0000-0000-000000000001', 'Vidéo lot5', 'youtube', 'abcdefghij5', tests.class_of('6E'), tests.subj(0), tests.pr(1), 'pending');
select tests.aal2('ad000000-0000-0000-0000-000000000002'); set role authenticated;
do $$ begin
  assert public.automation_run_now('weekly_report') >= 0 and tests.told('ad000000-0000-0000-0000-000000000002', 'Votre rapport de la semaine') = 1 and tests.told(tests.pr(11), 'Rapport de la semaine : CEM Suivi A') = 1
     and tests.told(tests.pr(12), 'Rapport de la semaine%') = 0 and tests.told(tests.pr(11), '%Suivi B%') = 0, 'Q1 : chaque direction reçoit le sien';
  assert public.automation_run_now('weekly_report') = 0, 'Q2';
  assert (public.crm_automations() -> 'runs' -> 0) ? 'notified' and tests.logged('automation.run') >= 2 and tests.logged('automation.change') = 5
     and tests.n($q$select count(*) from public.audit_log where action like 'automation.%' and details ->> 'rule' is null$q$) = 0, 'Q3 : journal, avec le nom de la règle';
  perform public.automation_set('repeated_difficulty', false, '{"min_works":3,"threshold":5}');
  assert (public.students_to_support('all') -> 'rule' ->> 'threshold')::numeric = 5, 'Q4 : le seuil vaut partout, même règle éteinte';
  perform public.automation_set('repeated_difficulty', false, '{"min_works":3,"threshold":10}');
end $$;
reset role; select set_config('request.jwt.claims', '', false); select tests.login(null);

-- =====================================================================
-- Usage de l'IA et contenus proposés
-- =====================================================================
delete from public.ai_usage; delete from public.ai_usage_daily;
insert into public.ai_usage (user_id, day, count) values (tests.st(1), current_date - 40, 3), (tests.st(2), current_date - 40, 2), (tests.pr(1), current_date - 40, 4), (tests.st(1), current_date, 7);
do $$ begin
  perform public.ai_cleanup();
  assert not exists (select 1 from public.ai_usage where day < current_date - 30), 'R1 : détail effacé';
  assert (select calls = 5 and users = 2 from public.ai_usage_daily where audience = 'student' and day = current_date - 40) and (select calls = 4 from public.ai_usage_daily where audience = 'staff'), 'R2 : totaux gardés';
  perform public.ai_cleanup();
  assert (select sum(calls) from public.ai_usage_daily) = 9, 'R3 : jamais compté deux fois';
end $$;
select tests.aal2('ad000000-0000-0000-0000-000000000002'); set role authenticated;
do $$ declare j jsonb := public.crm_ai(current_date - 60, current_date); begin
  assert (j ->> 'calls')::int = 16 and (j ->> 'student_calls')::int = 12 and jsonb_array_length(j -> 'days') = 61, 'R4 : avec aujourd''hui';
  assert not j::text like '%c4000000%' and not j::text like '%Suivi%', 'R5 : aucun nom, aucun identifiant';
end $$;
reset role; select set_config('request.jwt.claims', '', false); select tests.login(null);
update public.videos set status = 'published' where id = 'b5000000-0000-0000-0000-000000000001';
select tests.login(tests.pr(1)); set role authenticated;
do $$ begin
  assert exists (select 1 from public.support_contents(tests.st(1), tests.subj(0)) where kind = 'video' and title = 'Vidéo lot5') and exists (select 1 from public.support_contents(tests.st(1), tests.subj(0)) where kind = 'quiz'), 'S1';
  assert not exists (select 1 from public.support_contents(tests.st(3), tests.subj(0)) where kind = 'video'), 'S2 : la classe de l''élève';
  assert tests.refused($q$select * from public.support_contents(tests.st(5), tests.subj(0))$q$, 'Accès refusé'), 'S3';
end $$;
reset role; select tests.login(null); set role anon;
do $$ begin
  assert tests.refused($q$select public.my_children()$q$, 'permission denied%') and tests.refused($q$select public.parent_redeem('A')$q$, 'permission denied%') and tests.refused($q$select public.child_overview('c4000000-0000-0000-0000-000000000001')$q$, 'permission denied%')
     and tests.refused($q$select public.crm_ai(current_date, current_date)$q$, 'permission denied%') and tests.refused($q$select * from public.parent_links$q$, 'permission denied%'), 'T1 : visiteur';
end $$;
reset role;
select 'OK lots 5 et 6 : parents, observations partagées, messages privés, automatisations, usage de l''IA';
