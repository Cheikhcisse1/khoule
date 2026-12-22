# Khoulé Éducation

Plateforme éducative communautaire de soutien scolaire, toute la semaine selon les disponibilités des intervenants, pour les élèves de Khoulé (Sénégal),
de la CI à la Terminale, et pour les étudiants du supérieur (système LMD, Licence 1 → Master 2) avec cours magistraux, TD et TP. Les cours sont animés par des enseignants, professeurs, étudiants et autres
intervenants originaires de Khoulé.

**Stack** : React 18 + TypeScript + Vite (frontend) · Supabase (Auth, PostgreSQL + RLS, Storage, Realtime, Edge Function).

> Architecture détaillée et modèle de données : [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)

---

## 1. Fonctionnalités

| Profil | Fonctionnalités |
|---|---|
| **Élève** | Inscription (classe, établissement, parent/tuteur + consentement) · catalogue des cours de sa classe · inscription aux cours · leçons (texte, vidéo) et suivi « leçon terminée » · supports téléchargeables · exercices · dépôt de devoirs (texte, PDF, photos, documents) · corrections et notes · quiz corrigés automatiquement (QCM, vrai/faux, réponse courte) · progression, résultats et activité récente · questions aux intervenants · discussion de cours · messages privés aux intervenants · calendrier · notifications temps réel · annonces |
| **Intervenant** | Candidature + profil (niveau d'études, spécialité, expérience, matières et classes souhaitées) · création/publication de cours sur ses affectations · leçons, supports (PDF, images, vidéos, liens) · exercices/évaluations, devoirs avec date limite · séances datées (salle, lien visio, bouton « Créer un lien Jitsi ») et créneaux récurrents sur toute la semaine (selon ses disponibilités déclarées) avec génération automatique des séances · quiz : création, brouillon proposé par l'IA à relire, publication, réussite par question et par élève · correction et notation · réponses aux questions et modération de ses cours · suivi de la progression de chaque élève · statistiques de ses cours · messagerie |
| **Administrateur** | Tableau de bord statistique · validation/refus des candidatures · gestion des comptes (suspension, réactivation, suppression, promotion admin), fiches élèves avec tuteur · classes, matières et programme par niveau · affectation des intervenants · gestion de tous les cours · annonces ciblées (tous, élèves, intervenants, une classe) · modération (signalements des utilisateurs, questions, réponses, discussions) |
| **Tous** | Favoris privés · signalement d'un contenu · Recherche globale (cours, matières, intervenants) · calendrier mensuel · notifications · profil, mot de passe |

## 2. Arborescence

```
supabase/
  migrations/      5 scripts SQL (schéma, triggers, RLS, storage + RPC + realtime, garde-fous Q&R)
  seed.sql         13 classes (CI → Terminale), 11 matières, programme par niveau
  functions/admin-delete-user/   Edge Function de suppression de compte (clé service côté serveur)
  tests/           tests de sécurité RLS exécutables (Docker)
src/
  auth/            contexte de session + garde de routes par rôle
  components/      UI partagée, mise en page, panneaux de cours
  lib/             client Supabase, types, requêtes, stockage, formatage
  pages/           pages communes, student/, instructor/, admin/
docs/ARCHITECTURE.md
```

## État du déploiement (31/10/2026)

- **Site en ligne** : https://khoule-education.vercel.app/ — hébergé sur Vercel (projet « khoule-tdat »), redéployé automatiquement
  à chaque `git push` sur `main`. Les variables `VITE_SUPABASE_URL` et
  `VITE_SUPABASE_ANON_KEY` sont réglées dans Vercel → Settings → Environment Variables.

- Projet Supabase **khoule-education** (`shgtnhypsernnsiwitqa`, région Paris) : 8 migrations appliquées,
  référentiel chargé, Edge Function `admin-delete-user` déployée. `.env.local` est déjà rempli.
- Parcours vérifié de bout en bout : validation et affectation d'un intervenant, création et publication d'un cours,
  leçon, support PDF, devoir, séance avec lien Jitsi, inscription d'un élève, dépôt de copie avec fichier,
  correction et note, question/réponse, discussion, notifications, progression.

**Sans Node.js installé**, lancer l'application avec Docker :
```bash
docker run --rm -it -p 5173:5173 -e CHOKIDAR_USEPOLLING=true -v "${PWD}:/app" -w /app node:22-alpine sh -c "npm install && npx vite --host 0.0.0.0"
```

## 3. Installation

### Prérequis
- Node.js 20+ (ou Docker)
- Un projet Supabase (gratuit : https://supabase.com) — ou la CLI Supabase pour un environnement local

### 3.1 Créer la base de données

**Option A — Tableau de bord Supabase (le plus simple)**
1. Créez un projet sur supabase.com (région la plus proche : `eu-west`).
2. *SQL Editor* → exécutez **dans l'ordre** le contenu de :
   `supabase/migrations/20261031000001_schema.sql` → `…02_functions_triggers.sql` → `…03_rls.sql` →
   `…04_storage_rpc_realtime.sql` → `…05_qa_guards.sql`, puis `supabase/seed.sql`.

**Option B — CLI Supabase**
```bash
npx supabase login
```
```bash
npx supabase link --project-ref <votre-ref>
```
```bash
npx supabase db push
```
```bash
npx supabase db execute --file supabase/seed.sql
```
(en local : `npx supabase start` puis `npx supabase db reset` applique migrations et seed.)

### 3.2 Configurer l'authentification
Dans *Authentication → URL Configuration* :
- **Site URL** : l'URL de production (ex. `https://khoule-education.vercel.app`)
- **Redirect URLs** : ajoutez `http://localhost:5173/**` et `https://<votre-domaine>/**`

Dans *Authentication → Providers → Email* : laissez « Confirm email » activé (recommandé).
Personnalisez les modèles d'e-mails en français dans *Authentication → Email Templates*.

### 3.3 Lancer le frontend
```bash
cp .env.example .env.local
```
Renseignez `VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY` (*Project Settings → API*), puis :
```bash
npm install
```
```bash
npm run dev
```
L'application est sur http://localhost:5173.

> ⚠️ N'utilisez **jamais** la clé `service_role` dans `.env.local` ni dans le frontend.

### 3.4 Créer le premier administrateur
L'inscription publique ne crée que des élèves ou des intervenants (impossible de s'auto-déclarer admin).
1. Inscrivez-vous normalement sur la plateforme (n'importe quel profil).
2. Dans le *SQL Editor* :
```sql
update public.profiles set role = 'admin', status = 'active'
where id = (select id from auth.users where email = 'votre-email@exemple.com');
```
Ensuite, l'admin peut promouvoir d'autres administrateurs depuis *Utilisateurs → fiche → Promouvoir*.

### 3.5 Déployer l'Edge Function (suppression de comptes)
```bash
npx supabase functions deploy admin-delete-user
```
Les variables `SUPABASE_URL`, `SUPABASE_ANON_KEY` et `SUPABASE_SERVICE_ROLE_KEY` sont fournies
automatiquement par Supabase. Sans cette fonction, l'admin peut toujours **suspendre** un compte.

## 4. Déploiement du frontend

Le frontend est une application statique (`npm run build` → dossier `dist/`).

**Vercel** : importez le dépôt, framework « Vite », ajoutez les deux variables `VITE_SUPABASE_*`.
Ajoutez un fichier `vercel.json` pour les routes de l'application :
```json
{ "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }
```
**Netlify** : build `npm run build`, publish `dist`, et un fichier `public/_redirects` contenant `/* /index.html 200`.

Pensez à ajouter l'URL de production dans les *Redirect URLs* de Supabase.

## 5. Parcours de démarrage

1. **Admin** : vérifie classes/matières (*Classes & matières*), publie une annonce de lancement.
2. **Intervenant** : s'inscrit via « Je veux enseigner », complète ses souhaits.
3. **Admin** : *Utilisateurs → Candidatures → Valider*, puis *Affectations* (ex. Maths en 3e).
4. **Intervenant** : *Mes cours → Nouveau cours*, ajoute leçons, supports, créneau « samedi 9h–11h »,
   « Générer les séances », publie le cours → les élèves de la classe sont notifiés.
5. **Élève** : s'inscrit, choisit sa classe, rejoint le cours, suit les leçons, rend ses devoirs.
6. **Intervenant** : *Corrections* → note + commentaire → l'élève est notifié.

## 6. Sécurité et protection des mineurs

- **RLS sur toutes les tables** ; la logique d'accès est dans PostgreSQL, pas dans le navigateur.
- Un élève ne voit que : ses données, les cours publiés de **sa** classe, le contenu des cours où il est inscrit,
  ses propres copies, notes et messages. Il ne peut écrire en privé qu'aux intervenants et administrateurs.
- Un intervenant ne voit que les élèves inscrits à **ses** cours et leurs travaux ; il ne crée des cours
  que pour les classes/matières que l'administration lui a affectées.
- Rôle, statut et validation de candidature ne sont modifiables que par un admin (triggers).
- Fiche élève (téléphone, année de naissance, coordonnées du tuteur) : visible uniquement par l'élève, l'admin et
  la direction de son établissement. Les intervenants voient le nom, les travaux, les notes et la progression,
  pas la fiche (migration `20261221000024_minimisation_fiche_eleve.sql`).
  Téléphones des intervenants : admin uniquement. Consentement du tuteur horodaté.
- Fichiers dans des buckets **privés**, accès contrôlé par dossier, ouverture via URL signée de 60 s.
- Comptes suspendus : perte immédiate de tout accès (vérifié à chaque requête).
- Page publique [`/confidentialite`](src/pages/PrivacyPage.tsx) : données traitées, qui voit quoi, IA, durées de
  conservation, droits (loi sénégalaise 2008-12, CDP). **À mettre à jour à chaque évolution qui touche aux données.**

### Espaces école (directeurs, proviseurs, responsables de filière)

- L'administrateur crée les établissements (menu *Établissements*) et nomme leur responsable par e-mail
  (`school_add_staff`). Le directeur nomme ensuite ses responsables de filière, limités à certaines classes.
- L'administrateur peut aussi **créer le compte** du responsable (fonction Edge `admin-create-staff`) : compte actif
  sans e-mail de confirmation, identifiant proposé `prenom.nom@nom-de-l-ecole.sn` (modifiable), mot de passe provisoire
  affiché une seule fois sur une fiche à remettre ; changement obligatoire à la première connexion ; bouton
  « Nouveau mot de passe » en cas d'oubli (un identifiant .sn ne reçoit pas d'e-mails).
- À l'inscription (ou dans son profil), l'élève choisit son établissement partenaire ; le responsable le valide
  (`school_review_student`), ce qui active aussi son compte.
- Menu *Mon école* : tableau de bord, élèves (validation, fiche, retrait), cours de l'école (réservés à ses élèves
  validés), notes (export CSV), annonces de l'établissement, équipe.
- Tout est vérifié par la base (migration `20261103000015_espaces_ecole.sql`) : `staff_covers`, `staff_sees_student`,
  `in_school`. Un responsable ne voit jamais une autre école ; un responsable de filière seulement ses classes.
  Les cours communautaires (`school_id` vide) restent ouverts comme avant.

### Enseignement supérieur (LMD)

- Cycle `superieur` : classes L1, L2, L3, M1, M2 (migration `20261103000014_superieur_lmd.sql`), disciplines du
  supérieur (droit, économie, gestion, sociologie, lettres, communication, plus les matières existantes).
- Inscription « élève ou étudiant » : pour un niveau du supérieur, le parent/tuteur n'est demandé que si l'étudiant
  déclare moins de 18 ans ; champ « Université ou école ».
- Chaque cours a un format : cours magistral, TD ou TP (`courses.format`), affiché sur la fiche et la carte du cours.
  Un enseignant du supérieur s'inscrit comme intervenant ; l'administration l'affecte au niveau et à la discipline.

### Assistant IA (gratuit)

- **Coup de pouce** (élève, page `/assistant`, boutons sur les cours et les devoirs) : guide pas à pas sans donner
  la réponse, refuse le hors-scolaire, ne demande aucune donnée personnelle, oriente vers un adulte en cas de détresse ;
  bouton « Demander à mon intervenant ».
- **Assistant pédagogique** (intervenant) : préparation de séances, exercices corrigés, explications différenciées.
- **Pré-correction Stylo Rouge** (fenêtre de correction) : note + commentaires question par question à partir de la
  consigne, du texte et de 3 photos maximum (pas les PDF) ; l'intervenant relit avant d'enregistrer.
- Edge Function `supabase/functions/ai` : Groq (`openai/gpt-oss-120b`, photos `qwen/qwen3.8-27b`), secours Gemini si
  le secret `GEMINI_API_KEY` existe, **uniquement pour l'assistant intervenant** : les questions d'élèves et les copies
  n'y partent que si le secret `AI_GEMINI_FOR_STUDENTS=on` est défini (l'offre gratuite de Gemini peut réutiliser
  les contenus). Secret requis : `GROQ_API_KEY`. Lectures avec la RLS de l'appelant.
- Protection des mineurs : e-mails, numéros de téléphone et nom de l'élève masqués avant l'envoi à l'IA et dans
  l'historique (`redact`) ; la copie est traitée comme une donnée (les consignes cachées du type « mets 20/20 » sont
  ignorées et signalées).
- **Réponses avec sources (RAG, migration 25)** : les leçons, supports PDF et documents de la bibliothèque sont découpés
  en passages (`doc_chunks`), avec un embedding `gte-small` calculé **gratuitement dans l'Edge Function** (aucun service
  externe) et un index plein texte français. La recherche hybride `match_doc_chunks` (sens + mots-clés, fusion RRF)
  tourne **sous la RLS de l'utilisateur** : un élève ne retrouve que les contenus qu'il peut lire. Les réponses citent
  leurs sources `[1]` (titre, page, lien) ; seules les sources réellement citées sont affichées. Case « Uniquement
  d'après les cours » : sans passage trouvé, refus explicite sans appeler l'IA. Bouton 🤖 « Interroger ce document »
  sur les leçons, les PDF et PowerPoint des cours et de la bibliothèque (`/assistant?doc=library:<id>`).
- Indexation : un déclencheur met chaque contenu créé ou modifié en attente (`doc_sources`) ; le site lance
  l'indexation en arrière-plan après chaque dépôt (`mode: 'index'`), et l'admin peut la relancer depuis le tableau de
  bord. Texte des PDF extrait avec `unpdf` (15 Mo et 80 pages maximum ; un PDF scanné sans texte est marqué « non lisible »).
  PowerPoint `.pptx` : texte des diapositives affichées (40 Mo et 200 diapositives maximum), sans les notes ni les diapositives masquées ;
  la « page » citée est le numéro de la diapositive. L'ancien format `.ppt` n'est pas lu.
- **Brouillon de quiz** (`mode: 'quiz'`, intervenants et admin) : questions proposées à partir d'une leçon ou d'un support indexé.
  Les questions incomplètes sont écartées ; rien n'est enregistré avant la relecture de l'intervenant.
- **Fournisseur interchangeable** : Groq par défaut ; pour un serveur compatible OpenAI (Ollama, LM Studio, vLLM),
  définir les secrets `AI_BASE_URL` (ex. `https://ia.exemple.sn/v1`), `AI_MODEL` et, si besoin, `AI_API_KEY`.
- Quotas quotidiens (offre gratuite Groq) : 30 questions par élève, 100 par intervenant (`AI_LIMIT_STUDENT`,
  `AI_LIMIT_STAFF`) ; un appel en échec n'est pas décompté. Historique (`ai_messages`) visible par son auteur et
  l'admin, effaçable par l'auteur, purgé après 90 jours par la tâche pg_cron `ai-cleanup-nightly` (03:00 UTC, `ai_cleanup()`).

## 7. Tests

**Tests de sécurité de la base** (PostgreSQL 15 + pgvector jetable dans Docker, environ 220 vérifications) :
- `supabase/tests/rls_test.sql` : inscriptions, rôles, isolation des élèves, affectations, devoirs, notes, fichiers,
  Q&R, messages, direct, bibliothèque, disponibilités, 2FA, annonces, suspension ;
- `supabase/tests/rls_test_ecoles.sql` : périmètre des directeurs et responsables de classe, isolation entre écoles,
  cours d'établissement, fiche élève réservée à la direction, appel, observations, assistant IA (historique privé,
  quotas réservés au serveur, purge planifiée) ;
- `supabase/tests/rls_test_rag.sql` : passages de documents visibles seulement si le contenu d'origine l'est (leçon
  publiée, élève inscrit, classe du document), recherche filtrée, écritures réservées au serveur, index tenu à jour ;
- `supabase/tests/rls_test_p2.sql` : bonnes réponses d'un quiz jamais lisibles par l'élève, correction et nombre de tentatives
  contrôlés par la base, résultats réservés à l'intervenant du cours, favoris privés, signalements lus par l'administration seulement.

Le script s'arrête avec un code d'erreur au premier échec (pg_cron est simulé par le stub) :
```bash
sh supabase/tests/run.sh
```
Sous Git Bash (Windows), préfixer par `MSYS_NO_PATHCONV=1`.

**Intégration continue** ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) : à chaque push sur `main` et
chaque pull request : types et build du frontend, `npm audit` (vulnérabilités hautes), migrations et tests RLS,
`deno check` des Edge Functions. Pour qu'aucune mise en ligne Vercel ne se fasse sans tests verts : travailler sur
une branche, ouvrir une pull request, et rendre la CI obligatoire sur `main` (GitHub → Settings → Branches).
**Vérification du frontend** :
```bash
npm run typecheck
```

Nouvelle icône : l'ajouter dans `src/lib/icons.ts`, puis lancer `npm run polices` (la police est servie par le site).
```bash
npm run build
```

## 8. Évolutions possibles
- Présences aux séances (feuille d'appel) et bulletins PDF par trimestre.
- Notifications SMS / WhatsApp aux parents (Edge Function + fournisseur SMS).
- Compte parent dédié pour suivre plusieurs enfants.
- Mode hors ligne (PWA) pour les zones à faible connexion.
- Traduction de l'interface en wolof.
