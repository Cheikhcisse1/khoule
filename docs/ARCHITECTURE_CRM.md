# Architecture du CRM intégré

> **Statut : validé le 24 décembre 2026, avec les choix D1 à D6.** Lots 2 et 3 en ligne. Lot 4 développé et testé en local, pas encore en ligne.
> Le détail des tables est dans [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md), l'existant dans [ARCHITECTURE.md](ARCHITECTURE.md).

## 1. Principes

1. **Une seule application, une seule base.** Le CRM est une évolution de l'espace `/admin`, pas un second site.
2. **Supabase est conservé** (décision du 24 décembre 2026). La base est déjà en PostgreSQL ; connexion, fichiers, temps réel et règles d'accès y sont liés.
3. **Les droits vivent dans la base.** L'interface masque, la base refuse. Chaque nouvelle table a ses règles d'accès (RLS) et ses tests.
4. **On ajoute, on ne remplace pas.** Aucune table, colonne ou page existante n'est supprimée ; les anciennes adresses continuent de fonctionner.
5. **Données réelles seulement.** Un indicateur sans donnée affiche « aucune donnée », jamais une estimation.
6. **Minimum de données sur les mineurs.** On ne collecte pas une information parce qu'un CRM en a souvent une.
7. **Aucun service payant, aucun message externe** sans accord.

## 2. Vue d'ensemble

```
 Navigateur (React + TypeScript, inchangé)
   /admin (CRM)     /ecole     /intervenant     /eleve     /parent (nouveau)
        │              │             │              │            │
        └──────────────┴─────── jeton de session ───┴────────────┘
                                 │
 Supabase                        ▼
   Règles d'accès (RLS) ── fonctions crm_* (listes, fiches, indicateurs)
        │                        │
   Tables existantes (56)   Tables ajoutées (13)
        │                        │
   Déclencheurs ───────────► journal d'audit
   pg_cron ────────────────► automatisations ──► notifications internes
```

Les écrans du CRM lisent la base par des fonctions `crm_*` : elles filtrent, paginent et comptent côté serveur,
et vérifient elles-mêmes les droits de l'appelant. Le navigateur ne télécharge plus de listes entières.

## 3. Rôles

La base connaît aujourd'hui trois rôles (`student`, `instructor`, `admin`) et une table d'équipe par établissement (`school_staff`).
Les huit rôles demandés s'obtiennent en n'ajoutant **qu'un seul** nouveau rôle de compte, `parent`.

| Rôle demandé | Comment il est représenté |
|---|---|
| Super administrateur | `admin` + ligne `super_admin` dans `platform_staff` |
| Administrateur | `admin` (existant) |
| Responsable pédagogique | `instructor` + ligne `pedagogical_lead` dans `platform_staff` |
| Enseignant | `instructor` (existant) |
| Directeur, responsable d'établissement | `school_staff` (existant) |
| Parent, tuteur | nouveau rôle `parent` + liens confirmés dans `parent_links` |
| Élève | `student` (existant) |
| Étudiant | `student` dont la classe est du cycle `superieur` (existant) |

**Pourquoi ne pas créer huit valeurs de rôle ?** `is_admin()` est citée plus de cent fois dans les migrations. Garder son sens intact
évite de réécrire, donc de fragiliser, toutes les règles d'accès. Le responsable pédagogique n'est volontairement pas un `admin` :
il hériterait sinon de tous les droits, y compris sur les fiches des élèves.

### Matrice des droits

L = lecture, E = écriture, — = aucun accès. « Son périmètre » : son établissement, ses classes, ses cours ou ses enfants.

| Domaine | Super admin | Admin | Resp. pédagogique | Établissement | Enseignant | Parent | Élève, étudiant |
|---|---|---|---|---|---|---|---|
| Nommer un admin | E | — | — | — | — | — | — |
| Comptes, inscriptions | E | E | — | E (son périmètre) | — | — | — |
| Coordonnées et tuteur | E | E | — | L (son périmètre) | — | les siennes | les siennes |
| Établissements | E | E | L | son équipe | — | — | — |
| Classes d'établissement | E | E | L | E (son périmètre) | L (ses cours) | — | la sienne |
| Validation des cours et vidéos | E | E | E | — | propose | — | — |
| Notes, résultats, progression | E | E | totaux sans nom | L, E pour les cours de l'école | E (ses cours) | L (ses enfants) | les siens |
| Observations de suivi | E | E | — | E (son périmètre) | — | L si partagées | — |
| Annonces | E | E | E (pédagogie) | E (son périmètre) | L | L | L |
| Automatisations | E | E | L | — | — | — | — |
| Usage de l'IA | L (totaux) | L (totaux) | L (totaux) | — | — | — | — |
| Journal | L | ses propres actions | — | L (son établissement) | — | — | — |

### Règles particulières

- **Double authentification** exigée pour les super administrateurs et les administrateurs (décision D1).
- Le **dernier super administrateur** ne peut être ni retiré, ni suspendu, ni supprimé.
- Tant qu'aucun super administrateur n'est désigné, les administrateurs gardent leurs droits actuels : personne n'est bloqué pendant la transition.
- Ajouter le rôle `parent` demande de **revoir chaque règle qui se contente de « compte actif »** (`auth_role() is not null`) :
  profils des intervenants, messagerie, annonces, vidéos, signalements. Sans cela, un parent recevrait des droits non voulus.
  Côté interface, `homeFor()` enverrait aussi un rôle inconnu vers l'espace élève.

## 4. Navigation

| Rubrique | Adresse | Contenu | Origine |
|---|---|---|---|
| Pilotage | `/admin` | Indicateurs, courbes, alertes | page existante enrichie |
| Personnes | `/admin/personnes` | Liste unique, filtres, recherche | remplace la liste de `/admin/utilisateurs` |
| Fiche | `/admin/personnes/:id` | Fiche complète d'une personne | nouveau |
| Inscriptions | `/admin/inscriptions` | File de validation, motifs, historique | nouveau |
| Établissements | `/admin/ecoles` | Établissements, équipes, classes, effectifs | page existante enrichie |
| Suivi pédagogique | `/admin/suivi` | Résultats par matière et niveau, élèves à accompagner, contenus les plus suivis | nouveau |
| Contenus | `/admin/cours`, `/videos`, `/documents` | Validation, archivage, plus consultés | pages existantes |
| Communication | `/admin/annonces`, `/messages` | Annonces, messages | pages existantes |
| Assistant IA | `/admin/ia` | Volume d'usage, contenus lus | nouveau |
| Automatisations | `/admin/automatisations` | Activer, régler, voir les exécutions | nouveau |
| Journal | `/admin/journal` | Opérations sensibles | nouveau |

`/admin/utilisateurs` redirige vers `/admin/personnes`. Affectations, classes et matières, corrections et modération restent où elles sont.

### Fiche d'une personne

Un en-tête (nom, rôle, statut, établissement, classe, actions permises), puis des onglets :

- **Élève, étudiant** : Aperçu · Scolarité · Responsable légal · Progression · Assiduité · Suivi · Historique
- **Enseignant** : Aperçu · Matières et niveaux · Disponibilités · Cours · Activité · Historique
- **Parent** : Aperçu · Enfants liés · Historique

Pas d'onglet sur les vidéos regardées : la page Confidentialité garantit que cet historique n'est visible que de l'élève.

Un onglet auquel l'utilisateur n'a pas droit n'est pas affiché, et la base ne renvoie pas ses données.

## 5. Les dix modules

### 5.1 Tableau de bord — définitions

Un chiffre n'a de sens que défini. Définitions proposées :

| Indicateur | Définition |
|---|---|
| Élèves, étudiants | Comptes `student` actifs, séparés selon le cycle de la classe |
| Nouveaux comptes | Comptes créés pendant la période (aujourd'hui, « Inscriptions » compte les inscriptions **aux cours**) |
| Élève actif | Au moins une leçon terminée, un devoir rendu ou un quiz envoyé dans les 30 jours |
| Taux de participation | Élèves actifs ÷ élèves inscrits à au moins un cours |
| Progression moyenne | Moyenne, par inscription, de leçons terminées ÷ leçons publiées |
| Exercices réalisés | Devoirs rendus + tentatives de quiz |
| Activité d'un enseignant | Cours publiés, séances tenues, délai moyen de correction |

Courbes : nouveaux comptes par mois, participation par semaine. Barres : par niveau, par établissement.
Les composants actuels (`StatCard`, `BarList`, graphique hebdomadaire) sont réutilisés, plus un composant de courbe maison : pas de Recharts.

### 5.2 Élèves et étudiants
Liste filtrée par niveau, classe, établissement et statut. Aucune nouvelle donnée personnelle collectée.

### 5.3 Enseignants
Vérification des candidatures (existante), matières, niveaux, disponibilités, puis indicateurs d'activité.
Pas de classement entre enseignants : ces chiffres servent à aider, pas à noter.

### 5.4 Établissements
Ajout des **années scolaires** et des **classes d'établissement** (« 6e A, 2026-2027 »), distinctes des niveaux nationaux déjà présents (« 6e »).
Les classes sont facultatives : une école qui n'en crée pas continue comme aujourd'hui.
L'administration ouvre les années (`/admin/ecoles`) ; la direction crée ses classes et y place ses élèves (onglet « Classes » de l'espace école).
Une année terminée reste consultable, avec les effectifs qu'elle avait à sa fin.

### 5.5 Inscriptions

| Statut affiché | Traduction dans la base |
|---|---|
| En attente | compte `pending` |
| À vérifier | compte `pending`, marqué `to_check` avec un motif |
| Validée | compte `active` |
| Refusée | compte `pending`, marqué `rejected` avec un motif |
| Suspendue | compte `suspended` |

« À vérifier » et « Refusée » restent des comptes `pending` : ils n'ouvrent **aucun** droit, sans modifier une seule règle d'accès.
Chaque décision est historisée (qui, quand, motif) et la personne est prévenue.
Une inscription est **incomplète** s'il manque la classe ou, pour un mineur, le contact du responsable légal ou son accord ; c'est calculé, pas saisi.

Écran : `/admin/inscriptions`. Une personne à qui une précision est demandée corrige son dossier et le renvoie elle-même dans la file.
L'établissement garde sa propre décision sur ses élèves ; elle n'ouvre pas un compte que l'administration a mis « à vérifier » ou refusé.

### 5.6 Suivi pédagogique
Progression par matière et par niveau, à partir des notes, quiz et leçons. Un enseignant ne voit que les élèves de ses cours.

**Difficulté détectée** : au moins 3 travaux notés dans une matière et moyenne des 5 derniers sous 10/20. Le seuil deviendra réglable au lot 5.
Un travail noté est un devoir corrigé ou un quiz publié (meilleur essai, un seul par quiz), dans un cours publié que l'élève suit.
C'est un signal pour les adultes qui accompagnent l'élève, jamais une décision automatique. Ni l'élève ni les autres élèves ne le voient.

| Écran | Pour qui | Contenu |
|---|---|---|
| `/intervenant/suivi` | Enseignant | Ses élèves à accompagner, dans ses cours ; sa propre activité sur une période |
| Cours, onglet Élèves | Qui gère le cours | Derniers travaux notés et signal |
| Mon école, onglet Suivi | Équipe de l'établissement | Ses élèves à accompagner ; résultats par niveau et par matière |
| `/admin/suivi` | Administration | Toute la plateforme, avec accès à la fiche |
| `/admin/suivi` | Responsable pédagogique | Totaux sans nom ; groupes de moins de 5 élèves notés masqués |
| Notes de l'élève | Élève | Ses progrès par matière, sans signal |

L'activité d'un enseignant (séances, leçons, copies, délai de correction) est montrée à lui-même et à l'administration, sans classement entre enseignants.

**Temps passé** : non mesuré pour les leçons. Il faudrait surveiller en continu des mineurs pour un chiffre peu fiable.
Le suivi des vidéos reste sans nom hors de l'élève, comme l'annonce la page Confidentialité.

### 5.7 Communication
Annonces, messages et notifications existants, plus le public « parents » et l'historique des envois.
E-mail, SMS et WhatsApp ne sont **pas** inclus : ils demandent un fournisseur, un budget et un accord des destinataires.

### 5.8 Cours et vidéos
Validation et archivage existants. Ajout d'un classement des contenus les plus suivis (inscriptions, leçons terminées, vidéos terminées), en totaux.
L'archivage devient l'action proposée en premier : supprimer un cours efface aussi ses devoirs et ses notes.

### 5.9 Assistant IA
Pédagogie, sources citées et quotas inchangés ; le fournisseur est déjà remplaçable. Ajouts : usage par jour en totaux,
et suggestions de contenus existants quand une difficulté est détectée. L'IA ne valide, ne note et n'oriente personne seule.

### 5.10 Automatisations
Toutes **désactivées au départ**, activables une par une, en notifications internes.

| Règle | Déclenchement | Destinataire | État |
|---|---|---|---|
| Nouvelle inscription | à l'inscription | administration, établissement | existe déjà, toujours active |
| Nouveau cours publié | à la publication | élèves concernés | existe déjà, toujours active |
| Élève inactif | 14 jours sans activité (réglable) | l'élève, puis l'enseignant 7 jours après (réglable) | à activer |
| Devoir ou évaluation proche | 48 h avant (réglable) | élèves n'ayant pas rendu | à activer |
| Contenu à valider | en attente depuis 3 jours (réglable) | administration | à activer |
| Rapport hebdomadaire | lundi matin | administration, direction (chiffres de son établissement) | à activer |
| Difficultés répétées | seuil du § 5.6 (réglable) | l'enseignant du cours | à activer |

Le responsable pédagogique consulte les réglages et les exécutions, sans être prévenu des contenus en attente : la validation des vidéos revient à l'administration.

Une même alerte n'est pas renvoyée deux fois, et chaque exécution est enregistrée avec son résultat.

## 6. Parents

1. L'administration ou l'établissement, qui connaît la famille, crée une invitation : un code à usage unique, valable 7 jours.
2. Le parent crée son compte et saisit le code. Le lien devient actif.
3. Il voit les notes, l'assiduité, les devoirs et les observations **expressément partagées** avec lui.

Il ne voit **jamais** : messages privés, questions posées, conversations avec l'assistant, autres élèves.
Un élève ne peut pas créer lui-même le lien. Pour un élève majeur ou un étudiant du supérieur, le lien demande son accord, qu'il peut retirer.

Dans la base, `auth_role()` renvoie « rien » pour un parent : toutes les règles existantes lui sont donc fermées d'elles-mêmes.
Il ne lit que `my_children()`, `child_overview()` et les annonces qui le concernent. Dans l'interface, seules les pages
« Mes enfants », « Annonces » et « Mon profil » lui sont ouvertes.
Un établissement peut révoquer un lien à tout moment, ce qui coupe l'accès immédiatement.

## 7. Journal

Sont journalisés : changements de rôle, de statut et d'équipe, décisions d'inscription, liens parents, modifications ou suppressions de notes,
suppressions de cours ou de comptes, sauvegardes téléchargées, ouverture d'une fiche d'élève dans le CRM, réglages d'automatisation.

Le journal garde le **nom** des champs modifiés, pas leur contenu quand il est personnel. Personne ne peut le modifier depuis l'application.
Conservation proposée : 24 mois (décision D3).

## 8. Organisation du code

```
src/lib/crm.ts                 appels crm_*, types, définitions des indicateurs
src/lib/dashboard, progress, family, automations   un fichier par domaine : appels et types
src/components/crm/            TimeChart, PeriodFilter, SubjectProgress, FamilyLinks, SupportContents, JournalList…
src/pages/admin/               People, PersonPage, Enrollments, Pedagogy, Automations, AiUsage, AuditLog
src/pages/parent/              espace parent
supabase/migrations/           migrations 30 à 37, inverses dans supabase/inverses/
supabase/tests/rls_test_x_crm_*  un fichier par lot, lancé en dernier
```

Chaque écran gère : chargement, erreur avec nouvel essai, liste vide, accès refusé, session expirée, succès.
Aucun bouton n'est affiché sans action réelle.

## 9. Lots de réalisation

| Lot | Contenu | Migration | Terminé quand |
|---|---|---|---|
| 0. Corrections | Derniers messages affichés, sauvegarde complète, liste des comptes entière, libellé « Inscriptions » | aucune | les cas longs passent en local |
| 1. Architecture | Ces documents | aucune | vous les validez |
| 2. Fondations | Rôles, journal, liste et fiche, recherche, menu | 30, 31, 32 | tests de droits verts pour chaque rôle |
| 3. Administration | Inscriptions, années et classes, tableau de bord | 33, 34 | chiffres comparés à un comptage direct |
| 4. Pédagogie | Suivi par matière, difficultés, indicateurs enseignants | 35 | un enseignant ne voit que ses élèves |
| 5. Parents et automatisations | Espace parent, règles réglables | 36, 37 | un parent ne voit que ses enfants |
| 6. IA | Usage, suggestions | dans la 37 | totaux sans nom |
| 7. Finitions | Tests complets, mobile, documentation, mise en ligne | aucune | aucune erreur critique |

Le refus motivé d'un élève, annoncé dans le lot 0 lors de l'audit, passe au lot 3 : il a besoin de l'historique des décisions.

**Pour chaque lot** : sauvegarde, migration testée dans une base jetable, tests de droits, build, essai sur ordinateur et téléphone,
puis pull request. Rien n'est appliqué à la base en ligne ni publié sans accord.

## 10. Confidentialité à mettre à jour

La page `/confidentialite` devra changer **avant** la mise en ligne des lots concernés :

- lot 2 : existence et durée du journal (fait) ;
- lot 3 : historique des décisions sur les inscriptions, avec leur motif (fait) ;
- lot 4 : signal « À accompagner » (fait) ;
- lot 5 : espace parent, observations partagées, rappels, messages privés lus seulement s'ils sont signalés (fait).

La situation de la plateforme vis-à-vis de la loi sénégalaise 2008-12 (déclaration auprès de la CDP) est à vérifier avec un juriste ou la CDP.

## 11. Décisions prises le 24 décembre 2026

| N° | Question | Choix |
|---|---|---|
| D1 | Exiger la double authentification des administrateurs ? | Oui, après vérification que chacun l'a activée |
| D2 | Qui est super administrateur ? | Le créateur de la plateforme, désigné hors du dépôt public |
| D3 | Durée du journal ? | 24 mois |
| D4 | Un admin peut-il lire toutes les conversations privées ? | Le limiter aux messages signalés |
| D5 | Ajouter Vitest pour tester l'interface ? | Oui, gratuit, en développement seulement |
| D6 | Les observations sont-elles visibles des parents ? | Seulement celles que l'établissement partage |

D1 s'applique dans l'application : un administrateur sans vérification en deux étapes ne voit que l'écran qui l'active.
D4 et D6 sont dans la migration 36.
