# Sécurité

## Signaler une faille

Écrire en privé à l'administration (contacts en bas de la page d'accueil). Ne pas ouvrir de ticket public : ce dépôt est visible de tous.

## Principes

- **La base décide**, pas le navigateur. Chaque table a ses règles d'accès (Row Level Security) ; l'écran ne fait que masquer ce qui serait refusé.
- Les opérations sensibles passent par des fonctions qui vérifient l'appelant, avec un `search_path` vide et des droits retirés à `public` puis redonnés un par un.
- Aucun secret dans le dépôt ni dans le site : seule la clé publique y figure. Les autres sont dans les secrets des Edge Functions.
- Un compte suspendu perd l'accès immédiatement : le statut est relu à chaque requête.

## Comptes

- Vérification en deux étapes obligatoire pour les administrateurs, exigée aussi par la base.
- Mots de passe déjà piratés refusés à l'inscription, sans envoyer le mot de passe.
- Seul le super administrateur nomme un administrateur ; le dernier ne peut être ni retiré ni suspendu.
- Le rôle et le statut ne se choisissent pas : l'inscription publique ne crée que des élèves, des intervenants et des parents.

## Données des mineurs

- Coordonnées de l'élève et de sa famille : l'élève, l'administration et la direction de son établissement.
- Pas de message privé entre élèves. Un administrateur ne lit un message privé que s'il a été signalé.
- Un parent est relié par un code remis en main propre : usage unique, 7 jours, dix essais par heure, jamais gardé en clair.
  Il ne voit que son enfant, et l'accès s'arrête dès que le lien est retiré. Un élève majeur doit accepter.
- L'historique des vidéos regardées n'appartient qu'à l'élève. L'usage de l'IA n'est montré qu'en totaux.
- L'IA et les rappels ne valident, ne notent et ne sanctionnent personne.
- Fichiers en espaces privés, ouverts par une adresse signée de courte durée.

## Traçabilité

Le journal garde 24 mois d'opérations sensibles : qui, quoi, quand, sur quel compte, sans recopier notes ni coordonnées. Personne ne peut le modifier depuis l'application.

## Avant de fusionner

1. Nouvelle table : règles d'accès activées, droits de `anon` retirés, test de chaque rôle dans `supabase/tests/`.
2. Nouvelle donnée personnelle : la page [Confidentialité](../src/pages/PrivacyPage.tsx) change dans la même pull request.
3. Règle fondée sur « compte connecté » : utiliser `auth_role() is not null`, qui exclut les parents.
4. Aucun fichier `.env.local`, aucune sauvegarde, aucune donnée réelle dans le dépôt.

La déclaration de la plateforme à la CDP (loi sénégalaise 2008-12) est à vérifier par le propriétaire avec la CDP ou un juriste.
