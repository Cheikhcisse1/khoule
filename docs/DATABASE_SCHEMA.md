# Schéma de base du CRM

> **Statut : validé le 24 décembre 2026.** Migrations 30 à 34 en ligne. Migration 35 écrite et testée en local, pas encore appliquée à la base en ligne.
> Les suivantes restent à écrire.
> Principes, rôles et lots : [ARCHITECTURE_CRM.md](ARCHITECTURE_CRM.md).

Base : PostgreSQL de Supabase. 56 tables existantes, 29 migrations. Le CRM ajoute **13 tables**, quelques colonnes facultatives et aucune suppression.

## 1. Entités demandées et tables réelles

| Entité demandée | Table | État |
|---|---|---|
| users, profiles | `auth.users`, `profiles` | existe |
| roles, permissions | `roles`, `school_staff`, `platform_staff` | `platform_staff` à ajouter |
| students, teachers | `students`, `instructors` | existe |
| parents, parent_student_relationships | `profiles` (rôle `parent`), `parent_links` | à ajouter |
| institutions | `schools`, `school_programs`, `school_teachers` | existe |
| classes | `classes` (niveaux), `class_groups` (classes réelles) | migration 34 |
| enrollments | `enrollments` (cours), `account_reviews` (comptes) | migration 33 |
| subjects, courses, lessons, videos | `subjects`, `courses`, `lessons`, `videos` | existe |
| exercises, assessments | `exercises`, `assignments`, `quizzes` | existe |
| assessment_results | `submissions`, `grades`, `quiz_attempts` | existe |
| learning_progress | `lesson_progress`, `video_progress` | existe |
| notifications, messages, announcements | mêmes noms | existe |
| ai_interactions | `ai_messages`, `ai_usage` | existe, `ai_usage_daily` à ajouter |
| audit_logs | `audit_log` | à ajouter |

Aucune table existante n'est dupliquée.

## 2. Migration 30 — rôles et journal (lot 2)

### `platform_staff`
| Colonne | Type | Règle |
|---|---|---|
| `user_id` | uuid, clé primaire | → `profiles`, suppression en cascade |
| `level` | text | `super_admin` ou `pedagogical_lead` |
| `granted_by` | uuid | → `profiles`, mis à vide si supprimé |
| `granted_at` | timestamptz | maintenant |

Lecture : l'intéressé et les administrateurs. Écriture : fonction `set_platform_staff()`, super administrateur seulement.
`super_admin` exige un compte `admin` actif ; `pedagogical_lead` exige un intervenant validé.

Nouvelles fonctions : `is_super_admin()`, `is_pedagogical_lead()`. **`is_admin()` garde son sens.**
`protect_profile_fields()` est complétée : dès qu'un super administrateur existe, lui seul peut donner ou retirer le rôle `admin`.
Le premier est désigné par une commande exécutée à part, avec accord : aucune adresse ni identifiant dans le dépôt.

### `audit_log`
| Colonne | Type | Règle |
|---|---|---|
| `id` | bigint, clé primaire | automatique |
| `at` | timestamptz | maintenant |
| `actor_id` | uuid | sans clé étrangère : la trace survit au compte |
| `action` | text | ex. `role.change`, `grade.update`, `person.open` |
| `entity`, `entity_id` | text | table et identifiant concernés |
| `person_id` | uuid | personne concernée, pour l'historique de sa fiche ; sans clé étrangère |
| `school_id` | uuid | pour la lecture par un établissement |
| `details` | jsonb | noms des champs, anciennes et nouvelles valeurs non personnelles |

Index : par date, par personne, par auteur et par établissement.
Aucun droit d'insertion, de modification ni de suppression pour les comptes : seules des fonctions et des déclencheurs y écrivent.
Lecture par `crm_journal(filtres, avant)` seulement : tout pour le super administrateur, ses propres actions pour un administrateur,
son établissement pour une direction. Aucune note ni coordonnée n'y est recopiée.
Effacement après 24 mois par `audit_cleanup()`, chaque dimanche à 03:50.

`account_delete_block()` et un déclencheur empêchent de supprimer un compte administrateur sans lui retirer d'abord son rôle.

Déclencheurs sur `profiles` (rôle, statut), `school_staff`, `platform_staff`, `students` (responsable légal), `grades` (modification, suppression), `courses` (suppression).

**Point d'attention** : dans les fonctions serveur `admin-create-staff` et `admin-delete-user`, la base ne connaît pas l'auteur de l'action.
Elles écrivent donc la ligne elles-mêmes par `audit_service()`, réservée à la clé service et limitée à une liste fermée d'opérations.

## 3. Migration 31 — listes, fiche, recherche (lot 2)

Pas de table. Fonctions de lecture, qui vérifient toutes l'appelant :

| Fonction | Rôle |
|---|---|
| `crm_people(filtres, page, tri)` | Liste paginée (50 par page) et total |
| `crm_person(id)` | Fiche complète, administration seulement ; journalise l'ouverture d'une fiche d'élève (une ligne par tranche de 10 minutes) |
| `crm_search(texte)` | Personnes et établissements, sans tenir compte des accents ; les cours viennent de la recherche commune |

Un établissement garde sa propre fiche de suivi dans `/ecole` : il n'appelle pas `crm_person`.

Aucun index ajouté : `crm_people` lit toute la table pour compter chaque catégorie, un index n'y servirait pas. À revoir selon les mesures.

La recherche générale `search_catalog()`, ouverte à tous les comptes, ne change pas : elle ne doit jamais renvoyer d'élèves.

## 4. Migration 32 — lecture rapide des profils (lot 2)

La règle de lecture de `profiles` calcule une fois la liste des personnes visibles (`my_visible_profile_ids()`) au lieu d'appeler
`can_see_profile()` pour chaque ligne. Les droits sont identiques : le test compare les deux résultats pour chaque compte.

## 5. Migration 33 — inscriptions (lot 3)

### `account_reviews`
| Colonne | Type | Règle |
|---|---|---|
| `id` | bigint, clé primaire | automatique |
| `user_id` | uuid | → `profiles`, cascade |
| `scope` | text | `platform`, `school` ou `application` (candidature) |
| `school_id` | uuid | → `schools`, obligatoire si `scope = school` |
| `decision` | text | `to_check`, `approved`, `rejected`, `suspended`, `reactivated` |
| `reason` | text, 1 000 car. | obligatoire pour `to_check`, `rejected`, `suspended` ; visible de la personne |
| `from_status` | text | statut avant la décision : un compte suspendu avant d'être validé redevient « en attente » |
| `decided_by`, `decided_at` | uuid, timestamptz | |

Colonne ajoutée : `profiles.review_state` (`to_check`, `rejected` ou vide), protégée par `protect_profile_fields()`.
Elle ne s'emploie qu'avec le statut `pending`, donc sans ouvrir de droit.

Fonction `review_account(personne, décision, motif)` : met à jour le compte, écrit l'historique et prévient la personne, en une transaction.
`review_instructor()` garde sa signature et écrit aussi dans l'historique. `school_review_student()` reçoit un motif facultatif
(les appels à deux paramètres restent valables) et prévient l'élève en cas de refus.
`resubmit_application()` : la personne à qui une précision est demandée renvoie son dossier, une fois par demande.
`crm_enrollments(filtres, page)` : la file des inscriptions, par état. `account_states()` est la seule définition des états.
Une modification directe du statut (ancien site, éditeur SQL) est inscrite à l'historique, sans motif.
L'historique commence à la mise en service : les décisions passées ne sont pas reconstituées.

## 6. Migration 34 — années, classes, indicateurs (lot 3)

### `school_years`
`id`, `label` unique (« 2026-2027 »), `starts_on`, `ends_on`, `is_current` (une seule année courante, garantie par un index unique partiel).

### `class_groups`
| Colonne | Type | Règle |
|---|---|---|
| `id` | uuid, clé primaire | |
| `school_id` | uuid | → `schools`, cascade |
| `year_id` | smallint | → `school_years`, suppression refusée |
| `class_id` | smallint | → `classes` (le niveau), suppression refusée |
| `program_id` | uuid, facultatif | → `school_programs` |
| `name` | text | ex. « 6e A » ; unique par école et année |

### `class_group_members`
`group_id`, `year_id`, `student_id`, `joined_at`, `left_at`. Clé étrangère double `(group_id, year_id)` ;
un élève n'a qu'une classe en cours par année (index unique partiel quand `left_at` est vide).
Un déclencheur vérifie que l'élève est validé dans la même école et au même niveau.

Colonnes facultatives : `attendance_sheets.group_id`, `courses.group_id`. Vides, elles laissent le comportement actuel.
Dans cette version, `courses.group_id` limite la liste d'appel du cours et n'ouvre ni ne ferme aucun accès.

Les élèves entrent et sortent par `class_group_assign()` et `class_group_remove()`. Un élève qui change d'établissement, de niveau ou de filière
quitte sa classe automatiquement ; la date de départ est gardée. L'année courante se change par `set_current_year()`.

Fonction `crm_dashboard(début, fin)` : indicateurs définis au § 5.1 de l'architecture. Période de 1 100 jours au plus.
`admin_stats()` reste en place : le tableau de bord en tire les totaux du jour (cours, séances à venir, copies à corriger, questions).

## 7. Migration 35 — suivi pédagogique (lot 4)

Pas de table. Fonctions calculées à partir des données existantes :

| Fonction | Accès |
|---|---|
| `student_subject_progress(élève)` | l'élève, l'administration, son établissement ; un enseignant pour ses cours seulement |
| `course_difficulties(cours)` | qui gère le cours |
| `students_to_support(périmètre, établissement, niveau, matière, page)` | l'enseignant pour ses cours, l'équipe d'un établissement pour ses élèves, l'administration |
| `results_overview(établissement)` | administration ; équipe d'un établissement pour le sien ; responsable pédagogique, petits groupes masqués |
| `teaching_activity(début, fin, enseignant)` | l'enseignant pour lui-même, l'administration |
| `content_ranking(début, fin)` | administration, responsable pédagogique ; totaux |

Une difficulté n'est pas stockée sur l'élève : elle est recalculée, et disparaît quand les résultats remontent.
La règle est écrite à un seul endroit, `difficulty_rule()`. Les fonctions de calcul internes ne sont pas appelables depuis l'application.
La date de remise d'un devoir est fixée par la base ; l'élève ne peut pas la choisir.

## 8. Migration 36 — parents (lot 5)

Ajout de `parent` à la table `roles` et de `parents` aux publics de `announcements`.

### `parent_links`
| Colonne | Type | Règle |
|---|---|---|
| `parent_id`, `student_id` | uuid, clé primaire double | → `profiles`, cascade |
| `relation` | text | `pere`, `mere`, `tuteur`, `autre` |
| `status` | text | `awaiting_student` (étudiant majeur), `active`, `revoked` |
| `confirmed_at`, `revoked_at`, `revoked_by` | | |

### `parent_invites`
`id`, `student_id`, `relation`, `code_hash` (le code n'est jamais stocké en clair), `created_by`, `expires_at` (7 jours), `used_at`, `used_by`.
Lisible par personne depuis l'application ; création et usage par fonctions. Cinq codes en attente au plus par élève.
`parent_code_tries` limite les essais à dix par heure et par compte.

### `consent_records`
`id`, `student_id`, `given_by`, `policy_version`, `given_at`, `withdrawn_at`. Seulement les accords donnés depuis un compte parent :
ceux déclarés à l'inscription restent dans `students`, sans prétendre qu'un parent les a confirmés.

Colonne ajoutée : `student_followups.shared_with_parent`, à faux par défaut. Les observations existantes restent donc privées.
Le texte d'une observation ne se modifie pas ; `followup_share()` change seulement ce choix.

Aucune règle de lecture des notes, devoirs ou présences n'est élargie. Le parent passe par `my_children()` et `child_overview()`,
qui vérifient `is_parent_of(élève)` : lien actif et compte actif. `auth_role()` ne reconnaît pas les parents, ce qui leur ferme toutes les règles existantes.

Fonctions : `parent_invite`, `parent_cancel_invites`, `family_links`, `parent_revoke` (établissement, administration) ; `parent_redeem`, `parent_consent` (parent) ; `parent_answer` (élève majeur, étudiant).

Même migration : un administrateur ne lit plus que les messages privés **signalés** (décision D4), et les affectations des enseignants sont fermées aux parents.

## 9. Migration 37 — automatisations et usage de l'IA (lots 5 et 6)

### `automation_rules`
`key` (clé primaire), `enabled` (**faux** par défaut), `params` jsonb (délais, seuils, contrôlés par fonction), `updated_by`, `updated_at`.
Une ligne par règle à créer du § 5.10. Les règles sont codées dans la base : l'écran les règle, il n'exécute pas de code libre.

### `automation_runs`
`id`, `rule_key`, `started_at`, `finished_at`, `notified`, `error`. Conservation : 90 jours.

### `automation_sent`
`rule_key`, `user_id`, `ref`, `sent_at`, clé primaire sur les trois premiers : la même alerte ne part pas deux fois. Conservation : 400 jours.

`pg_cron` lance `run_automations()` chaque jour à 7 h (heure de Dakar) ; l'échec d'une règle est enregistré et n'arrête pas les autres.

### `ai_usage_daily`
`day`, `audience` (`student`, `staff`), `calls`, `users`, clé primaire sur les deux premiers.
Calculée chaque nuit depuis `ai_usage` avant sa purge à 30 jours. Aucun identifiant ni contenu de conversation.

Autres fonctions : `crm_automations`, `automation_set`, `automation_preview`, `automation_run_now`, `crm_ai`, et `support_contents` (quiz, vidéos et documents de la matière et du niveau).

## 10. Droits et tests

Pour chaque table : RLS activée, droits de `anon` retirés, droits minimaux pour `authenticated`,
fonctions `security definer` avec `search_path` vide et exécution retirée à `public`.

Tests à écrire, un fichier par lot dans `supabase/tests/` :

- chaque rôle lit **ce qu'il doit** et **rien d'autre** : autre école, autre classe, autre enfant ;
- compte en attente, à vérifier, refusé ou suspendu : aucun accès ;
- lien parent révoqué : accès coupé immédiatement ;
- journal impossible à modifier, même par un super administrateur ;
- dernier super administrateur impossible à retirer ;
- **non-régression** : les droits des rôles existants sont comparés avant et après chaque migration, comme pour la migration 28.

## 11. Application et retour arrière

1. **Sauvegarde complète** (`pg_dump`) avant chaque migration. Le mot de passe de la base est saisi par le propriétaire du projet.
   L'export JSON du tableau de bord ne la remplace pas : il ne contient ni les comptes de connexion ni les fichiers.
2. Passage dans une base jetable avec `supabase/tests/run.sh`.
3. Accord explicite, puis application en une transaction : elle passe entièrement ou pas du tout.
4. Contrôle des droits et des écrans en ligne.

Chaque migration est livrée avec son script inverse, dans `supabase/inverses/`. Il remet les règles et fonctions précédentes ;
retirer une table ajoutée effacerait ce qui y a été saisi depuis : il faudra d'abord l'exporter.

### Lot 2 : ordre à suivre

1. Vérifier que chaque administrateur a activé la vérification en deux étapes.
2. Appliquer les migrations 30, 31, 32.
3. Déployer `admin-delete-user` et `admin-create-staff`.
4. Publier le site.
5. Désigner le premier super administrateur, depuis l'éditeur SQL, en remplaçant l'adresse :

```sql
insert into public.platform_staff (user_id, level)
select p.id, 'super_admin' from public.profiles p join auth.users u on u.id = p.id
where u.email = '<adresse>' and p.role = 'admin';
```

### Lot 3 : ordre à suivre

1. Appliquer les migrations 33 puis 34. L'ancien site continue de fonctionner.
2. Publier le site.
3. Ouvrir l'année scolaire dans Administration, Établissements.

### Lot 4 : ordre à suivre

1. Appliquer la migration 35. L'ancien site continue de fonctionner.
2. Publier le site.

### Lots 5 et 6 : ordre à suivre

1. Appliquer les migrations 36 puis 37. L'ancien site continue de fonctionner ; les cinq règles sont éteintes.
2. Publier le site aussitôt après : il porte la nouvelle page de confidentialité et l'espace parent.
3. Remettre les premiers codes, puis activer les rappels voulus, un par un, après avoir regardé « Qui serait prévenu ? ».

Téléphone perdu : le propriétaire du projet retire la vérification du compte dans Supabase (Authentication, Users), puis l'administrateur l'active de nouveau.

La base est mise à jour **avant** le site, et l'ancien site doit continuer de fonctionner avec la nouvelle base.

## 12. Écarté volontairement

| Idée | Raison |
|---|---|
| Neon, Drizzle, Prisma | L'application n'a pas de serveur ; Supabase fournit déjà base, droits et connexion |
| Table générale de permissions | Une matrice courte et testée est plus sûre que des droits composables à la main |
| Temps passé sur les leçons | Surveillance continue de mineurs pour une mesure peu fiable |
| Modèles de messages et envois externes | À étudier quand un canal externe sera choisi et accepté |
| Fichiers dans la base | Ils restent dans le stockage, en espaces privés |
