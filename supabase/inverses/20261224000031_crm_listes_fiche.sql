-- Annule la migration 31. Aucune donnée touchée ; remettre d'abord en ligne le site d'avant le lot 2.
drop function public.crm_search(text);
drop function public.crm_person(uuid);
drop function public.crm_people(jsonb, integer, text);
drop function public.text_matches(text, text);
