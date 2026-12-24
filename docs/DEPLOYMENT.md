# Mise en ligne

Le site est statique (Vercel) ; données, connexion, fichiers et fonctions sont chez Supabase (Paris).

## À chaque changement

1. Travailler sur une branche, ouvrir une pull request, attendre la CI (types, tests, build, migrations, droits, fonctions).
2. **Si une migration est ajoutée**, la base passe avant le site :
   1. sauvegarder (ci-dessous) ;
   2. exécuter le fichier dans l'éditeur SQL de Supabase, entre `begin;` et `commit;` : il passe en entier ou pas du tout ;
   3. ouvrir le site encore en ligne et vérifier la connexion et une page.
3. Si une Edge Function change : `npx supabase functions deploy <nom>`.
4. Fusionner dans `main` : Vercel publie en une à deux minutes.
5. Vérifier en ligne chaque écran modifié, avec un compte de chaque rôle concerné.

Ordre propre à chaque lot du CRM : [DATABASE_SCHEMA.md, § 11](DATABASE_SCHEMA.md#11-application-et-retour-arrière).

## Sauvegarder

- **Depuis le site** : Administration, « Télécharger une sauvegarde ». Un fichier JSON des tables principales. Il ne contient ni les comptes de
  connexion, ni les fichiers, ni les messages privés non signalés. Il contient des données de mineurs : le garder dans un endroit protégé.
- **Complète** : `pg_dump`, avec le mot de passe de la base, saisi par le propriétaire du projet.

## Revenir en arrière

- **Site** : dans Vercel, Deployments, choisir le déploiement précédent puis « Promote to Production ». Effet immédiat.
- **Base** : exécuter le fichier de même nom dans `supabase/inverses/` (migrations 30 et suivantes), en commençant par la plus récente.
  Une table retirée perd ce qui y a été saisi : l'exporter d'abord. Remettre l'ancien site en même temps.

## Limites de l'offre gratuite à surveiller

Taille de la base et des fichiers, trafic, nombre d'e-mails de connexion par heure, mise en pause d'un projet sans activité.
Les valeurs changent : les lire dans Supabase, Usage. Une offre payante ne se prend qu'avec l'accord du propriétaire.
