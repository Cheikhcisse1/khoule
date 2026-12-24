import { must, supabase } from './supabase';
import { useLoad } from './hooks';
import { RULES } from './automations';
import { ROLE_LABEL } from './format';
import { STAFF_TITLES } from './schools';
import type { Availability } from '../components/Availability';
import type { LinkStatus, Relation } from './family';
import type { Instructor, Profile, ProfileStatus, ReviewState, Role, Student } from './types';

// CRM : listes, fiche, journal. Tout vient des fonctions crm_* de la base, qui vérifient elles-mêmes les droits
// de l'appelant, filtrent et paginent : l'écran ne fait qu'afficher.

export const PEOPLE_KINDS = {
  eleves: 'Élèves',
  etudiants: 'Étudiants',
  inst_scolaire: 'Intervenants du scolaire',
  inst_superieur: 'Intervenants du supérieur',
  staff: 'Responsables d’établissement',
  parents: 'Parents',
  admins: 'Administrateurs',
} as const;
export type PeopleKind = keyof typeof PEOPLE_KINDS;

export type PeopleSort = 'recent' | 'name' | 'oldest';
export const PEOPLE_SORTS: Record<PeopleSort, string> = {
  recent: 'À valider, puis récents', name: 'Nom (A → Z)', oldest: 'Plus anciens',
};

export const STATUS_LABEL: Record<ProfileStatus, string> = { active: 'Actif', pending: 'En attente', suspended: 'Suspendu' };
export type PlatformLevel = 'super_admin' | 'pedagogical_lead';
export const LEVEL_LABEL: Record<PlatformLevel, string> = {
  super_admin: 'Super administrateur', pedagogical_lead: 'Responsable pédagogique',
};

export interface PeopleFilters {
  kind: PeopleKind; q: string; status: ProfileStatus | ''; class_id: string; school_id: string; sort: PeopleSort; page: number;
}

export interface PersonRow {
  id: string; role: Role; status: ProfileStatus; review_state: ReviewState | null; first_name: string; last_name: string; created_at: string;
  class_id: number | null; school: string | null; titles: { title: string; school: string }[] | null;
  instructor_type: Instructor['instructor_type'] | null; specialty: string | null;
  application_status: Instructor['application_status'] | null; level: PlatformLevel | null;
  /** Parent : noms des enfants reliés */
  children?: string | null;
}
export interface PeoplePage {
  total: number; size: number; rows: PersonRow[]; counts: Partial<Record<PeopleKind, { total: number; pending: number }>>;
}

export const isInstructorKind = (k: PeopleKind) => k === 'inst_scolaire' || k === 'inst_superieur';
export const isLearnerKind = (k: PeopleKind) => k === 'eleves' || k === 'etudiants';

/** Filtres gardés dans l'adresse : on retrouve la liste en revenant d'une fiche, et un lien peut l'ouvrir filtrée. */
export function readFilters(p: URLSearchParams): PeopleFilters {
  const pick = <T extends string>(v: string | null, among: Record<T, unknown>, or: T | '') => (v && Object.prototype.hasOwnProperty.call(among, v) ? v as T : or);
  const page = Number(p.get('page'));
  return {
    kind: pick(p.get('type'), PEOPLE_KINDS, 'eleves') as PeopleKind,
    q: p.get('q') ?? '',
    status: pick(p.get('statut'), STATUS_LABEL, ''),
    class_id: /^\d+$/.test(p.get('classe') ?? '') ? p.get('classe')! : '',
    school_id: p.get('ecole') ?? '',
    sort: pick(p.get('tri'), PEOPLE_SORTS, 'recent') as PeopleSort,
    page: Number.isInteger(page) && page > 1 ? page : 1,
  };
}

export function writeFilters(f: PeopleFilters): Record<string, string> {
  const all: Record<string, string> = {
    type: f.kind === 'eleves' ? '' : f.kind, q: f.q.trim(), statut: f.status, classe: f.class_id, ecole: f.school_id,
    tri: f.sort === 'recent' ? '' : f.sort, page: f.page > 1 ? String(f.page) : '',
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v));
}

export async function fetchPeople(f: PeopleFilters, application?: 'approved' | 'todo'): Promise<PeoplePage> {
  return must(await supabase.rpc('crm_people', {
    p_filters: { kind: f.kind, q: f.q, status: f.status, class_id: f.class_id, school_id: f.school_id, application: application ?? '' },
    p_page: application === 'todo' ? 1 : f.page, p_sort: f.sort,
  })) as PeoplePage;
}

// ---------------------------------------------------------------------------
// Fiche
// ---------------------------------------------------------------------------
export interface PersonSheet {
  profile: Profile;
  level: PlatformLevel | null;
  staff: { school_id: string; school: string; title: string; scope: 'school' | 'classes' }[];
  // Élève, étudiant
  student?: (Student & { school_name: string | null; program: string | null }) | null;
  grades?: { id: string; title: string; course: string; score: number; max_score: number; at: string }[];
  quizzes?: { id: string; title: string; course: string; attempts: number; best: number; at: string }[];
  attendance?: { present: number; absent: number; retard: number; excuse: number };
  absences?: { id: string; day: string; label: string; status: 'absent' | 'retard' | 'excuse'; note: string | null; course: string | null }[];
  followups?: { id: string; kind: string; body: string; at: string; school: string; author: string | null; shared_with_parent?: boolean }[];
  // Parent
  children?: { id: string; first_name: string; last_name: string; class: string | null; relation: Relation; status: LinkStatus; at: string }[];
  // Intervenant
  instructor?: (Instructor & { phone: string | null; whatsapp: string | null }) | null;
  wish_subjects?: string[];
  wish_classes?: string[];
  assignments?: { class: string; subject: string }[];
  availabilities?: Availability[];
  activity?: { sessions_done: number; to_correct: number; corrected: number; correction_days: number | null };
  // Les deux : cours suivis ou donnés
  courses?: {
    id: string; title: string; status: string; subject: string;
    lessons_done?: number; lessons_total?: number; submissions?: number; assignments_total?: number; average?: number | null;
    class?: string; students?: number; lessons?: number;
  }[];
}

export async function fetchPerson(id: string): Promise<PersonSheet | null> {
  return must(await supabase.rpc('crm_person', { p_id: id })) as PersonSheet | null;
}

export interface AdminHit { kind: 'person' | 'school'; id: string; title: string; subtitle: string }
export async function searchPeople(q: string): Promise<AdminHit[]> {
  return must(await supabase.rpc('crm_search', { p_query: q })) as AdminHit[];
}

// ---------------------------------------------------------------------------
// Super administrateur
// ---------------------------------------------------------------------------
/** Tant qu'aucun super administrateur n'est désigné, chaque administrateur garde ses droits (la base applique la même règle). */
export function usePlatformRights(uid: string | undefined) {
  const { data } = useLoad(async () => must(await supabase.from('platform_staff').select('user_id, level')) as { user_id: string; level: PlatformLevel }[], []);
  const supers = (data ?? []).filter((r) => r.level === 'super_admin').map((r) => r.user_id);
  const isSuper = !!uid && supers.includes(uid);
  return { isSuper, supers, canManageAdmins: data !== null && (isSuper || supers.length === 0) };
}

/** Responsable pédagogique ? Nul tant qu'on ne sait pas. */
export function useIsLead(uid: string | undefined): boolean | null {
  const { data } = useLoad(async () => (uid ? must(await supabase.from('platform_staff').select('level').eq('user_id', uid)) as { level: PlatformLevel }[] : []), [uid]);
  return data && data.some((r) => r.level === 'pedagogical_lead');
}

// ---------------------------------------------------------------------------
// Journal
// ---------------------------------------------------------------------------
export interface JournalEntry {
  id: number; at: string; actor_id: string | null; actor: string | null; action: string;
  person_id: string | null; person: string | null; school: string | null; course: string | null;
  details: Record<string, unknown>;
}

export const JOURNAL_GROUPS: Record<string, string> = {
  role: 'Rôles', status: 'Statuts', review: 'Inscriptions', account: 'Comptes', platform: 'Super administrateur', staff: 'Équipes d’établissement',
  guardian: 'Responsable légal', parent: 'Comptes parents', automation: 'Automatisations', grade: 'Notes', course: 'Cours', person: 'Fiches ouvertes', backup: 'Sauvegardes',
};

const RULE_TITLE = Object.fromEntries(Object.entries(RULES).map(([k, v]) => [k, v.title]));
const GUARDIAN_FIELDS: Record<string, string> = { name: 'nom', relation: 'lien', phone: 'téléphone', email: 'e-mail', consent: 'accord' };
const label = (map: Record<string, string>, v: unknown) => map[String(v)] ?? String(v ?? '—');

/** Phrase lisible pour une ligne du journal. */
export function describeEntry(e: Pick<JournalEntry, 'action' | 'details' | 'course'>): string {
  const d = e.details ?? {};
  switch (e.action) {
    case 'role.change': return `Rôle changé : ${label(ROLE_LABEL, d.from)} → ${label(ROLE_LABEL, d.to)}`;
    case 'status.change': return `Statut changé : ${label(STATUS_LABEL, d.from)} → ${label(STATUS_LABEL, d.to)}`;
    case 'review.to_check': return 'Inscription : précision demandée';
    case 'review.rejected': return d.scope === 'school' ? 'Élève refusé par l’établissement' : d.scope === 'application' ? 'Candidature refusée' : 'Inscription refusée';
    case 'review.approved': return 'Élève validé par l’établissement';
    case 'account.create': return 'Compte de responsable créé';
    case 'account.delete': return 'Compte supprimé';
    case 'account.delete_failed': return 'Suppression du compte non aboutie';
    case 'account.password_reset': return 'Nouveau mot de passe provisoire';
    case 'account.email_change': return 'Adresse e-mail de connexion changée';
    case 'platform.grant': return `Titre donné : ${label(LEVEL_LABEL, d.level)}`;
    case 'platform.revoke': return `Titre retiré : ${label(LEVEL_LABEL, d.level)}`;
    case 'staff.add': return `Nommé dans l’équipe : ${label(STAFF_TITLES, d.title)}`;
    case 'staff.update': return `Fonction ou classes modifiées : ${label(STAFF_TITLES, d.title)}`;
    case 'staff.remove': return `Retiré de l’équipe : ${label(STAFF_TITLES, d.title)}`;
    case 'guardian.update': return `Responsable légal modifié : ${(Array.isArray(d.fields) ? d.fields : []).map((f) => label(GUARDIAN_FIELDS, f)).join(', ')}`;
    case 'parent.invite': return 'Code parent créé';
    case 'parent.link': return 'Parent relié à l’élève';
    case 'parent.accept': return 'Demande d’un parent acceptée';
    case 'parent.refuse': return 'Demande d’un parent refusée';
    case 'parent.revoke': return 'Accès d’un parent retiré';
    case 'parent.consent': return 'Accord donné par un parent';
    case 'parent.withdraw': return 'Accord retiré par un parent';
    case 'automation.change': return `Automatisation ${d.enabled ? 'activée ou réglée' : 'éteinte'} : ${label(RULE_TITLE, d.rule)}`;
    case 'automation.run': return `Automatisation lancée : ${label(RULE_TITLE, d.rule)}`;
    case 'grade.update': return `Note modifiée${e.course ? ` · ${e.course}` : ''}`;
    case 'grade.delete': return `Note supprimée${e.course ? ` · ${e.course}` : ''}`;
    case 'course.delete': return `Cours supprimé : ${String(d.title ?? '—')}`;
    case 'person.open': return 'Fiche d’élève ouverte';
    case 'backup.download': return 'Sauvegarde téléchargée';
    default: return e.action;
  }
}

export interface JournalFilters { school_id?: string; person_id?: string; group?: string; from?: string; to?: string }
export const JOURNAL_PAGE = 50;
export async function fetchJournal(f: JournalFilters, before?: number): Promise<JournalEntry[]> {
  return must(await supabase.rpc('crm_journal', { p_filters: f, p_before: before ?? null })) as JournalEntry[];
}
