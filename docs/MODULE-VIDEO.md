# Module « Cours vidéo » — audit, architecture et mode d'emploi

Branche `p5/videos`, 22 décembre 2026. L'audit général du site reste dans [AUDIT-2026-12.md](AUDIT-2026-12.md) ;
cette page ne traite que de ce qui concerne la vidéo.

## 1. Audit de l'existant

| Domaine | Constat |
|---|---|
| Interface | React 18, TypeScript, Vite, react-router 7. Pages chargées à la demande, composants communs dans `src/components/ui.tsx` |
| Serveur | Aucun serveur applicatif : PostgreSQL (Supabase) avec règles d'accès par ligne, et 3 fonctions Edge (`ai`, `admin-create-staff`, `admin-delete-user`) |
| Comptes et rôles | Élève, intervenant (candidature validée), administrateur ; responsables d'établissement en plus |
| Déjà en place et réutilisé | Classes et matières, cours et leçons, supports, exercices, quiz, favoris, signalements, notifications, activité de l'élève, assistant avec sources |
| Vidéo aujourd'hui | Un lien YouTube par leçon (`lessons.video_url`) et des fichiers vidéo dans les supports, ouverts par un lien de 60 secondes |
| Inachevé côté vidéo | Pas de bibliothèque, de validation, de reprise de lecture, d'historique, de miniature, de recherche YouTube ni de progression d'envoi |

**Risques techniques**

* Offre gratuite de Supabase : 50 Mo par fichier, environ 1 Go de stockage et 5 Go de trafic par mois. Une vidéo de 50 Mo regardée
  100 fois consomme le trafic du mois. YouTube (mode « non répertoriée ») est conseillé pour les longues leçons.
* Une vidéo YouTube peut être supprimée ou interdite d'intégration par son auteur.
* Image et voix d'élèves mineurs dans les vidéos envoyées.

## 2. Principes retenus

* Rien n'est remplacé : `lessons.video_url` et les supports vidéo continuent de fonctionner.
* La sécurité est dans la base (règles d'accès et déclencheurs), pas dans l'interface.
* Aucun fichier vidéo dans les tables : Supabase Storage pour les fichiers, identifiant YouTube pour les vidéos externes.
* Aucun service payant. La recherche YouTube demande une clé Google gratuite ; sans elle, on colle une adresse YouTube.

## 3. Base de données (migration 29, additive)

| Table | Rôle |
|---|---|
| `videos` | Fiche de la vidéo : source, classe, matière, chapitre, notions, statut, visibilité, transcription |
| `video_categories` | Catégories pédagogiques, gérées par l'administration |
| `video_courses` | Association d'une vidéo à un ou plusieurs cours, et à une leçon si besoin (aucun fichier dupliqué) |
| `video_resources` | Documents, exercices et corrections liés à une vidéo |
| `video_progress` | Position, temps regardé et vidéo terminée ; visible de son seul propriétaire |
| `video_paths`, `video_path_items` | Parcours vidéo, dans l'ordre |
| `youtube_cache`, `youtube_usage` | Économie du quota YouTube ; lisibles par la fonction serveur seulement |

Tables existantes complétées sans perte : `favorites`, `content_reports` et `doc_sources` acceptent un type de plus (`video`).

**Statuts** : brouillon → en attente → approuvée → publiée ; ou refusée (motif obligatoire) ; ou archivée. Une demande de corrections
renvoie la vidéo en brouillon avec un message. Si un intervenant modifie le contenu d'une vidéo déjà approuvée, elle repasse en attente.

Changer un document ou un exercice d'une vidéo approuvée ou publiée la renvoie aussi en attente.

## 4. Qui fait quoi

| Rôle | Possibilités |
|---|---|
| Élève | Regarder les vidéos publiées, chercher, filtrer, mettre en favori, reprendre la lecture, ouvrir documents et exercices, suivre un parcours, voir son suivi, effacer son historique, signaler |
| Intervenant | Envoyer un fichier ou ajouter une vidéo YouTube, joindre documents, exercices et sous-titres, soumettre, modifier, supprimer ses brouillons, relier une vidéo à ses cours et leçons, créer des parcours, voir ses statistiques (sans nom d'élève) |
| Administrateur | Examiner, approuver, publier, refuser avec motif, demander des corrections, dépublier, archiver, modifier, supprimer, gérer les catégories, contrôler les vidéos YouTube disparues |

Une vidéo est « terminée » quand au moins 80 % a vraiment été regardé : sauter à la fin ne compte pas.

## 5. Où se trouve le code

| Emplacement | Contenu |
|---|---|
| `src/pages/videos/` | Rubrique, page d'une vidéo, formulaire, parcours, suivi, publications et validation |
| `src/components/video/` | Lecteurs, cartes, examen, liaison aux cours, recherche YouTube, carte de l'accueil |
| `src/components/course/VideosPanel.tsx` | Onglet « Vidéos » d'un cours |
| `src/lib/videos.ts`, `src/lib/youtube.ts` | Requêtes, contrôle et envoi des fichiers, sous-titres, appels YouTube |
| `supabase/functions/youtube/` | Vérification d'un lien, recherche, contrôle des vidéos disparues |
| `supabase/migrations/20261223000029_module_video.sql` | Tables, règles d'accès, fonctions, espace de stockage `videos` |
| `supabase/tests/rls_test_video.sql` | 69 vérifications des droits et des statuts |

**Fichiers** : MP4 ou WebM, 50 Mo au plus. Le navigateur contrôle le format, la taille et la lecture réelle du fichier ; le stockage
refuse de nouveau tout autre type ou toute taille supérieure. L'espace est privé : la lecture passe par une adresse signée temporaire.

**YouTube** : lecteur officiel, rien n'est téléchargé. Coller un lien ne demande aucune clé. La recherche demande une clé.

## 6. Réglages

| Nom | Où | Obligatoire | Effet |
|---|---|---|---|
| `YOUTUBE_API_KEY` | Secret des fonctions Supabase | Non | Active la recherche YouTube dans le site |
| `YOUTUBE_LIMIT_USER` | Secret des fonctions Supabase | Non | Recherches par personne et par jour (20) |
| `YOUTUBE_LIMIT_TOTAL` | Secret des fonctions Supabase | Non | Recherches par jour pour tout le site (90, Google en offre 100) |
| `VITE_VIDEO_MAX_MB` | Vercel | Non | Taille maximale affichée (50). À augmenter seulement avec la limite de l'espace `videos` et une offre Supabase qui l'autorise |

**Obtenir la clé YouTube (gratuit)** : Google Cloud Console, créer un projet, activer « YouTube Data API v3 », créer une clé d'API limitée
à cette seule API, puis la coller dans Supabase, *Edge Functions → Secrets*, sous le nom `YOUTUBE_API_KEY`.
Ne jamais la mettre dans Vercel, dans une variable `VITE_…` ni dans le dépôt.

## 7. Mise en ligne, dans cet ordre

1. Sauvegarder les données (tableau de bord de l'administrateur, « Sauvegarde »).
2. Appliquer la migration 29 dans l'éditeur SQL. Elle ajoute des tables et ne supprime aucune donnée.
3. Déployer les fonctions : `npx supabase functions deploy youtube` et `npx supabase functions deploy ai`.
4. Fusionner la branche : Vercel publie le site. Le faire avant l'étape 2 afficherait des erreurs dans la rubrique.
5. Facultatif : ajouter `YOUTUBE_API_KEY`.

**Revenir en arrière** : dans Vercel, republier la version précédente. Les tables ajoutées peuvent rester, l'ancien site ne les utilise pas.

## 8. Assistant et intelligence artificielle

* Fait : le titre, la description et la transcription d'une vidéo publiée sont donnés à l'assistant existant, qui répond en citant la vidéo.
  La transcription vient des sous-titres (SRT ou VTT) ou d'un texte saisi par l'intervenant.
* Préparé, pas développé : transcription automatique, résumé, notions et quiz tirés d'une vidéo. Le champ `transcript` est leur point
  d'entrée. Une transcription gratuite est possible sur l'ordinateur de l'intervenant (Whisper), puis en important le fichier SRT.
* Le module fonctionne entièrement sans intelligence artificielle.

## 9. Vérifié le 22 décembre 2026, en local

* Base : toutes les suites passent, dont les 69 vérifications vidéo. Types, version de production et 4 fonctions serveur : sans erreur.
* Dans le navigateur, avec les trois rôles : envoi, refus d'un mauvais fichier, coupure réseau et reprise, sous-titres, validation, refus,
  publication, lecture, reprise, fin de vidéo, vitesse, YouTube, recherche, filtres, favoris, parcours, liaison à une leçon, signalement, suppression.
* Téléphone (375 px) : 43 écrans élève et administrateur, anciens et nouveaux, sans débordement ni défaut d'accessibilité détecté.
* Ordinateur : pages principales du module. Tablette : page d'une vidéo.

**Non vérifié** : le site en ligne, un téléphone réel, Safari et iPhone, les pages de l'intervenant sur téléphone, un vrai fichier MP4 (essais faits en WebM), une vraie clé YouTube (réponses de Google simulées), un envoi de 50 Mo
sur une connexion lente, la réponse de l'assistant à propos d'une vidéo (son moteur n'existe que chez Supabase).

## 10. Limites connues

* Stockage gratuit d'environ 1 Go, soit une vingtaine de vidéos de 50 Mo : préférer YouTube « non répertoriée » pour les longues leçons.
* Un envoi interrompu recommence au début ; le brouillon est conservé.
* iPhone lit mal certains fichiers WebM : conseiller le MP4 (H.264).
* Le contrôle des vidéos YouTube disparues se lance à la main, dans « À valider ».
