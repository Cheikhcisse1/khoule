-- ============================================================================
-- Khoulé Éducation — 26. Indexation par petites étapes
-- Supabase coupe une Edge Function après environ 2 s de calcul : un document est donc
-- lu quelques pages à la fois, puis ses passages reçoivent leur embedding par petits lots.
--  * doc_sources.next_page : prochaine page à lire (null = lecture terminée)
--  * doc_sources.attempts  : prises en charge sans résultat (document trop lourd)
--  * doc_chunks.embedding  : vide tant que le passage n'est pas traité (il n'est alors
--                            pas proposé par la recherche par le sens)
-- ============================================================================

alter table public.doc_sources
  add column next_page integer default 1 check (next_page >= 1),
  add column attempts  integer not null default 0;
alter table public.doc_chunks alter column embedding drop not null;
create index doc_chunks_todo_idx on public.doc_chunks (source_id, position) where embedding is null;

-- Un contenu créé ou modifié est relu depuis le début
create or replace function public.doc_source_touch() returns trigger
language plpgsql security definer set search_path = '' as $$
declare k text := tg_argv[0];
begin
  if tg_op = 'DELETE' then
    delete from public.doc_sources where kind = k and ref_id = old.id;
    return old;
  end if;
  insert into public.doc_sources (kind, ref_id, title, status, updated_at)
  values (k, new.id, coalesce(new.title, ''), 'pending', now())
  on conflict (kind, ref_id) do update
    set title = excluded.title, status = 'pending', error = null, updated_at = now(), next_page = 1, attempts = 0;
  return new;
end $$;
revoke execute on function public.doc_source_touch() from public, anon, authenticated;

-- Même recherche hybride, en ignorant les passages sans embedding
create or replace function public.match_doc_chunks(
  p_embedding extensions.vector(384), p_query text, p_count integer default 6, p_source uuid default null)
returns table (chunk_id bigint, source_id uuid, kind text, ref_id uuid, title text, page integer,
               content text, similarity real, score real)
language sql stable security invoker set search_path = '' as $$
  with sem as (
    select x.id, x.sim, row_number() over (order by x.sim desc) as r
    from (select c.id, 1 - (c.embedding operator(extensions.<=>) p_embedding) as sim
          from public.doc_chunks c
          where c.embedding is not null and (p_source is null or c.source_id = p_source)
          order by c.embedding operator(extensions.<=>) p_embedding
          limit 30) x
  ), kw as (
    select x.id, row_number() over (order by x.rank desc) as r
    from (select c.id, ts_rank_cd(c.fts, q) as rank
          from public.doc_chunks c, websearch_to_tsquery('french', coalesce(p_query, '')) q
          where c.embedding is not null and c.fts @@ q and (p_source is null or c.source_id = p_source)
          order by rank desc
          limit 30) x
  ), fused as (
    select coalesce(sem.id, kw.id) as id,
           coalesce(1.0 / (60 + sem.r), 0) + coalesce(1.0 / (60 + kw.r), 0) as score,
           sem.sim
    from sem full join kw on kw.id = sem.id
  )
  select c.id, s.id, s.kind, s.ref_id, s.title, c.page, c.content,
         coalesce(f.sim, 1 - (c.embedding operator(extensions.<=>) p_embedding))::real, f.score::real
  from fused f
  join public.doc_chunks c on c.id = f.id
  join public.doc_sources s on s.id = c.source_id
  order by f.score desc
  limit least(greatest(p_count, 1), 12)
$$;
