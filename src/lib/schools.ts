import { must, supabase } from './supabase';
import { useLoad } from './hooks';
import type { SchoolStaff } from './types';

// Espaces école : libellés et chargement des établissements dont l'utilisateur est responsable.
// La sécurité est assurée par la RLS (fonctions staff_covers / is_school_director côté base).

export const SCHOOL_KINDS: Record<string, string> = {
  elementaire: 'École élémentaire',
  college: 'Collège',
  lycee: 'Lycée',
  universite: 'Université',
  ecole_superieure: 'École supérieure',
  autre: 'Autre établissement',
};

export const STAFF_TITLES: Record<string, string> = {
  directeur: 'Directeur / directrice',
  proviseur: 'Proviseur',
  principal: 'Principal',
  doyen: 'Doyen',
  chef_departement: 'Chef de département',
  responsable_filiere: 'Responsable de filière',
  autre: 'Responsable',
};

export const SCHOOL_STATUS: Record<string, string> = {
  pending: 'À valider',
  approved: 'Validé',
  rejected: 'Refusé',
};

let cache: { uid: string; p: Promise<SchoolStaff[]> } | null = null;

/** Établissements où l'utilisateur est responsable (directeur, proviseur, filière…). */
export function loadMySchools(uid: string, force = false): Promise<SchoolStaff[]> {
  if (!cache || cache.uid !== uid || force) {
    const p = (async () => must(await supabase.from('school_staff')
      .select('school_id, user_id, title, scope, class_ids, school:schools(*)')
      .eq('user_id', uid)) as unknown as SchoolStaff[])();
    p.catch(() => { cache = null; });
    cache = { uid, p };
  }
  return cache.p;
}

export function useMySchools(uid: string | undefined) {
  return useLoad(async () => (uid ? loadMySchools(uid) : []), [uid]);
}

/** Cycles de classes proposés selon le type d'établissement (« autre » : toutes les classes). */
export const KIND_CYCLES: Record<string, string[] | null> = {
  elementaire: ['elementaire'], college: ['college'], lycee: ['lycee'],
  universite: ['superieur'], ecole_superieure: ['superieur'], autre: null,
};

/** Le responsable couvre-t-il cette classe de cette école ? (affichage seulement ; la base vérifie aussi) */
export const covers = (st: SchoolStaff | undefined, classId: number | null | undefined) =>
  !!st && (st.scope === 'school' || (classId != null && st.class_ids.includes(classId)));

/** Universités et écoles supérieures : le responsable crée des filières, pas des cours. */
export const HIGHER_KINDS = ['universite', 'ecole_superieure'];
export const isHigher = (kind?: string | null) => !!kind && HIGHER_KINDS.includes(kind);

/** Libellé affiché à côté du nom : fonction du responsable, « Étudiant » pour le supérieur, sinon le rôle. */
export function roleLabel(role: string, opts: { staff?: SchoolStaff[] | null; higherEd?: boolean } = {}): string {
  const st = opts.staff?.[0];
  if (st) return `${STAFF_TITLES[st.title] ?? 'Responsable'}${st.school?.name ? ` · ${st.school.name}` : ''}`;
  if (role === 'student') return opts.higherEd ? 'Étudiant' : 'Élève';
  return role === 'admin' ? 'Administrateur' : role === 'parent' ? 'Parent' : 'Intervenant';
}
