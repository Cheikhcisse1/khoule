-- Annule la migration 32 : la règle de lecture des profils d'avant. Aucune donnée touchée.
drop policy profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using (public.can_see_profile(id));
drop function public.my_visible_profile_ids();
