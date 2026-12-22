-- =============================================================================
-- Khoulé Éducation — 27. Quiz auto-corrigés, favoris, historique et signalements
--  * quizzes, quiz_questions, quiz_answer_keys, quiz_attempts : quiz d'un cours.
--    Les bonnes réponses sont dans une table à part, illisible pour les élèves :
--    la correction est faite par la base (submit_quiz), jamais par le navigateur.
--  * favorites       : contenus mis de côté, visibles de leur seul propriétaire.
--  * content_reports : signalements, lus par l'administration seulement (un élève doit
--    pouvoir signaler aussi un contenu de son intervenant).
--  * my_activity()   : historique calculé à partir de ce qui existe déjà (leçons terminées,
--    copies, notes, quiz). Aucune nouvelle trace de navigation n'est enregistrée : la
--    plupart des utilisateurs sont mineurs.
-- Ajouts seulement : aucune table ni donnée existante n'est modifiée ou supprimée.
-- =============================================================================

-- ---------------------------------------------------------------------
-- 1. Quiz
-- ---------------------------------------------------------------------
create table public.quizzes (
  id           uuid primary key default gen_random_uuid(),
  course_id    uuid not null references public.courses (id) on delete cascade,
  lesson_id    uuid references public.lessons (id) on delete set null,
  title        text not null check (length(trim(title)) between 1 and 200),
  description  text check (length(description) <= 2000),
  published    boolean not null default false,
  max_attempts smallint check (max_attempts between 1 and 20),   -- nul = entraînement libre
  show_answers boolean not null default true,                    -- correction montrée à l'élève
  created_by   uuid references public.profiles (id) on delete set null,
  published_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index quizzes_course_idx on public.quizzes (course_id, created_at desc);
create index quizzes_lesson_idx on public.quizzes (lesson_id);

create table public.quiz_questions (
  id       uuid primary key default gen_random_uuid(),
  quiz_id  uuid not null references public.quizzes (id) on delete cascade,
  position smallint not null,
  kind     text not null check (kind in ('choice', 'truefalse', 'short')),
  prompt   text not null check (length(trim(prompt)) between 1 and 2000),
  choices  jsonb not null default '[]' check (jsonb_typeof(choices) = 'array'),
  multiple boolean not null default false,                       -- plusieurs bonnes réponses à cocher
  points   numeric(4, 1) not null default 1 check (points between 0.5 and 20)
);
create index quiz_questions_quiz_idx on public.quiz_questions (quiz_id, position);

-- Bonnes réponses : choice = indices [0, 2] ; truefalse = true/false ; short = ["Dakar", "ville de Dakar"]
create table public.quiz_answer_keys (
  question_id uuid primary key references public.quiz_questions (id) on delete cascade,
  correct     jsonb not null,
  explanation text check (length(explanation) <= 2000)
);

create table public.quiz_attempts (
  id           uuid primary key default gen_random_uuid(),
  quiz_id      uuid not null references public.quizzes (id) on delete cascade,
  student_id   uuid not null references public.profiles (id) on delete cascade,
  attempt_no   smallint not null,
  answers      jsonb not null,      -- { question : réponse donnée }
  results      jsonb not null,      -- { question : juste ou faux }
  score        numeric(6, 1) not null,
  max_score    numeric(6, 1) not null check (max_score > 0),
  submitted_at timestamptz not null default now(),
  unique (quiz_id, student_id, attempt_no)
);
create index quiz_attempts_student_idx on public.quiz_attempts (student_id, submitted_at desc);

alter table public.quizzes enable row level security;
alter table public.quiz_questions enable row level security;
alter table public.quiz_answer_keys enable row level security;
alter table public.quiz_attempts enable row level security;
revoke all on public.quizzes, public.quiz_questions, public.quiz_answer_keys, public.quiz_attempts from anon;
-- Écriture uniquement par les fonctions ci-dessous (contrôle du contenu, correction, nombre de tentatives)
revoke insert, update, delete, truncate on public.quizzes, public.quiz_questions, public.quiz_answer_keys,
  public.quiz_attempts from authenticated;
grant select on public.quizzes, public.quiz_questions, public.quiz_answer_keys, public.quiz_attempts to authenticated;
grant delete on public.quizzes to authenticated;

create or replace function public.quiz_course(p_quiz uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select q.course_id from public.quizzes q where q.id = p_quiz
$$;

create policy quizzes_read on public.quizzes for select to authenticated
  using (public.can_manage_course(course_id) or (published and public.is_enrolled(course_id)));
create policy quizzes_delete on public.quizzes for delete to authenticated
  using (public.can_manage_course(course_id));
-- Une question suit la visibilité de son quiz (la sous-requête passe par la RLS de quizzes)
create policy quiz_questions_read on public.quiz_questions for select to authenticated
  using (exists (select 1 from public.quizzes q where q.id = quiz_id));
-- Les bonnes réponses : intervenant du cours, direction de l'école, administration
create policy quiz_answer_keys_read on public.quiz_answer_keys for select to authenticated
  using (exists (select 1 from public.quiz_questions x where x.id = question_id
                   and public.can_manage_course(public.quiz_course(x.quiz_id))));
create policy quiz_attempts_read on public.quiz_attempts for select to authenticated
  using (student_id = (select auth.uid()) or public.can_manage_course(public.quiz_course(quiz_id)));

-- Réponse courte : majuscules, accents, espaces et ponctuation finale ignorés ; 3,50 = 3.5 ; 1 000 = 1000
create or replace function public.normalize_answer(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare t text;
begin
  t := lower(left(coalesce(p, ''), 300));
  t := translate(t, U&'\00A0\202F\2212\2019', '  -''');
  t := replace(replace(t, 'œ', 'oe'), 'æ', 'ae');
  t := regexp_replace(normalize(t, NFD), U&'[\0300-\036F]', '', 'g');
  t := trim(regexp_replace(t, '\s+', ' ', 'g'));
  t := regexp_replace(t, '\s*([=+*/×÷<>])\s*', '\1', 'g');
  t := trim(regexp_replace(t, '[.!?;]+$', ''));
  if t ~ '^[+-]?\d{1,3}( \d{3})+([.,]\d+)?$' then t := replace(t, ' ', ''); end if;
  if t ~ '^[+-]?\d{1,30}([.,]\d{1,30})?$' then
    return trim_scale(replace(t, ',', '.')::numeric)::text;
  end if;
  return t;
end $$;

-- Une réponse est-elle juste ? Toute forme inattendue est simplement fausse.
create or replace function public.quiz_is_right(p_kind text, p_correct jsonb, p_given jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(case p_kind
    when 'choice' then jsonb_typeof(p_given) = 'array' and p_given <@ p_correct and p_correct <@ p_given
    when 'truefalse' then jsonb_typeof(p_given) = 'boolean' and p_given = p_correct
    when 'short' then jsonb_typeof(p_given) = 'string' and public.normalize_answer(p_given #>> '{}') <> ''
      and exists (select 1 from jsonb_array_elements_text(case when jsonb_typeof(p_correct) = 'array' then p_correct else '[]' end) c
                  where public.normalize_answer(c) = public.normalize_answer(p_given #>> '{}'))
  end, false)
$$;

-- Enregistre un quiz et toutes ses questions en une fois (intervenant du cours).
-- Une question dont le type, les choix ou la bonne réponse changent devient une nouvelle question :
-- les tentatives déjà faites gardent leur note et ne sont jamais réinterprétées.
create or replace function public.save_quiz(p_course uuid, p_quiz jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_quiz     uuid := public.try_uuid(p_quiz ->> 'id');
  v_lesson   uuid := public.try_uuid(p_quiz ->> 'lesson_id');
  v_keep     uuid[] := '{}';
  v_pos      smallint := 0;
  q          jsonb;
  v_kind     text;
  v_choices  jsonb;
  v_correct  jsonb;
  v_multiple boolean;
  v_points   numeric;
  v_id       uuid;
begin
  if not coalesce(public.can_manage_course(p_course), false) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  if v_quiz is not null and public.quiz_course(v_quiz) is distinct from p_course then
    raise exception 'Quiz introuvable dans ce cours';
  end if;
  if v_lesson is not null and not exists (select 1 from public.lessons l where l.id = v_lesson and l.course_id = p_course) then
    raise exception 'Leçon introuvable dans ce cours';
  end if;
  if length(trim(coalesce(p_quiz ->> 'title', ''))) not between 1 and 200 then
    raise exception 'Donnez un titre au quiz (200 caractères maximum)';
  end if;
  if jsonb_typeof(p_quiz -> 'questions') is distinct from 'array'
     or jsonb_array_length(p_quiz -> 'questions') not between 1 and 50 then
    raise exception 'Un quiz contient entre 1 et 50 questions';
  end if;

  if v_quiz is null then
    insert into public.quizzes (course_id, lesson_id, title, description, max_attempts, show_answers, created_by)
    values (p_course, v_lesson, trim(p_quiz ->> 'title'), nullif(trim(p_quiz ->> 'description'), ''),
            (p_quiz ->> 'max_attempts')::smallint, coalesce((p_quiz ->> 'show_answers')::boolean, true), auth.uid())
    returning id into v_quiz;
  else
    update public.quizzes set lesson_id = v_lesson, title = trim(p_quiz ->> 'title'),
           description = nullif(trim(p_quiz ->> 'description'), ''),
           max_attempts = (p_quiz ->> 'max_attempts')::smallint,
           show_answers = coalesce((p_quiz ->> 'show_answers')::boolean, true), updated_at = now()
     where id = v_quiz;
  end if;

  for q in select value from jsonb_array_elements(p_quiz -> 'questions') loop
    v_pos := v_pos + 1;
    v_kind := q ->> 'kind';
    v_correct := q -> 'correct';
    v_choices := '[]';
    v_multiple := false;
    v_points := coalesce((q ->> 'points')::numeric, 1);
    if length(trim(coalesce(q ->> 'prompt', ''))) not between 1 and 2000 then
      raise exception 'Question % : écrivez l''énoncé (2 000 caractères maximum)', v_pos;
    end if;
    if v_points not between 0.5 and 20 then
      raise exception 'Question % : le nombre de points va de 0,5 à 20', v_pos;
    end if;

    if v_kind = 'choice' then
      v_choices := q -> 'choices';
      if jsonb_typeof(v_choices) is distinct from 'array' or jsonb_array_length(v_choices) not between 2 and 8 then
        raise exception 'Question % : proposez entre 2 et 8 choix', v_pos;
      end if;
      if exists (select 1 from jsonb_array_elements(v_choices) c
                 where jsonb_typeof(c) <> 'string' or length(trim(c #>> '{}')) not between 1 and 300) then
        raise exception 'Question % : un choix est vide ou trop long', v_pos;
      end if;
      if jsonb_typeof(v_correct) is distinct from 'array' or jsonb_array_length(v_correct) = 0 then
        raise exception 'Question % : cochez au moins une bonne réponse', v_pos;
      end if;
      if exists (select 1 from jsonb_array_elements_text(v_correct) c
                 where c !~ '^\d$' or c::int >= jsonb_array_length(v_choices)) then
        raise exception 'Question % : bonne réponse invalide', v_pos;
      end if;
      select jsonb_agg(x.i order by x.i) into v_correct
        from (select distinct c::int as i from jsonb_array_elements_text(v_correct) c) x;
      v_multiple := jsonb_array_length(v_correct) > 1;
    elsif v_kind = 'truefalse' then
      if jsonb_typeof(v_correct) is distinct from 'boolean' then
        raise exception 'Question % : indiquez si l''affirmation est vraie ou fausse', v_pos;
      end if;
    elsif v_kind = 'short' then
      if jsonb_typeof(v_correct) is distinct from 'array' or jsonb_array_length(v_correct) not between 1 and 10
         or exists (select 1 from jsonb_array_elements(v_correct) c
                    where jsonb_typeof(c) <> 'string' or length(c #>> '{}') > 200 or public.normalize_answer(c #>> '{}') = '') then
        raise exception 'Question % : écrivez entre 1 et 10 réponses acceptées', v_pos;
      end if;
    else
      raise exception 'Question % : type inconnu', v_pos;
    end if;

    select x.id into v_id from public.quiz_questions x join public.quiz_answer_keys k on k.question_id = x.id
     where x.id = public.try_uuid(q ->> 'id') and x.quiz_id = v_quiz and not (x.id = any (v_keep))
       and x.kind = v_kind and x.choices = v_choices and k.correct = v_correct;
    if v_id is null then
      insert into public.quiz_questions (quiz_id, position, kind, prompt, choices, multiple, points)
      values (v_quiz, v_pos, v_kind, trim(q ->> 'prompt'), v_choices, v_multiple, v_points) returning id into v_id;
      insert into public.quiz_answer_keys (question_id, correct, explanation)
      values (v_id, v_correct, nullif(trim(q ->> 'explanation'), ''));
    else
      update public.quiz_questions set position = v_pos, prompt = trim(q ->> 'prompt'), points = v_points where id = v_id;
      update public.quiz_answer_keys set explanation = nullif(trim(q ->> 'explanation'), '') where question_id = v_id;
    end if;
    v_keep := v_keep || v_id;
  end loop;
  delete from public.quiz_questions where quiz_id = v_quiz and not (id = any (v_keep));
  return v_quiz;
end $$;

-- Publie ou masque un quiz ; les élèves inscrits sont prévenus à la première publication
create or replace function public.publish_quiz(p_quiz uuid, p_published boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.quizzes;
begin
  select * into v from public.quizzes where id = p_quiz for update;
  if v.id is null or not public.can_manage_course(v.course_id) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  update public.quizzes set published = p_published, updated_at = now(),
         published_at = case when p_published then coalesce(published_at, now()) else published_at end
   where id = p_quiz;
  if p_published and v.published_at is null
     and exists (select 1 from public.courses c where c.id = v.course_id and c.status = 'published') then
    perform public.notify_course_students(v.course_id, 'quiz', 'Nouveau quiz', v.title, '/quiz/' || v.id);
  end if;
end $$;

-- L'élève rend ses réponses : la base corrige et enregistre la tentative
create or replace function public.submit_quiz(p_quiz uuid, p_answers jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v         public.quizzes;
  v_used    integer;
  v_results jsonb;
  v_given   jsonb;
  v_score   numeric;
  v_max     numeric;
  v_attempt uuid;
begin
  select * into v from public.quizzes where id = p_quiz;
  if v.id is null or not v.published or not coalesce(public.is_enrolled(v.course_id), false) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  if jsonb_typeof(p_answers) is distinct from 'object' or length(p_answers::text) > 40000 then
    raise exception 'Réponses invalides';
  end if;
  -- Une seule remise à la fois par élève et par quiz (double clic, deux onglets)
  perform pg_advisory_xact_lock(hashtextextended(p_quiz::text || auth.uid()::text, 0));
  select count(*) into v_used from public.quiz_attempts a where a.quiz_id = p_quiz and a.student_id = auth.uid();
  if v_used >= coalesce(v.max_attempts, 100) then
    raise exception 'Vous avez utilisé toutes vos tentatives pour ce quiz';
  end if;

  select jsonb_object_agg(x.id, x.ok), coalesce(jsonb_object_agg(x.id, x.given) filter (where x.given is not null), '{}'),
         sum(case when x.ok then x.points else 0 end), sum(x.points)
    into v_results, v_given, v_score, v_max
    from (select q.id, q.points, p_answers -> q.id::text as given,
                 public.quiz_is_right(q.kind, k.correct, p_answers -> q.id::text) as ok
          from public.quiz_questions q join public.quiz_answer_keys k on k.question_id = q.id
          where q.quiz_id = p_quiz) x;
  if v_max is null then raise exception 'Ce quiz n''a pas encore de question'; end if;

  insert into public.quiz_attempts (quiz_id, student_id, attempt_no, answers, results, score, max_score)
  values (p_quiz, auth.uid(), v_used + 1, v_given, v_results, v_score, v_max)
  returning id into v_attempt;
  return v_attempt;
end $$;

-- Détail d'une tentative. Bonnes réponses et explications : toujours pour l'intervenant ; pour l'élève,
-- si l'intervenant l'autorise et qu'il ne lui reste plus de tentative (ou si l'entraînement est libre).
create or replace function public.quiz_review(p_attempt uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  a        public.quiz_attempts;
  v        public.quizzes;
  v_used   integer;
  v_manage boolean;
  v_reveal boolean;
begin
  select * into a from public.quiz_attempts where id = p_attempt;
  select * into v from public.quizzes where id = a.quiz_id;
  v_manage := v.id is not null and public.can_manage_course(v.course_id);
  if v.id is null or not (v_manage or (a.student_id = auth.uid() and v.published and public.is_enrolled(v.course_id))) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  select count(*) into v_used from public.quiz_attempts x where x.quiz_id = v.id and x.student_id = a.student_id;
  v_reveal := v_manage or (v.show_answers and (v.max_attempts is null or v_used >= v.max_attempts));
  return jsonb_build_object(
    'id', a.id, 'quiz_id', v.id, 'attempt_no', a.attempt_no, 'score', a.score, 'max_score', a.max_score,
    'submitted_at', a.submitted_at, 'revealed', v_reveal,
    'questions', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', q.id, 'kind', q.kind, 'prompt', q.prompt, 'choices', q.choices, 'points', q.points,
          'given', a.answers -> q.id::text, 'ok', a.results -> q.id::text)
          || case when v_reveal then jsonb_build_object('correct', k.correct, 'explanation', k.explanation) else '{}' end
          order by q.position), '[]')
        from public.quiz_questions q join public.quiz_answer_keys k on k.question_id = q.id
        where q.quiz_id = v.id and a.results ? q.id::text));
end $$;

-- ---------- Statistiques pour l'intervenant ----------
-- La première tentative montre ce que l'élève savait ; la meilleure montre ses progrès.
create or replace function public.quiz_stats(p_course uuid)
returns table (quiz_id uuid, students bigint, attempts bigint, first_pct numeric, best_pct numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.can_manage_course(p_course), false) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  return query
  select x.quiz_id, count(*), sum(x.n)::bigint, round(avg(x.first), 1), round(avg(x.best), 1)
  from (select a.quiz_id, a.student_id, count(*) as n,
               max(a.score / a.max_score * 100) filter (where a.attempt_no = 1) as first,
               max(a.score / a.max_score * 100) as best
        from public.quiz_attempts a join public.quizzes q on q.id = a.quiz_id
        where q.course_id = p_course
        group by a.quiz_id, a.student_id) x
  group by x.quiz_id;
end $$;

-- Réussite question par question, sur la première tentative de chaque élève
create or replace function public.quiz_question_stats(p_quiz uuid)
returns table (question_id uuid, answered bigint, correct bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.can_manage_course(public.quiz_course(p_quiz)), false) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  return query
  select q.id, count(a.id), count(a.id) filter (where (a.results ->> q.id::text)::boolean)
  from public.quiz_questions q
  left join public.quiz_attempts a on a.quiz_id = q.quiz_id and a.attempt_no = 1 and a.results ? q.id::text
  where q.quiz_id = p_quiz
  group by q.id;
end $$;

-- Résultats des élèves inscrits, y compris ceux qui n'ont pas encore répondu
create or replace function public.quiz_student_results(p_quiz uuid)
returns table (student_id uuid, first_name text, last_name text, attempts bigint,
               first_pct numeric, best_pct numeric, last_attempt uuid, last_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare v_course uuid := public.quiz_course(p_quiz);
begin
  if not coalesce(public.can_manage_course(v_course), false) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  return query
  select p.id, p.first_name, p.last_name, count(a.id),
         round(max(a.score / a.max_score * 100) filter (where a.attempt_no = 1), 1),
         round(max(a.score / a.max_score * 100), 1),
         (array_agg(a.id order by a.attempt_no desc))[1], max(a.submitted_at)
  from public.enrollments e
  join public.profiles p on p.id = e.student_id
  left join public.quiz_attempts a on a.quiz_id = p_quiz and a.student_id = p.id
  where e.course_id = v_course and e.status = 'active'
  group by p.id, p.first_name, p.last_name
  order by p.last_name, p.first_name;
end $$;

-- Quiz faits et moyenne des meilleurs résultats, par élève du cours (onglet Élèves)
create or replace function public.course_quiz_progress(p_course uuid)
returns table (student_id uuid, quizzes_done bigint, quizzes_total bigint, best_pct numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.can_manage_course(p_course), false) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
  return query
  select e.student_id, count(b.best),
         (select count(*) from public.quizzes q where q.course_id = p_course and q.published),
         round(avg(b.best), 1)
  from public.enrollments e
  left join lateral (
    select max(a.score / a.max_score * 100) as best
    from public.quiz_attempts a join public.quizzes q on q.id = a.quiz_id
    where q.course_id = p_course and q.published and a.student_id = e.student_id
    group by a.quiz_id) b on true
  where e.course_id = p_course and e.status = 'active'
  group by e.student_id;
end $$;

-- ---------------------------------------------------------------------
-- 2. Contenu visible par l'appelant (favoris et signalements) : passe par la RLS de chaque table
-- ---------------------------------------------------------------------
create or replace function public.content_visible(p_kind text, p_ref uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
  select coalesce(case p_kind
    when 'course'   then exists (select 1 from public.courses x where x.id = p_ref)
    when 'lesson'   then exists (select 1 from public.lessons x where x.id = p_ref)
    when 'material' then exists (select 1 from public.course_materials x where x.id = p_ref)
    when 'library'  then exists (select 1 from public.library_documents x where x.id = p_ref)
    when 'quiz'     then exists (select 1 from public.quizzes x where x.id = p_ref)
    when 'question' then exists (select 1 from public.questions x where x.id = p_ref)
    when 'answer'   then exists (select 1 from public.answers x where x.id = p_ref)
    when 'message'  then exists (select 1 from public.messages x where x.id = p_ref)
  end, false)
$$;

-- ---------------------------------------------------------------------
-- 3. Favoris
-- ---------------------------------------------------------------------
create table public.favorites (
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  kind       text not null check (kind in ('course', 'lesson', 'material', 'library', 'quiz')),
  ref_id     uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_id, kind, ref_id)
);
create index favorites_ref_idx on public.favorites (kind, ref_id);
alter table public.favorites enable row level security;
revoke all on public.favorites from anon;
revoke all on public.favorites from authenticated;
grant select, insert, delete on public.favorites to authenticated;
create policy favorites_read on public.favorites for select to authenticated using (user_id = (select auth.uid()));
create policy favorites_insert on public.favorites for insert to authenticated
  with check (user_id = (select auth.uid()) and public.content_visible(kind, ref_id));
create policy favorites_delete on public.favorites for delete to authenticated using (user_id = (select auth.uid()));

-- Un contenu supprimé quitte les favoris
create or replace function public.favorites_forget() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.favorites where kind = tg_argv[0] and ref_id = old.id;
  return old;
end $$;
create trigger courses_favorites after delete on public.courses for each row execute function public.favorites_forget('course');
create trigger lessons_favorites after delete on public.lessons for each row execute function public.favorites_forget('lesson');
create trigger course_materials_favorites after delete on public.course_materials for each row execute function public.favorites_forget('material');
create trigger library_documents_favorites after delete on public.library_documents for each row execute function public.favorites_forget('library');
create trigger quizzes_favorites after delete on public.quizzes for each row execute function public.favorites_forget('quiz');

-- Mes favoris encore accessibles (un contenu dépublié ou d'une ancienne classe n'apparaît plus)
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
  ) x
  where f.user_id = auth.uid()
  order by f.created_at desc
$$;

-- ---------------------------------------------------------------------
-- 4. Historique de l'élève connecté : lu dans les tables existantes, sous sa RLS
-- ---------------------------------------------------------------------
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
  ) x (kind, at, title, context, link, score, max_score)
  order by at desc
  limit least(greatest(p_limit, 1), 200)
$$;

-- ---------------------------------------------------------------------
-- 5. Signalements
-- ---------------------------------------------------------------------
create table public.content_reports (
  id          uuid primary key default gen_random_uuid(),
  reporter_id uuid default auth.uid() references public.profiles (id) on delete set null,
  kind        text not null check (kind in ('question', 'answer', 'message', 'lesson', 'material', 'library', 'quiz')),
  ref_id      uuid not null,
  reason      text not null check (reason in ('inapproprie', 'harcelement', 'donnees_personnelles', 'erreur', 'droits', 'autre')),
  details     text check (length(details) <= 500),
  -- Rempli par la base au moment du signalement : reste lisible si l'auteur efface son message
  author_id   uuid references public.profiles (id) on delete set null,
  course_id   uuid references public.courses (id) on delete set null,
  excerpt     text,
  status      text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  handled_by  uuid references public.profiles (id) on delete set null,
  handled_at  timestamptz,
  created_at  timestamptz not null default now()
);
create unique index content_reports_once_idx on public.content_reports (reporter_id, kind, ref_id) where status = 'open';
create index content_reports_queue_idx on public.content_reports (status, created_at desc);
alter table public.content_reports enable row level security;
revoke all on public.content_reports from anon;
revoke all on public.content_reports from authenticated;
grant select on public.content_reports to authenticated;
grant insert (kind, ref_id, reason, details) on public.content_reports to authenticated;
grant update (status) on public.content_reports to authenticated;
-- Lecture : administration seulement. L'auteur du contenu et l'intervenant n'en sont pas informés.
create policy content_reports_read on public.content_reports for select to authenticated using (public.is_admin());
create policy content_reports_insert on public.content_reports for insert to authenticated
  with check (reporter_id = (select auth.uid()) and public.auth_role() is not null and public.content_visible(kind, ref_id));
create policy content_reports_update on public.content_reports for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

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
  ) x;
  return new;
end $$;
create trigger content_reports_fill before insert or update on public.content_reports
  for each row execute function public.content_report_fill();

create or replace function public.content_report_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (user_id, type, title, body, link)
  select p.id, 'report', case when new.reason = 'harcelement' then 'Signalement urgent' else 'Nouveau signalement' end,
         'Un contenu a été signalé. Ouvrez la modération pour l''examiner.', '/admin/moderation?onglet=signalements'
  from public.profiles p where p.role = 'admin' and p.status = 'active';
  return new;
end $$;
create trigger content_reports_notify after insert on public.content_reports
  for each row execute function public.content_report_notify();

-- Durée de conservation : un signalement traité est effacé après 12 mois
create or replace function public.reports_cleanup() returns void
language sql security definer set search_path = '' as $$
  delete from public.content_reports where status <> 'open' and handled_at < now() - interval '12 months'
$$;
select cron.schedule('reports-cleanup-weekly', '30 3 * * 0', $$select public.reports_cleanup()$$);

-- ---------------------------------------------------------------------
-- 6. Droits d'exécution : jamais sans connexion ; fonctions internes non appelables
-- ---------------------------------------------------------------------
revoke execute on function
  public.quiz_course(uuid), public.normalize_answer(text), public.quiz_is_right(text, jsonb, jsonb),
  public.save_quiz(uuid, jsonb), public.publish_quiz(uuid, boolean), public.submit_quiz(uuid, jsonb), public.quiz_review(uuid),
  public.quiz_stats(uuid), public.quiz_question_stats(uuid), public.quiz_student_results(uuid), public.course_quiz_progress(uuid),
  public.content_visible(text, uuid), public.my_favorites(), public.my_activity(integer),
  public.favorites_forget(), public.content_report_fill(), public.content_report_notify(), public.reports_cleanup()
  from public, anon, authenticated;
grant execute on function
  public.quiz_course(uuid),
  public.save_quiz(uuid, jsonb), public.publish_quiz(uuid, boolean), public.submit_quiz(uuid, jsonb), public.quiz_review(uuid),
  public.quiz_stats(uuid), public.quiz_question_stats(uuid), public.quiz_student_results(uuid), public.course_quiz_progress(uuid),
  public.content_visible(text, uuid), public.my_favorites(), public.my_activity(integer)
  to authenticated;
