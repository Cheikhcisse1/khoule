-- =============================================================================
-- Khoulé Éducation — 29. Module « Cours vidéo »
-- Vidéos envoyées par les intervenants ou venant de YouTube, avec validation par l'administration,
-- association aux cours, ressources, parcours, reprise de lecture et suivi personnel.
-- Migration additive : aucune donnée existante n'est modifiée ni supprimée. lessons.video_url et les
-- supports vidéo continuent de fonctionner.
-- Aucun fichier vidéo dans les tables : bucket privé « videos », chemin {video_id}/{fichier}.
-- =============================================================================

-- ---------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------
create table public.video_categories (
  id         smallint generated always as identity primary key,
  name       text not null unique check (length(trim(name)) between 2 and 60),
  sort_order smallint not null default 0
);
insert into public.video_categories (name, sort_order) values
  ('Cours', 1), ('Exercices corrigés', 2), ('Méthode', 3), ('Expérience et démonstration', 4), ('Révision d''examen', 5), ('Culture générale', 6);

create table public.videos (
  id             uuid primary key default gen_random_uuid(),
  title          text not null check (length(trim(title)) between 3 and 150),
  description    text check (length(description) <= 5000),
  source         text not null check (source in ('upload', 'youtube')),
  youtube_id     text check (youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
  channel        text check (length(channel) <= 150),
  file_path      text,
  thumb_path     text,
  subtitles_path text,
  size_bytes     bigint check (size_bytes >= 0),
  duration_s     integer check (duration_s between 0 and 86400),
  class_id       smallint not null references public.classes (id),
  subject_id     smallint not null references public.subjects (id),
  chapter        text check (length(chapter) <= 120),
  notions        text[] not null default '{}' check (cardinality(notions) <= 12),
  category_id    smallint references public.video_categories (id) on delete set null,
  language       text not null default 'fr' check (language in ('fr', 'en', 'wo', 'ar', 'autre')),
  transcript     text check (length(transcript) <= 200000),
  visibility     text not null default 'all' check (visibility in ('all', 'courses')),
  status         text not null default 'draft' check (status in ('draft', 'pending', 'approved', 'published', 'rejected', 'archived')),
  review_note    text check (length(review_note) <= 1000),
  reviewed_by    uuid references public.profiles (id) on delete set null,
  reviewed_at    timestamptz,
  published_at   timestamptz,
  unavailable_at timestamptz,       -- YouTube : supprimée, privée ou intégration interdite
  author_id      uuid default auth.uid() references public.profiles (id) on delete set null,
  search         text not null default '',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check ((source = 'youtube') = (youtube_id is not null)),
  check (source = 'upload' or file_path is null),
  check (file_path is null or file_path like id::text || '/%'),
  check (thumb_path is null or thumb_path like id::text || '/%'),
  check (subtitles_path is null or subtitles_path like id::text || '/%'),
  check (status in ('draft', 'rejected', 'archived') or source = 'youtube' or file_path is not null)
);
create index videos_library_idx on public.videos (class_id, subject_id, published_at desc) where status = 'published';
create index videos_recent_idx on public.videos (published_at desc) where status = 'published';
create index videos_author_idx on public.videos (author_id, updated_at desc);
create index videos_queue_idx on public.videos (updated_at) where status = 'pending';
create index videos_youtube_idx on public.videos (youtube_id) where youtube_id is not null;

create table public.video_courses (
  video_id   uuid not null references public.videos (id) on delete cascade,
  course_id  uuid not null references public.courses (id) on delete cascade,
  lesson_id  uuid references public.lessons (id) on delete set null,
  added_by   uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (video_id, course_id)
);
create index video_courses_course_idx on public.video_courses (course_id);
create index video_courses_lesson_idx on public.video_courses (lesson_id) where lesson_id is not null;

create table public.video_resources (
  id         uuid primary key default gen_random_uuid(),
  video_id   uuid not null references public.videos (id) on delete cascade,
  kind       text not null check (kind in ('document', 'exercise', 'correction')),
  title      text not null check (length(trim(title)) between 1 and 150),
  body       text check (length(body) <= 10000),
  file_path  text check (file_path is null or file_path like video_id::text || '/%'),
  size_bytes bigint check (size_bytes >= 0),
  created_at timestamptz not null default now(),
  check (file_path is not null or length(trim(body)) > 0)
);
create index video_resources_video_idx on public.video_resources (video_id, created_at);

-- Suivi personnel : visible de son seul propriétaire (ni l'intervenant, ni l'administration)
create table public.video_progress (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  video_id   uuid not null references public.videos (id) on delete cascade,
  position_s integer not null default 0 check (position_s >= 0),
  duration_s integer not null default 0 check (duration_s >= 0),
  watched_s  integer not null default 0 check (watched_s >= 0),
  completed  boolean not null default false,
  first_at   timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, video_id)
);
create index video_progress_recent_idx on public.video_progress (user_id, updated_at desc);
create index video_progress_video_idx on public.video_progress (video_id);

create table public.video_paths (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (length(trim(title)) between 3 and 150),
  description text check (length(description) <= 2000),
  class_id    smallint not null references public.classes (id),
  subject_id  smallint not null references public.subjects (id),
  published   boolean not null default false,
  author_id   uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index video_paths_class_idx on public.video_paths (class_id, subject_id);
create table public.video_path_items (
  path_id  uuid not null references public.video_paths (id) on delete cascade,
  video_id uuid not null references public.videos (id) on delete cascade,
  position smallint not null,
  primary key (path_id, video_id)
);
create index video_path_items_video_idx on public.video_path_items (video_id);

-- Quota YouTube : réservé à la fonction serveur « youtube » (clé service)
create table public.youtube_cache (
  key        text primary key,
  results    jsonb not null,
  created_at timestamptz not null default now()
);
create table public.youtube_usage (
  user_id uuid not null references public.profiles (id) on delete cascade,
  day     date not null default current_date,
  count   integer not null default 0,
  primary key (user_id, day)
);

-- ---------------------------------------------------------------------
-- 2. Fonctions d'autorisation
-- ---------------------------------------------------------------------
/* Texte de recherche : minuscules, sans accents (la même règle est appliquée dans le navigateur) */
create function public.search_norm(p text) returns text
language sql immutable set search_path = '' as $$
  select translate(replace(replace(lower(coalesce(p, '')), 'œ', 'oe'), 'æ', 'ae'), 'àâäáãåçéèêëíìîïñóòôöõúùûüýÿ’', 'aaaaaaceeeeiiiinooooouuuuyy''')
$$;

create function public.can_edit_video(p_video uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.videos v where v.id = p_video
    and (public.is_admin() or (v.author_id = auth.uid() and public.is_active_instructor())))
$$;

/* Vidéos associées à un cours que l'appelant peut suivre ou gérer */
create function public.my_course_video_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select vc.video_id from public.video_courses vc where vc.course_id in (select public.my_course_ids())
$$;

create function public.can_view_video(p_video uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.auth_role() is not null and exists (select 1 from public.videos v where v.id = p_video and (
    public.is_admin() or v.author_id = auth.uid()
    or (v.status = 'published' and (v.visibility = 'all' or v.id in (select public.my_course_video_ids())))))
$$;

/* Fichier lisible : par qui peut modifier la vidéo ; sinon seulement s'il est réellement rattaché à une vidéo visible */
create function public.video_file_readable(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.can_edit_video(x.id) or (public.can_view_video(x.id) and (
    exists (select 1 from public.videos v where v.id = x.id and p_name in (v.file_path, v.thumb_path, v.subtitles_path))
    or exists (select 1 from public.video_resources r where r.video_id = x.id and r.file_path = p_name)))
  from (select public.try_uuid(split_part(p_name, '/', 1)) as id) x
$$;

/* Un fichier examiné par l'administration ne peut plus être remplacé en douce par son auteur */
create function public.video_file_locked(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select not public.is_admin() and exists (select 1 from public.videos v
    where v.id = public.try_uuid(split_part(p_name, '/', 1)) and v.status not in ('draft', 'rejected')
      and (p_name in (v.file_path, v.thumb_path, v.subtitles_path)
           or exists (select 1 from public.video_resources r where r.video_id = v.id and r.file_path = p_name)))
$$;

-- ---------------------------------------------------------------------
-- 3. Règles d'accès
-- ---------------------------------------------------------------------
alter table public.video_categories enable row level security;
alter table public.videos enable row level security;
alter table public.video_courses enable row level security;
alter table public.video_resources enable row level security;
alter table public.video_progress enable row level security;
alter table public.video_paths enable row level security;
alter table public.video_path_items enable row level security;
alter table public.youtube_cache enable row level security;
alter table public.youtube_usage enable row level security;
revoke all on public.video_categories, public.videos, public.video_courses, public.video_resources, public.video_progress,
  public.video_paths, public.video_path_items, public.youtube_cache, public.youtube_usage from anon, authenticated;
grant select, insert, update, delete on public.video_categories, public.videos, public.video_courses, public.video_resources,
  public.video_paths, public.video_path_items to authenticated;
grant select, delete on public.video_progress to authenticated;   -- écriture par save_video_progress() seulement

create policy video_categories_read on public.video_categories for select to authenticated using ((select public.auth_role()) is not null);
create policy video_categories_insert on public.video_categories for insert to authenticated with check ((select public.is_admin()));
create policy video_categories_update on public.video_categories for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy video_categories_delete on public.video_categories for delete to authenticated using ((select public.is_admin()));

create policy videos_read on public.videos for select to authenticated using (
  (select public.auth_role()) is not null and (
    (select public.is_admin()) or author_id = (select auth.uid())
    or (status = 'published' and (visibility = 'all' or id in (select public.my_course_video_ids())))));
create policy videos_insert on public.videos for insert to authenticated with check (
  author_id = (select auth.uid()) and ((select public.is_admin()) or ((select public.is_active_instructor()) and status in ('draft', 'pending'))));
create policy videos_update on public.videos for update to authenticated
  using ((select public.is_admin()) or (author_id = (select auth.uid()) and (select public.is_active_instructor())))
  with check ((select public.is_admin()) or (author_id = (select auth.uid()) and (select public.is_active_instructor())));
create policy videos_delete on public.videos for delete to authenticated using (
  (select public.is_admin())
  or (author_id = (select auth.uid()) and (select public.is_active_instructor()) and status in ('draft', 'rejected')));

-- Les sous-requêtes passent elles-mêmes par les règles de videos et de courses
create policy video_courses_read on public.video_courses for select to authenticated using (
  exists (select 1 from public.videos v where v.id = video_id) and course_id in (select public.my_course_ids()));
-- Associer une vidéo réservée à d'autres cours ouvrirait son accès : son auteur ou l'administration seulement
create policy video_courses_insert on public.video_courses for insert to authenticated with check (
  public.can_manage_course(course_id)
  and (public.can_edit_video(video_id)
       or exists (select 1 from public.videos v where v.id = video_id and v.status = 'published' and v.visibility = 'all'))
  and (lesson_id is null or exists (select 1 from public.lessons l where l.id = lesson_id and l.course_id = video_courses.course_id)));
create policy video_courses_update on public.video_courses for update to authenticated
  using (public.can_manage_course(course_id))
  with check (public.can_manage_course(course_id)
    and (public.can_edit_video(video_id)
         or exists (select 1 from public.videos v where v.id = video_id and v.status = 'published' and v.visibility = 'all'))
    and (lesson_id is null or exists (select 1 from public.lessons l where l.id = lesson_id and l.course_id = video_courses.course_id)));
create policy video_courses_delete on public.video_courses for delete to authenticated using (public.can_manage_course(course_id));

create policy video_resources_read on public.video_resources for select to authenticated
  using (exists (select 1 from public.videos v where v.id = video_id));
create policy video_resources_insert on public.video_resources for insert to authenticated with check (public.can_edit_video(video_id));
create policy video_resources_update on public.video_resources for update to authenticated
  using (public.can_edit_video(video_id)) with check (public.can_edit_video(video_id));
create policy video_resources_delete on public.video_resources for delete to authenticated using (public.can_edit_video(video_id));

create policy video_progress_read on public.video_progress for select to authenticated using (user_id = (select auth.uid()));
create policy video_progress_delete on public.video_progress for delete to authenticated using (user_id = (select auth.uid()));

create policy video_paths_read on public.video_paths for select to authenticated using (
  (select public.auth_role()) is not null and (published or author_id = (select auth.uid()) or (select public.is_admin())));
create policy video_paths_insert on public.video_paths for insert to authenticated with check (
  author_id = (select auth.uid()) and ((select public.is_admin()) or ((select public.is_active_instructor()) and not published)));
create policy video_paths_update on public.video_paths for update to authenticated
  using ((select public.is_admin()) or (author_id = (select auth.uid()) and (select public.is_active_instructor())))
  with check ((select public.is_admin()) or (author_id = (select auth.uid()) and (select public.is_active_instructor()) and not published));
create policy video_paths_delete on public.video_paths for delete to authenticated using (
  (select public.is_admin()) or (author_id = (select auth.uid()) and (select public.is_active_instructor())));
create policy video_path_items_read on public.video_path_items for select to authenticated using (
  exists (select 1 from public.video_paths p where p.id = path_id) and exists (select 1 from public.videos v where v.id = video_id));

-- ---------------------------------------------------------------------
-- 4. Publication : statuts, retour en validation, notifications
-- ---------------------------------------------------------------------
create function public.video_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare admin boolean := public.is_admin(); changed boolean;
begin
  new.search := public.search_norm(concat_ws(' ', new.title, new.chapter, array_to_string(new.notions, ' '), new.channel, new.description));
  if tg_op = 'UPDATE' then
    new.id := old.id; new.created_at := old.created_at;
    -- Seule la suppression du compte (clé étrangère) peut retirer l'auteur
    if new.author_id is not null then new.author_id := old.author_id; end if;
  end if;
  new.updated_at := now();
  -- Fonction serveur, clé étrangère ou éditeur SQL : pas d'utilisateur, pas de contrôle de statut
  if auth.uid() is null then
    if new.status = 'published' then new.published_at := coalesce(new.published_at, now()); end if;
    return new;
  end if;
  new.unavailable_at := case when tg_op = 'UPDATE' and new.youtube_id is not distinct from old.youtube_id then old.unavailable_at end;

  if tg_op = 'INSERT' then
    new.review_note := null; new.reviewed_by := null; new.reviewed_at := null; new.published_at := null;
  else
    new.published_at := old.published_at; new.reviewed_by := old.reviewed_by; new.reviewed_at := old.reviewed_at;
    if admin then
      if new.status is distinct from old.status then
        if new.status = 'rejected' and nullif(trim(new.review_note), '') is null then raise exception 'Indiquez le motif du refus.'; end if;
        if new.status in ('approved', 'published', 'rejected', 'draft') then new.reviewed_by := auth.uid(); new.reviewed_at := now(); end if;
        if new.status in ('approved', 'published') then new.review_note := null; end if;
      end if;
    else
      new.review_note := old.review_note;
      changed := (new.title, new.description, new.source, new.youtube_id, new.file_path, new.thumb_path, new.subtitles_path, new.transcript)
        is distinct from (old.title, old.description, old.source, old.youtube_id, old.file_path, old.thumb_path, old.subtitles_path, old.transcript);
      if new.status = old.status then
        -- Contenu modifié après validation : nouvelle validation
        if changed and old.status in ('approved', 'published') then new.status := 'pending'; end if;
      elsif (old.status, new.status) in (('draft', 'pending'), ('rejected', 'pending'), ('rejected', 'draft'), ('pending', 'draft'), ('archived', 'draft'),
          ('approved', 'published'), ('approved', 'pending'), ('published', 'pending'), ('approved', 'draft'), ('approved', 'archived'), ('published', 'draft'), ('published', 'archived')) then
        if changed and new.status = 'published' then new.status := 'pending'; end if;
      else
        raise exception 'Ce changement de statut doit être fait par l''administration.';
      end if;
      if new.status = 'pending' then new.review_note := null; end if;
    end if;
  end if;
  if new.status = 'published' then new.published_at := coalesce(new.published_at, now()); end if;
  return new;
end $$;
create trigger videos_guard before insert or update on public.videos for each row execute function public.video_guard();

/* Document ajouté ou changé après validation : la vidéo repart en validation. La date de modification avance dans tous les cas,
   pour que l'administration ne valide pas une fiche dont les documents viennent de changer. */
create function public.video_resource_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    update public.videos set status = case when status in ('approved', 'published') then 'pending' else status end where id = new.video_id;
  end if;
  return null;
end $$;
create trigger video_resources_changed after insert or update on public.video_resources for each row execute function public.video_resource_changed();

/* Élèves inscrits aux cours associés : prévenus une seule fois par vidéo */
create function public.video_notify_students(p_video uuid, p_course uuid default null) returns void
language sql security definer set search_path = '' as $$
  insert into public.notifications (user_id, type, title, body, link)
  select distinct e.student_id, 'video', 'Nouvelle vidéo de cours', v.title, '/videos/' || v.id
  from public.videos v
  join public.video_courses vc on vc.video_id = v.id and (p_course is null or vc.course_id = p_course)
  join public.courses c on c.id = vc.course_id and c.status = 'published'
  join public.enrollments e on e.course_id = c.id and e.status = 'active'
  where v.id = p_video and v.status = 'published'
    and not exists (select 1 from public.notifications n where n.user_id = e.student_id and n.type = 'video' and n.link = '/videos/' || v.id)
$$;

create function public.video_after_status() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t text;
begin
  if tg_op = 'UPDATE' and new.status = old.status then return null; end if;
  if new.status = 'pending' then
    insert into public.notifications (user_id, type, title, body, link)
    select p.id, 'video_review', 'Vidéo à valider', new.title, '/videos/' || new.id
    from public.profiles p where p.role = 'admin' and p.status = 'active' and p.id is distinct from auth.uid()
      and not exists (select 1 from public.notifications n where n.user_id = p.id and n.type = 'video_review' and n.link = '/videos/' || new.id and n.read_at is null);
  elsif tg_op = 'UPDATE' and new.author_id is not null and new.author_id is distinct from auth.uid() then
    t := case when new.status = 'approved' then 'Vidéo approuvée : vous pouvez la publier'
              when new.status = 'published' then 'Votre vidéo est publiée'
              when new.status = 'rejected' then 'Vidéo refusée'
              when new.status = 'draft' then 'Corrections demandées sur votre vidéo'
              when new.status = 'archived' then 'Votre vidéo a été archivée' end;
    perform public.notify(new.author_id, 'video_status', t, concat_ws(' : ', new.title, case when new.status in ('rejected', 'draft') then new.review_note end), '/videos/' || new.id);
  end if;
  if new.status = 'published' then perform public.video_notify_students(new.id); end if;
  return null;
end $$;
create trigger videos_after_status after insert or update of status on public.videos for each row execute function public.video_after_status();

create function public.video_course_added() returns trigger
language plpgsql security definer set search_path = '' as $$
begin perform public.video_notify_students(new.video_id, new.course_id); return null; end $$;
create trigger video_courses_notify after insert on public.video_courses for each row execute function public.video_course_added();

-- ---------------------------------------------------------------------
-- 5. Suivi, statistiques, recommandations, parcours
-- ---------------------------------------------------------------------
/* Enregistre la lecture. Le temps regardé est borné par le temps réellement écoulé : avancer le curseur ne termine pas une vidéo. */
create function public.save_video_progress(p_video uuid, p_position integer, p_duration integer, p_watched integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); d integer := least(greatest(coalesce(p_duration, 0), 0), 86400); fin boolean;
begin
  if u is null or not public.can_view_video(p_video) then raise exception 'Accès refusé'; end if;
  insert into public.video_progress as g (user_id, video_id, position_s, duration_s, watched_s, completed)
  values (u, p_video, least(greatest(coalesce(p_position, 0), 0), d), d, least(greatest(coalesce(p_watched, 0), 0), 30, d), false)
  on conflict (user_id, video_id) do update set
    position_s = excluded.position_s,
    duration_s = greatest(excluded.duration_s, g.duration_s),
    watched_s = least(greatest(excluded.duration_s, g.duration_s),
      g.watched_s + least(greatest(coalesce(p_watched, 0), 0), ceil(extract(epoch from now() - g.updated_at) * 2)::integer + 5)),
    updated_at = now();
  update public.video_progress g set completed = true
    where g.user_id = u and g.video_id = p_video and not g.completed and g.duration_s > 0 and g.watched_s >= g.duration_s * 0.8;
  select completed into fin from public.video_progress where user_id = u and video_id = p_video;
  return fin;
end $$;

/* Consultations : des totaux seulement, jamais le nom d'un élève */
create function public.video_stats() returns table (video_id uuid, viewers bigint, completions bigint, watched_min bigint)
language sql stable security definer set search_path = '' as $$
  select v.id, count(g.user_id), count(*) filter (where g.completed), coalesce(sum(g.watched_s) / 60, 0)::bigint
  from public.videos v left join public.video_progress g on g.video_id = v.id and g.user_id is distinct from v.author_id
  where public.is_admin() or (v.author_id = auth.uid() and public.is_active_instructor())
  group by v.id
$$;

/* Recommandations expliquées : même chapitre, puis même matière que les vidéos regardées, puis nouveautés de la classe */
create function public.recommended_videos(p_limit integer default 8) returns table (video_id uuid, reason text)
language sql stable security invoker set search_path = '' as $$
  with vues as (
    select v.id, v.title, v.class_id, v.subject_id, public.search_norm(v.chapter) as chapter, g.updated_at
    from public.video_progress g join public.videos v on v.id = g.video_id
    where g.user_id = (select auth.uid()) order by g.updated_at desc limit 20
  ), choix as (
    select v.id, v.published_at,
      (select x.title from vues x where x.chapter <> '' and x.chapter = public.search_norm(v.chapter) and x.subject_id = v.subject_id order by x.updated_at desc limit 1) as meme_chapitre,
      exists (select 1 from vues x where x.subject_id = v.subject_id) as meme_matiere, s.name as matiere
    from public.videos v join public.subjects s on s.id = v.subject_id
    where v.status = 'published' and v.unavailable_at is null
      and (v.class_id = coalesce((select public.student_class_id()), v.class_id))
      and not exists (select 1 from public.video_progress g where g.user_id = (select auth.uid()) and g.video_id = v.id)
  )
  select id, case when meme_chapitre is not null then 'Même chapitre que « ' || meme_chapitre || ' »'
                  when meme_matiere then 'Vous suivez : ' || matiere
                  else 'Nouveauté en ' || matiere end
  from choix order by (meme_chapitre is not null) desc, meme_matiere desc, published_at desc
  limit least(greatest(p_limit, 1), 24)
$$;

/* Crée ou modifie un parcours et son ordre, en une seule fois. Modifié par un intervenant, il repasse en relecture. */
create function public.save_video_path(p_id uuid, p_title text, p_description text, p_class smallint, p_subject smallint, p_videos uuid[]) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v uuid := p_id; admin boolean := public.is_admin();
begin
  if not (admin or public.is_active_instructor()) then raise exception 'Accès refusé'; end if;
  if coalesce(cardinality(p_videos), 0) not between 1 and 50 then raise exception 'Un parcours contient de 1 à 50 vidéos.'; end if;
  if exists (select 1 from unnest(p_videos) x where not public.can_view_video(x)) then raise exception 'Accès refusé'; end if;
  if v is null then
    insert into public.video_paths (title, description, class_id, subject_id, author_id)
    values (p_title, nullif(trim(p_description), ''), p_class, p_subject, auth.uid()) returning id into v;
  else
    update public.video_paths set title = p_title, description = nullif(trim(p_description), ''), class_id = p_class, subject_id = p_subject,
      published = published and admin, updated_at = now()
    where id = v and (admin or author_id = auth.uid());
    if not found then raise exception 'Accès refusé'; end if;
    delete from public.video_path_items where path_id = v;
  end if;
  insert into public.video_path_items (path_id, video_id, position)
  select v, x.id, min(x.n)::smallint from unnest(p_videos) with ordinality x(id, n) group by x.id;
  return v;
end $$;

/* Quota de recherches YouTube : par personne et pour tout le site (100 recherches gratuites par jour chez Google) */
create function public.youtube_consume(p_user uuid, p_limit integer, p_total integer) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('youtube_usage'));
  if (select coalesce(sum(count), 0) from public.youtube_usage where day = current_date) >= p_total then return false; end if;
  insert into public.youtube_usage (user_id, count) values (p_user, 1)
  on conflict (user_id, day) do update set count = public.youtube_usage.count + 1 where public.youtube_usage.count < p_limit;
  return found;
end $$;
create function public.youtube_cleanup() returns void
language sql security definer set search_path = '' as $$
  delete from public.youtube_cache where created_at < now() - interval '7 days';
  delete from public.youtube_usage where day < current_date - 30;
$$;
select cron.schedule('youtube-cleanup-daily', '40 3 * * *', $$select public.youtube_cleanup()$$);

-- ---------------------------------------------------------------------
-- 6. Fonctions existantes : un type de contenu en plus (« video »)
-- ---------------------------------------------------------------------
alter table public.favorites drop constraint favorites_kind_check,
  add constraint favorites_kind_check check (kind in ('course', 'lesson', 'material', 'library', 'quiz', 'video'));
alter table public.content_reports drop constraint content_reports_kind_check,
  add constraint content_reports_kind_check check (kind in ('question', 'answer', 'message', 'lesson', 'material', 'library', 'quiz', 'video'));
alter table public.doc_sources drop constraint doc_sources_kind_check,
  add constraint doc_sources_kind_check check (kind in ('lesson', 'material', 'library', 'video'));

create or replace function public.content_visible(p_kind text, p_ref uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
  select coalesce(case p_kind
    when 'course'   then exists (select 1 from public.courses x where x.id = p_ref)
    when 'lesson'   then exists (select 1 from public.lessons x where x.id = p_ref)
    when 'material' then exists (select 1 from public.course_materials x where x.id = p_ref)
    when 'library'  then exists (select 1 from public.library_documents x where x.id = p_ref)
    when 'quiz'     then exists (select 1 from public.quizzes x where x.id = p_ref)
    when 'video'    then exists (select 1 from public.videos x where x.id = p_ref)
    when 'question' then exists (select 1 from public.questions x where x.id = p_ref)
    when 'answer'   then exists (select 1 from public.answers x where x.id = p_ref)
    when 'message'  then exists (select 1 from public.messages x where x.id = p_ref)
  end, false)
$$;
create trigger videos_favorites after delete on public.videos for each row execute function public.favorites_forget('video');

create or replace function public.my_favorites()
returns table (kind text, ref_id uuid, title text, context text, course_id uuid, file_path text, url text, created_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select f.kind, f.ref_id, x.title, x.context, x.course_id, x.file_path, x.url, f.created_at
  from public.favorites f
  cross join lateral (
    select c.title, s.name as context, c.id as course_id, null::text as file_path, null::text as url
      from public.courses c join public.subjects s on s.id = c.subject_id where f.kind = 'course' and c.id = f.ref_id
    union all select l.title, c.title, c.id, null, null
      from public.lessons l join public.courses c on c.id = l.course_id where f.kind = 'lesson' and l.id = f.ref_id
    union all select m.title, c.title, c.id, m.file_path, m.url
      from public.course_materials m join public.courses c on c.id = m.course_id where f.kind = 'material' and m.id = f.ref_id
    union all select q.title, c.title, c.id, null, null
      from public.quizzes q join public.courses c on c.id = q.course_id where f.kind = 'quiz' and q.id = f.ref_id
    union all select d.title, s.name, null, d.file_path, d.url
      from public.library_documents d join public.subjects s on s.id = d.subject_id where f.kind = 'library' and d.id = f.ref_id
    union all select v.title, s.name, null, null, null
      from public.videos v join public.subjects s on s.id = v.subject_id where f.kind = 'video' and v.id = f.ref_id
  ) x
  where f.user_id = auth.uid()
  order by f.created_at desc
$$;

create or replace function public.my_activity(p_limit integer default 50)
returns table (kind text, at timestamptz, title text, context text, link text, score numeric, max_score numeric)
language sql stable security invoker set search_path = '' as $$
  select * from (
    select 'lesson'::text, p.completed_at, l.title, c.title, '/cours/' || c.id, null::numeric, null::numeric
      from public.lesson_progress p join public.lessons l on l.id = p.lesson_id join public.courses c on c.id = l.course_id
      where p.student_id = auth.uid()
    union all
    select 'quiz', a.submitted_at, q.title, c.title, '/quiz/' || q.id, a.score, a.max_score
      from public.quiz_attempts a join public.quizzes q on q.id = a.quiz_id join public.courses c on c.id = q.course_id
      where a.student_id = auth.uid()
    union all
    select 'submission', s.submitted_at, e.title, c.title, '/eleve/devoirs', null, null
      from public.submissions s join public.assignments g on g.id = s.assignment_id
      join public.exercises e on e.id = g.exercise_id join public.courses c on c.id = g.course_id
      where s.student_id = auth.uid()
    union all
    select 'grade', n.created_at, e.title, c.title, '/eleve/notes', n.score, n.max_score
      from public.grades n join public.assignments g on g.id = n.assignment_id
      join public.exercises e on e.id = g.exercise_id join public.courses c on c.id = n.course_id
      where n.student_id = auth.uid()
    union all
    select 'question', q.created_at, q.title, c.title, '/questions/' || q.id, null, null
      from public.questions q join public.courses c on c.id = q.course_id where q.author_id = auth.uid()
    union all
    select 'enrollment', e.enrolled_at, c.title, s.name, '/cours/' || c.id, null, null
      from public.enrollments e join public.courses c on c.id = e.course_id join public.subjects s on s.id = c.subject_id
      where e.student_id = auth.uid()
    union all
    select 'video', g.updated_at, v.title, s.name, '/videos/' || v.id, null, null
      from public.video_progress g join public.videos v on v.id = g.video_id join public.subjects s on s.id = v.subject_id
      where g.user_id = auth.uid() and g.completed
  ) x (kind, at, title, context, link, score, max_score)
  order by at desc
  limit least(greatest(p_limit, 1), 200)
$$;

create or replace function public.content_report_fill() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.handled_by := case when new.status = 'open' then null else auth.uid() end;
    new.handled_at := case when new.status = 'open' then null else now() end;
    return new;
  end if;
  if (select count(*) from public.content_reports r
      where r.reporter_id = new.reporter_id and r.created_at > now() - interval '1 day') >= 20 then
    raise exception 'Vous avez envoyé beaucoup de signalements aujourd''hui. Réessayez demain ou écrivez à l''administration.';
  end if;
  new.details := nullif(trim(new.details), '');
  select x.author, x.course, left(x.body, 500) into new.author_id, new.course_id, new.excerpt
  from (
    select q.author_id as author, q.course_id as course, q.title || ' : ' || q.body as body
      from public.questions q where new.kind = 'question' and q.id = new.ref_id
    union all select a.author_id, public.question_course(a.question_id), a.body
      from public.answers a where new.kind = 'answer' and a.id = new.ref_id
    union all select m.sender_id, m.course_id, m.body from public.messages m where new.kind = 'message' and m.id = new.ref_id
    union all select null, l.course_id, l.title from public.lessons l where new.kind = 'lesson' and l.id = new.ref_id
    union all select m.created_by, m.course_id, m.title from public.course_materials m where new.kind = 'material' and m.id = new.ref_id
    union all select d.uploaded_by, null, d.title from public.library_documents d where new.kind = 'library' and d.id = new.ref_id
    union all select q.created_by, q.course_id, q.title from public.quizzes q where new.kind = 'quiz' and q.id = new.ref_id
    union all select v.author_id, null, v.title from public.videos v where new.kind = 'video' and v.id = new.ref_id
  ) x;
  return new;
end $$;

-- Assistant avec sources : titre, description et transcription d'une vidéo, sous les mêmes règles que la vidéo
alter policy doc_sources_read on public.doc_sources using (
  case kind
    when 'lesson'   then exists (select 1 from public.lessons l where l.id = ref_id)
    when 'material' then exists (select 1 from public.course_materials m where m.id = ref_id)
    when 'library'  then exists (select 1 from public.library_documents d where d.id = ref_id)
    when 'video'    then exists (select 1 from public.videos v where v.id = ref_id)
  end);
create trigger videos_doc_source after insert or update of title, description, transcript or delete on public.videos
  for each row execute function public.doc_source_touch('video');

-- ---------------------------------------------------------------------
-- 7. Fichiers : bucket privé, chemin {video_id}/{fichier}
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('videos', 'videos', false, 52428800,   -- 50 Mo : maximum de l'offre gratuite de Supabase
   array['video/mp4', 'video/webm', 'image/jpeg', 'image/png', 'image/webp', 'text/vtt', 'application/pdf'])
on conflict (id) do nothing;
create policy videos_files_read on storage.objects for select to authenticated
  using (bucket_id = 'videos' and public.video_file_readable(name));
create policy videos_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'videos' and public.can_edit_video(public.try_uuid((storage.foldername(name))[1])) and not public.video_file_locked(name));
create policy videos_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'videos' and public.can_edit_video(public.try_uuid((storage.foldername(name))[1])) and not public.video_file_locked(name));

-- ---------------------------------------------------------------------
-- 8. Droits d'exécution : jamais sans connexion ; fonctions internes non appelables
-- ---------------------------------------------------------------------
revoke execute on function
  public.search_norm(text), public.can_edit_video(uuid), public.my_course_video_ids(), public.can_view_video(uuid),
  public.video_file_readable(text), public.video_file_locked(text), public.video_guard(), public.video_notify_students(uuid, uuid),
  public.video_after_status(), public.video_course_added(), public.video_resource_changed(), public.save_video_progress(uuid, integer, integer, integer), public.video_stats(),
  public.recommended_videos(integer), public.save_video_path(uuid, text, text, smallint, smallint, uuid[]),
  public.youtube_consume(uuid, integer, integer), public.youtube_cleanup()
  from public, anon, authenticated;
grant execute on function
  public.search_norm(text), public.can_edit_video(uuid), public.my_course_video_ids(), public.can_view_video(uuid),
  public.video_file_readable(text), public.video_file_locked(text), public.save_video_progress(uuid, integer, integer, integer), public.video_stats(),
  public.recommended_videos(integer), public.save_video_path(uuid, text, text, smallint, smallint, uuid[])
  to authenticated;
grant execute on function public.youtube_consume(uuid, integer, integer) to service_role;
