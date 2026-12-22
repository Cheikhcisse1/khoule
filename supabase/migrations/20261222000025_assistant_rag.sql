-- =============================================================================
-- Khoulé Éducation — 25. Assistant avec sources (RAG)
-- L'assistant IA s'appuie sur les contenus de la plateforme (leçons, supports PDF,
-- documents et annales) et cite ses sources.
--  * doc_sources : un contenu indexable (leçon, support, document de la bibliothèque)
--  * doc_chunks  : ses morceaux de texte, avec embedding (gte-small, 384 dimensions,
--                  calculé gratuitement dans les Edge Functions Supabase) et index plein texte
-- Confidentialité : un morceau n'est visible que par ceux qui peuvent lire le contenu
-- d'origine (RLS en chaîne sur lessons / course_materials / library_documents).
-- Seule l'Edge Function `ai` (clé service) écrit dans ces tables.
-- =============================================================================

create extension if not exists vector with schema extensions;

create table public.doc_sources (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('lesson', 'material', 'library')),
  ref_id      uuid not null,
  title       text not null default '',
  status      text not null default 'pending' check (status in ('pending', 'indexing', 'indexed', 'skipped', 'error')),
  error       text check (length(error) <= 300),
  chunk_count integer not null default 0,
  updated_at  timestamptz not null default now(),
  indexed_at  timestamptz,
  claimed_at  timestamptz,         -- prise en charge par une exécution de l'indexation
  unique (kind, ref_id)
);
create index doc_sources_pending_idx on public.doc_sources (updated_at) where status in ('pending', 'indexing');

create table public.doc_chunks (
  id        bigint generated always as identity primary key,
  source_id uuid not null references public.doc_sources (id) on delete cascade,
  position  integer not null,
  page      integer,
  content   text not null check (length(content) <= 4000),
  fts       tsvector generated always as (to_tsvector('french', content)) stored,
  embedding extensions.vector(384) not null
);
create index doc_chunks_source_idx on public.doc_chunks (source_id, position);
create index doc_chunks_fts_idx on public.doc_chunks using gin (fts);
create index doc_chunks_embedding_idx on public.doc_chunks using hnsw (embedding extensions.vector_cosine_ops);

-- Sources citées par une réponse de l'assistant (titre, type, page, lien)
alter table public.ai_messages add column sources jsonb check (sources is null or jsonb_typeof(sources) = 'array');

-- ---------- Sécurité ----------
alter table public.doc_sources enable row level security;
alter table public.doc_chunks enable row level security;
revoke all on public.doc_sources, public.doc_chunks from anon;
revoke insert, update, delete, truncate on public.doc_sources, public.doc_chunks from authenticated;

-- Une source est visible si son contenu d'origine l'est pour l'utilisateur (les sous-requêtes
-- passent elles-mêmes par la RLS des tables d'origine : leçon publiée et élève inscrit, etc.).
create policy doc_sources_read on public.doc_sources for select to authenticated using (
  case kind
    when 'lesson'   then exists (select 1 from public.lessons l where l.id = ref_id)
    when 'material' then exists (select 1 from public.course_materials m where m.id = ref_id)
    when 'library'  then exists (select 1 from public.library_documents d where d.id = ref_id)
  end);
create policy doc_chunks_read on public.doc_chunks for select to authenticated
  using (exists (select 1 from public.doc_sources s where s.id = source_id));

-- ---------- Suivi automatique des contenus à (ré)indexer ----------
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
    set title = excluded.title, status = 'pending', error = null, updated_at = now();
  return new;
end $$;
revoke execute on function public.doc_source_touch() from public, anon, authenticated;

create trigger lessons_doc_source after insert or update of title, content or delete on public.lessons
  for each row execute function public.doc_source_touch('lesson');
create trigger course_materials_doc_source after insert or update of title, file_path or delete on public.course_materials
  for each row execute function public.doc_source_touch('material');
create trigger library_documents_doc_source after insert or update of title, file_path or delete on public.library_documents
  for each row execute function public.doc_source_touch('library');

-- Contenus déjà présents : à indexer
insert into public.doc_sources (kind, ref_id, title)
  select 'lesson', id, title from public.lessons
  union all select 'material', id, title from public.course_materials
  union all select 'library', id, title from public.library_documents
on conflict (kind, ref_id) do nothing;

-- ---------- Recherche hybride (sens + mots-clés), sous la RLS de l'appelant ----------
-- Fusion des deux classements par rangs réciproques (RRF). p_source limite à un document.
create or replace function public.match_doc_chunks(
  p_embedding extensions.vector(384), p_query text, p_count integer default 6, p_source uuid default null)
returns table (chunk_id bigint, source_id uuid, kind text, ref_id uuid, title text, page integer,
               content text, similarity real, score real)
language sql stable security invoker set search_path = '' as $$
  with sem as (
    select x.id, x.sim, row_number() over (order by x.sim desc) as r
    from (select c.id, 1 - (c.embedding operator(extensions.<=>) p_embedding) as sim
          from public.doc_chunks c
          where p_source is null or c.source_id = p_source
          order by c.embedding operator(extensions.<=>) p_embedding
          limit 30) x
  ), kw as (
    select x.id, row_number() over (order by x.rank desc) as r
    from (select c.id, ts_rank_cd(c.fts, q) as rank
          from public.doc_chunks c, websearch_to_tsquery('french', coalesce(p_query, '')) q
          where c.fts @@ q and (p_source is null or c.source_id = p_source)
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
revoke execute on function public.match_doc_chunks(extensions.vector, text, integer, uuid) from public, anon;
grant execute on function public.match_doc_chunks(extensions.vector, text, integer, uuid) to authenticated;

-- Liens vers le contenu cité (calculés sous la RLS de l'appelant)
create or replace function public.doc_source_links(p_ids uuid[])
returns table (source_id uuid, kind text, title text, course_id uuid)
language sql stable security invoker set search_path = '' as $$
  select s.id, s.kind, s.title,
         case s.kind
           when 'lesson' then (select l.course_id from public.lessons l where l.id = s.ref_id)
           when 'material' then (select m.course_id from public.course_materials m where m.id = s.ref_id)
         end
  from public.doc_sources s where s.id = any (p_ids)
$$;
revoke execute on function public.doc_source_links(uuid[]) from public, anon;
grant execute on function public.doc_source_links(uuid[]) to authenticated;

-- Tableau de bord admin : état de l'indexation
create or replace function public.doc_index_stats()
returns table (status text, sources bigint, chunks bigint)
language sql stable security definer set search_path = '' as $$
  select s.status, count(*), coalesce(sum(s.chunk_count), 0)::bigint
  from public.doc_sources s where public.is_admin() group by s.status
$$;
revoke execute on function public.doc_index_stats() from public, anon;
grant execute on function public.doc_index_stats() to authenticated;
