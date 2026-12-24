# Installation

## Prérequis

- Node.js 22 ou plus, **ou** Docker seul.
- Un projet [Supabase](https://supabase.com) (offre gratuite suffisante).

## 1. Base de données

Dans l'éditeur SQL de Supabase, exécuter **dans l'ordre des numéros** chaque fichier de `supabase/migrations/`, puis `supabase/seed.sql`
(classes, matières, programme). Extensions utilisées : `pg_cron` (purges, rappels) et `vector` (recherche de l'assistant).

Avec la CLI Supabase :

```bash
npx supabase link --project-ref <reference-du-projet>
npx supabase db push
```

`supabase/inverses/` contient les retours arrière : ne pas les exécuter à l'installation.

## 2. Connexion des comptes

Authentication, URL Configuration :

- **Site URL** : l'adresse du site ;
- **Redirect URLs** : `http://localhost:5173/**` et `https://<votre-domaine>/**`.

Laisser « Confirm email » activé. Activer « TOTP » dans Multi-Factor : les administrateurs en ont besoin.

## 3. Variables

```bash
cp .env.example .env.local
```

| Variable | Où | Rôle |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | `.env.local` et Vercel | Adresse et clé **publique** du projet |
| `VITE_VIDEO_MAX_MB` | facultatif | Taille maximale d'une vidéo envoyée |
| `GROQ_API_KEY` | secrets Supabase | Assistant IA |
| `YOUTUBE_API_KEY` | secrets Supabase, facultatif | Durée et titre des vidéos YouTube |

La clé `service_role` ne va **jamais** dans `.env.local`, dans le site ni dans le dépôt.

## 4. Lancer le site

```bash
npm install
npm run dev
```

Sans Node.js, avec Docker :

```bash
docker run --rm -it -p 5173:5173 -e CHOKIDAR_USEPOLLING=true -v "${PWD}:/app" -w /app node:22-alpine sh -c "npm install && npx vite --host 0.0.0.0"
```

## 5. Edge Functions

```bash
npx supabase functions deploy admin-delete-user
npx supabase functions deploy admin-create-staff
npx supabase functions deploy ai
npx supabase functions deploy youtube
```

## 6. Premier administrateur

L'inscription publique ne crée que des élèves, des intervenants ou des parents. S'inscrire, puis dans l'éditeur SQL :

```sql
update public.profiles set role = 'admin', status = 'active'
where id = (select id from auth.users where email = '<adresse>');

insert into public.platform_staff (user_id, level)
select id, 'super_admin' from auth.users where email = '<adresse>';
```

À la connexion suivante, le site demande d'activer la vérification en deux étapes. Le super administrateur nomme ensuite les autres depuis Personnes.

## 7. Tests

```bash
npm test
sh supabase/tests/run.sh
```

Le second demande Docker ; sous Git Bash, le préfixer par `MSYS_NO_PATHCONV=1`. Il rejoue toutes les migrations dans une base jetable.
