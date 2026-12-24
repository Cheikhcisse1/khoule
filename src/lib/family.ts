import { must, supabase } from './supabase';
import type { SubjectRow } from './progress';

// Parents et élèves. Les droits sont dans la base (migration 36) : un parent ne lit que my_children() et child_overview(),
// une fois son lien actif ; l'établissement ou l'administration crée les codes et peut couper l'accès.

export const RELATIONS = { pere: 'Père', mere: 'Mère', tuteur: 'Tuteur / Tutrice', autre: 'Autre proche' } as const;
export type Relation = keyof typeof RELATIONS;
export type LinkStatus = 'awaiting_student' | 'active' | 'revoked';
export const LINK_STATUS: Record<LinkStatus, { label: string; tone: 'success' | 'warning' | 'neutral' }> = {
  active: { label: 'Suit l’élève', tone: 'success' }, awaiting_student: { label: 'Attend l’accord de l’étudiant', tone: 'warning' }, revoked: { label: 'Accès retiré', tone: 'neutral' },
};

/** Version de la page « Confidentialité » que le parent accepte, enregistrée avec son accord. À changer avec le contenu de la page. */
export const PRIVACY_VERSION = '2026-12-24';

export interface Child {
  id: string; relation: Relation; status: LinkStatus; first_name: string; last_name: string | null;
  class: string | null; school: string | null; consent_at: string | null;
}
export interface ChildOverview {
  subjects: SubjectRow[];
  grades: { id: string; title: string; course: string; score: number; max_score: number; at: string }[];
  homework: { id: string; title: string; course: string; due_at: string | null; late: boolean | null }[];
  attendance: { present: number; absent: number; retard: number; excuse: number };
  absences: { id: string; day: string; label: string | null; status: 'absent' | 'retard' | 'excuse'; course: string | null }[];
  sessions: { id: string; title: string; course: string; starts_at: string; ends_at: string }[];
  followups: { id: string; kind: string; body: string; at: string; school: string }[];
}
export interface FamilyLink {
  parent_id: string; first_name: string; last_name: string; relation: Relation; status: LinkStatus; at: string; consent_at: string | null;
}
export interface Family { own_consent: boolean; links: FamilyLink[]; invites: { relation: Relation; expires_at: string }[] }

export const fetchChildren = async () => must(await supabase.rpc('my_children')) as Child[];
export const fetchChild = async (id: string) => must(await supabase.rpc('child_overview', { p_student: id })) as ChildOverview;
export const fetchFamily = async (student: string) => must(await supabase.rpc('family_links', { p_student: student })) as Family;
export const inviteParent = async (student: string, relation: Relation) =>
  must(await supabase.rpc('parent_invite', { p_student: student, p_relation: relation })) as { code: string; expires_at: string };
export const cancelInvites = async (student: string) => { must(await supabase.rpc('parent_cancel_invites', { p_student: student })); };
export const revokeLink = async (parent: string, student: string) => { must(await supabase.rpc('parent_revoke', { p_parent: parent, p_student: student })); };
export const answerParent = async (parent: string, accept: boolean) => { must(await supabase.rpc('parent_answer', { p_parent: parent, p_accept: accept })); };
export const giveConsent = async (student: string, given: boolean) => {
  must(await supabase.rpc('parent_consent', { p_student: student, p_given: given, p_version: PRIVACY_VERSION }));
};
export const shareFollowup = async (id: string, shared: boolean) => { must(await supabase.rpc('followup_share', { p_id: id, p_shared: shared })); };

/** Code tel que saisi : on tolère les minuscules, les espaces et le tiret oublié. */
export const cleanCode = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const isCode = (v: string) => cleanCode(v).length === 10;

export type Redeemed = { ok: true; status: LinkStatus } | { ok: false; reason: 'invalid' | 'too_many' };
export const redeemCode = async (code: string) => must(await supabase.rpc('parent_redeem', { p_code: cleanCode(code) })) as Redeemed;
export function redeemMessage(r: Redeemed): string {
  if (r.ok) return r.status === 'active' ? 'C’est fait : vous suivez maintenant votre enfant.' : 'Demande envoyée : l’étudiant doit l’accepter dans son profil.';
  return r.reason === 'too_many' ? 'Trop d’essais. Attendez une heure avant de recommencer.'
    : 'Ce code n’est pas valable. Vérifiez-le, ou demandez-en un nouveau : un code sert une seule fois et dure 7 jours.';
}
