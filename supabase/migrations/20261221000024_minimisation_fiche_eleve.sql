-- =============================================================================
-- Minimisation des données des élèves (souvent mineurs).
-- Avant : un intervenant lisait la fiche complète de ses élèves inscrits
--         (téléphone, année de naissance, nom / téléphone / e-mail du tuteur).
-- Après : seuls l'élève lui-même, l'administration et la direction / les
--         responsables de son établissement lisent cette fiche.
--         L'intervenant garde le nom et le prénom (profiles), la progression
--         (RPC course_progress) et la liste d'appel (RPC roll_roster).
-- Aucune donnée n'est modifiée ; l'interface intervenant n'utilisait pas ces colonnes.
-- =============================================================================
drop policy if exists students_read on public.students;
create policy students_read on public.students for select to authenticated
  using (profile_id = (select auth.uid()) or public.is_admin() or public.staff_sees_student(profile_id));
