import { must, supabase } from './supabase';
import type { Instructor, PersonName, ProfileStatus, ReviewState, Role } from './types';

// Inscriptions : file, décisions motivées, historique. Les droits et les règles sont dans la base
// (crm_enrollments, review_account, resubmit_application, school_review_student).

export type EnrollmentState = 'pending' | 'to_check' | 'rejected' | 'suspended' | 'active';
export const ENROLLMENT_STATES: Record<EnrollmentState, string> = {
  pending: 'À traiter', to_check: 'À vérifier', rejected: 'Refusées', suspended: 'Suspendues', active: 'Validées',
};
export const ENROLLMENT_KINDS = { eleves: 'Élèves', etudiants: 'Étudiants', intervenants: 'Intervenants' } as const;

export type Missing = 'class' | 'guardian' | 'consent';
export const MISSING_LABEL: Record<Missing, string> = {
  class: 'la classe', guardian: 'le contact du responsable légal', consent: 'l’accord du responsable légal',
};
export const missingText = (m: Missing[]) => m.map((k) => MISSING_LABEL[k] ?? k).join(', ').replace(/, ([^,]*)$/, ' et $1');

export type Decision = 'to_check' | 'approved' | 'rejected' | 'suspended' | 'reactivated';
export type ReviewScope = 'platform' | 'school' | 'application';
export interface Review {
  id: number; user_id: string; scope: ReviewScope; school_id: string | null; decision: Decision;
  reason: string | null; decided_by: string | null; decided_at: string;
}

const DECISION_LABEL: Record<Decision, string> = {
  to_check: 'Précision demandée', approved: 'Validation', rejected: 'Refus', suspended: 'Suspension', reactivated: 'Réactivation',
};
/** Phrase courte pour l'historique : « Refus de l'établissement », « Validation de la candidature »… */
export function describeReview(r: Pick<Review, 'decision' | 'scope'>): string {
  const what = DECISION_LABEL[r.decision] ?? r.decision;
  if (r.scope === 'school') return `${what} par l’établissement`;
  return r.scope === 'application' && r.decision !== 'to_check' ? `${what} de la candidature` : what;
}

export interface EnrollmentRow {
  id: string; role: Role; status: ProfileStatus; first_name: string; last_name: string; created_at: string;
  class_id: number | null; school: string | null; school_status: 'pending' | 'approved' | 'rejected' | null;
  instructor_type: Instructor['instructor_type'] | null; specialty: string | null; education_level: string | null; experience: string | null;
  missing: Missing[];
  decision: Decision | null; reason: string | null; scope: ReviewScope | null; decided_at: string | null; decided_by: string | null;
}
export interface EnrollmentPage { total: number; size: number; counts: Partial<Record<EnrollmentState, number>>; rows: EnrollmentRow[] }

export interface EnrollmentFilters {
  state: EnrollmentState; kind: keyof typeof ENROLLMENT_KINDS | ''; class_id: string; school_id: string; incomplete: boolean; q: string; page: number;
}
const has = (o: object, k: string | null): k is string => !!k && Object.prototype.hasOwnProperty.call(o, k);

/** Filtres gardés dans l'adresse, comme pour la liste des personnes. */
export function readEnrollmentFilters(p: URLSearchParams): EnrollmentFilters {
  const state = p.get('etat'); const kind = p.get('type'); const page = Number(p.get('page'));
  return {
    state: has(ENROLLMENT_STATES, state) ? state as EnrollmentState : 'pending',
    kind: has(ENROLLMENT_KINDS, kind) ? kind as keyof typeof ENROLLMENT_KINDS : '',
    class_id: /^\d+$/.test(p.get('classe') ?? '') ? p.get('classe')! : '',
    school_id: p.get('ecole') ?? '', incomplete: p.get('incomplets') === '1', q: p.get('q') ?? '',
    page: Number.isInteger(page) && page > 1 ? page : 1,
  };
}
export function writeEnrollmentFilters(f: EnrollmentFilters): Record<string, string> {
  const all: Record<string, string> = {
    etat: f.state === 'pending' ? '' : f.state, type: f.kind, classe: f.class_id, ecole: f.school_id,
    incomplets: f.incomplete ? '1' : '', q: f.q.trim(), page: f.page > 1 ? String(f.page) : '',
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v));
}

export async function fetchEnrollments(f: EnrollmentFilters): Promise<EnrollmentPage> {
  return must(await supabase.rpc('crm_enrollments', {
    p_filters: { state: f.state, kind: f.kind, class_id: f.class_id, school_id: f.school_id, incomplete: f.incomplete ? 'true' : '', q: f.q }, p_page: f.page,
  })) as EnrollmentPage;
}

/** Décisions sur une personne, la plus récente d'abord. `author` : seulement ce que le lecteur a le droit de voir. */
export async function fetchReviews(userId: string): Promise<(Review & { author: PersonName | null; school: { name: string } | null })[]> {
  return must(await supabase.from('account_reviews')
    .select('*, author:profiles!account_reviews_decided_by_fkey(first_name, last_name), school:schools(name)')
    .eq('user_id', userId).order('id', { ascending: false }).limit(100)) as unknown as (Review & { author: PersonName | null; school: { name: string } | null })[];
}

/** Dernière décision d'un certain type sur son propre compte, pour en lire le motif (compte en attente, refusé ou suspendu). */
export async function fetchMyReview(userId: string, decision: Decision): Promise<Review | null> {
  return must(await supabase.from('account_reviews').select('*').eq('user_id', userId).eq('decision', decision)
    .neq('scope', 'school').order('id', { ascending: false }).limit(1).maybeSingle()) as Review | null;
}

export const statusLabel = (status: ProfileStatus, review?: ReviewState | null) =>
  status === 'pending' && review === 'to_check' ? 'À vérifier' : status === 'pending' && review === 'rejected' ? 'Refusé'
    : ({ active: 'Actif', pending: 'En attente', suspended: 'Suspendu' })[status];
